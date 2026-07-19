import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { CONFIG_ENV } from "../src/config.js";

function environmentWithoutMandelbulberConfig(): Record<string, string> {
  const environment = Object.fromEntries(
    Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined),
  );
  for (const name of Object.values(CONFIG_ENV)) delete environment[name];
  return environment;
}

test("invalid startup configuration exits without stdout protocol contamination", async () => {
  const serverPath = fileURLToPath(new URL("../src/index.js", import.meta.url));
  const child = spawn(process.execPath, [serverPath], {
    cwd: process.cwd(),
    env: environmentWithoutMandelbulberConfig(),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  let stdout = "";
  let stderr = "";
  child.stdout.setEncoding("utf8").on("data", (chunk: string) => {
    stdout += chunk;
  });
  child.stderr.setEncoding("utf8").on("data", (chunk: string) => {
    stderr += chunk;
  });

  const timeout = setTimeout(() => child.kill(), 5_000);
  const [exitCode, signal] = (await once(child, "exit")) as [number | null, NodeJS.Signals | null];
  clearTimeout(timeout);

  assert.equal(signal, null);
  assert.equal(exitCode, 1);
  assert.equal(stdout, "");
  assert.match(stderr, /^CONFIG_MISSING: Required environment variable MANDELBULBER_TEMPLATE_ROOT is missing\.\r?\n$/);
  assert.equal(stderr.includes(process.cwd()), false);
});
