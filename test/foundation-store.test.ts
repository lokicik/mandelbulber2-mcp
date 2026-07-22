import assert from "node:assert/strict";
import { link, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ADAPTER_ID } from "../src/adapters.js";
import type { ServerConfig } from "../src/config.js";
import { FoundationStore } from "../src/foundation-store.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import {
  WorkspaceManifestV1Schema,
  WorkspaceManifestV2Schema,
  readManifest,
  replaceManifest,
} from "../src/manifest.js";
import { SceneStore } from "../src/scene-store.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2;\nimage_width 800;\nimage_height 600;\n[fractal_1]\npower 8;\n";

async function fixture(): Promise<{ root: string; policy: FilesystemPolicy; scenes: SceneStore; store: FoundationStore }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-foundation-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(path.join(templateRoot, "nested"), { recursive: true });
  await mkdir(workRoot);
  await writeFile(path.join(templateRoot, "power2.fract"), template);
  await writeFile(path.join(templateRoot, "nested", "second.fract"), template);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  const policy = await FilesystemPolicy.create(config);
  const scenes = new SceneStore(policy);
  return { root, policy, scenes, store: new FoundationStore(policy, scenes) };
}

test("template/schema discovery is bounded, sorted, and cursor based", async () => {
  const { root, store } = await fixture();
  try {
    const first = await store.listTemplates({ limit: 1 });
    assert.equal(first.templates.length, 1);
    assert.notEqual(first.nextCursor, null);
    assert.ok(first.templates[0]?.logicalPath.startsWith("templates/"));
    const second = await store.listTemplates({ limit: 1, cursor: first.nextCursor as string });
    assert.equal(second.templates.length, 1);
    assert.equal(second.nextCursor, null);
    assert.notEqual(first.templates[0]?.logicalPath, second.templates[0]?.logicalPath);
    await assert.rejects(store.listTemplates({ limit: 1, cursor: "bm90LWEtdjEtY3Vyc29y" }), /PATH_INVALID_LOGICAL/);

    const schema = store.schema({ adapterId: ADAPTER_ID, category: "image-dimensions", limit: 100 });
    assert.deepEqual(schema.descriptors.map((item) => item.canonicalName), ["image_height", "image_width"]);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("manifest v2 workspaces support status, diff, archive, and token-gated deletion storage", async () => {
  const { root, scenes, store } = await fixture();
  try {
    const clone = await scenes.clone("templates/power2.fract", "preview");
    assert.equal(clone.manifest.manifestVersion, 2);
    const patched = await scenes.patch({
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    });
    const workspaceId = clone.workspaceId;
    const status = await store.status(workspaceId);
    assert.equal(status.state, "active");
    assert.equal(status.revision, 1);
    const diff = await store.diff(workspaceId, patched.scene.sha256, 1);
    assert.equal(diff.edits.length, 1);
    await assert.rejects(store.diff(workspaceId, patched.scene.sha256, 0), /WORKSPACE_STALE_REVISION/);

    await store.archive(workspaceId, patched.scene.sha256, 1);
    assert.equal((await store.status(workspaceId)).state, "archived");
    await assert.rejects(scenes.patch({
      scenePath: patched.scene.logicalPath,
      expectedSha256: patched.scene.sha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 0.5 }],
    }), /WORKSPACE_ARCHIVED/);
    await store.deleteArchived(workspaceId);
    assert.deepEqual((await store.listWorkspaces({ limit: 25 })).workspaces, []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("workspace deletion rejects files with extra hard links", async () => {
  const { root, policy, scenes, store } = await fixture();
  try {
    const clone = await scenes.clone("templates/power2.fract", "preview");
    await store.archive(clone.workspaceId, clone.scene.sha256, 0);
    await link(
      policy.managedPath(clone.scene.logicalPath),
      policy.managedPath(`workspaces/${clone.workspaceId}/output/linked.fract`),
    );
    await assert.rejects(store.deleteArchived(clone.workspaceId), /PATH_LINK_REJECTED/);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("legacy manifest v1 upgrades by clone and replay without mutating the source", async () => {
  const { root, policy, scenes, store } = await fixture();
  try {
    const clone = await scenes.clone("templates/power2.fract", "legacy");
    const patched = await scenes.patch({
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    });
    const v2 = await readManifest(policy, clone.workspaceId);
    const legacy = WorkspaceManifestV1Schema.parse({
      manifestVersion: 1,
      workspaceId: v2.workspaceId,
      createdAt: v2.createdAt,
      template: v2.template,
      scene: v2.scene,
      edits: v2.edits,
    });
    await replaceManifest(policy, legacy);

    const upgraded = await store.upgrade({
      scenePath: patched.scene.logicalPath,
      expectedSha256: patched.scene.sha256,
      expectedRevision: 1,
      destinationName: "upgraded",
    });
    assert.equal(upgraded.source.manifestVersion, 1);
    assert.equal(upgraded.destination.manifestVersion, 2);
    assert.equal(upgraded.scene.sha256, patched.scene.sha256);
    assert.equal((await readManifest(policy, clone.workspaceId)).manifestVersion, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("catalog-v1 manifest v2 workspaces are readable but require clone-upgrade before mutation", async () => {
  const { root, policy, scenes, store } = await fixture();
  try {
    const clone = await scenes.clone("templates/power2.fract", "catalog1");
    const manifest = await readManifest(policy, clone.workspaceId);
    assert.equal(manifest.manifestVersion, 2);
    const catalog1 = WorkspaceManifestV2Schema.parse({ ...manifest, catalogVersion: 1 });
    await replaceManifest(policy, catalog1);
    assert.equal((await store.status(clone.workspaceId)).catalogVersion, 1);
    await assert.rejects(scenes.patch({
      scenePath: clone.scene.logicalPath, expectedSha256: clone.scene.sha256,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    }), /WORKSPACE_UPGRADE_REQUIRED/);
    const upgraded = await store.upgrade({
      scenePath: clone.scene.logicalPath, expectedSha256: clone.scene.sha256, expectedRevision: 0,
      destinationName: "catalog2",
    });
    assert.equal(upgraded.source.manifestVersion, 2);
    assert.equal(upgraded.destination.catalogVersion, 2);
    const unchanged = await readManifest(policy, clone.workspaceId);
    assert.equal(unchanged.manifestVersion, 2);
    if (unchanged.manifestVersion === 2) assert.equal(unchanged.catalogVersion, 1);
  } finally { await rm(root, { recursive: true, force: true }); }
});