import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ADAPTER_ID } from "../src/adapters.js";
import { DEFAULT_PRODUCTION_LIMITS, type ServerConfig } from "../src/config.js";
import { JobService } from "../src/job-service.js";
import { JobStore, JobTransactionSchema, RenderJobRecordSchema } from "../src/job-store.js";
import type { ProcessExecutor } from "../src/mandelbulber.js";
import type { ProcessResult } from "../src/process-runner.js";
import { ToolService } from "../src/tool-service.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2;\nimage_width 800;\nimage_height 600;\n[fractal_1]\npower 8;\n";

function success(stdout = ""): ProcessResult {
  return {
    started: true, exitCode: 0, durationMs: 1, timedOut: false,
    stdout, stderr: "", stdoutTruncated: false, stderrTruncated: false,
  };
}

const productionHostCheck: ProcessExecutor = async () => success(
  "SUPERVISOR_PRODUCTION_CHECK 1 elevated=0 filesystem=NTFS work_reparse=0 executable_reparse=0 template_reparse=0 work_writable=1 executable_writable=0 template_writable=0\n",
);

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8);
  Buffer.from("IHDR").copy(bytes, 12);
  bytes.writeUInt32BE(width, 16);
  bytes.writeUInt32BE(height, 20);
  return bytes;
}

async function fixture(execute: ProcessExecutor): Promise<{
  root: string; config: ServerConfig; tools: ToolService; scenePath: string; sceneSha256: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-jobs-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  const executableRoot = path.join(root, "bin");
  await mkdir(templateRoot);
  await mkdir(workRoot);
  await mkdir(executableRoot);
  await writeFile(path.join(templateRoot, "power2.fract"), template);
  const executable = path.join(executableRoot, "mandelbulber2.exe");
  await writeFile(executable, "reviewed-fake");
  const config: ServerConfig = {
    templateRoot,
    workRoot,
    executable,
    executableRoot,
    executableSha256: createHash("sha256").update("reviewed-fake").digest("hex"),
    capabilityProfile: "production",
  };
  const tools = await ToolService.create(config, execute, productionHostCheck);
  const clone = await tools.clone({ templatePath: "templates/power2.fract", destinationName: "job-scene" });
  assert.ok(clone.scene);
  return {
    root, config, tools, scenePath: clone.scene.path, sceneSha256: clone.scene.sha256,
  };
}

async function waitForState(service: JobService, jobId: string, states: readonly string[]) {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const status = await service.status({ jobId });
    if (status.job !== undefined && states.includes(status.job.state)) return status.job;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error("job state timeout");
}

test("failed synchronous renders remove staged outputs and expose no artifact", async () => {
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    const outputIndex = request.args.indexOf("--output");
    const output = request.args[outputIndex + 1];
    assert.ok(output);
    await writeFile(output, png(64, 48));
    return {
      ...success("Renderer reported failure\n"),
      exitCode: 1,
      stderr: "render failure",
    };
  };
  const context = await fixture(execute);
  try {
    const result = await context.tools.render({
      scenePath: context.scenePath,
      expectedSha256: context.sceneSha256,
      width: 64,
      height: 48,
      outputName: "failed-preview",
    });
    assert.equal(result.ok, false);
    assert.equal(result.artifacts, undefined);
    assert.equal(result.process?.logPath, undefined);
    const workspaceId = context.scenePath.split("/")[1] as string;
    assert.equal((await context.tools.foundation.status(workspaceId)).artifactCount, 0);
    assert.deepEqual(await context.tools.policy.listWorkspaceOutput(workspaceId), []);
  } finally { await rm(context.root, { recursive: true, force: true }); }
});

test("finite jobs persist fixed execution metadata but expose only opaque public status", async () => {
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    request.onSpawn?.(12_345);
    const outputIndex = request.args.indexOf("--output");
    const output = request.args[outputIndex + 1];
    assert.ok(output);
    await writeFile(output, png(64, 48));
    return success("Image saved\n");
  };
  const context = await fixture(execute);
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const submitted = await jobs.submit({
      adapterId: ADAPTER_ID,
      scenePath: context.scenePath,
      expectedSha256: context.sceneSha256,
      expectedRevision: 0,
      width: 64,
      height: 48,
      outputName: "job-preview",
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.diagnostics));
    assert.ok(submitted.job);
    const terminal = await waitForState(jobs, submitted.job.jobId, ["succeeded", "failed"]);
    assert.equal(terminal.state, "succeeded", JSON.stringify(terminal.diagnostics));
    assert.equal(terminal.artifact?.width, 64);
    assert.equal(terminal.artifact?.height, 48);
    assert.match(terminal.artifact?.uri ?? "", /^mandelbulber:\/\/workspace\/[0-9a-f-]+\/artifact\/[0-9a-f-]+$/);

    const publicJson = JSON.stringify(terminal);
    assert.equal(publicJson.includes(context.root), false);
    assert.equal(publicJson.includes("fixedArgv"), false);
    assert.equal(publicJson.includes("runningPid"), false);

    const stored = await JobStore.create(context.tools.policy);
    const internal = await stored.read(submitted.job.jobId);
    assert.equal(internal.fixedArgv[0], "--nogui");
    assert.equal(internal.fixedArgv.includes(context.tools.policy.managedPath(context.scenePath)), true);
    assert.equal(internal.runningPid, null);

    const recordPath = path.join(context.config.workRoot, "jobs", `${submitted.job.jobId}.json`);
    await link(recordPath, path.join(context.root, "linked-job.json"));
    const linked = await jobs.status({ jobId: submitted.job.jobId });
    assert.equal(linked.ok, false);
    assert.equal(linked.diagnostics[0]?.code, "JOB_PERSISTENCE_FAILED");
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("running jobs can be cancelled and settle before cancellation returns", async () => {
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    request.onSpawn?.(23_456);
    await new Promise<void>((resolve) => {
      if (request.signal?.aborted) resolve();
      else request.signal?.addEventListener("abort", () => resolve(), { once: true });
    });
    const outputIndex = request.args.indexOf("--output");
    const output = request.args[outputIndex + 1];
    assert.ok(output);
    await writeFile(output, png(64, 48));
    return success("Image saved after cancellation request\n");
  };
  const context = await fixture(execute);
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const submitted = await jobs.submit({
      adapterId: ADAPTER_ID,
      scenePath: context.scenePath,
      expectedSha256: context.sceneSha256,
      expectedRevision: 0,
      width: 64,
      height: 48,
      outputName: "cancel-preview",
    });
    assert.ok(submitted.job);
    await waitForState(jobs, submitted.job.jobId, ["running"]);
    const result = await jobs.cancel({ jobId: submitted.job.jobId });
    assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
    assert.equal(result.job?.state, "cancelled");
    assert.equal(result.job?.cancellationRequested, true);
    assert.equal(result.job?.progress.percent, 100);
    const workspaceId = context.scenePath.split("/")[1] as string;
    const workspace = await context.tools.foundation.status(workspaceId);
    assert.equal(workspace.artifactCount, 0);
    const outputs = await context.tools.policy.listWorkspaceOutput(workspaceId);
    assert.deepEqual(outputs, []);
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("restart recovery fails an interrupted job without acting on its stale PID", async () => {
  const context = await fixture(async (request) => (
    request.args[0] === "--version" ? success("Mandelbulber 2.34\n") : success()
  ));
  const store = await JobStore.create(context.tools.policy);
  const workspaceId = context.scenePath.split("/")[1] as string;
  const jobId = randomUUID();
  await store.create(RenderJobRecordSchema.parse({
    recordVersion: 1,
    jobId,
    workspaceId,
    state: "running",
    progress: { phase: "rendering", percent: 5 },
    adapterId: ADAPTER_ID,
    capabilityProfile: "production",
    scene: { path: context.scenePath, sha256: context.sceneSha256, revision: 0 },
    request: { width: 64, height: 48, outputName: "recovered", format: "png", timeoutMs: 120_000 },
    createdAt: new Date().toISOString(),
    startedAt: new Date().toISOString(),
    cancellationRequested: false,
    diagnostics: [],
    fixedArgv: Array.from({ length: 11 }, () => "fixed"),
    executableSha256: context.config.executableSha256,
    runningPid: 2_147_000_000,
  }));
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const status = await jobs.status({ jobId });
    assert.equal(status.job?.state, "failed");
    assert.equal(status.job?.diagnostics.some((diagnostic) => diagnostic.code === "JOB_INTERRUPTED"), true);
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("render submission is idempotent per workspace and rejects key reuse", async () => {
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    await new Promise<void>((resolve) => request.signal?.addEventListener("abort", () => resolve(), { once: true }));
    return success();
  };
  const context = await fixture(execute);
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const input = {
      adapterId: ADAPTER_ID, scenePath: context.scenePath, expectedSha256: context.sceneSha256,
      expectedRevision: 0, width: 64, height: 48, outputName: "idempotent", idempotencyKey: "request-1",
    } as const;
    const first = await jobs.submit(input);
    const repeated = await jobs.submit(input);
    assert.equal(first.ok, true);
    assert.equal(repeated.ok, true, JSON.stringify(repeated.diagnostics));
    assert.equal(repeated.job?.jobId, first.job?.jobId);
    const conflict = await jobs.submit({ ...input, width: 65 });
    assert.equal(conflict.ok, false);
    assert.equal(conflict.diagnostics[0]?.code, "JOB_IDEMPOTENCY_CONFLICT");
    if (first.job !== undefined) await jobs.cancel({ jobId: first.job.jobId });
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});

async function seedTransaction(context: Awaited<ReturnType<typeof fixture>>, validHash: boolean) {
  const store = await JobStore.create(context.tools.policy);
  const workspaceId = context.scenePath.split("/")[1] as string;
  const jobId = randomUUID();
  const operationId = randomUUID();
  const outputName = `transaction-${jobId}`;
  const logicalPath = `workspaces/${workspaceId}/output/${outputName}.png`;
  const bytes = png(64, 48);
  await writeFile(context.tools.policy.managedPath(logicalPath), bytes);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const record = RenderJobRecordSchema.parse({
    recordVersion: 2, requestSha256: "b".repeat(64), submissionOperationId: operationId,
    jobId, workspaceId, state: "running", progress: { phase: "rendering", percent: 5 },
    adapterId: ADAPTER_ID, capabilityProfile: "production",
    scene: { path: context.scenePath, sha256: context.sceneSha256, revision: 0 },
    request: { width: 64, height: 48, outputName, format: "png", timeoutMs: 120_000 },
    createdAt: new Date().toISOString(), startedAt: new Date().toISOString(),
    cancellationRequested: false, diagnostics: [],
    fixedArgv: ["--nogui", "--no-cli-color", "--format", "png", "--res", "64x48", "--output", "x", "--logfilepath", "y", "z"],
    executableSha256: context.config.executableSha256, runningPid: 99_999,
  });
  await store.create(record);
  const artifact = {
    artifactId: randomUUID(), kind: "image" as const, logicalPath,
    sha256: validHash ? sha256 : "c".repeat(64), sizeBytes: bytes.length,
    mediaType: "image/png" as const, createdAt: new Date().toISOString(),
    sceneSha256: context.sceneSha256, width: 64, height: 48,
    producer: { kind: "job" as const, jobId, operationId },
  };
  await store.createTransaction(JobTransactionSchema.parse({
    transactionVersion: 1, state: "prepared", jobId, workspaceId,
    sceneSha256: context.sceneSha256, artifacts: [artifact], createdAt: new Date().toISOString(),
  }));
  return { store, jobId, workspaceId };
}

test("restart recovery commits a verified prepared artifact exactly once", async () => {
  const context = await fixture(async (request) => request.args[0] === "--version" ? success("Mandelbulber 2.34\n") : success());
  const seeded = await seedTransaction(context, true);
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const status = await jobs.status({ jobId: seeded.jobId });
    assert.equal(status.job?.state, "succeeded");
    assert.equal((await context.tools.foundation.status(seeded.workspaceId)).artifactCount, 1);
    assert.equal((await seeded.store.listTransactions()).length, 0);
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});

test("restart recovery quarantines contradictory artifact transactions", async () => {
  const context = await fixture(async (request) => request.args[0] === "--version" ? success("Mandelbulber 2.34\n") : success());
  const seeded = await seedTransaction(context, false);
  const jobs = await JobService.create(context.config, context.tools);
  try {
    const status = await jobs.status({ jobId: seeded.jobId });
    assert.equal(status.job?.state, "failed");
    assert.equal(status.job?.diagnostics.at(-1)?.code, "JOB_TRANSACTION_FAILED");
    assert.equal((await context.tools.foundation.status(seeded.workspaceId)).state, "quarantined");
    const patch = await context.tools.patch({
      scenePath: context.scenePath, expectedSha256: context.sceneSha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    });
    assert.equal(patch.ok, false);
    assert.equal(patch.diagnostics[0]?.code, "WORKSPACE_QUARANTINED");
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});
test("production jobs require explicit enablement and use only administrator policy", { skip: process.platform !== "win32" }, async () => {
  let observedTimeout = 0;
  let observedMemory = 0;
  let observedProcesses = 0;
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    observedTimeout = request.timeoutMs;
    observedMemory = request.supervisor?.memoryBytes ?? 0;
    observedProcesses = request.supervisor?.activeProcessLimit ?? 0;
    const resolution = request.args[request.args.indexOf("--res") + 1]?.split("x").map(Number);
    const output = request.args[request.args.indexOf("--output") + 1];
    assert.ok(output);
    assert.equal(resolution?.length, 2);
    await writeFile(output, png(resolution?.[0] ?? 0, resolution?.[1] ?? 0));
    return success("Image saved\n");
  };
  const context = await fixture(execute);
  const disabled = await JobService.create(context.config, context.tools);
  try {
    const rejected = await disabled.submit({
      scenePath: context.scenePath, expectedSha256: context.sceneSha256, expectedRevision: 0,
      renderClass: "production", width: 600, height: 600, outputName: "production-disabled",
    });
    assert.equal(rejected.ok, false);
    assert.equal(rejected.diagnostics[0]?.code, "POLICY_UNSUPPORTED_CAPABILITY");
  } finally { await disabled.shutdown(); }

  const supervisor = path.resolve("native/win32-x64/mandelbulber-supervisor.exe");
  const supervisorSha256 = createHash("sha256").update(await readFile(supervisor)).digest("hex");
  const productionConfig: ServerConfig = {
    ...context.config,
    productionEnabled: true,
    dedicatedAccountConfirmed: true,
    supervisor,
    supervisorSha256,
    productionLimits: DEFAULT_PRODUCTION_LIMITS,
  };
  const productionTools = await ToolService.create(productionConfig, execute, productionHostCheck);
  const jobs = await JobService.create(productionConfig, productionTools);
  try {
    const submitted = await jobs.submit({
      scenePath: context.scenePath, expectedSha256: context.sceneSha256, expectedRevision: 0,
      renderClass: "production", width: 600, height: 600, outputName: "production-enabled",
      idempotencyKey: "production-request-1",
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.diagnostics));
    assert.ok(submitted.job);
    assert.equal(submitted.job.capabilityProfile, "production");
    assert.equal(submitted.job.request.timeoutMs, DEFAULT_PRODUCTION_LIMITS.timeoutMs);
    const terminal = await waitForState(jobs, submitted.job.jobId, ["succeeded", "failed"]);
    assert.equal(terminal.state, "succeeded", JSON.stringify(terminal.diagnostics));
    assert.equal(terminal.artifact?.width, 600);
    assert.equal(terminal.artifact?.height, 600);
    assert.equal(observedTimeout, DEFAULT_PRODUCTION_LIMITS.timeoutMs);
    assert.equal(observedMemory, DEFAULT_PRODUCTION_LIMITS.memoryBytes);
    assert.equal(observedProcesses, DEFAULT_PRODUCTION_LIMITS.processLimit);

    const oversized = await jobs.submit({
      scenePath: context.scenePath, expectedSha256: context.sceneSha256, expectedRevision: 0,
      renderClass: "production", width: 2049, height: 5, outputName: "production-too-wide",
    });
    assert.equal(oversized.ok, false);
    assert.equal(oversized.diagnostics[0]?.code, "POLICY_QUOTA_EXCEEDED");
  } finally {
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});
test("scheduler permits two total renders but never two production renders", { skip: process.platform !== "win32" }, async () => {
  const productionReleases: Array<() => void> = [];
  let activeProduction = 0;
  let maxActiveProduction = 0;
  const execute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    const dimensions = request.args[request.args.indexOf("--res") + 1]?.split("x").map(Number) ?? [];
    if (dimensions[0] === 600) {
      activeProduction += 1;
      maxActiveProduction = Math.max(maxActiveProduction, activeProduction);
      await new Promise<void>((resolve) => productionReleases.push(resolve));
      activeProduction -= 1;
    }
    const output = request.args[request.args.indexOf("--output") + 1];
    assert.ok(output);
    await writeFile(output, png(dimensions[0] ?? 0, dimensions[1] ?? 0));
    return success("Image saved\n");
  };
  const context = await fixture(execute);
  const supervisor = path.resolve("native/win32-x64/mandelbulber-supervisor.exe");
  const supervisorSha256 = createHash("sha256").update(await readFile(supervisor)).digest("hex");
  const config: ServerConfig = {
    ...context.config,
    productionEnabled: true,
    dedicatedAccountConfirmed: true,
    supervisor,
    supervisorSha256,
    productionLimits: { ...DEFAULT_PRODUCTION_LIMITS, renderConcurrency: 2 },
  };
  const tools = await ToolService.create(config, execute, productionHostCheck);
  const secondClone = await tools.clone({ templatePath: "templates/power2.fract", destinationName: "second-production-scene" });
  const previewClone = await tools.clone({ templatePath: "templates/power2.fract", destinationName: "parallel-preview-scene" });
  assert.ok(secondClone.scene);
  assert.ok(previewClone.scene);
  const jobs = await JobService.create(config, tools);
  try {
    const first = await jobs.submit({
      scenePath: context.scenePath, expectedSha256: context.sceneSha256, expectedRevision: 0,
      renderClass: "production", width: 600, height: 600, outputName: "production-first",
    });
    assert.ok(first.job);
    for (let attempt = 0; attempt < 100 && productionReleases.length < 1; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(productionReleases.length, 1);

    const second = await jobs.submit({
      scenePath: secondClone.scene.path, expectedSha256: secondClone.scene.sha256, expectedRevision: 0,
      renderClass: "production", width: 600, height: 600, outputName: "production-second",
    });
    const preview = await jobs.submit({
      scenePath: previewClone.scene.path, expectedSha256: previewClone.scene.sha256, expectedRevision: 0,
      renderClass: "preview", width: 64, height: 48, outputName: "parallel-preview",
    });
    assert.ok(second.job);
    assert.ok(preview.job);
    const previewTerminal = await waitForState(jobs, preview.job.jobId, ["succeeded", "failed"]);
    assert.equal(previewTerminal.state, "succeeded", JSON.stringify(previewTerminal.diagnostics));
    assert.equal((await jobs.status({ jobId: second.job.jobId })).job?.state, "queued");

    productionReleases[0]?.();
    const firstTerminal = await waitForState(jobs, first.job.jobId, ["succeeded", "failed"]);
    assert.equal(firstTerminal.state, "succeeded", JSON.stringify(firstTerminal.diagnostics));
    for (let attempt = 0; attempt < 100 && productionReleases.length < 2; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.equal(productionReleases.length, 2);
    productionReleases[1]?.();
    const secondTerminal = await waitForState(jobs, second.job.jobId, ["succeeded", "failed"]);
    assert.equal(secondTerminal.state, "succeeded", JSON.stringify(secondTerminal.diagnostics));
    assert.equal(maxActiveProduction, 1);
  } finally {
    for (const release of productionReleases) release();
    await jobs.shutdown();
    await rm(context.root, { recursive: true, force: true });
  }
});