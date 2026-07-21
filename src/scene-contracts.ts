import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import { BaseResultSchema, ManagedScenePathSchema } from "./contracts.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
export const ReviewedParameterNameSchema = z.enum(["detail_level", "image_width", "image_height"]);

const ScenePreconditionShape = {
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
};

export const SceneGetInputSchema = z.object({
  ...ScenePreconditionShape,
  adapterId: z.literal(ADAPTER_ID).default(ADAPTER_ID),
  names: z.array(ReviewedParameterNameSchema).min(1).max(3),
}).strict().superRefine((input, context) => {
  if (new Set(input.names).size !== input.names.length) {
    context.addIssue({ code: "custom", path: ["names"], message: "Each descriptor may be requested once." });
  }
});

const ScenePatchEditSchema = z.object({
  name: ReviewedParameterNameSchema,
  value: z.number().finite(),
}).strict();

export const ScenePatchInputSchema = z.object({
  ...ScenePreconditionShape,
  adapterId: z.literal(ADAPTER_ID).default(ADAPTER_ID),
  edits: z.array(ScenePatchEditSchema).min(1).max(3),
}).strict().superRefine((input, context) => {
  const names = input.edits.map((edit) => edit.name);
  if (new Set(names).size !== names.length) {
    context.addIssue({ code: "custom", path: ["edits"], message: "Each descriptor may be edited once." });
  }
});

const TypedSceneRecordSchema = z.object({
  name: ReviewedParameterNameSchema,
  section: z.literal("main_parameters"),
  type: z.enum(["integer", "number"]),
  value: z.number().finite(),
  rawValue: z.string().max(64 * 1024),
  line: z.int().positive(),
  scriptPresent: z.literal(false),
}).strict();

export const SceneGetOutputSchema = BaseResultSchema.extend({
  values: z.object({
    adapterId: z.literal(ADAPTER_ID),
    catalogVersion: z.literal(1),
    revision: z.int().nonnegative(),
    records: z.array(TypedSceneRecordSchema).min(1).max(3),
  }).strict().optional(),
}).strict();

export const ScenePatchOutputSchema = BaseResultSchema.extend({
  patch: z.object({
    adapterId: z.literal(ADAPTER_ID),
    catalogVersion: z.literal(1),
    previousSha256: Sha256Schema,
    newSha256: Sha256Schema,
    previousRevision: z.int().nonnegative(),
    revision: z.int().positive(),
    edits: z.array(z.object({
      section: z.literal("main_parameters"),
      name: ReviewedParameterNameSchema,
      before: z.string().max(128),
      after: z.string().max(128),
    }).strict()).min(1).max(3),
    unrelatedBytesPreserved: z.literal(true),
  }).strict().optional(),
}).strict();

export type SceneGetInput = z.infer<typeof SceneGetInputSchema>;
export type ScenePatchInput = z.infer<typeof ScenePatchInputSchema>;
