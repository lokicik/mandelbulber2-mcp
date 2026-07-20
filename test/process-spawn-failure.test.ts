import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runProcess } from "../src/process-runner.js";

test("reports an asynchronous spawn failure without crashing the server", async () => {
  const result = await runProcess({
    command: path.join(os.tmpdir(), "definitely-missing-mandelbulber-executable"),
    args: [],
    cwd: os.tmpdir(),
    env: process.env,
    timeoutMs: 1_000,
  });
  assert.equal(result.started, false);
  assert.equal(result.exitCode, null);
  assert.equal(result.timedOut, false);
});
