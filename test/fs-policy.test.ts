import assert from "node:assert/strict";
import { link, mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerConfig } from "../src/config.js";
import { POLICY } from "../src/contracts.js";
import { FilesystemPolicy, PolicyError } from "../src/fs-policy.js";
import { createManifest, readManifest, writeNewManifest } from "../src/manifest.js";

async function fixture(): Promise<{ root: string; policy: FilesystemPolicy }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-fs-policy-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot);
  await mkdir(workRoot);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  return { root, policy: await FilesystemPolicy.create(config) };
}

test("admits regular template files and reports a stable hash", async () => {
  const { root, policy } = await fixture();
  try {
    await writeFile(path.join(policy.templateRoot, "scene.fract"), "scene bytes");
    const admitted = await policy.readTemplate("templates/scene.fract");
    assert.equal(admitted.bytes.toString(), "scene bytes");
    assert.match(admitted.sha256, /^[a-f0-9]{64}$/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects workspace reservations that exceed the global quota", async () => {
  const { root, policy } = await fixture();
  try {
    await assert.rejects(policy.assertWorkspaceQuota(POLICY.maxWorkRootBytes + 1), (error: unknown) =>
      error instanceof PolicyError && error.code === "POLICY_QUOTA_EXCEEDED");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects traversal and links", async (context) => {
  const { root, policy } = await fixture();
  try {
    assert.throws(() => policy.templatePath("templates/../outside.fract"), PolicyError);
    await writeFile(path.join(root, "outside.fract"), "outside");
    try { await symlink(path.join(root, "outside.fract"), path.join(policy.templateRoot, "linked.fract"), "file"); }
    catch (error) { context.skip(`Symbolic links are unavailable: ${String(error)}`); return; }
    await assert.rejects(policy.readTemplate("templates/linked.fract"), (error: unknown) =>
      error instanceof PolicyError && error.code === "PATH_LINK_REJECTED");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("rejects template files with external hard links", async () => {
  const { root, policy } = await fixture();
  try {
    const outside = path.join(root, "outside-hardlink.fract");
    await writeFile(outside, "scene bytes");
    await link(outside, path.join(policy.templateRoot, "hardlinked.fract"));
    await assert.rejects(policy.readTemplate("templates/hardlinked.fract"), (error: unknown) =>
      error instanceof PolicyError && error.code === "PATH_LINK_REJECTED");
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("creates a workspace and round-trips its strict manifest", async () => {
  const { root, policy } = await fixture();
  try {
    await writeFile(path.join(policy.templateRoot, "scene.fract"), "scene bytes");
    const template = await policy.readTemplate("templates/scene.fract");
    const workspace = await policy.createWorkspace("copy");
    await policy.writeNewManaged(workspace.logicalScenePath, template.bytes);
    const manifest = createManifest({
      workspaceId: workspace.workspaceId, templatePath: template.logicalPath,
      templateSha256: template.sha256, templateIdentity: template.identity, scenePath: workspace.logicalScenePath,
    });
    await writeNewManifest(policy, manifest);
    assert.deepEqual(await readManifest(policy, workspace.workspaceId), manifest);
  } finally { await rm(root, { recursive: true, force: true }); }
});
