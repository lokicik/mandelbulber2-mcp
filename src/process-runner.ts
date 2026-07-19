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
}

interface Capture { readonly chunks: Buffer[]; bytes: number; truncated: boolean }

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

async function waitForClose(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    child.once("close", (code) => resolve(code));
  });
}

async function terminateProcessTree(child: ChildProcess): Promise<void> {
  if (child.pid === undefined) return;
  if (process.platform === "win32") {
    const systemRoot = process.env.SystemRoot ?? process.env.WINDIR ?? "C:\\Windows";
    const taskkill = path.join(systemRoot, "System32", "taskkill.exe");
    await new Promise<void>((resolve) => {
      const killer = spawn(taskkill, ["/PID", String(child.pid), "/T", "/F"], {
        shell: false, windowsHide: true, stdio: "ignore",
      });
      killer.once("error", () => { child.kill("SIGKILL"); resolve(); });
      killer.once("close", () => resolve());
    });
    return;
  }
  try { process.kill(-child.pid, "SIGTERM"); } catch { child.kill("SIGTERM"); }
  await new Promise((resolve) => setTimeout(resolve, 250));
  try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); }
}

export async function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  const startedAt = Date.now();
  const stdout: Capture = { chunks: [], bytes: 0, truncated: false };
  const stderr: Capture = { chunks: [], bytes: 0, truncated: false };
  let child: ChildProcess;
  try {
    child = spawn(request.command, [...request.args], {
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
  child.stdout?.on("data", (chunk: Buffer) => captureChunk(stdout, chunk));
  child.stderr?.on("data", (chunk: Buffer) => captureChunk(stderr, chunk));
  let timedOut = false;
  let cancelled = false;
  const termination = (): void => { cancelled = true; void terminateProcessTree(child); };
  request.signal?.addEventListener("abort", termination, { once: true });
  const timer = setTimeout(() => { timedOut = true; void terminateProcessTree(child); }, request.timeoutMs);
  let exitCode: number | null;
  try {
    exitCode = await waitForClose(child);
  } catch {
    exitCode = null;
  } finally {
    clearTimeout(timer);
    request.signal?.removeEventListener("abort", termination);
  }
  return {
    started: true,
    exitCode,
    durationMs: Date.now() - startedAt,
    timedOut: timedOut || cancelled,
    stdout: captureText(stdout),
    stderr: captureText(stderr),
    stdoutTruncated: stdout.truncated,
    stderrTruncated: stderr.truncated,
  };
}
