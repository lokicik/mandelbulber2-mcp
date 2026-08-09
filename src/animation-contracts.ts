import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import { BaseResultSchema, DiagnosticSchema, ManagedScenePathSchema, POLICY } from "./contracts.js";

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
  rollDegrees: z.number().finite().min(-45).max(45).optional(),
}).strict();

const LightKeyframeSchema = z.object({
  time: TimeSchema,
  position: Vector3Schema,
  intensity: z.number().finite().min(0).max(100),
  color: RgbSchema,
  size: z.number().finite().min(0).max(1000).optional(),
  visibility: z.number().finite().min(0).max(100).optional(),
}).strict();

const MaterialKeyframeSchema = z.object({
  time: TimeSchema,
  surfaceColor: RgbSchema,
  luminosity: z.number().finite().min(0).max(100),
  metallic: z.boolean(),
  surfaceRoughness: z.number().finite().min(0).max(1),
  reflectance: z.number().finite().min(0).max(1).optional(),
  specular: z.number().finite().min(0).max(100).optional(),
  specularWidth: z.number().finite().min(0.0001).max(10).optional(),
}).strict();

const FormulaKeyframeSchema = z.object({
  time: TimeSchema,
  power: z.number().finite().min(1).max(16),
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

function validateOptionalProperty<T>(
  keyframes: readonly T[], value: (keyframe: T) => unknown,
  context: z.RefinementCtx, path: readonly PropertyKey[], property: string,
): void {
  const populated = keyframes.filter((keyframe) => value(keyframe) !== undefined).length;
  if (populated !== 0 && populated !== keyframes.length) {
    context.addIssue({
      code: "custom", path: [...path, property],
      message: `${property} must be supplied at every keyframe or omitted from the whole track.`,
    });
  }
}

export const AnimationTimelineSchema = z.object({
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
  formulas: z.array(z.object({
    slot: z.int().min(1).max(9),
    formula: z.literal("mandelbulb"),
    easing: EasingSchema.default("smoothstep"),
    keyframes: z.array(FormulaKeyframeSchema).min(2).max(ANIMATION_POLICY.maximumKeyframesPerTrack),
  }).strict()).max(9).default([]),
}).strict();

export const AnimationSubmitInputSchema = AnimationTimelineSchema.extend({
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
  outputName: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/),
  width: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
  height: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
  durationSeconds: z.number().finite().min(ANIMATION_POLICY.minimumDurationSeconds).max(ANIMATION_POLICY.maximumDurationSeconds),
  fps: z.int().min(ANIMATION_POLICY.minimumFps).max(ANIMATION_POLICY.maximumFps),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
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
  validateOptionalProperty(input.camera.keyframes, (frame) => frame.rollDegrees, context, ["camera", "keyframes"], "rollDegrees");
  input.lights.forEach((track, index) => validateTimeline(track.keyframes, input.durationSeconds, context, ["lights", index, "keyframes"]));
  input.materials.forEach((track, index) => validateTimeline(track.keyframes, input.durationSeconds, context, ["materials", index, "keyframes"]));
  input.formulas.forEach((track, index) => validateTimeline(track.keyframes, input.durationSeconds, context, ["formulas", index, "keyframes"]));
  input.lights.forEach((track, index) => {
    validateOptionalProperty(track.keyframes, (frame) => frame.size, context, ["lights", index, "keyframes"], "size");
    validateOptionalProperty(track.keyframes, (frame) => frame.visibility, context, ["lights", index, "keyframes"], "visibility");
  });
  input.materials.forEach((track, index) => {
    validateOptionalProperty(track.keyframes, (frame) => frame.reflectance, context, ["materials", index, "keyframes"], "reflectance");
    validateOptionalProperty(track.keyframes, (frame) => frame.specular, context, ["materials", index, "keyframes"], "specular");
    validateOptionalProperty(track.keyframes, (frame) => frame.specularWidth, context, ["materials", index, "keyframes"], "specularWidth");
  });
  if (new Set(input.lights.map((track) => track.lightId)).size !== input.lights.length) {
    context.addIssue({ code: "custom", path: ["lights"], message: "A light can have only one track." });
  }
  if (new Set(input.materials.map((track) => track.materialId)).size !== input.materials.length) {
    context.addIssue({ code: "custom", path: ["materials"], message: "A material can have only one track." });
  }
  if (new Set(input.formulas.map((track) => track.slot)).size !== input.formulas.length) {
    context.addIssue({ code: "custom", path: ["formulas"], message: "A formula slot can have only one track." });
  }
});

export type AnimationSubmitInput = z.input<typeof AnimationSubmitInputSchema>;
export type AnimationSubmit = z.output<typeof AnimationSubmitInputSchema>;
export type AnimationEasing = z.infer<typeof EasingSchema>;
export type AnimationCameraKeyframe = z.infer<typeof CameraKeyframeSchema>;
export type AnimationLightKeyframe = z.infer<typeof LightKeyframeSchema>;
export type AnimationMaterialKeyframe = z.infer<typeof MaterialKeyframeSchema>;
export type AnimationFormulaKeyframe = z.infer<typeof FormulaKeyframeSchema>;

export const AnimationStatusInputSchema = z.object({ jobId: z.uuid() }).strict();
export const AnimationCancelInputSchema = AnimationStatusInputSchema;

const ProcessSchema = z.object({
  started: z.boolean(), exitCode: z.int().nullable(), durationMs: z.int().nonnegative(), timedOut: z.boolean(),
  stdout: z.string().max(POLICY.maxCaptureBytes), stderr: z.string().max(POLICY.maxCaptureBytes),
  stdoutTruncated: z.boolean(), stderrTruncated: z.boolean(),
}).strict();

export const PublicAnimationJobSchema = z.object({
  jobId: z.uuid(), workspaceId: z.uuid(),
  state: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  progress: z.object({
    phase: z.enum(["queued", "rendering", "encoding", "verifying", "admitting", "complete", "failed", "cancelled"]),
    percent: z.int().min(0).max(100), completedFrames: z.int().nonnegative(), totalFrames: z.int().positive(),
  }).strict(),
  adapterId: z.literal(ADAPTER_ID), capabilityProfile: z.literal("advanced"),
  scene: z.object({ path: ManagedScenePathSchema, sha256: Sha256Schema, revision: z.int().nonnegative() }).strict(),
  request: z.object({
    width: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
    height: z.int().min(ANIMATION_POLICY.minimumDimension).max(ANIMATION_POLICY.maximumDimension),
    durationSeconds: z.number().finite().min(ANIMATION_POLICY.minimumDurationSeconds).max(ANIMATION_POLICY.maximumDurationSeconds),
    fps: z.int().min(ANIMATION_POLICY.minimumFps).max(ANIMATION_POLICY.maximumFps),
    frameCount: z.int().positive().max(ANIMATION_POLICY.maximumFrames), outputName: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/),
    cameraKeyframes: z.int().min(2).max(ANIMATION_POLICY.maximumKeyframesPerTrack),
    lightIds: z.array(z.int().min(1).max(5)).max(ANIMATION_POLICY.maximumLights),
    materialIds: z.array(z.int().min(1).max(64)).max(ANIMATION_POLICY.maximumMaterials),
    formulaSlots: z.array(z.int().min(1).max(9)).max(9).default([]),
    format: z.literal("video/mp4"), timeoutMs: z.literal(ANIMATION_POLICY.wallTimeoutMs),
  }).strict(),
  createdAt: z.iso.datetime({ offset: true }), startedAt: z.iso.datetime({ offset: true }).optional(),
  completedAt: z.iso.datetime({ offset: true }).optional(), cancellationRequested: z.boolean(),
  diagnostics: z.array(DiagnosticSchema).max(100), process: ProcessSchema.optional(),
  artifact: z.object({
    artifactId: z.uuid(), uri: z.string().regex(/^mandelbulber:\/\/workspace\/[0-9a-f-]+\/artifact\/[0-9a-f-]+$/),
    sha256: Sha256Schema, sizeBytes: z.int().positive().max(ANIMATION_POLICY.maximumMp4Bytes), mediaType: z.literal("video/mp4"),
    width: z.int().positive(), height: z.int().positive(), durationMs: z.int().positive(),
    fps: z.int().positive(), frameCount: z.int().positive(),
  }).strict().optional(),
}).strict();

export const AnimationSubmitOutputSchema = BaseResultSchema.extend({ job: PublicAnimationJobSchema.optional() }).strict();
export const AnimationStatusOutputSchema = AnimationSubmitOutputSchema;
export const AnimationCancelOutputSchema = AnimationSubmitOutputSchema;

export type AnimationStatusInput = z.infer<typeof AnimationStatusInputSchema>;
export type AnimationCancelInput = z.infer<typeof AnimationCancelInputSchema>;
export type PublicAnimationJob = z.infer<typeof PublicAnimationJobSchema>;
