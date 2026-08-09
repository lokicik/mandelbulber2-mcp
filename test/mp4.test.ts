import assert from "node:assert/strict";
import test from "node:test";
import { verifyMp4 } from "../src/mp4.js";

function file() {
  const bytes = Buffer.alloc(64); bytes.write("ftyp", 4, "ascii"); bytes.write("moov", 20, "ascii"); bytes.write("mdat", 36, "ascii");
  return { absolutePath: "X", logicalPath: "workspaces/x/output/a.mp4", bytes, sha256: "a".repeat(64), identity: { device: "1", inode: "2", sizeBytes: bytes.length, modifiedNs: "3" } };
}
function probe(overrides: Record<string, unknown> = {}) {
  return JSON.stringify({
    streams: [{ codec_name: "h264", width: 320, height: 240, pix_fmt: "yuv420p", avg_frame_rate: "12/1", nb_frames: "120" }],
    format: { format_name: "mov,mp4,m4a,3gp,3g2,mj2", duration: "10.000000", size: "64" },
    ...overrides,
  });
}
const expected = { width: 320, height: 240, durationSeconds: 10, fps: 12, frameCount: 120, maximumBytes: 1024 };

test("MP4 verification requires container markers and exact probe metadata", () => {
  const verified = verifyMp4(file(), probe(), expected);
  assert.equal(verified.durationMs, 10_000); assert.equal(verified.frameCount, 120);
  assert.throws(() => verifyMp4({ ...file(), bytes: Buffer.alloc(64) }, probe(), expected), /ARTIFACT_INVALID_MP4/);
  assert.throws(() => verifyMp4(file(), probe({ streams: [{ codec_name: "hevc", width: 320, height: 240, pix_fmt: "yuv420p", avg_frame_rate: "12\/1", nb_frames: "120" }], format: { format_name: "mp4", duration: "10", size: "64" } }), expected), /ARTIFACT_VIDEO_MISMATCH/);
  assert.throws(() => verifyMp4(file(), "not-json", expected), /ARTIFACT_INVALID_MP4/);
  assert.throws(() => verifyMp4(file(), probe({ streams: [{ codec_name: "h264", width: 640, height: 240, pix_fmt: "yuv420p", avg_frame_rate: "12\/1", nb_frames: "120" }], format: { format_name: "mp4", duration: "10", size: "64" } }), expected), /ARTIFACT_VIDEO_MISMATCH/);
});
