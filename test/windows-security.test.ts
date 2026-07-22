import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerConfig } from "../src/config.js";
import { ManagedScenePathSchema, SafeBasenameSchema, TemplateScenePathSchema } from "../src/contracts.js";
import { FilesystemPolicy, PolicyError } from "../src/fs-policy.js";
import { runProcess } from "../src/process-runner.js";

async function roots() {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-windows-security-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot);
  await mkdir(workRoot);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  return { root, templateRoot, workRoot, config };
}

test("logical schemas reject Windows host paths, ADS, traversal, and reserved names", () => {
  for (const value of [
    "C:/scene.fract", "//server/share/scene.fract", "templates/scene.fract:stream",
    "templates/../scene.fract", "templates/device\\scene.fract",
  ]) assert.equal(TemplateScenePathSchema.safeParse(value).success, false, value);
  for (const value of [
    "workspaces/C:/scene.fract", "workspaces//server/scene.fract", "workspaces/id/file.fract:stream",
  ]) assert.equal(ManagedScenePathSchema.safeParse(value).success, false, value);
  for (const value of ["CON", "con.png", "NUL", "LPT1", "COM9.preview"]) {
    assert.equal(SafeBasenameSchema.safeParse(value).success, false, value);
  }
});

test("configured junction roots and internal output junctions fail closed", { skip: process.platform !== "win32" }, async (context) => {
  const fixture = await roots();
  try {
    const linkedTemplate = path.join(fixture.root, "templates-junction");
    try { await symlink(fixture.templateRoot, linkedTemplate, "junction"); }
    catch (error) { context.skip(`Junction creation is unavailable: ${String(error)}`); return; }
    await assert.rejects(
      FilesystemPolicy.create({ ...fixture.config, templateRoot: linkedTemplate }),
      (error: unknown) => error instanceof PolicyError && error.code === "PATH_LINK_REJECTED",
    );

    const policy = await FilesystemPolicy.create(fixture.config);
    const workspace = await policy.createWorkspace("scene");
    const workspaceId = workspace.logicalScenePath.split("/")[1] as string;
    const output = policy.managedPath(`workspaces/${workspaceId}/output`);
    const outside = path.join(fixture.root, "outside-output");
    await mkdir(outside);
    await rm(output, { recursive: true });
    await symlink(outside, output, "junction");
    await assert.rejects(
      policy.listWorkspaceOutput(workspaceId),
      (error: unknown) => error instanceof PolicyError && error.code === "PATH_LINK_REJECTED",
    );
  } finally { await rm(fixture.root, { recursive: true, force: true }); }
});

test("hard-linked managed artifacts are rejected before resource admission", async () => {
  const fixture = await roots();
  try {
    const policy = await FilesystemPolicy.create(fixture.config);
    const workspace = await policy.createWorkspace("scene");
    const workspaceId = workspace.logicalScenePath.split("/")[1] as string;
    const outside = path.join(fixture.root, "outside.png");
    await writeFile(outside, Buffer.from("not-a-png"));
    const artifact = policy.managedPath(`workspaces/${workspaceId}/output/linked.png`);
    await link(outside, artifact);
    await assert.rejects(
      policy.readManaged(`workspaces/${workspaceId}/output/linked.png`),
      (error: unknown) => error instanceof PolicyError && error.code === "PATH_LINK_REJECTED",
    );
  } finally { await rm(fixture.root, { recursive: true, force: true }); }
});

test("native production self-check rejects a reparse-point work root", { skip: process.platform !== "win32" }, async (context) => {
  const fixture = await roots();
  try {
    const junction = path.join(fixture.root, "work-junction");
    try { await symlink(fixture.workRoot, junction, "junction"); }
    catch (error) { context.skip(`Junction creation is unavailable: ${String(error)}`); return; }
    const supervisor = path.resolve("native/win32-x64/mandelbulber-supervisor.exe");
    assert.ok((await readFile(supervisor)).length > 0);
    const result = await runProcess({
      command: supervisor, args: ["--self-check", junction], cwd: process.cwd(), env: process.env, timeoutMs: 5_000,
    });
    assert.equal(result.exitCode, 78);
    assert.match(result.stdout, /reparse=1/);
  } finally { await rm(fixture.root, { recursive: true, force: true }); }
});