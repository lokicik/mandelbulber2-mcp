import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import type { ServerConfig } from "../src/config.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { SceneStore } from "../src/scene-store.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2;\nimage_width 800;\nimage_height 600;\n[fractal_1]\npower 8;\n";

async function fixture(): Promise<{ root: string; store: SceneStore }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-scene-store-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot); await mkdir(workRoot);
  await writeFile(path.join(templateRoot, "power2.fract"), template);
  const config: ServerConfig = { templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined };
  return { root, store: new SceneStore(await FilesystemPolicy.create(config)) };
}

test("clones byte-for-byte, patches one record, and validates provenance", async () => {
  const { root, store } = await fixture();
  try {
    const clone = await store.clone("templates/power2.fract", "preview");
    assert.equal(clone.scene.bytes.toString(), template);
    const patched = await store.patch({
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    });
    assert.equal(patched.scene.bytes.toString(), template.replace("detail_level 2;", "detail_level 1;"));
    assert.equal(patched.revision, 1);
    const validation = await store.validate(patched.scene.logicalPath, patched.scene.sha256);
    assert.equal(validation.checks.every((check) => check.passed), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("fails closed for stale hashes and out-of-band scene changes", async () => {
  const { root, store } = await fixture();
  try {
    const clone = await store.clone("templates/power2.fract", "preview");
    await assert.rejects(store.validate(clone.scene.logicalPath, "a".repeat(64)), /PATCH_STALE_HASH/);
    const absolute = store.policy.managedPath(clone.scene.logicalPath);
    const bytes = await readFile(absolute, "utf8");
    await writeFile(absolute, bytes.replace("detail_level 2;", "detail_level 1;"));
    const changed = await store.policy.readManaged(clone.scene.logicalPath);
    await assert.rejects(store.validate(clone.scene.logicalPath, changed.sha256), /VALIDATION_UNAPPROVED_DELTA/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
