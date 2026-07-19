import assert from "node:assert/strict";
import test from "node:test";
import { BaseResultSchema } from "../src/contracts.js";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const baseResult = {
  ok: true,
  operationId: workspaceId,
  mandelbulberVersion: "2.34",
  diagnostics: [],
};

test("process metadata permits only managed logical log paths", () => {
  const processMetadata = {
    started: true,
    exitCode: 0,
    durationMs: 100,
    timedOut: false,
    stdout: "",
    stderr: "",
    stdoutTruncated: false,
    stderrTruncated: false,
  };

  assert.equal(
    BaseResultSchema.safeParse({
      ...baseResult,
      process: {
        ...processMetadata,
        logPath: `workspaces/${workspaceId}/output/render.log`,
      },
    }).success,
    true,
  );
  assert.equal(
    BaseResultSchema.safeParse({
      ...baseResult,
      process: { ...processMetadata, logPath: "C:/Users/example/render.log" },
    }).success,
    false,
  );
});

test("artifact metadata permits only managed logical PNG paths", () => {
  const artifact = {
    path: `workspaces/${workspaceId}/output/preview.png`,
    sha256: "a".repeat(64),
    sizeBytes: 1024,
    mediaType: "image/png",
    width: 64,
    height: 48,
  };

  assert.equal(BaseResultSchema.safeParse({ ...baseResult, artifacts: [artifact] }).success, true);
  assert.equal(
    BaseResultSchema.safeParse({
      ...baseResult,
      artifacts: [{ ...artifact, path: "C:/Users/example/preview.png" }],
    }).success,
    false,
  );
});
