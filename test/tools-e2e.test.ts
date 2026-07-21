import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CONFIG_ENV } from "../src/config.js";
import { TOOL_NAMES } from "../src/contracts.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ndetail_level 2;\nimage_width 800;\nimage_height 600;\n[fractal_1]\npower 8;\n";

function stringEnvironment(): Record<string, string> {
  return Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
}

test("MCP workflow inspects, clones, patches, and validates a trusted scene", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-tools-e2e-"));
  const templateRoot = path.join(root, "templates"); const workRoot = path.join(root, "work");
  await mkdir(templateRoot); await mkdir(workRoot); await writeFile(path.join(templateRoot, "power2.fract"), template);
  const serverPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath, args: [serverPath], cwd: process.cwd(), stderr: "pipe",
    env: { ...stringEnvironment(), [CONFIG_ENV.templateRoot]: templateRoot, [CONFIG_ENV.workRoot]: workRoot },
  });
  const client = new Client({ name: "mandelbulber-tools-e2e", version: "0.1.0" });
  try {
    await client.connect(transport);
    const listed = await client.listTools();
    assert.deepEqual(listed.tools.map((tool) => tool.name).sort(), [...TOOL_NAMES].sort());

    const inspect = await client.callTool({ name: "fract_inspect", arguments: { scenePath: "templates/power2.fract" } });
    assert.equal(inspect.isError, false);
    const inspected = inspect.structuredContent as { scene: { sha256: string }; inspection: { header: { fileVersion: number } } };
    assert.equal(inspected.inspection.header.fileVersion, 2.34);

    const clone = await client.callTool({ name: "fract_clone", arguments: { templatePath: "templates/power2.fract", destinationName: "preview" } });
    assert.equal(clone.isError, false);
    const cloned = clone.structuredContent as { scene: { path: string; sha256: string }; clone: { bytesIdentical: boolean } };
    assert.equal(cloned.clone.bytesIdentical, true);

    const patch = await client.callTool({
      name: "fract_patch_safe",
      arguments: { scenePath: cloned.scene.path, expectedSha256: cloned.scene.sha256, edits: [{ section: "main_parameters", name: "detail_level", value: 1 }] },
    });
    assert.equal(patch.isError, false);
    const patched = patch.structuredContent as { scene: { path: string; sha256: string }; patch: { unrelatedBytesPreserved: boolean } };
    assert.equal(patched.patch.unrelatedBytesPreserved, true);

    const validate = await client.callTool({ name: "fract_validate", arguments: { scenePath: patched.scene.path, expectedSha256: patched.scene.sha256 } });
    assert.equal(validate.isError, false);
    const validated = validate.structuredContent as { validation: { validForMvpPreview: boolean } };
    assert.equal(validated.validation.validForMvpPreview, true);

    const disabledJob = await client.callTool({
      name: "render_submit",
      arguments: {
        adapterId: "mandelbulber-2.34-windows",
        scenePath: patched.scene.path,
        expectedSha256: patched.scene.sha256,
        expectedRevision: 1,
        width: 64,
        height: 48,
        outputName: "queued-preview",
      },
    });
    assert.equal(disabledJob.isError, true);
    const disabled = disabledJob.structuredContent as { diagnostics: Array<{ code: string }> };
    assert.equal(disabled.diagnostics[0]?.code, "POLICY_UNSUPPORTED_CAPABILITY");
    const stale = await client.callTool({ name: "fract_validate", arguments: { scenePath: patched.scene.path, expectedSha256: cloned.scene.sha256 } });
    assert.equal(stale.isError, true);
  } finally { await client.close(); await rm(root, { recursive: true, force: true }); }
});
