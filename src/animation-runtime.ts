import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, realpath } from "node:fs/promises";
import path from "node:path";
import { ANIMATION_POLICY } from "./animation-contracts.js";
import { buildAnimationFrame, sampleAnimation } from "./animation-keyframes.js";
import type { AnimationExecutor, AnimationExecutionResult } from "./animation-service.js";
import type { AnimationJobRecord } from "./animation-store.js";
import type { ServerConfig } from "./config.js";
import type { ManifestArtifact } from "./manifest.js";
import { verifyMp4 } from "./mp4.js";
import { runProcess, type ProcessRequest, type ProcessResult } from "./process-runner.js";
import type { ToolService } from "./tool-service.js";

type ExecuteProcess = (request: ProcessRequest) => Promise<ProcessResult>;
interface BinaryAdmission { readonly ffmpeg: string; readonly ffprobe: string; readonly root: string; readonly supervisor: string }

function compare(value: string): string { const resolved = path.resolve(value); return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved; }
function contained(root: string, candidate: string): boolean {
  const relative = path.relative(compare(root), compare(candidate));
  return relative !== "" && !path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`);
}

async function hashFile(filename: string): Promise<string> {
  const handle = await open(filename, "r");
  try {
    const before = await handle.stat({ bigint: true }); if (!before.isFile() || before.nlink !== 1n) throw new Error("ENCODER_UNAVAILABLE");
    const hash = createHash("sha256"); const buffer = Buffer.allocUnsafe(1024 * 1024); let position = 0;
    while (true) { const read = await handle.read(buffer, 0, buffer.length, position); if (read.bytesRead === 0) break; hash.update(buffer.subarray(0, read.bytesRead)); position += read.bytesRead; }
    const after = await handle.stat({ bigint: true });
    if (before.dev !== after.dev || before.ino !== after.ino || before.size !== after.size || before.mtimeNs !== after.mtimeNs || after.nlink !== 1n) throw new Error("ENCODER_IDENTITY_CHANGED");
    return hash.digest("hex");
  } finally { await handle.close(); }
}

export async function admitAnimationBinaries(config: ServerConfig): Promise<BinaryAdmission> {
  if (process.platform !== "win32" || config.encoderRoot === undefined || config.ffmpeg === undefined || config.ffmpegSha256 === undefined ||
      config.ffprobe === undefined || config.ffprobeSha256 === undefined || config.supervisor === undefined || config.supervisorSha256 === undefined) {
    throw new Error("ENCODER_UNAVAILABLE");
  }
  const rootStats = await lstat(config.encoderRoot).catch(() => undefined);
  if (rootStats === undefined || !rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new Error("ENCODER_UNAVAILABLE");
  for (const configured of [config.ffmpeg, config.ffprobe, config.supervisor]) {
    const stats = await lstat(configured).catch(() => undefined);
    if (stats === undefined || !stats.isFile() || stats.isSymbolicLink()) throw new Error("ENCODER_UNAVAILABLE");
  }
  const root = await realpath(config.encoderRoot);
  const binaries = await Promise.all([realpath(config.ffmpeg), realpath(config.ffprobe), realpath(config.supervisor)]).catch(() => undefined);
  if (binaries === undefined) throw new Error("ENCODER_UNAVAILABLE");
  const [ffmpeg, ffprobe, supervisor] = binaries;
  if (!contained(root, ffmpeg) || !contained(root, ffprobe)) throw new Error("ENCODER_UNAVAILABLE");
  for (const binary of [ffmpeg, ffprobe, supervisor]) {
    const stats = await lstat(binary); if (!stats.isFile() || stats.isSymbolicLink()) throw new Error("ENCODER_UNAVAILABLE");
  }
  const [ffmpegHash, ffprobeHash, supervisorHash] = await Promise.all([hashFile(ffmpeg), hashFile(ffprobe), hashFile(supervisor)]);
  if (ffmpegHash !== config.ffmpegSha256 || ffprobeHash !== config.ffprobeSha256) throw new Error("ENCODER_IDENTITY_CHANGED");
  if (supervisorHash !== config.supervisorSha256) throw new Error("SUPERVISOR_IDENTITY_CHANGED");
  return { ffmpeg, ffprobe, root, supervisor };
}

async function prepareProfile(profile: string): Promise<void> {
  await Promise.all([
    mkdir(path.join(profile, "AppData", "Roaming"), { recursive: true, mode: 0o700 }),
    mkdir(path.join(profile, "AppData", "Local"), { recursive: true, mode: 0o700 }),
    mkdir(path.join(profile, "Temp"), { recursive: true, mode: 0o700 }),
  ]);
}

function isolatedEnvironment(profile: string): NodeJS.ProcessEnv {
  const environment: NodeJS.ProcessEnv = {};
  for (const key of ["SystemRoot", "WINDIR", "ComSpec", "PATHEXT", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE"]) if (process.env[key] !== undefined) environment[key] = process.env[key];
  environment.HOME = profile; environment.USERPROFILE = profile;
  environment.APPDATA = path.join(profile, "AppData", "Roaming"); environment.LOCALAPPDATA = path.join(profile, "AppData", "Local");
  environment.TEMP = path.join(profile, "Temp"); environment.TMP = environment.TEMP; environment.LANG = "C"; environment.LC_ALL = "C";
  return environment;
}

function requireProcess(result: ProcessResult): void {
  if (result.stdoutTruncated || result.stderrTruncated) throw new Error("PROCESS_OUTPUT_TRUNCATED");
  if (result.timedOut) throw new Error("PROCESS_TIMEOUT");
  if (!result.started) throw new Error("PROCESS_SPAWN_FAILED");
  if (result.exitCode !== 0) throw new Error("PROCESS_NONZERO_EXIT");
}

function publicProcess(result: ProcessResult) { return { ...result }; }

export class AnimationRuntime implements AnimationExecutor {
  constructor(readonly config: ServerConfig, readonly tools: ToolService, readonly executeProcess: ExecuteProcess = runProcess) {}

  async admit(): Promise<void> {
    await admitAnimationBinaries(this.config);
    const probe = await this.tools.runtime.probe();
    if (!probe.available || !probe.versionMatched) throw new Error(probe.admissionError ?? "EXECUTABLE_VERSION_MISMATCH");
  }

  async execute(record: AnimationJobRecord, callbacks: Parameters<AnimationExecutor["execute"]>[1]): Promise<AnimationExecutionResult> {
    const binaries = await admitAnimationBinaries(this.config);
    const current = await this.tools.scenes.requireProvenance(record.scene.path, record.scene.sha256);
    if (current.manifest.scene.revision !== record.scene.revision) throw new Error("WORKSPACE_STALE_REVISION");
    const reservePerFrame = Math.min(64 * 1024 * 1024, record.request.width * record.request.height * 4 + 1024 * 1024);
    await this.tools.policy.assertWorkspaceQuota(reservePerFrame * record.request.frameCount + ANIMATION_POLICY.maximumMp4Bytes);
    const timeoutSignal = AbortSignal.timeout(ANIMATION_POLICY.wallTimeoutMs);
    const signal = AbortSignal.any([callbacks.signal, timeoutSignal]);
    for (let index = 0; index < record.request.frameCount; index += 1) {
      if (signal.aborted) throw new Error("PROCESS_TIMEOUT");
      const suffix = String(index).padStart(4, "0"); const outputName = `${record.request.outputName}-f${suffix}`;
      const sceneLogical = `workspaces/${record.workspaceId}/.animation-${record.jobId}-f${suffix}.fract`;
      await this.tools.policy.writeNewManaged(sceneLogical, buildAnimationFrame(current.scene.bytes, sampleAnimation({
        scenePath: record.scene.path, expectedSha256: record.scene.sha256, expectedRevision: record.scene.revision,
        outputName: record.request.outputName, width: record.request.width, height: record.request.height,
        durationSeconds: record.request.durationSeconds, fps: record.request.fps, ...record.timeline,
      }, index)));
      const rendered = await this.tools.runtime.render({
        workspaceId: record.workspaceId, sceneAbsolutePath: this.tools.policy.managedPath(sceneLogical),
        width: record.request.width, height: record.request.height, outputName, signal,
        onSpawn: callbacks.onSpawn,
      });
      requireProcess(rendered.process);
      if (rendered.unexpectedFiles.length > 0) throw new Error("ARTIFACT_UNEXPECTED_FILE");
      if (rendered.artifactFile === undefined || rendered.png === undefined) throw new Error(rendered.artifactError ?? "ARTIFACT_MISSING");
      await this.tools.policy.removeManagedRegular(sceneLogical);
      if (rendered.logExists) await this.tools.policy.removeWorkspaceOutputs(record.workspaceId, [`${outputName}.log`]);
      callbacks.onProgress("rendering", index + 1);
    }
    callbacks.onProgress("encoding", record.request.frameCount);
    const profile = this.tools.policy.managedPath(`workspaces/${record.workspaceId}/profile`); await prepareProfile(profile);
    const inputPattern = this.tools.policy.managedPath(`workspaces/${record.workspaceId}/output/${record.request.outputName}-f%04d.png`);
    const mp4Logical = `workspaces/${record.workspaceId}/output/${record.request.outputName}.mp4`;
    const mp4Absolute = this.tools.policy.managedPath(mp4Logical);
    const ffmpeg = await this.executeProcess({
      command: binaries.ffmpeg,
      args: ["-nostdin", "-hide_banner", "-loglevel", "error", "-framerate", String(record.request.fps), "-start_number", "0", "-i", inputPattern,
        "-frames:v", String(record.request.frameCount), "-c:v", "libx264", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", mp4Absolute],
      cwd: binaries.root, env: isolatedEnvironment(profile), timeoutMs: ANIMATION_POLICY.wallTimeoutMs, signal,
      onSpawn: callbacks.onSpawn, supervisor: { command: binaries.supervisor, memoryBytes: 2 * 1024 * 1024 * 1024, activeProcessLimit: 2 },
    });
    requireProcess(ffmpeg);
    callbacks.onProgress("verifying", record.request.frameCount);
    const ffprobe = await this.executeProcess({
      command: binaries.ffprobe,
      args: ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames,duration:format=format_name,duration,size", "-of", "json", mp4Absolute],
      cwd: binaries.root, env: isolatedEnvironment(profile), timeoutMs: 30_000, signal,
      onSpawn: callbacks.onSpawn, supervisor: { command: binaries.supervisor, memoryBytes: 512 * 1024 * 1024, activeProcessLimit: 2 },
    });
    requireProcess(ffprobe);
    const file = await this.tools.policy.readManagedArtifact(mp4Logical, ANIMATION_POLICY.maximumMp4Bytes);
    const verified = verifyMp4(file, ffprobe.stdout, {
      width: record.request.width, height: record.request.height, durationSeconds: record.request.durationSeconds,
      fps: record.request.fps, frameCount: record.request.frameCount, maximumBytes: ANIMATION_POLICY.maximumMp4Bytes,
    });
    callbacks.onProgress("admitting", record.request.frameCount);
    const artifact: ManifestArtifact = {
      artifactId: randomUUID(), kind: "video", logicalPath: mp4Logical, sha256: verified.sha256,
      sizeBytes: verified.sizeBytes, mediaType: "video/mp4", createdAt: new Date().toISOString(), sceneSha256: record.scene.sha256,
      producer: { kind: "job", jobId: record.jobId, operationId: record.submissionOperationId },
      width: verified.width, height: verified.height, durationMs: verified.durationMs, fps: verified.fps, frameCount: verified.frameCount,
    };
    return { preparedArtifact: artifact, process: publicProcess(ffmpeg), diagnostics: [] };
  }

  async verifyPrepared(record: AnimationJobRecord, artifact: ManifestArtifact): Promise<void> {
    const binaries = await admitAnimationBinaries(this.config);
    if (artifact.kind !== "video" || artifact.mediaType !== "video/mp4" || artifact.width === undefined || artifact.height === undefined ||
        artifact.durationMs === undefined || artifact.fps === undefined || artifact.frameCount === undefined) throw new Error("JOB_TRANSACTION_FAILED");
    const file = await this.tools.policy.readManagedArtifact(artifact.logicalPath, ANIMATION_POLICY.maximumMp4Bytes);
    const profile = this.tools.policy.managedPath(`workspaces/${record.workspaceId}/profile`); await prepareProfile(profile);
    const probe = await this.executeProcess({
      command: binaries.ffprobe, args: ["-v", "error", "-select_streams", "v:0", "-show_entries", "stream=codec_name,width,height,pix_fmt,avg_frame_rate,nb_frames,duration:format=format_name,duration,size", "-of", "json", file.absolutePath],
      cwd: binaries.root, env: isolatedEnvironment(profile), timeoutMs: 30_000,
      supervisor: { command: binaries.supervisor, memoryBytes: 512 * 1024 * 1024, activeProcessLimit: 2 },
    });
    requireProcess(probe);
    const verified = verifyMp4(file, probe.stdout, { width: record.request.width, height: record.request.height, durationSeconds: record.request.durationSeconds, fps: record.request.fps, frameCount: record.request.frameCount, maximumBytes: ANIMATION_POLICY.maximumMp4Bytes });
    if (verified.sha256 !== artifact.sha256 || verified.sizeBytes !== artifact.sizeBytes) throw new Error("JOB_TRANSACTION_FAILED");
  }

  async cleanup(record: AnimationJobRecord, keepFinal = false): Promise<void> {
    const outputs: string[] = [];
    for (let index = 0; index < record.request.frameCount; index += 1) {
      const suffix = String(index).padStart(4, "0"); const outputName = `${record.request.outputName}-f${suffix}`;
      outputs.push(`${outputName}.png`, `${outputName}.log`);
      await this.tools.policy.removeManagedRegular(`workspaces/${record.workspaceId}/.animation-${record.jobId}-f${suffix}.fract`).catch(() => undefined);
    }
    if (!keepFinal) outputs.push(`${record.request.outputName}.mp4`);
    await this.tools.policy.removeWorkspaceOutputs(record.workspaceId, outputs);
  }
}
