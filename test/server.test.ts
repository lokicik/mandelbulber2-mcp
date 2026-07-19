import assert from "node:assert/strict";
import { mkdtemp, mkdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { CONFIG_ENV } from "../src/config.js";
import { SERVER_NAME, SERVER_VERSION } from "../src/server.js";

function stringEnvironment(): Record<string, string> {
  return Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
}

test("stdio server initializes without advertising tools", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-mcp-server-test-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot);
  await mkdir(workRoot);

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
  const client = new Client({ name: "mandelbulber2-mcp-test", version: "0.0.0" });

  try {
    await client.connect(transport);
    assert.deepEqual(client.getServerVersion(), { name: SERVER_NAME, version: SERVER_VERSION });
    assert.equal(client.getServerCapabilities()?.tools, undefined);
    await client.ping();
  } finally {
    await client.close();
    await rm(root, { recursive: true, force: true });
  }
});
