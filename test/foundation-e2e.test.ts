import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ServerConfig } from "../src/config.js";
import { CONFIG_ENV } from "../src/config.js";
import { FoundationStore } from "../src/foundation-store.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { SceneStore } from "../src/scene-store.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2;\nimage_width 800;\nimage_height 600;\n[fractal_1]\npower 8;\n";

function minimalPng(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes, 0);
  bytes.writeUInt32BE(13, 8); Buffer.from("IHDR").copy(bytes, 12);
  bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20);
  return bytes;
}

function stringEnvironment(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

test("0.2 tools and resources expose only bounded logical workspace data", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-foundation-e2e-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot); await mkdir(workRoot);
  await writeFile(path.join(templateRoot, "power2.fract"), template);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  const policy = await FilesystemPolicy.create(config);
  const scenes = new SceneStore(policy);
  const store = new FoundationStore(policy, scenes);
  const clone = await scenes.clone("templates/power2.fract", "preview");
  const pngPath = `workspaces/${clone.workspaceId}/output/fixture.png`;
  await policy.writeNewManaged(pngPath, minimalPng(64, 48));
  const png = await policy.readManaged(pngPath);
  const artifact = await store.recordArtifact({
    kind: "image", logicalPath: pngPath, sha256: png.sha256, sizeBytes: png.bytes.length,
    mediaType: "image/png", sceneSha256: clone.scene.sha256, width: 64, height: 48,
  });

  const serverPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: process.cwd(),
    env: {
      ...stringEnvironment(),
      [CONFIG_ENV.templateRoot]: templateRoot,
      [CONFIG_ENV.workRoot]: workRoot,
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "mandelbulber-foundation-e2e", version: "0.2.0" });
  try {
    await client.connect(transport);
    const templates = await client.callTool({ name: "template_list", arguments: { limit: 10 } });
    assert.equal(templates.isError, false);
    assert.equal((templates.structuredContent as { templates: unknown[] }).templates.length, 1);

    const schema = await client.callTool({ name: "scene_schema", arguments: { category: "render-quality" } });
    assert.equal(schema.isError, false);
    assert.equal((schema.structuredContent as { schema: { descriptors: unknown[] } }).schema.descriptors.length, 6);

    const typed = await client.callTool({
      name: "scene_get",
      arguments: {
        scenePath: clone.scene.logicalPath, expectedSha256: clone.scene.sha256, expectedRevision: 0,
        names: ["detail_level", "image_width"],
      },
    });
    assert.equal(typed.isError, false);
    assert.equal((typed.structuredContent as { values: { records: unknown[] } }).values.records.length, 2);

    const protocolClone = await client.callTool({
      name: "fract_clone",
      arguments: { templatePath: "templates/power2.fract", destinationName: "protocol-patch" },
    });
    const protocolScene = (protocolClone.structuredContent as { scene: { path: string; sha256: string } }).scene;
    const protocolPatch = await client.callTool({
      name: "scene_patch",
      arguments: {
        scenePath: protocolScene.path, expectedSha256: protocolScene.sha256, expectedRevision: 0,
        edits: [{ name: "detail_level", value: 1 }],
      },
    });
    assert.equal(protocolPatch.isError, false);
    assert.equal((protocolPatch.structuredContent as { patch: { revision: number } }).patch.revision, 1);

    const status = await client.callTool({ name: "workspace_status", arguments: { workspaceId: clone.workspaceId } });
    assert.equal(status.isError, false);
    const workspace = (status.structuredContent as { workspace: { artifactCount: number; artifacts: Array<{ artifactId: string }> } }).workspace;
    assert.equal(workspace.artifactCount, 1);
    assert.equal(workspace.artifacts[0]?.artifactId, artifact.artifactId);

    const listedResources = await client.listResources();
    assert.equal(listedResources.resources.length, 4);
    assert.ok(listedResources.resources.every((resource) => !resource.uri.includes(root)));
    const schemaResource = await client.readResource({ uri: "mandelbulber://schema/mandelbulber-2.34-windows/all" });
    const schemaContent = schemaResource.contents[0];
    assert.ok(schemaContent !== undefined && "text" in schemaContent);
    assert.ok(!schemaContent.text.includes(root));

    const artifactResource = await client.readResource({
      uri: `mandelbulber://workspace/${clone.workspaceId}/artifact/${artifact.artifactId}`,
    });
    assert.equal(artifactResource.contents[0]?.mimeType, "image/png");
    const artifactContent = artifactResource.contents[0];
    assert.ok(artifactContent !== undefined && "blob" in artifactContent);
    assert.equal(Buffer.from(artifactContent.blob, "base64").length, 33);
    await assert.rejects(client.readResource({
      uri: `mandelbulber://workspace/${clone.workspaceId}/artifact/00000000-0000-4000-8000-000000000000`,
    }));

    const archive = await client.callTool({
      name: "workspace_archive",
      arguments: { workspaceId: clone.workspaceId, expectedSha256: clone.scene.sha256, expectedRevision: 0 },
    });
    assert.equal(archive.isError, false);
    const firstDeletionToken = (archive.structuredContent as { archive: { deletionToken: string } }).archive.deletionToken;
    const rearchive = await client.callTool({
      name: "workspace_archive",
      arguments: { workspaceId: clone.workspaceId, expectedSha256: clone.scene.sha256, expectedRevision: 0 },
    });
    assert.equal(rearchive.isError, false);
    const deletionToken = (rearchive.structuredContent as { archive: { deletionToken: string } }).archive.deletionToken;
    assert.notEqual(deletionToken, firstDeletionToken);
    const invalidDelete = await client.callTool({
      name: "workspace_delete", arguments: { workspaceId: clone.workspaceId, deletionToken: firstDeletionToken },
    });
    assert.equal(invalidDelete.isError, true);
    const deletion = await client.callTool({
      name: "workspace_delete", arguments: { workspaceId: clone.workspaceId, deletionToken },
    });
    assert.equal(deletion.isError, false);
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});
