import { z } from "zod";
import { HARD_PRODUCTION_LIMITS } from "./config.js";

export const TOOL_NAMES = [
  "mandelbulber_probe",
  "fract_inspect",
  "fract_clone",
  "fract_patch_safe",
  "fract_validate",
  "fract_render_preview",
  "template_list",
  "scene_schema",
  "scene_get",
  "scene_patch",
  "camera_set",
  "light_manage",
  "material_manage",
  "formula_stack_set",
  "workspace_list",
  "workspace_status",
  "workspace_diff",
  "workspace_archive",
  "workspace_delete",
  "workspace_upgrade",
  "render_submit",
  "render_status",
  "render_cancel",
  "animation_submit",
  "animation_status",
  "animation_cancel",
] as const;

export const ToolNameSchema = z.enum(TOOL_NAMES);
export type ToolName = z.infer<typeof ToolNameSchema>;

export const POLICY = Object.freeze({
  maxSceneBytes: 8 * 1024 * 1024,
  maxLineBytes: 64 * 1024,
  maxLines: 10_000,
  maxRecords: 10_000,
  previewDefaultWidth: 320,
  previewDefaultHeight: 240,
  previewMinDimension: 5,
  previewMaxDimension: 512,
  previewMaxPixels: 262_144,
  renderTimeoutMs: 120_000,
  probeTimeoutMs: 10_000,
  maxCaptureBytes: 64 * 1024,
  maxPngBytes: 64 * 1024 * 1024,
  maxWorkRootBytes: 1024 * 1024 * 1024,
  renderConcurrency: 1,
} as const);

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/, "Expected a lowercase SHA-256 value.");
const uuidSchema = z.uuid();

function hasSafeSegments(value: string, prefix: "templates" | "workspaces"): boolean {
  if (value.includes("\\") || value.includes(":") || value.includes("\0")) return false;
  const segments = value.split("/");
  if (segments[0] !== prefix || segments.some((segment) => segment.length === 0 || segment === "." || segment === ".." || segment.length > 255)) {
    return false;
  }
  return value.endsWith(".fract");
}

export const TemplateScenePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => hasSafeSegments(value, "templates"), "Expected a safe templates/.../.fract logical path.");

export const ManagedScenePathSchema = z
  .string()
  .min(1)
  .max(512)
  .refine((value) => {
    if (!hasSafeSegments(value, "workspaces")) return false;
    const segments = value.split("/");
    return segments.length === 3 && uuidSchema.safeParse(segments[1]).success;
  }, "Expected workspaces/<uuid>/<name>.fract.");

export const ScenePathSchema = z.union([TemplateScenePathSchema, ManagedScenePathSchema]);

const WINDOWS_RESERVED_NAMES = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i;
export const SafeBasenameSchema = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, "Only ASCII letters, digits, dot, underscore, and hyphen are allowed.")
  .refine((value) => !value.startsWith("-"), "A basename cannot start with a hyphen.")
  .refine((value) => !value.endsWith(".") && !value.endsWith(" "), "A basename cannot end with a dot or space.")
  .refine((value) => !WINDOWS_RESERVED_NAMES.test(value), "Windows device names are not allowed.");

export const MandelbulberProbeInputSchema = z.object({}).strict();

export const FractInspectInputSchema = z
  .object({
    scenePath: ScenePathSchema,
  })
  .strict();

export const FractCloneInputSchema = z
  .object({
    templatePath: TemplateScenePathSchema,
    destinationName: SafeBasenameSchema,
  })
  .strict();

const SafeEditSchema = z
  .object({
    section: z.literal("main_parameters"),
    name: z.enum(["detail_level", "image_width", "image_height"]),
    value: z.number().finite(),
  })
  .strict();

export const FractPatchSafeInputSchema = z
  .object({
    scenePath: ManagedScenePathSchema,
    expectedSha256: sha256Schema,
    edits: z.array(SafeEditSchema).min(1).max(3),
  })
  .strict()
  .superRefine((input, context) => {
    const names = input.edits.map((edit) => edit.name);
    if (new Set(names).size !== names.length) {
      context.addIssue({ code: "custom", path: ["edits"], message: "Each parameter may be edited once." });
    }

    for (const [index, edit] of input.edits.entries()) {
      if (edit.name === "detail_level" && (edit.value < 0.01 || edit.value > 2)) {
        context.addIssue({ code: "custom", path: ["edits", index, "value"], message: "detail_level must be between 0.01 and 2.0." });
      }
      if (edit.name !== "detail_level" && (!Number.isInteger(edit.value) || edit.value < 5 || edit.value > 512)) {
        context.addIssue({ code: "custom", path: ["edits", index, "value"], message: "Image dimensions must be integers between 5 and 512." });
      }
    }

    const width = input.edits.find((edit) => edit.name === "image_width")?.value;
    const height = input.edits.find((edit) => edit.name === "image_height")?.value;
    if ((width === undefined) !== (height === undefined)) {
      context.addIssue({ code: "custom", path: ["edits"], message: "image_width and image_height must be edited together." });
    } else if (width !== undefined && height !== undefined && width * height > POLICY.previewMaxPixels) {
      context.addIssue({ code: "custom", path: ["edits"], message: "Image dimensions exceed the preview pixel limit." });
    }
  });

export const FractValidateInputSchema = z
  .object({
    scenePath: ManagedScenePathSchema,
    expectedSha256: sha256Schema,
  })
  .strict();

export const FractRenderPreviewInputSchema = z
  .object({
    scenePath: ManagedScenePathSchema,
    expectedSha256: sha256Schema,
    width: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension).default(POLICY.previewDefaultWidth),
    height: z.int().min(POLICY.previewMinDimension).max(POLICY.previewMaxDimension).default(POLICY.previewDefaultHeight),
    outputName: SafeBasenameSchema,
  })
  .strict()
  .superRefine((input, context) => {
    if (input.width * input.height > POLICY.previewMaxPixels) {
      context.addIssue({ code: "custom", path: ["width", "height"], message: "Preview dimensions exceed the pixel limit." });
    }
  });

export const DIAGNOSTIC_CODES = [
  "CONFIG_MISSING",
  "CONFIG_INVALID_PATH",
  "CONFIG_INVALID_HASH",
  "CONFIG_INCOMPLETE_EXECUTABLE",
  "CONFIG_EXECUTABLE_OUTSIDE_ROOT",
  "CONFIG_OVERLAPPING_ROOTS",
  "CONFIG_INVALID_PROFILE",
  "CONFIG_INVALID_LIMIT",
  "PATH_INVALID_LOGICAL",
  "CONFIG_INCOMPLETE_SUPERVISOR",
  "PATH_ESCAPE",
  "PATH_LINK_REJECTED",
  "PATH_WRONG_TYPE",
  "SCENE_INVALID_HEADER",
  "SCENE_UNSUPPORTED_VERSION",
  "SCENE_MALFORMED_RECORD",
  "SCENE_DUPLICATE_RECORD",
  "SCENE_RESOURCE_LIMIT",
  "PATCH_STALE_HASH",
  "PATCH_UNSUPPORTED_PARAMETER",
  "PATCH_INVALID_VALUE",
  "VALIDATION_FAILED",
  "VALIDATION_UNAPPROVED_DELTA",
  "VALIDATION_UNSAFE_CONTENT",
  "EXECUTABLE_UNAVAILABLE",
  "EXECUTABLE_IDENTITY_CHANGED",
  "EXECUTABLE_VERSION_MISMATCH",
  "PROCESS_SPAWN_FAILED",
  "PROCESS_TIMEOUT",
  "PROCESS_NONZERO_EXIT",
  "PROCESS_OUTPUT_TRUNCATED",
  "ARTIFACT_MISSING",
  "ARTIFACT_INVALID_PNG",
  "ARTIFACT_DIMENSION_MISMATCH",
  "ARTIFACT_UNEXPECTED_FILE",
  "POLICY_BUSY",
  "POLICY_QUOTA_EXCEEDED",
  "POLICY_UNSUPPORTED_CAPABILITY",
  "WORKSPACE_NOT_FOUND",
  "WORKSPACE_ARCHIVED",
  "WORKSPACE_STALE_REVISION",
  "WORKSPACE_UPGRADE_REQUIRED",
  "WORKSPACE_DELETE_TOKEN_INVALID",
  "WORKSPACE_QUARANTINED",
  "RESOURCE_NOT_FOUND",
  "JOB_NOT_FOUND",
  "JOB_NOT_CANCELLABLE",
  "JOB_INTERRUPTED",
  "JOB_PERSISTENCE_FAILED",
  "JOB_TRANSACTION_FAILED",
  "JOB_IDEMPOTENCY_CONFLICT",
  "SUPERVISOR_UNAVAILABLE",
  "SUPERVISOR_IDENTITY_CHANGED",
  "SUPERVISOR_HOST_UNSAFE",
  "ENCODER_UNAVAILABLE",
  "ENCODER_IDENTITY_CHANGED",
  "ARTIFACT_INVALID_MP4",
  "ARTIFACT_VIDEO_MISMATCH",
  "ANIMATION_INTERRUPTED",
  "INTERNAL_FAILURE",
] as const;

export const DiagnosticCodeSchema = z.enum(DIAGNOSTIC_CODES);
export type DiagnosticCode = z.infer<typeof DiagnosticCodeSchema>;

export const DiagnosticSchema = z
  .object({
    severity: z.enum(["info", "warning", "error"]),
    code: DiagnosticCodeSchema,
    message: z.string().max(1024),
    source: z.enum(["server", "static-validator", "process"]),
  })
  .strict();

const ManagedLogPathSchema = z
  .string()
  .max(512)
  .refine((value) => {
    const segments = value.split("/");
    return (
      segments.length === 4 &&
      segments[0] === "workspaces" &&
      uuidSchema.safeParse(segments[1]).success &&
      segments[2] === "output" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*\.log$/.test(segments[3] ?? "")
    );
  }, "Expected workspaces/<uuid>/output/<name>.log.");

const ManagedPngPathSchema = z
  .string()
  .max(512)
  .refine((value) => {
    const segments = value.split("/");
    return (
      segments.length === 4 &&
      segments[0] === "workspaces" &&
      uuidSchema.safeParse(segments[1]).success &&
      segments[2] === "output" &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*\.png$/.test(segments[3] ?? "")
    );
  }, "Expected workspaces/<uuid>/output/<name>.png.");

const SceneMetadataSchema = z
  .object({
    path: ScenePathSchema,
    sha256: sha256Schema,
    sizeBytes: z.int().nonnegative(),
  })
  .strict();

const ProcessMetadataSchema = z
  .object({
    started: z.boolean(),
    exitCode: z.int().nullable(),
    durationMs: z.int().nonnegative(),
    timedOut: z.boolean(),
    stdout: z.string().max(POLICY.maxCaptureBytes),
    stderr: z.string().max(POLICY.maxCaptureBytes),
    stdoutTruncated: z.boolean(),
    stderrTruncated: z.boolean(),
    logPath: ManagedLogPathSchema.optional(),
  })
  .strict();

const ArtifactMetadataSchema = z
  .object({
    path: ManagedPngPathSchema,
    sha256: sha256Schema,
    sizeBytes: z.int().positive(),
    mediaType: z.literal("image/png"),
    width: z.int().positive(),
    height: z.int().positive(),
  })
  .strict();

export const BaseResultSchema = z
  .object({
    ok: z.boolean(),
    operationId: uuidSchema,
    mandelbulberVersion: z.literal("2.34").nullable(),
    diagnostics: z.array(DiagnosticSchema).max(100),
    scene: SceneMetadataSchema.optional(),
    process: ProcessMetadataSchema.optional(),
    artifacts: z.array(ArtifactMetadataSchema).max(1).optional(),
  })
  .strict();

export const MandelbulberProbeOutputSchema = BaseResultSchema.extend({
  probe: z
    .object({
      available: z.boolean(),
      configuredPathId: z.string().max(128).nullable(),
      versionOutput: z.string().max(POLICY.maxCaptureBytes),
      versionMatched: z.boolean(),
      implementationBaselineCommit: z.literal("109fd69ae62f81ef199575d201a7f381fa5a5744"),
      executableSha256: sha256Schema.nullable(),
      build: z
        .object({
          openclEvidence: z.enum(["compiled", "not-compiled", "unknown"]),
          mvpMode: z.literal("cpu-only"),
        })
        .strict(),
      capabilities: z
        .object({
          inspect: z.literal(true),
          targetedPatch: z.literal(true),
          staticValidation: z.literal(true),
          stillPreview: z.boolean(),
          animations: z.literal(false),
          queues: z.literal(false),
          netrender: z.literal(false),
          gpu: z.literal(false),
        })
        .strict(),
    })
    .strict().optional(),
}).strict();

const RawRecordSchema = z
  .object({
    name: z.string().max(256),
    rawValue: z.string().max(POLICY.maxLineBytes),
    line: z.int().positive(),
    scriptPresent: z.boolean(),
  })
  .strict();

export const FractInspectOutputSchema = BaseResultSchema.extend({
  inspection: z
    .object({
      header: z
        .object({
          identifier: z.string().max(128),
          fileVersion: z.number().nonnegative(),
          format: z.enum(["condensed", "full", "application"]),
        })
        .strict(),
      sections: z.array(
        z
          .object({
            name: z.string().max(256),
            line: z.int().positive(),
            records: z.array(RawRecordSchema).max(POLICY.maxRecords),
          })
          .strict(),
      ),
      duplicateKeys: z.array(z.string().max(512)).max(POLICY.maxRecords),
      validationStrength: z.literal("lexical"),
    })
    .strict().optional(),
}).strict();

export const FractCloneOutputSchema = BaseResultSchema.extend({
  clone: z
    .object({
      workspaceId: uuidSchema,
      templatePath: TemplateScenePathSchema,
      templateSha256: sha256Schema,
      destinationSha256: sha256Schema,
      bytesIdentical: z.boolean(),
      manifestVersion: z.union([z.literal(1), z.literal(2)]),
    })
    .strict().optional(),
}).strict();

export const FractPatchSafeOutputSchema = BaseResultSchema.extend({
  patch: z
    .object({
      previousSha256: sha256Schema,
      newSha256: sha256Schema,
      revision: z.int().positive(),
      edits: z.array(
        z
          .object({
            section: z.literal("main_parameters"),
            name: z.enum(["detail_level", "image_width", "image_height"]),
            before: z.string().max(128),
            after: z.string().max(128),
          })
          .strict(),
      ),
      unrelatedBytesPreserved: z.boolean(),
    })
    .strict().optional(),
}).strict();

export const FractValidateOutputSchema = BaseResultSchema.extend({
  validation: z
    .object({
      validForMvpPreview: z.boolean(),
      validationStrength: z.literal("static-subset"),
      checks: z.array(
        z
          .object({
            name: z.string().max(128),
            passed: z.boolean(),
          })
          .strict(),
      ),
    })
    .strict().optional(),
}).strict();

export const FractRenderPreviewOutputSchema = BaseResultSchema.extend({
  render: z
    .object({
      requestedWidth: z.int().min(POLICY.previewMinDimension).max(HARD_PRODUCTION_LIMITS.maxDimension),
      requestedHeight: z.int().min(POLICY.previewMinDimension).max(HARD_PRODUCTION_LIMITS.maxDimension),
      format: z.literal("png"),
      validationStrength: z.literal("static-subset"),
    })
    .strict().optional(),
}).strict();

export type MandelbulberProbeInput = z.infer<typeof MandelbulberProbeInputSchema>;
export type FractInspectInput = z.infer<typeof FractInspectInputSchema>;
export type FractCloneInput = z.infer<typeof FractCloneInputSchema>;
export type FractPatchSafeInput = z.infer<typeof FractPatchSafeInputSchema>;
export type FractValidateInput = z.infer<typeof FractValidateInputSchema>;
export type FractRenderPreviewInput = z.infer<typeof FractRenderPreviewInputSchema>;
export type Diagnostic = z.infer<typeof DiagnosticSchema>;
export type BaseResult = z.infer<typeof BaseResultSchema>;

