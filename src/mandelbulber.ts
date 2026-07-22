import { createHash } from "node:crypto";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import path from "node:path";
import { IMPLEMENTATION_BASELINE_COMMIT, SUPPORTED_MANDELBULBER_VERSION, type ServerConfig } from "./config.js";
import { POLICY } from "./contracts.js";
import type { FilesystemPolicy } from "./fs-policy.js";
import { verifyPng, type VerifiedPng } from "./png.js";
import { runProcess, type ProcessRequest, type ProcessResult } from "./process-runner.js";

export type ProcessExecutor = (request: ProcessRequest) => Promise<ProcessResult>;

export interface ProbeResult {
  readonly available: boolean;
  readonly configuredPathId: string | null;
  readonly versionOutput: string;
  readonly versionMatched: boolean;
  readonly executableSha256: string | null;
  readonly process: ProcessResult | undefined;
  readonly openclEvidence: "compiled" | "not-compiled" | "unknown";
  readonly admissionError: "EXECUTABLE_UNAVAILABLE" | "EXECUTABLE_IDENTITY_CHANGED" | undefined;
}

export interface RenderExecutionPolicy {
  readonly timeoutMs: number; readonly maxPngBytes: number;
  readonly memoryBytes: number; readonly activeProcessLimit: number;
}
export interface RenderResult {
  readonly process: ProcessResult;
  readonly artifactFile: Awaited<ReturnType<FilesystemPolicy["readManaged"]>> | undefined;
  readonly png: VerifiedPng | undefined;
  readonly pngLogicalPath: string;
  readonly logLogicalPath: string;
  readonly logExists: boolean;
  readonly unexpectedFiles: readonly string[];
  readonly artifactError: "ARTIFACT_INVALID_PNG" | "ARTIFACT_DIMENSION_MISMATCH" | undefined;
}

interface ExecutableAdmission { readonly path: string; readonly root: string; readonly sha256: string; readonly pathId: string }
interface SupervisorAdmission { readonly path: string; readonly sha256: string }

function compare(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved;
}

function contained(root: string, candidate: string): boolean {
  const relative = path.relative(compare(root), compare(candidate));
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

async function hashOpenFile(filename: string): Promise<string> {
  const handle = await open(filename, "r");
  try {
    const before = await handle.stat({ bigint: true });
    if (!before.isFile()) throw new Error("EXECUTABLE_UNAVAILABLE");
    const hash = createHash("sha256");
    const buffer = Buffer.allocUnsafe(1024 * 1024);
    let position = 0;
    while (true) {
      const read = await handle.read(buffer, 0, buffer.length, position);
      if (read.bytesRead === 0) break;
      hash.update(buffer.subarray(0, read.bytesRead));
      position += read.bytesRead;
    }
    const after = await handle.stat({ bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs) {
      throw new Error("EXECUTABLE_IDENTITY_CHANGED");
    }
    return hash.digest("hex");
  } finally { await handle.close(); }
}

async function admitExecutable(config: ServerConfig): Promise<ExecutableAdmission> {
  if (config.executable === undefined || config.executableRoot === undefined || config.executableSha256 === undefined) throw new Error("EXECUTABLE_UNAVAILABLE");
  const rootStats = await lstat(config.executableRoot).catch(() => undefined);
  const executableStats = await lstat(config.executable).catch(() => undefined);
  if (rootStats === undefined || !rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new Error("EXECUTABLE_UNAVAILABLE");
  if (executableStats === undefined || !executableStats.isFile() || executableStats.isSymbolicLink()) throw new Error("EXECUTABLE_UNAVAILABLE");
  const root = await realpath(config.executableRoot);
  const executable = await realpath(config.executable);
  if (!contained(root, executable) || compare(root) === compare(executable)) throw new Error("EXECUTABLE_UNAVAILABLE");
  let current = root;
  for (const segment of path.relative(root, executable).split(path.sep)) {
    current = path.join(current, segment);
    if ((await lstat(current)).isSymbolicLink()) throw new Error("EXECUTABLE_UNAVAILABLE");
  }
  const sha256 = await hashOpenFile(executable);
  if (config.executableSha256 !== undefined && sha256 !== config.executableSha256) throw new Error("EXECUTABLE_IDENTITY_CHANGED");
  return { path: executable, root, sha256, pathId: createHash("sha256").update(compare(executable)).digest("hex").slice(0, 16) };
}

async function admitSupervisor(config: ServerConfig): Promise<SupervisorAdmission | undefined> {
  if (config.supervisor === undefined && config.supervisorSha256 === undefined) return undefined;
  if (config.supervisor === undefined || config.supervisorSha256 === undefined || process.platform !== "win32") {
    throw new Error("SUPERVISOR_UNAVAILABLE");
  }
  const stats = await lstat(config.supervisor).catch(() => undefined);
  if (stats === undefined || !stats.isFile() || stats.isSymbolicLink()) throw new Error("SUPERVISOR_UNAVAILABLE");
  const resolved = await realpath(config.supervisor);
  const sha256 = await hashOpenFile(resolved);
  if (sha256 !== config.supervisorSha256) throw new Error("SUPERVISOR_IDENTITY_CHANGED");
  return { path: resolved, sha256 };
}

async function verifyProductionHost(
  config: ServerConfig,
  supervisor: SupervisorAdmission,
  execute: ProcessExecutor,
): Promise<void> {
  if (config.executableRoot === undefined) throw new Error("SUPERVISOR_HOST_UNSAFE");
  const result = await execute({
    command: supervisor.path,
    args: ["--production-check", config.workRoot, config.executableRoot, config.templateRoot],
    cwd: path.dirname(supervisor.path),
    env: isolatedEnvironment(config.workRoot),
    timeoutMs: 5_000,
  });
  const expected = "SUPERVISOR_PRODUCTION_CHECK 1 elevated=0 filesystem=NTFS work_reparse=0 executable_reparse=0 template_reparse=0 work_writable=1 executable_writable=0 template_writable=0";
  if (!result.started || result.timedOut || result.exitCode !== 0 || result.stdout.trim() !== expected || result.stderr.length !== 0 || result.stdoutTruncated || result.stderrTruncated) {
    throw new Error("SUPERVISOR_HOST_UNSAFE");
  }
}
async function prepareProfile(profilePath: string): Promise<void> {
  await mkdir(path.join(profilePath, "AppData", "Roaming"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(profilePath, "AppData", "Local"), { recursive: true, mode: 0o700 });
  await mkdir(path.join(profilePath, "Temp"), { recursive: true, mode: 0o700 });
}

function isolatedEnvironment(profilePath: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]) {
    if (process.env[key] !== undefined) environment[key] = process.env[key];
  }
  environment.HOME = profilePath;
  environment.USERPROFILE = profilePath;
  environment.APPDATA = path.join(profilePath, "AppData", "Roaming");
  environment.LOCALAPPDATA = path.join(profilePath, "AppData", "Local");
  environment.TEMP = path.join(profilePath, "Temp");
  environment.TMP = environment.TEMP;
  environment.LANG = "C";
  environment.LC_ALL = "C";
  return environment;
}

export class MandelbulberRuntime {
  private renderActive = 0;

  constructor(
    readonly config: ServerConfig,
    readonly policy: FilesystemPolicy,
    private readonly execute: ProcessExecutor = runProcess,
    private readonly hostCheckExecute: ProcessExecutor = runProcess,
  ) {}

  async probe(): Promise<ProbeResult> {
    let admission: ExecutableAdmission;
    try { admission = await admitExecutable(this.config); }
    catch (error) {
      const admissionError = error instanceof Error && error.message === "EXECUTABLE_IDENTITY_CHANGED"
        ? "EXECUTABLE_IDENTITY_CHANGED" : "EXECUTABLE_UNAVAILABLE";
      return {
        available: false, configuredPathId: null, versionOutput: "", versionMatched: false,
        executableSha256: null, process: undefined, openclEvidence: "unknown", admissionError,
      };
    }
    const profile = path.join(this.policy.workRoot, "probe-profile");
    await prepareProfile(profile);
    const result = await this.execute({
      command: admission.path,
      args: ["--version"],
      cwd: path.dirname(admission.path),
      env: isolatedEnvironment(profile),
      timeoutMs: POLICY.probeTimeoutMs,
    });
    const output = `${result.stdout}${result.stderr}`;
    const versionMatched = result.started && !result.timedOut && result.exitCode === 0 && /^Mandelbulber 2\.34(?:\r?\n|$)/m.test(output);
    return {
      available: versionMatched,
      configuredPathId: admission.pathId,
      versionOutput: output.slice(0, POLICY.maxCaptureBytes),
      versionMatched,
      executableSha256: admission.sha256,
      process: result,
      openclEvidence: /OpenCL.*compiled/i.test(output) ? "compiled" : "unknown",
      admissionError: undefined,
    };
  }

  async render(input: {
    workspaceId: string; sceneAbsolutePath: string; width: number; height: number; outputName: string; signal?: AbortSignal; onSpawn?: (pid: number) => void; executionPolicy?: RenderExecutionPolicy;
  }): Promise<RenderResult> {
    const concurrency = this.config.productionEnabled ? this.config.productionLimits?.renderConcurrency ?? 1 : 1;
    if (this.renderActive >= concurrency) throw new Error("POLICY_BUSY");
    this.renderActive += 1;
    try {
      const admission = await admitExecutable(this.config);
      const probe = await this.probe();
      const supervisor = await admitSupervisor(this.config);
      if (input.executionPolicy !== undefined) {
        if (supervisor === undefined) throw new Error("SUPERVISOR_UNAVAILABLE");
        await verifyProductionHost(this.config, supervisor, this.hostCheckExecute);
      }
      if (!probe.versionMatched) throw new Error("EXECUTABLE_VERSION_MISMATCH");
      const outputLogicalPath = `workspaces/${input.workspaceId}/output/${input.outputName}.png`;
      const logLogicalPath = `workspaces/${input.workspaceId}/output/${input.outputName}.log`;
      const outputAbsolutePath = this.policy.managedPath(outputLogicalPath);
      const logAbsolutePath = this.policy.managedPath(logLogicalPath);
      const before = new Set(await this.policy.listWorkspaceOutput(input.workspaceId));
      if (before.has(`${input.outputName}.png`) || before.has(`${input.outputName}.log`)) throw new Error("ARTIFACT_UNEXPECTED_FILE");
      const limits = input.executionPolicy ?? { timeoutMs: POLICY.renderTimeoutMs, maxPngBytes: POLICY.maxPngBytes, memoryBytes: 4 * 1024 * 1024 * 1024, activeProcessLimit: 4 };
      await this.policy.assertWorkspaceQuota(limits.maxPngBytes + POLICY.maxCaptureBytes);
      const profilePath = this.policy.managedPath(`workspaces/${input.workspaceId}/profile`);
      await prepareProfile(profilePath);
      const result = await this.execute({
        command: admission.path,
        args: [
          "--nogui", "--no-cli-color", "--format", "png", "--res", `${input.width}x${input.height}`,
          "--output", outputAbsolutePath, "--logfilepath", logAbsolutePath, input.sceneAbsolutePath,
        ],
        cwd: path.dirname(admission.path),
        env: isolatedEnvironment(profilePath),
        timeoutMs: limits.timeoutMs,
        ...(input.signal === undefined ? {} : { signal: input.signal }),
        ...(input.onSpawn === undefined ? {} : { onSpawn: input.onSpawn }),
        ...(supervisor === undefined ? {} : {
          supervisor: { command: supervisor.path, memoryBytes: limits.memoryBytes, activeProcessLimit: limits.activeProcessLimit },
        }),
      });
      const after = await this.policy.listWorkspaceOutput(input.workspaceId);
      const created = after.filter((name) => !before.has(name));
      const allowed = new Set([`${input.outputName}.png`, `${input.outputName}.log`]);
      const unexpectedFiles = created.filter((name) => !allowed.has(name));
      const logExists = after.includes(`${input.outputName}.log`);
      let artifactFile: Awaited<ReturnType<FilesystemPolicy["readManaged"]>> | undefined;
      let png: VerifiedPng | undefined;
      let artifactError: RenderResult["artifactError"];
      if (after.includes(`${input.outputName}.png`)) {
        artifactFile = await this.policy.readManaged(outputLogicalPath);
        try {
          png = verifyPng(artifactFile, input.width, input.height, limits.maxPngBytes);
        } catch (error) {
          artifactError = error instanceof Error && error.message === "ARTIFACT_DIMENSION_MISMATCH"
            ? "ARTIFACT_DIMENSION_MISMATCH" : "ARTIFACT_INVALID_PNG";
        }
      }
      return { process: result, artifactFile, png, pngLogicalPath: outputLogicalPath, logLogicalPath, logExists, unexpectedFiles, artifactError };
    } finally { this.renderActive -= 1; }
  }
}

export { IMPLEMENTATION_BASELINE_COMMIT, SUPPORTED_MANDELBULBER_VERSION };
