import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { admitAnimationBinaries, AnimationRuntime } from "../src/animation-runtime.js";
import { AnimationService } from "../src/animation-service.js";
import type { ServerConfig } from "../src/config.js";
import type { ProcessExecutor } from "../src/mandelbulber.js";
import type { ProcessRequest, ProcessResult } from "../src/process-runner.js";
import { ToolService } from "../src/tool-service.js";

const template = `# Mandelbulber settings file
# version 2.34
# only modified parameters
[main_parameters]
camera -2 0 1;
camera_distance_to_target 2;
camera_rotation 0 0 0;
camera_top 0 0 1;
fov 50;
light1_is_defined true;
light1_position 1 0 2;
light1_intensity 1;
light1_color ffff ffff ffff;
mat1_is_defined true;
mat1_surface_color ffff 0000 0000;
mat1_luminosity 0;
mat1_metallic false;
mat1_surface_roughness 0.2;
target 0 0 0;
[fractal_1]
power 8;
`;

function success(stdout = ""): ProcessResult { return { started: true, exitCode: 0, durationMs: 1, timedOut: false, stdout, stderr: "", stdoutTruncated: false, stderrTruncated: false }; }
function png(width: number, height: number): Buffer {
  const bytes = Buffer.alloc(33); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  bytes.writeUInt32BE(13, 8); bytes.write("IHDR", 12, "ascii"); bytes.writeUInt32BE(width, 16); bytes.writeUInt32BE(height, 20); return bytes;
}
function mp4(): Buffer { const bytes = Buffer.alloc(64); bytes.write("ftyp", 4, "ascii"); bytes.write("moov", 20, "ascii"); bytes.write("mdat", 36, "ascii"); return bytes; }

test("animation runtime renders verified frames, admits one verified MP4, and removes staging files", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-animation-runtime-"));
  const templateRoot = path.join(root, "templates"); const workRoot = path.join(root, "work"); const bin = path.join(root, "bin");
  await mkdir(templateRoot); await mkdir(workRoot); await mkdir(bin); await writeFile(path.join(templateRoot, "base.fract"), template);
  const executable = path.join(bin, "mandelbulber2.exe"); const supervisor = path.join(bin, "supervisor.exe");
  const ffmpeg = path.join(bin, "ffmpeg.exe"); const ffprobe = path.join(bin, "ffprobe.exe");
  await writeFile(executable, "mandelbulber"); await writeFile(supervisor, "supervisor"); await writeFile(ffmpeg, "ffmpeg"); await writeFile(ffprobe, "ffprobe");
  const hash = (value: string) => createHash("sha256").update(value).digest("hex");
  const config: ServerConfig = {
    templateRoot, workRoot, executableRoot: bin, executable, executableSha256: hash("mandelbulber"), capabilityProfile: "advanced",
    supervisor, supervisorSha256: hash("supervisor"), encoderRoot: bin, ffmpeg, ffmpegSha256: hash("ffmpeg"), ffprobe, ffprobeSha256: hash("ffprobe"),
  };
  const renderExecute: ProcessExecutor = async (request) => {
    if (request.args[0] === "--version") return success("Mandelbulber 2.34\n");
    const output = request.args[request.args.indexOf("--output") + 1]; assert.ok(output); await writeFile(output, png(64, 64)); return success("Image saved\n");
  };
  const tools = await ToolService.create(config, renderExecute);
  const encoderExecute = async (request: ProcessRequest): Promise<ProcessResult> => {
    request.onSpawn?.(5555);
    if (path.basename(request.command).toLocaleLowerCase("en-US") === "ffmpeg.exe") {
      const output = request.args.at(-1); assert.ok(output); await writeFile(output, mp4()); return success();
    }
    return success(JSON.stringify({
      streams: [{ codec_name: "h264", width: 64, height: 64, pix_fmt: "yuv420p", avg_frame_rate: "6/1", nb_frames: "6" }],
      format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "1.000000", size: "64" },
    }));
  };
  const service = await AnimationService.create(config, tools, new AnimationRuntime(config, tools, encoderExecute));
  try {
    const clone = await tools.clone({ templatePath: "templates/base.fract", destinationName: "animation" }); assert.ok(clone.scene);
    const submitted = await service.submit({
      scenePath: clone.scene.path, expectedSha256: clone.scene.sha256, expectedRevision: 0, outputName: "orbit",
      width: 64, height: 64, durationSeconds: 1, fps: 6,
      camera: { keyframes: [
        { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 45 },
        { time: 1, position: [2, 0, 1], target: [0, 0, 0], fov: 55 },
      ] },
      lights: [{ lightId: 1, keyframes: [
        { time: 0, position: [1, 0, 2], intensity: 1, color: [65535, 0, 0] },
        { time: 1, position: [-1, 0, 2], intensity: 2, color: [0, 0, 65535] },
      ] }],
      materials: [{ materialId: 1, keyframes: [
        { time: 0, surfaceColor: [65535, 0, 0], luminosity: 0, metallic: false, surfaceRoughness: 0.2 },
        { time: 1, surfaceColor: [0, 65535, 0], luminosity: 1, metallic: true, surfaceRoughness: 0.8 },
      ] }],
    });
    assert.ok(submitted.job);
    let terminal = submitted.job;
    for (let attempt = 0; attempt < 200 && !["succeeded", "failed"].includes(terminal.state); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10)); const status = await service.status({ jobId: terminal.jobId }); if (status.job !== undefined) terminal = status.job;
    }
    assert.equal(terminal.state, "succeeded", JSON.stringify(terminal.diagnostics)); assert.ok(terminal.artifact);
    assert.deepEqual(await tools.policy.listWorkspaceOutput(terminal.workspaceId), ["orbit.mp4"]);
    const admitted = await tools.foundation.readArtifact(terminal.workspaceId, terminal.artifact.artifactId, "video");
    assert.equal(admitted.file.bytes.length, 64); assert.equal(admitted.artifact.frameCount, 6);
  } finally { await service.shutdown(); await rm(root, { recursive: true, force: true }); }
});

test("animation binary admission rejects changed encoder and supervisor identities", async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-animation-admission-"));
  try {
    const encoderRoot = path.join(root, "encoder"); await mkdir(encoderRoot);
    const ffmpeg = path.join(encoderRoot, "ffmpeg.exe"); const ffprobe = path.join(encoderRoot, "ffprobe.exe");
    const supervisor = path.join(root, "supervisor.exe");
    await writeFile(ffmpeg, "ffmpeg"); await writeFile(ffprobe, "ffprobe"); await writeFile(supervisor, "supervisor");
    const hash = (value: string) => createHash("sha256").update(value).digest("hex");
    const base: ServerConfig = {
      templateRoot: path.join(root, "templates"), workRoot: path.join(root, "work"),
      executable: undefined, executableRoot: undefined, executableSha256: undefined,
      encoderRoot, ffmpeg, ffmpegSha256: hash("ffmpeg"), ffprobe, ffprobeSha256: hash("ffprobe"),
      supervisor, supervisorSha256: hash("supervisor"), capabilityProfile: "advanced",
    };
    await admitAnimationBinaries(base);
    await assert.rejects(() => admitAnimationBinaries({ ...base, ffmpegSha256: "0".repeat(64) }), /ENCODER_IDENTITY_CHANGED/);
    await assert.rejects(() => admitAnimationBinaries({ ...base, supervisorSha256: "0".repeat(64) }), /SUPERVISOR_IDENTITY_CHANGED/);
  } finally { await rm(root, { recursive: true, force: true }); }
});
