import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AnimationService, type AnimationExecutor } from "../src/animation-service.js";
import { AnimationJobRecordSchema, AnimationStore, AnimationTransactionSchema } from "../src/animation-store.js";
import type { AnimationSubmitInput } from "../src/animation-contracts.js";
import type { ServerConfig } from "../src/config.js";
import { ToolService } from "../src/tool-service.js";
import { readManifest, requireManifestV2 } from "../src/manifest.js";

const template = `# Mandelbulber settings file
# version 2.34
# only modified parameters
[main_parameters]
camera -2 0 1;
camera_distance_to_target 2;
camera_rotation 0 0 0;
camera_top 0 0 1;
fov 50;
formula_1 2;
light1_is_defined true;
light1_position 1 0 2;
light1_intensity 1;
light1_color ffff ffff ffff;
mat1_is_defined true;
mat1_surface_color ffff 0000 0000;
mat1_luminosity 0;
mat1_metallic false;
mat1_surface_roughness 0.2;
target 0 0 0;
[fractal_1]
power 8;
`;

async function fixture(profile: ServerConfig["capabilityProfile"] = "advanced") {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-animation-jobs-"));
  const templateRoot = path.join(root, "templates"); const workRoot = path.join(root, "work");
  const executableRoot = path.join(root, "bin");
  await mkdir(templateRoot); await mkdir(workRoot); await mkdir(executableRoot);
  await writeFile(path.join(templateRoot, "base.fract"), template);
  const executable = path.join(executableRoot, "mandelbulber2.exe"); await writeFile(executable, "fake");
  const config: ServerConfig = {
    templateRoot, workRoot, executableRoot, executable,
    executableSha256: createHash("sha256").update("fake").digest("hex"), capabilityProfile: profile,
  };
  const tools = await ToolService.create(config, async () => ({
    started: true, exitCode: 0, durationMs: 1, timedOut: false,
    stdout: "Mandelbulber 2.34\n", stderr: "", stdoutTruncated: false, stderrTruncated: false,
  }));
  const clone = await tools.clone({ templatePath: "templates/base.fract", destinationName: "animation" });
  assert.ok(clone.scene);
  return { root, config, tools, scene: clone.scene };
}

function request(scene: { path: string; sha256: string }): AnimationSubmitInput {
  return {
    scenePath: scene.path, expectedSha256: scene.sha256, expectedRevision: 0, outputName: "orbit",
    width: 320, height: 240, durationSeconds: 1, fps: 6, idempotencyKey: "same-animation",
    camera: { easing: "linear", keyframes: [
      { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 45 },
      { time: 1, position: [2, 0, 1], target: [0, 0, 0], fov: 55 },
    ] },
    lights: [{ lightId: 1, easing: "linear", keyframes: [
      { time: 0, position: [1, 0, 2], intensity: 1, color: [65535, 0, 0] },
      { time: 1, position: [-1, 0, 2], intensity: 2, color: [0, 0, 65535] },
    ] }],
    materials: [{ materialId: 1, easing: "linear", keyframes: [
      { time: 0, surfaceColor: [65535, 0, 0], luminosity: 0, metallic: false, surfaceRoughness: 0.2 },
      { time: 1, surfaceColor: [0, 65535, 0], luminosity: 1, metallic: true, surfaceRoughness: 0.8 },
    ] }],
    formulas: [{ slot: 1, formula: "mandelbulb", easing: "linear", keyframes: [
      { time: 0, power: 8 }, { time: 1, power: 6 },
    ] }],
  };
}

function successfulExecutor(): AnimationExecutor {
  return {
    async admit() {},
    async execute(record, callbacks) {
      callbacks.onSpawn(1234);
      for (let frame = 1; frame <= record.request.frameCount; frame += 1) callbacks.onProgress("rendering", frame);
      callbacks.onProgress("encoding", record.request.frameCount);
      callbacks.onProgress("verifying", record.request.frameCount);
      callbacks.onProgress("admitting", record.request.frameCount);
      const artifactId = randomUUID();
      return {
        diagnostics: [],
        process: { started: true, exitCode: 0, durationMs: 10, timedOut: false, stdout: "", stderr: "", stdoutTruncated: false, stderrTruncated: false },
        preparedArtifact: {
          artifactId, kind: "video", logicalPath: `workspaces/${record.workspaceId}/output/${record.request.outputName}.mp4`,
          sha256: "b".repeat(64), sizeBytes: 1024, mediaType: "video/mp4", createdAt: new Date().toISOString(), sceneSha256: record.scene.sha256,
          producer: { kind: "job", jobId: record.jobId, operationId: record.submissionOperationId }, width: record.request.width,
          height: record.request.height, durationMs: record.request.durationSeconds * 1000,
          fps: record.request.fps, frameCount: record.request.frameCount,
        },
      };
    },
    async verifyPrepared() {},
    async cleanup() {},
  };
}

async function waitTerminal(service: AnimationService, jobId: string) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await service.status({ jobId });
    if (status.job !== undefined && ["succeeded", "failed", "cancelled"].includes(status.job.state)) return status.job;
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
  throw new Error("animation state timeout");
}

test("finite animation jobs persist, report bounded progress, and replay idempotent submissions", async () => {
  const context = await fixture(); const service = await AnimationService.create(context.config, context.tools, successfulExecutor());
  try {
    const submitted = await service.submit(request(context.scene));
    assert.equal(submitted.ok, true, JSON.stringify(submitted.diagnostics)); assert.ok(submitted.job);
    const terminal = await waitTerminal(service, submitted.job.jobId);
    assert.equal(terminal.state, "succeeded"); assert.equal(terminal.progress.completedFrames, 6);
    assert.equal(terminal.artifact?.mediaType, "video/mp4");
    assert.deepEqual(terminal.request.formulaSlots, [1]);
    assert.equal(JSON.stringify(terminal).includes("keyframes"), false);
    assert.equal(JSON.stringify(terminal).includes(context.root), false);
    const persisted = await (await AnimationStore.create(context.tools.policy)).read(submitted.job.jobId);
    const legacy = structuredClone(persisted) as Record<string, unknown>;
    delete (legacy.timeline as Record<string, unknown>).formulas;
    delete (legacy.request as Record<string, unknown>).formulaSlots;
    const legacyParsed = AnimationJobRecordSchema.parse(legacy);
    assert.deepEqual(legacyParsed.timeline.formulas, []);
    assert.deepEqual(legacyParsed.request.formulaSlots, []);
    const replay = await service.submit(request(context.scene));
    assert.equal(replay.job?.jobId, submitted.job.jobId);
    const conflict = await service.submit({ ...request(context.scene), width: 322 });
    assert.equal(conflict.ok, false); assert.equal(conflict.diagnostics[0]?.code, "JOB_IDEMPOTENCY_CONFLICT");
  } finally { await service.shutdown(); await rm(context.root, { recursive: true, force: true }); }
});

test("running animation cancellation waits for cleanup and persists a terminal state", async () => {
  const context = await fixture(); let cleaned = 0;
  const executor: AnimationExecutor = {
    async admit() {},
    async execute(_record, callbacks) {
      callbacks.onSpawn(2222);
      await new Promise<void>((resolve) => callbacks.signal.addEventListener("abort", () => resolve(), { once: true }));
      throw new Error("PROCESS_TIMEOUT");
    },
    async verifyPrepared() {},
    async cleanup() { cleaned += 1; },
  };
  const service = await AnimationService.create(context.config, context.tools, executor);
  try {
    const submitted = await service.submit(request(context.scene)); assert.ok(submitted.job);
    for (let attempt = 0; attempt < 100; attempt += 1) {
      const status = await service.status({ jobId: submitted.job.jobId });
      if (status.job?.state === "running") break;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const cancelled = await service.cancel({ jobId: submitted.job.jobId });
    assert.equal(cancelled.job?.state, "cancelled"); assert.equal(cleaned, 1);
  } finally { await service.shutdown(); await rm(context.root, { recursive: true, force: true }); }
});

test("successful animation jobs remain nonterminal until staging cleanup finishes", async () => {
  const context = await fixture();
  let enterCleanup: (() => void) | undefined; const cleanupEntered = new Promise<void>((resolve) => { enterCleanup = resolve; });
  let releaseCleanup: (() => void) | undefined; const cleanupReleased = new Promise<void>((resolve) => { releaseCleanup = resolve; });
  const executor = successfulExecutor();
  const service = await AnimationService.create(context.config, context.tools, {
    ...executor,
    async cleanup() { enterCleanup?.(); await cleanupReleased; },
  });
  try {
    const submitted = await service.submit(request(context.scene)); assert.ok(submitted.job);
    await cleanupEntered;
    const beforeCleanup = await service.status({ jobId: submitted.job.jobId });
    assert.equal(beforeCleanup.job?.state, "running");
    releaseCleanup?.();
    assert.equal((await waitTerminal(service, submitted.job.jobId)).state, "succeeded");
  } finally { releaseCleanup?.(); await service.shutdown(); await rm(context.root, { recursive: true, force: true }); }
});

test("animation submission fails closed below advanced and without an admitted encoder", async () => {
  const context = await fixture("creative");
  const service = await AnimationService.create(context.config, context.tools, successfulExecutor());
  try {
    const denied = await service.submit(request(context.scene));
    assert.equal(denied.ok, false); assert.equal(denied.diagnostics[0]?.code, "POLICY_UNSUPPORTED_CAPABILITY");
  } finally { await service.shutdown(); await rm(context.root, { recursive: true, force: true }); }

  const advanced = await fixture(); const unavailable = await AnimationService.create(advanced.config, advanced.tools);
  try {
    const denied = await unavailable.submit(request(advanced.scene));
    assert.equal(denied.ok, false); assert.equal(denied.diagnostics[0]?.code, "ENCODER_UNAVAILABLE");
  } finally { await unavailable.shutdown(); await rm(advanced.root, { recursive: true, force: true }); }
});

test("restart recovery fails an interrupted record and calls staging cleanup", async () => {
  const context = await fixture(); const first = await AnimationService.create(context.config, context.tools, successfulExecutor());
  const submitted = await first.submit(request(context.scene)); assert.ok(submitted.job);
  await waitTerminal(first, submitted.job.jobId); await first.shutdown();
  const store = await AnimationStore.create(context.tools.policy); const completed = await store.read(submitted.job.jobId);
  const { artifact: _artifact, completedAt: _completedAt, process: _process, ...rest } = completed;
  await store.replace(AnimationJobRecordSchema.parse({
    ...rest, state: "running", progress: { phase: "rendering", percent: 50, completedFrames: 3, totalFrames: 6 }, runningPid: 9999,
  }));
  assert.equal((await store.read(submitted.job.jobId)).state, "running");
  assert.equal((await store.listTransactions()).length, 0);
  let cleaned = 0; const executor = successfulExecutor();
  const recovering: AnimationExecutor = { ...executor, async cleanup() { cleaned += 1; } };
  const second = await AnimationService.create(context.config, context.tools, recovering);
  try {
    const status = await second.status({ jobId: submitted.job.jobId });
    assert.equal(status.job?.state, "failed"); assert.equal(status.job?.diagnostics[0]?.code, "ANIMATION_INTERRUPTED"); assert.equal(cleaned, 1);
  } finally { await second.shutdown(); await rm(context.root, { recursive: true, force: true }); }
});

test("restart recovery completes a prepared video transaction exactly once", async () => {
  const context = await fixture(); const executor = successfulExecutor();
  const first = await AnimationService.create(context.config, context.tools, executor);
  const submitted = await first.submit(request(context.scene)); assert.ok(submitted.job);
  await waitTerminal(first, submitted.job.jobId); await first.shutdown();
  const store = await AnimationStore.create(context.tools.policy); const completed = await store.read(submitted.job.jobId);
  const manifest = requireManifestV2(await readManifest(context.tools.policy, completed.workspaceId));
  const artifact = manifest.artifacts.find((item) => item.kind === "video"); assert.ok(artifact);
  const { artifact: _publicArtifact, completedAt: _completedAt, process: _process, ...rest } = completed;
  await store.replace(AnimationJobRecordSchema.parse({
    ...rest, state: "running", progress: { phase: "admitting", percent: 98, completedFrames: 6, totalFrames: 6 }, runningPid: null,
  }));
  await store.createTransaction(AnimationTransactionSchema.parse({
    transactionVersion: 1, state: "prepared", jobId: completed.jobId, workspaceId: completed.workspaceId,
    sceneSha256: completed.scene.sha256, artifact, createdAt: new Date().toISOString(),
  }));
  const second = await AnimationService.create(context.config, context.tools, executor);
  try {
    const status = await second.status({ jobId: completed.jobId });
    assert.equal(status.job?.state, "succeeded"); assert.equal(status.job?.artifact?.artifactId, artifact.artifactId);
    assert.equal((await store.listTransactions()).length, 0);
    assert.equal(requireManifestV2(await readManifest(context.tools.policy, completed.workspaceId)).artifacts.filter((item) => item.artifactId === artifact.artifactId).length, 1);
  } finally { await second.shutdown(); await rm(context.root, { recursive: true, force: true }); }
});
