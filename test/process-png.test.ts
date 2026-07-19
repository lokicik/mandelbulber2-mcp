import assert from "node:assert/strict";
import test from "node:test";
import { verifyPng } from "../src/png.js";
import { runProcess } from "../src/process-runner.js";

function minimalPng(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8); Buffer.from("IHDR").copy(bytes, 12);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}

test("captures bounded stdout and reports truncation", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "process.stdout.write('x'.repeat(70000))"],
    cwd: process.cwd(), env: process.env, timeoutMs: 5_000,
  });
  assert.equal(result.exitCode, 0);
  assert.equal(Buffer.byteLength(result.stdout), 64 * 1024);
  assert.equal(result.stdoutTruncated, true);
});

test("kills a timed-out process", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "setInterval(() => {}, 1000)"],
    cwd: process.cwd(), env: process.env, timeoutMs: 100,
  });
  assert.equal(result.started, true);
  assert.equal(result.timedOut, true);
  assert.ok(result.durationMs < 10_000);
});

test("verifies PNG signature, IHDR, and dimensions", () => {
  const bytes = minimalPng(64, 48);
  const file = {
    absolutePath: "unused", logicalPath: "workspaces/11111111-1111-4111-8111-111111111111/output/a.png",
    bytes, sha256: "a".repeat(64), identity: { device: "0", inode: "0", sizeBytes: bytes.length, modifiedNs: "0" },
  };
  assert.deepEqual(verifyPng(file, 64, 48), { sha256: "a".repeat(64), sizeBytes: 33, width: 64, height: 48 });
  assert.throws(() => verifyPng(file, 32, 48), /ARTIFACT_DIMENSION_MISMATCH/);
  assert.throws(() => verifyPng({ ...file, bytes: Buffer.alloc(33) }, 64, 48), /ARTIFACT_INVALID_PNG/);
});
