import { spawn, type ChildProcess } from "node:child_process";
import path from "node:path";
import { POLICY } from "./contracts.js";

export interface ProcessResult {
  readonly started: boolean;
  readonly exitCode: number | null;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly stdout: string;
  readonly stderr: string;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export interface ProcessRequest {
  readonly command: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: NodeJS.ProcessEnv;
  readonly timeoutMs: number;
  readonly signal?: AbortSignal;
  readonly onSpawn?: (pid: number) => void;
  readonly supervisor?: {
    readonly command: string;
    readonly memoryBytes: number;
    readonly activeProcessLimit: number;
  };
}

interface Capture { readonly chunks: Buffer[]; bytes: number; truncated: boolean }
interface CloseResult { readonly exitCode: number | null; readonly spawnError: boolean }

function captureChunk(capture: Capture, chunk: Buffer): void {
  const remaining = POLICY.maxCaptureBytes - capture.bytes;
  if (remaining <= 0) { capture.truncated = true; return; }
  const accepted = chunk.subarray(0, remaining);
  capture.chunks.push(accepted);
  capture.bytes += accepted.length;
  if (accepted.length !== chunk.length) capture.truncated = true;
}

function captureText(capture: Capture): string {
  return Buffer.concat(capture.chunks, capture.bytes).toString("utf8");
}

function waitForClose(child: ChildProcess, hardLimitMs: number): Promise<CloseResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: CloseResult): void => {
      if (settled) return;
      settled = true;
      clearTimeout(watchdog);
      resolve(result);
    };
    const watchdog = setTimeout(() => finish({ exitCode: null, spawnError: false }), hardLimitMs);
    child.once("error", () => finish({ exitCode: null, spawnError: true }));
    child.once("close", (code) => finish({ exitCode: code, spawnError: false }));
  });
}

async function terminateProcessId(pid: number): Promise<void> {
  if (!Number.isSafeInteger(pid) || pid <= 0) return;
  if (process.platform === "win32") {
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows";
    const taskkill = path.join(systemRoot, "System32", "taskkill.exe");
    await new Promise<void>((resolve) => {
      let settled = false;
      const finish = (): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve();
      };
      const killer = spawn(taskkill, ["/PID", String(pid), "/T", "/F"], {
        shell: false, windowsHide: true, stdio: "ignore",
      });
      const timer = setTimeout(() => { killer.kill("SIGKILL"); finish(); }, 5_000);
      killer.once("error", finish);
      killer.once("close", finish);
    });
    return;
  }
  try { process.kill(-pid, "SIGTERM"); } catch { try { process.kill(pid, "SIGTERM"); } catch {} }
  await new Promise((resolve) => setTimeout(resolve, 250));
  try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} }
}

async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (child.pid === undefined) return;
  await terminateProcessId(child.pid);
  if (child.exitCode === null) child.kill("SIGKILL");
}

export async function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  const startedAt = Date.now();
  const stdout: Capture = { chunks: [], bytes: 0, truncated: false };
  const stderr: Capture = { chunks: [], bytes: 0, truncated: false };
  let child: ChildProcess;
  try {
    const command = request.supervisor?.command ?? request.command;
    const args = request.supervisor === undefined ? [...request.args] : [
      "--protocol", "1",
      "--parent-pid", String(process.pid),
      "--memory-bytes", String(request.supervisor.memoryBytes),
      "--active-process-limit", String(request.supervisor.activeProcessLimit),
      "--", request.command, ...request.args,
    ];
    child = spawn(command, args, {
      cwd: request.cwd,
      env: request.env,
      shell: false,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return {
      started: false, exitCode: null, durationMs: Date.now() - startedAt, timedOut: false,
      stdout: "", stderr: "", stdoutTruncated: false, stderrTruncated: false,
    };
  }
  if (child.pid !== undefined) request.onSpawn?.(child.pid);
  child.stdout?.on("data", (chunk: Buffer) => captureChunk(stdout, chunk));
  child.stderr?.on("data", (chunk: Buffer) => captureChunk(stderr, chunk));
  let timedOut = false;
  let cancelled = false;
  const termination = (): void => { cancelled = true; void terminateProcessTree(child); };
  request.signal?.addEventListener("abort", termination, { once: true });
  if (request.signal?.aborted) termination();
  const timer = setTimeout(() => { timedOut = true; void terminateProcessTree(child); }, request.timeoutMs);
  const closed = await waitForClose(child, request.timeoutMs + 10_000);
  clearTimeout(timer);
  request.signal?.removeEventListener("abort", termination);
  return {
    started: !closed.spawnError,
    exitCode: closed.exitCode,
    durationMs: Date.now() - startedAt,
    timedOut: timedOut || cancelled,
    stdout: captureText(stdout),
    stderr: captureText(stderr),
    stdoutTruncated: stdout.truncated,
    stderrTruncated: stderr.truncated,
  };
}
