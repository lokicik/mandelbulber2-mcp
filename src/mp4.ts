import { z } from "zod";
import type { AdmittedFile } from "./fs-policy.js";

const ProbeSchema = z.object({
  streams: z.array(z.object({
    codec_name: z.string(), width: z.int().positive(), height: z.int().positive(),
    pix_fmt: z.string(), avg_frame_rate: z.string(), nb_frames: z.string(), duration: z.string().optional(),
  }).passthrough()).length(1),
  format: z.object({ format_name: z.string(), duration: z.string(), size: z.string() }).passthrough(),
}).passthrough();

export interface VerifiedMp4 {
  readonly sha256: string; readonly sizeBytes: number; readonly width: number; readonly height: number;
  readonly durationMs: number; readonly fps: number; readonly frameCount: number;
}

function finiteDecimal(token: string): number {
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(token)) throw new Error("ARTIFACT_INVALID_MP4");
  const value = Number(token); if (!Number.isFinite(value)) throw new Error("ARTIFACT_INVALID_MP4"); return value;
}

function frameRate(token: string): number {
  const match = /^(\d+)\/(\d+)$/.exec(token); if (match === null) throw new Error("ARTIFACT_INVALID_MP4");
  const denominator = Number(match[2]); const value = Number(match[1]) / denominator;
  if (!Number.isFinite(value) || denominator === 0) throw new Error("ARTIFACT_INVALID_MP4"); return value;
}

export function verifyMp4(file: AdmittedFile, probeJson: string, expected: {
  readonly width: number; readonly height: number; readonly durationSeconds: number;
  readonly fps: number; readonly frameCount: number; readonly maximumBytes: number;
}): VerifiedMp4 {
  if (file.bytes.length < 24 || file.bytes.length > expected.maximumBytes) throw new Error("ARTIFACT_INVALID_MP4");
  if (file.bytes.subarray(4, 8).toString("ascii") !== "ftyp" || !file.bytes.includes(Buffer.from("moov")) || !file.bytes.includes(Buffer.from("mdat"))) {
    throw new Error("ARTIFACT_INVALID_MP4");
  }
  let probe: z.infer<typeof ProbeSchema>;
  try { probe = ProbeSchema.parse(JSON.parse(probeJson)); } catch { throw new Error("ARTIFACT_INVALID_MP4"); }
  const stream = probe.streams[0]; if (stream === undefined) throw new Error("ARTIFACT_INVALID_MP4");
  const duration = finiteDecimal(probe.format.duration); const size = finiteDecimal(probe.format.size);
  const actualFps = frameRate(stream.avg_frame_rate); const frames = finiteDecimal(stream.nb_frames);
  if (!probe.format.format_name.split(",").some((name) => name === "mp4") || stream.codec_name !== "h264" || stream.pix_fmt !== "yuv420p") throw new Error("ARTIFACT_VIDEO_MISMATCH");
  if (stream.width !== expected.width || stream.height !== expected.height || actualFps !== expected.fps || frames !== expected.frameCount || size !== file.bytes.length) throw new Error("ARTIFACT_VIDEO_MISMATCH");
  if (Math.abs(duration - expected.durationSeconds) > Math.max(0.1, 1 / expected.fps)) throw new Error("ARTIFACT_VIDEO_MISMATCH");
  return {
    sha256: file.sha256, sizeBytes: file.bytes.length, width: stream.width, height: stream.height,
    durationMs: Math.round(duration * 1000), fps: expected.fps, frameCount: expected.frameCount,
  };
}
