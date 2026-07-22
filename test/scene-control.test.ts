import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ADAPTER_ID } from "../src/adapters.js";
import type { ServerConfig } from "../src/config.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { SceneControlStore } from "../src/scene-control.js";
import { SceneStore } from "../src/scene-store.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2,0;\nimage_width 800;\nimage_height 600;\nDE_factor 1;\nambient_occlusion_quality 4;\nambient_occlusion_enabled false;\nraytraced_reflections false;\nreflections_max 5;\n[fractal_1]\npower 8;\n";

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-scene-control-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot); await mkdir(workRoot);
  await writeFile(path.join(templateRoot, "locale.fract"), template);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  const policy = await FilesystemPolicy.create(config);
  const scenes = new SceneStore(policy);
  return { root, policy, scenes, control: new SceneControlStore(scenes) };
}

test("scene_get returns typed values while preserving locale-formatted raw records", async () => {
  const { root, scenes, control } = await fixture();
  try {
    const clone = await scenes.clone("templates/locale.fract", "typed");
    const result = await control.get({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      names: ["detail_level", "image_width"],
    });
    assert.deepEqual(result.records.map((record) => [record.name, record.value, record.rawValue]), [
      ["detail_level", 2, "2,0"],
      ["image_width", 800, "800"],
    ]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("scene_patch enforces hash and revision preconditions and preserves unrelated bytes", async () => {
  const { root, policy, scenes, control } = await fixture();
  try {
    const clone = await scenes.clone("templates/locale.fract", "typed");
    const patched = await control.patch({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      edits: [{ name: "detail_level", value: 1.5 }],
    });
    assert.equal(patched.previousRevision, 0);
    assert.equal(patched.revision, 1);
    assert.equal(
      await readFile(policy.managedPath(clone.scene.logicalPath), "utf8"),
      template.replace("detail_level 2,0;", "detail_level 1,5;"),
    );
    await assert.rejects(control.patch({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: patched.scene.sha256,
      expectedRevision: 0,
      edits: [{ name: "detail_level", value: 1 }],
    }), /WORKSPACE_STALE_REVISION/);
    await assert.rejects(control.patch({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 1,
      edits: [{ name: "detail_level", value: 1 }],
    }), /PATCH_STALE_HASH/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("scene_patch retains the image-dimension pairing and preview-pixel policy", async () => {
  const { root, scenes, control } = await fixture();
  try {
    const clone = await scenes.clone("templates/locale.fract", "typed");
    await assert.rejects(control.patch({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      edits: [{ name: "image_width", value: 64 }],
    }));
    const paired = await control.patch({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      edits: [{ name: "image_width", value: 512 }, { name: "image_height", value: 512 }],
    });
    assert.equal(paired.revision, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("scene_patch applies reviewed typed render-quality controls", async () => {
  const { root, policy, scenes, control } = await fixture();
  try {
    const clone = await scenes.clone("templates/locale.fract", "quality");
    const patched = await control.patch({
      adapterId: ADAPTER_ID, scenePath: clone.scene.logicalPath, expectedSha256: clone.scene.sha256, expectedRevision: 0,
      edits: [
        { name: "DE_factor", value: 0.5 }, { name: "ambient_occlusion_quality", value: 6 },
        { name: "ambient_occlusion_enabled", value: true }, { name: "raytraced_reflections", value: true },
        { name: "reflections_max", value: 3 },
      ],
    });
    const text = await readFile(policy.managedPath(clone.scene.logicalPath), "utf8");
    assert.match(text, /DE_factor 0\.5;/); assert.match(text, /ambient_occlusion_enabled true;/);
    assert.match(text, /raytraced_reflections true;/); assert.match(text, /reflections_max 3;/);
    assert.equal(patched.edits.length, 5); assert.equal(patched.revision, 1);
    await assert.rejects(control.patch({
      adapterId: ADAPTER_ID, scenePath: clone.scene.logicalPath, expectedSha256: patched.scene.sha256, expectedRevision: 1,
      edits: [{ name: "reflections_max", value: 11 }],
    }), /PATCH_INVALID_VALUE/);
  } finally { await rm(root, { recursive: true, force: true }); }
});