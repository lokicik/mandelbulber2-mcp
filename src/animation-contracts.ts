import { z } from "zod";
import { ManagedScenePathSchema } from "./contracts.js";

export const ANIMATION_POLICY = Object.freeze({
  minimumDurationSeconds: 1,
  maximumDurationSeconds: 10,
  minimumFps: 6,
  maximumFps: 12,
  maximumFrames: 120,
  minimumDimension: 64,
  maximumDimension: 512,
  maximumPixels: 262_144,
  maximumKeyframesPerTrack: 32,
  maximumLights: 5,
  maximumMaterials: 8,
  maximumMp4Bytes: 128 * 1024 * 1024,
  wallTimeoutMs: 900_000,
} as const);

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const Vector3Schema = z.tuple([
  z.number().finite().min(-1e9).max(1e9),
  z.number().finite().min(-1e9).max(1e9),
  z.number().finite().min(-1e9).max(1e9),
]);
const RgbSchema = z.tuple([
  z.int().min(0).max(65535),
  z.int().min(0).max(65535),
  z.int().min(0).max(65535),
]);
const EasingSchema = z.enum(["linear", "smoothstep"]);
const TimeSchema = z.number().finite().min(0).max(ANIMATION_POLICY.maximumDurationSeconds);

const CameraKeyframeSchema = z.object({
  time: TimeSchema,
  position: Vector3Schema,
  target: Vector3Schema,
  fov: z.number().finite().min(0.1).max(179),
}).strict();

const LightKeyframeSchema = z.object({
  time: TimeSchema,
  position: Vector3Schema,
  intensity: z.number().finite().min(0).max(100),
  color: RgbSchema,
}).strict();

const MaterialKeyframeSchema = z.object({
  time: TimeSchema,
  surfaceColor: RgbSchema,
  luminosity: z.number().finite().min(0).max(100),
  metallic: z.boolean(),
  surfaceRoughness: z.number().finite().min(0).max(1),
}).strict();

function validateTimeline(
  keyframes: readonly { readonly time: number }[], durationSeconds: number,
  context: z.RefinementCtx, path: readonly PropertyKey[],
): void {
  if (keyframes.length < 2) {
    context.addIssue({ code: "custom", path: [...path], message: "At least two keyframes are required." });
    return;
  }
  if (keyframes[0]?.time !== 0) {
    context.addIssue({ code: "custom", path: [...path, 0, "time"], message: "The first keyframe must start at zero." });
  }
  if (keyframes.at(-1)?.time !== durationSeconds) {
    context.addIssue({ code: "custom", path: [...path, keyframes.length - 1, "time"], message: "The last keyframe must equal durationSeconds." });
  }
  for (let index = 1; index < keyframes.length; index += 1) {
    if ((keyframes[index] as { time: number }).time <= (keyframes[index - 1] as { time: number }).time) {
      context.addIssue({ code: "custom", path: [...path, index, "time"], message: "Keyframe times must be strictly increasing." });
    }
  }
}

export const AnimationSubmitInputSchema = z.object({
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
  outputName: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/),
  width: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
  height: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
  durationSeconds: z.number().finite().min(ANIMATION_POLICY.minimumDurationSeconds).max(ANIMATION_POLICY.maximumDurationSeconds),
  fps: z.int().min(ANIMATION_POLICY.minimumFps).max(ANIMATION_POLICY.maximumFps),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
  camera: z.object({
    easing: EasingSchema.default("smoothstep"),
    keyframes: z.array(CameraKeyframeSchema).min(2).max(ANIMATION_POLICY.maximumKeyframesPerTrack),
  }).strict(),
  lights: z.array(z.object({
    lightId: z.int().min(1).max(5),
    easing: EasingSchema.default("smoothstep"),
    keyframes: z.array(LightKeyframeSchema).min(2).max(ANIMATION_POLICY.maximumKeyframesPerTrack),
  }).strict()).max(ANIMATION_POLICY.maximumLights).default([]),
  materials: z.array(z.object({
    materialId: z.int().min(1).max(64),
    easing: EasingSchema.default("smoothstep"),
    keyframes: z.array(MaterialKeyframeSchema).min(2).max(ANIMATION_POLICY.maximumKeyframesPerTrack),
  }).strict()).max(ANIMATION_POLICY.maximumMaterials).default([]),
}).strict().superRefine((input, context) => {
  if (input.width % 2 !== 0 || input.height % 2 !== 0) {
    context.addIssue({ code: "custom", path: ["width"], message: "H.264 yuv420p dimensions must be even." });
  }
  if (input.width * input.height > ANIMATION_POLICY.maximumPixels) {
    context.addIssue({ code: "custom", path: ["width"], message: "The animation exceeds the per-frame pixel limit." });
  }
  const frameCount = input.durationSeconds * input.fps;
  if (!Number.isInteger(frameCount) || frameCount > ANIMATION_POLICY.maximumFrames) {
    context.addIssue({ code: "custom", path: ["durationSeconds"], message: "durationSeconds * fps must be an integer no greater than 120." });
  }
  validateTimeline(input.camera.keyframes, input.durationSeconds, context, ["camera", "keyframes"]);
  input.lights.forEach((track, index) => validateTimeline(track.keyframes, input.durationSeconds, context, ["lights", index, "keyframes"]));
  input.materials.forEach((track, index) => validateTimeline(track.keyframes, input.durationSeconds, context, ["materials", index, "keyframes"]));
  if (new Set(input.lights.map((track) => track.lightId)).size !== input.lights.length) {
    context.addIssue({ code: "custom", path: ["lights"], message: "A light can have only one track." });
  }
  if (new Set(input.materials.map((track) => track.materialId)).size !== input.materials.length) {
    context.addIssue({ code: "custom", path: ["materials"], message: "A material can have only one track." });
  }
});

export type AnimationSubmitInput = z.infer<typeof AnimationSubmitInputSchema>;
export type AnimationEasing = z.infer<typeof EasingSchema>;
export type AnimationCameraKeyframe = z.infer<typeof CameraKeyframeSchema>;
export type AnimationLightKeyframe = z.infer<typeof LightKeyframeSchema>;
export type AnimationMaterialKeyframe = z.infer<typeof MaterialKeyframeSchema>;
