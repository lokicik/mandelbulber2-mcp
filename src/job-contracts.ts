import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import {
  BaseResultSchema, DiagnosticSchema, ManagedScenePathSchema, POLICY, SafeBasenameSchema,
} from "./contracts.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);

export const RenderSubmitInputSchema = z.object({
  adapterId: z.literal(ADAPTER_ID).default(ADAPTER_ID),
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
  width: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension).default(POLICY.previewDefaultWidth),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  height: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension).default(POLICY.previewDefaultHeight),
  outputName: SafeBasenameSchema,
}).strict().superRefine((input, context) => {
  if (input.width * input.height > POLICY.previewMaxPixels) {
    context.addIssue({ code: "custom", path: ["width", "height"], message: "Render dimensions exceed the current production-adapter pixel limit." });
  }
});

export const RenderStatusInputSchema = z.object({ jobId: z.uuid() }).strict();
export const RenderCancelInputSchema = RenderStatusInputSchema;

const JobProcessSchema = z.object({
  started: z.boolean(),
  exitCode: z.int().nullable(),
  durationMs: z.int().nonnegative(),
  timedOut: z.boolean(),
  stdout: z.string().max(POLICY.maxCaptureBytes),
  stderr: z.string().max(POLICY.maxCaptureBytes),
  stdoutTruncated: z.boolean(),
  stderrTruncated: z.boolean(),
}).strict();

export const PublicRenderJobSchema = z.object({
  jobId: z.uuid(),
  workspaceId: z.uuid(),
  state: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  progress: z.object({
    phase: z.enum(["queued", "rendering", "verifying", "complete", "failed", "cancelled"]),
    percent: z.int().min(0).max(100),
  }).strict(),
  adapterId: z.literal(ADAPTER_ID),
  capabilityProfile: z.literal("production"),
  scene: z.object({
    path: ManagedScenePathSchema,
    sha256: Sha256Schema,
    revision: z.int().nonnegative(),
  }).strict(),
  request: z.object({
    width: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension),
    height: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension),
    outputName: SafeBasenameSchema,
    format: z.literal("png"),
    timeoutMs: z.literal(POLICY.renderTimeoutMs),
  }).strict(),
  createdAt: z.iso.datetime({ offset: true }),
  startedAt: z.iso.datetime({ offset: true }).optional(),
  completedAt: z.iso.datetime({ offset: true }).optional(),
  cancellationRequested: z.boolean(),
  diagnostics: z.array(DiagnosticSchema).max(100),
  process: JobProcessSchema.optional(),
  artifact: z.object({
    artifactId: z.uuid(),
    uri: z.string().regex(/^mandelbulber:\/\/workspace\/[0-9a-f-]+\/artifact\/[0-9a-f-]+$/),
    sha256: Sha256Schema,
    sizeBytes: z.int().positive(),
    mediaType: z.literal("image/png"),
    width: z.int().positive(),
    height: z.int().positive(),
  }).strict().optional(),
}).strict();

export const RenderSubmitOutputSchema = BaseResultSchema.extend({
  job: PublicRenderJobSchema.optional(),
}).strict();
export const RenderStatusOutputSchema = RenderSubmitOutputSchema;
export const RenderCancelOutputSchema = RenderSubmitOutputSchema;

export type RenderSubmitInput = z.infer<typeof RenderSubmitInputSchema>;
export type RenderStatusInput = z.infer<typeof RenderStatusInputSchema>;
export type RenderCancelInput = z.infer<typeof RenderCancelInputSchema>;
export type PublicRenderJob = z.infer<typeof PublicRenderJobSchema>;
