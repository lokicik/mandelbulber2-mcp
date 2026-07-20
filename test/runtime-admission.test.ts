import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerConfig } from "../src/config.js";
import { ToolService } from "../src/tool-service.js";

test("probe reports an executable hash mismatch as an identity failure", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-admission-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  const executableRoot = path.join(root, "bin");
  const executable = path.join(executableRoot, "mandelbulber2.exe");
  await mkdir(templateRoot); await mkdir(workRoot); await mkdir(executableRoot);
  await writeFile(executable, "not the configured executable");
  const config: ServerConfig = {
    templateRoot, workRoot, executableRoot, executable, executableSha256: "a".repeat(64),
  };
  try {
    const result = await (await ToolService.create(config)).probe();
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0]?.code, "EXECUTABLE_IDENTITY_CHANGED");
  } finally { await rm(root, { recursive: true, force: true }); }
});
