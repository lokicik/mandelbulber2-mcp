import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION } from "./adapters.js";
import { BaseResultSchema, ManagedScenePathSchema } from "./contracts.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const CoordinateSchema = z.number().finite().min(-1e12).max(1e12);
const Vector3Schema = z.tuple([CoordinateSchema, CoordinateSchema, CoordinateSchema]);

export const CameraSetInputSchema = z.object({
  adapterId: z.literal(ADAPTER_ID).default(ADAPTER_ID),
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
  camera: Vector3Schema,
  target: Vector3Schema,
  fov: z.number().finite().min(0.1).max(179).optional(),
  perspective: z.enum(["three_point", "fish_eye", "equirectangular", "fish_eye_cut"]).optional(),
}).strict().superRefine((input, context) => {
  const distance = Math.hypot(
    input.target[0] - input.camera[0],
    input.target[1] - input.camera[1],
    input.target[2] - input.camera[2],
  );
  if (!Number.isFinite(distance) || distance < 1e-9 || distance > 1e12) {
    context.addIssue({ code: "custom", path: ["camera", "target"], message: "Camera-target distance must be between 1e-9 and 1e12." });
  }
});

export const CameraSetOutputSchema = BaseResultSchema.extend({
  camera: z.object({
    adapterId: z.literal(ADAPTER_ID),
    catalogVersion: z.literal(CATALOG_VERSION),
    position: Vector3Schema,
    target: Vector3Schema,
    top: Vector3Schema,
    rotationDegrees: Vector3Schema,
    distanceToTarget: z.number().finite().min(1e-9).max(1e12),
    fov: z.number().finite().min(0.1).max(179),
    perspective: z.enum(["three_point", "fish_eye", "equirectangular", "fish_eye_cut"]),
    previousRevision: z.int().nonnegative(),
    revision: z.int().positive(),
    unrelatedBytesPreserved: z.literal(true),
  }).strict().optional(),
}).strict();

export type CameraSetInput = z.infer<typeof CameraSetInputSchema>;
