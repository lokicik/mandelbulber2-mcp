import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CONFIG_ENV, loadConfigFromEnvironment } from "../src/config.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { FoundationStore } from "../src/foundation-store.js";
import { SceneStore } from "../src/scene-store.js";

const enabled = process.env.MANDELBULBER_RUN_REAL_TEST === "1";

function stringEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

test("stdio disconnect cancels the real render and persists terminal cleanup", { skip: !enabled }, async () => {
  const config = { ...loadConfigFromEnvironment(), capabilityProfile: "production" as const };
  const serverPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [serverPath],
    cwd: process.cwd(),
    env: {
      ...stringEnvironment(),
      [CONFIG_ENV.capabilityProfile]: "production",
    },
    stderr: "pipe",
  });
  const client = new Client({ name: "mandelbulber-real-disconnect", version: "0.4.0" });
  let connected = false;
  try {
    await client.connect(transport);
    connected = true;
    const clone = await client.callTool({
      name: "fract_clone",
      arguments: {
        templatePath: "templates/mandelbulb_power_2.fract",
        destinationName: `disconnect-${Date.now()}`,
      },
    });
    assert.equal(clone.isError, false);
    const cloned = clone.structuredContent as { scene: { path: string; sha256: string } };
    const patchedCall = await client.callTool({
      name: "scene_patch",
      arguments: {
        adapterId: "mandelbulber-2.34-windows",
        scenePath: cloned.scene.path,
        expectedSha256: cloned.scene.sha256,
        expectedRevision: 0,
        edits: [{ name: "detail_level", value: 0.01 }],
      },
    });
    assert.equal(patchedCall.isError, false);
    const patched = patchedCall.structuredContent as { scene: { path: string; sha256: string } };
    const outputName = `disconnect-${Date.now()}`;
    const submittedCall = await client.callTool({
      name: "render_submit",
      arguments: {
        adapterId: "mandelbulber-2.34-windows",
        scenePath: patched.scene.path,
        expectedSha256: patched.scene.sha256,
        expectedRevision: 1,
        width: 512,
        height: 512,
        outputName,
      },
    });
    assert.equal(submittedCall.isError, false);
    const submitted = submittedCall.structuredContent as { job: { jobId: string } };
    const recordPath = path.join(config.workRoot, "jobs", `${submitted.job.jobId}.json`);
    let renderPid: number | null = null;
    for (let attempt = 0; attempt < 300 && renderPid === null; attempt += 1) {
      const record = JSON.parse(await readFile(recordPath, "utf8")) as { state: string; runningPid: number | null };
      renderPid = record.runningPid;
      if (record.state !== "queued" && record.state !== "running") break;
      if (renderPid === null) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(renderPid, "The real Mandelbulber process must start before disconnect.");

    await client.close();
    connected = false;

    let terminal: { state: string; runningPid: number | null } | undefined;
    for (let attempt = 0; attempt < 200; attempt += 1) {
      terminal = JSON.parse(await readFile(recordPath, "utf8")) as { state: string; runningPid: number | null };
      if (terminal.state === "cancelled") break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    assert.equal(terminal?.state, "cancelled");
    assert.equal(terminal?.runningPid, null);
    let alive = true;
    try { process.kill(renderPid, 0); } catch { alive = false; }
    assert.equal(alive, false);

    const workspaceId = patched.scene.path.split("/")[1] as string;
    const policy = await FilesystemPolicy.create(config);
    const foundation = new FoundationStore(policy, new SceneStore(policy));
    assert.equal((await foundation.status(workspaceId)).artifactCount, 0);
    assert.equal((await policy.listWorkspaceOutput(workspaceId)).some((name) => name.startsWith(outputName)), false);
  } finally {
    if (connected) await client.close();
  }
});
