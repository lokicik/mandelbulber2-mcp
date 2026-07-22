import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { runProcess } from "../src/process-runner.js";

const supervisor = path.resolve("native/win32-x64/mandelbulber-supervisor.exe");

function isAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

async function waitForPid(filename: string): Promise<number> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const value = await readFile(filename, "utf8").catch(() => "");
    if (/^[1-9][0-9]*$/.test(value)) return Number(value);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("child pid was not written");
}

test("Win32 supervisor forwards output and child exit codes", { skip: process.platform !== "win32" }, async () => {
  const result = await runProcess({
    command: process.execPath,
    args: ["-e", "process.stdout.write('supervised-ok');process.exit(7)"],
    cwd: process.cwd(), env: process.env, timeoutMs: 5_000,
    supervisor: { command: supervisor, memoryBytes: 1024 * 1024 * 1024, activeProcessLimit: 4 },
  });
  assert.equal(result.stdout, "supervised-ok");
  assert.equal(result.exitCode, 7);
  assert.equal(result.timedOut, false);
});

test("Win32 supervisor kills its job when the Node parent crashes", { skip: process.platform !== "win32" }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-supervisor-"));
  const pidFile = path.join(root, "child.pid");
  const childCode = `require('node:fs').writeFileSync(${JSON.stringify(pidFile)},String(process.pid));setInterval(()=>{},1000)`;
  const parentCode = [
    "const {spawn}=require('node:child_process')",
    `const helper=${JSON.stringify(supervisor)}`,
    `const child=${JSON.stringify(process.execPath)}`,
    `const code=${JSON.stringify(childCode)}`,
    "spawn(helper,['--protocol','1','--parent-pid',String(process.pid),'--memory-bytes','1073741824','--active-process-limit','4','--',child,'-e',code],{stdio:'ignore'})",
    "setInterval(()=>{},1000)",
  ].join(";");
  const parent = spawn(process.execPath, ["-e", parentCode], { stdio: "ignore", windowsHide: true });
  try {
    const childPid = await waitForPid(pidFile);
    assert.equal(isAlive(childPid), true);
    parent.kill("SIGKILL");
    const deadline = Date.now() + 5_000;
    while (isAlive(childPid) && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
    assert.equal(isAlive(childPid), false);
  } finally {
    if (parent.exitCode === null) parent.kill("SIGKILL");
    await rm(root, { recursive: true, force: true });
  }
});

test("Win32 supervisor self-check verifies the production host boundary", { skip: process.platform !== "win32" }, async () => {
  const result = await runProcess({
    command: supervisor,
    args: ["--self-check", process.cwd()],
    cwd: process.cwd(),
    env: process.env,
    timeoutMs: 5_000,
  });
  assert.equal(result.exitCode, 0, result.stderr);
  assert.equal(result.stdout.trim(), "SUPERVISOR_SELF_CHECK 1 elevated=0 filesystem=NTFS reparse=0");
  assert.equal(result.stderr, "");
});

test("Win32 supervisor rejects writable production roots", { skip: process.platform !== "win32" }, async () => {
  const result = await runProcess({
    command: supervisor,
    args: ["--production-check", process.cwd(), path.resolve("native/win32-x64"), path.resolve("test/fixtures/runtime")],
    cwd: process.cwd(),
    env: process.env,
    timeoutMs: 5_000,
  });
  assert.equal(result.exitCode, 78, result.stderr);
  assert.match(result.stdout, /^SUPERVISOR_PRODUCTION_CHECK 1 /);
  assert.match(result.stdout, /work_writable=1/);
  assert.match(result.stdout, /executable_writable=1/);
  assert.match(result.stdout, /template_writable=1/);
  assert.equal(result.stderr, "");
});
