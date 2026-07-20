import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerConfig } from "../src/config.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { MandelbulberRuntime, type ProcessExecutor } from "../src/mandelbulber.js";
import type { ProcessResult } from "../src/process-runner.js";

function success(stdout = ""): ProcessResult {
  return { started: true, exitCode: 0, durationMs: 1, timedOut: false, stdout, stderr: "", stdoutTruncated: false, stderrTruncated: false };
}

function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8); Buffer.from("IHDR").copy(bytes, 12);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}

async function fixture(execute: ProcessExecutor): Promise<{ root: string; runtime: MandelbulberRuntime; scene: string }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-runtime-"));
  const templateRoot = path.join(root, "templates"); const workRoot = path.join(root, "work"); const executableRoot = path.join(root, "bin");
  await mkdir(templateRoot); await mkdir(workRoot); await mkdir(executableRoot);
  const executable = path.join(executableRoot, "mandelbulber2.exe"); await writeFile(executable, "fake");
  const config: ServerConfig = {
    templateRoot, workRoot, executableRoot, executable,
    executableSha256: createHash("sha256").update("fake").digest("hex"),
  };
  const policy = await FilesystemPolicy.create(config);
  const workspace = await policy.createWorkspace("scene");
  await policy.writeNewManaged(workspace.logicalScenePath, Buffer.from("scene"));
  return { root, runtime: new MandelbulberRuntime(config, policy, execute), scene: workspace.logicalScenePath };
}

test("probe pins the exact 2.34 output without exposing an absolute path", async () => {
  const { root, runtime } = await fixture(async () => success("Mandelbulber 2.34\n"));
  try {
    const result = await runtime.probe();
    assert.equal(result.available, true); assert.equal(result.versionMatched, true);
    assert.match(result.configuredPathId ?? "", /^[a-f0-9]{16}$/);
    assert.equal(result.versionOutput.includes(root), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("render uses fixed safe argv and independently verifies the created PNG", async () => {
  const requests: Parameters<ProcessExecutor>[0][] = [];
  const execute: ProcessExecutor = async (request) => {
    requests.push(request);
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    const outputIndex = request.args.indexOf("--output");
    const output = request.args[outputIndex + 1];
    if (output === undefined) throw new Error("missing output");
    await writeFile(output, png(64, 48));
    return success("Image saved\n");
  };
  const { root, runtime, scene } = await fixture(execute);
  try {
    const workspaceId = scene.split("/")[1] as string;
    const result = await runtime.render({ workspaceId, sceneAbsolutePath: runtime.policy.managedPath(scene), width: 64, height: 48, outputName: "preview" });
    assert.equal(result.png?.width, 64); assert.equal(result.png?.height, 48);
    const renderRequest = requests.at(-1); assert.ok(renderRequest);
    assert.deepEqual(renderRequest.args.slice(0, 7), ["--nogui", "--no-cli-color", "--format", "png", "--res", "64x48", "--output"]);
    assert.equal(renderRequest.args.includes("--queue"), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
