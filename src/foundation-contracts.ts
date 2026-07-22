import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import {
  BaseResultSchema,
  ManagedScenePathSchema,
  SafeBasenameSchema,
  TemplateScenePathSchema,
} from "./contracts.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const WorkspaceIdSchema = z.uuid();
const CursorSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/);
const PageInput = {
  cursor: CursorSchema.optional(),
  limit: z.int().min(1).max(100).default(25),
};

export const TemplateListInputSchema = z.object(PageInput).strict();
export const SceneSchemaInputSchema = z.object({
  adapterId: z.literal(ADAPTER_ID).default(ADAPTER_ID),
  category: z.enum(["image-dimensions", "render-quality", "camera"]).optional(),
  name: z.enum([
    "detail_level", "image_width", "image_height", "camera", "target", "camera_top",
    "camera_rotation", "camera_distance_to_target", "fov", "perspective_type",
  ]).optional(),
  ...PageInput,
}).strict();
export const WorkspaceListInputSchema = z.object(PageInput).strict();
export const WorkspaceStatusInputSchema = z.object({ workspaceId: WorkspaceIdSchema }).strict();
export const WorkspaceDiffInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
}).strict();
export const WorkspaceArchiveInputSchema = WorkspaceDiffInputSchema;
export const WorkspaceDeleteInputSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  deletionToken: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const WorkspaceUpgradeInputSchema = z.object({
  scenePath: ManagedScenePathSchema,
  expectedSha256: Sha256Schema,
  expectedRevision: z.int().nonnegative(),
  destinationName: SafeBasenameSchema,
}).strict();

const PaginationSchema = z.object({
  nextCursor: CursorSchema.nullable(),
}).strict();

export const TemplateListOutputSchema = BaseResultSchema.extend({
  templates: z.array(z.object({
    logicalPath: TemplateScenePathSchema,
    sha256: Sha256Schema,
    sizeBytes: z.int().nonnegative(),
  }).strict()).max(100).optional(),
  pagination: PaginationSchema.optional(),
}).strict();

const SourceAnchorSchema = z.object({
  path: z.string().max(512),
  symbol: z.string().max(128),
  line: z.int().positive(),
}).strict();

export const ParameterDescriptorSchema = z.object({
  canonicalName: z.enum([
    "detail_level", "image_width", "image_height", "camera", "target", "camera_top",
    "camera_rotation", "camera_distance_to_target", "fov", "perspective_type",
  ]),
  category: z.enum(["image-dimensions", "render-quality", "camera"]),
  section: z.literal("main_parameters"),
  type: z.enum(["integer", "number", "vector3", "enum"]),
  default: z.union([z.number().finite(), z.string(), z.tuple([z.number(), z.number(), z.number()])]),
  upstreamBounds: z.object({ minimum: z.number().finite(), maximum: z.number().finite() }).strict().nullable(),
  mcpBounds: z.object({ minimum: z.number().finite(), maximum: z.number().finite() }).strict().nullable(),
  enumValues: z.array(z.string()).max(64).nullable(),
  serialization: z.enum(["decimal-invariant", "vector3-locale", "enum-name"]),
  formulaApplicability: z.literal("all"),
  riskTier: z.enum(["preview", "creative"]),
  mutability: z.enum(["existing-unique-unscripted", "semantic-camera-only"]),
  sourceAnchors: z.array(SourceAnchorSchema).min(1).max(8),
}).strict();

export const SceneSchemaOutputSchema = BaseResultSchema.extend({
  schema: z.object({
    adapterId: z.literal(ADAPTER_ID),
    catalogVersion: z.literal(1),
    descriptors: z.array(ParameterDescriptorSchema).max(100),
  }).strict().optional(),
  pagination: PaginationSchema.optional(),
}).strict();

export const WorkspaceSummarySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  manifestVersion: z.union([z.literal(1), z.literal(2)]),
  adapterId: z.literal(ADAPTER_ID).nullable(),
  state: z.enum(["active", "archived", "quarantined", "legacy"]),
  scenePath: ManagedScenePathSchema,
  sceneSha256: Sha256Schema,
  revision: z.int().nonnegative(),
  createdAt: z.iso.datetime({ offset: true }),
  artifactCount: z.int().nonnegative(),
}).strict();

export const WorkspaceListOutputSchema = BaseResultSchema.extend({
  workspaces: z.array(WorkspaceSummarySchema).max(100).optional(),
  pagination: PaginationSchema.optional(),
}).strict();

export const WorkspaceStatusOutputSchema = BaseResultSchema.extend({
  workspace: WorkspaceSummarySchema.extend({
    templatePath: TemplateScenePathSchema,
    templateSha256: Sha256Schema,
    catalogVersion: z.literal(1).nullable(),
    capabilityProfile: z.literal("preview").nullable(),
    artifacts: z.array(z.object({
      artifactId: z.uuid(),
      kind: z.enum(["image", "log"]),
      mediaType: z.enum(["image/png", "text/plain"]),
      sha256: Sha256Schema,
      sizeBytes: z.int().positive(),
      createdAt: z.iso.datetime({ offset: true }),
    }).strict()).max(1_000),
  }).strict().optional(),
}).strict();

const ManifestEditOutputSchema = z.object({
  revision: z.int().positive(),
  timestamp: z.iso.datetime({ offset: true }),
  section: z.literal("main_parameters"),
  name: z.enum([
    "detail_level", "image_width", "image_height", "camera", "target", "camera_top",
    "camera_rotation", "camera_distance_to_target", "fov", "perspective_type",
  ]),
  before: z.string().max(128),
  after: z.string().max(128),
  previousSha256: Sha256Schema,
  newSha256: Sha256Schema,
}).strict();

export const WorkspaceDiffOutputSchema = BaseResultSchema.extend({
  diff: z.object({
    workspaceId: WorkspaceIdSchema,
    templateSha256: Sha256Schema,
    currentSha256: Sha256Schema,
    revision: z.int().nonnegative(),
    edits: z.array(ManifestEditOutputSchema).max(100),
    bytePreservingOutsideApprovedValues: z.literal(true),
  }).strict().optional(),
}).strict();

export const WorkspaceArchiveOutputSchema = BaseResultSchema.extend({
  archive: z.object({
    workspaceId: WorkspaceIdSchema,
    state: z.literal("archived"),
    deletionToken: z.string().regex(/^[a-f0-9]{64}$/),
    expiresAt: z.iso.datetime({ offset: true }),
  }).strict().optional(),
}).strict();

export const WorkspaceDeleteOutputSchema = BaseResultSchema.extend({
  deletion: z.object({
    workspaceId: WorkspaceIdSchema,
    deleted: z.literal(true),
  }).strict().optional(),
}).strict();

export const WorkspaceUpgradeOutputSchema = BaseResultSchema.extend({
  upgrade: z.object({
    sourceWorkspaceId: WorkspaceIdSchema,
    destinationWorkspaceId: WorkspaceIdSchema,
    sourceManifestVersion: z.literal(1),
    destinationManifestVersion: z.literal(2),
    destinationScenePath: ManagedScenePathSchema,
    destinationSha256: Sha256Schema,
    revision: z.int().nonnegative(),
  }).strict().optional(),
}).strict();

export type TemplateListInput = z.infer<typeof TemplateListInputSchema>;
export type SceneSchemaInput = z.infer<typeof SceneSchemaInputSchema>;
export type WorkspaceListInput = z.infer<typeof WorkspaceListInputSchema>;
export type WorkspaceStatusInput = z.infer<typeof WorkspaceStatusInputSchema>;
export type WorkspaceDiffInput = z.infer<typeof WorkspaceDiffInputSchema>;
export type WorkspaceArchiveInput = z.infer<typeof WorkspaceArchiveInputSchema>;
export type WorkspaceDeleteInput = z.infer<typeof WorkspaceDeleteInputSchema>;
export type WorkspaceUpgradeInput = z.infer<typeof WorkspaceUpgradeInputSchema>;
