import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION } from "./adapters.js";
import { ManagedScenePathSchema, TemplateScenePathSchema } from "./contracts.js";
import type { FileIdentity, FilesystemPolicy } from "./fs-policy.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const FileIdentitySchema = z.object({
  device: z.string(), inode: z.string(), sizeBytes: z.int().nonnegative(), modifiedNs: z.string(),
}).strict();

export const ManifestEditSchema = z.object({
  revision: z.int().positive(),
  timestamp: z.iso.datetime({ offset: true }),
  section: z.literal("main_parameters"),
  name: z.enum([
    "detail_level", "image_width", "image_height",
    "camera", "target", "camera_top", "camera_rotation",
    "camera_distance_to_target", "fov", "perspective_type",
  ]),
  before: z.string(),
  after: z.string(),
  previousSha256: Sha256Schema,
  newSha256: Sha256Schema,
}).strict();

const ManifestCoreSchema = z.object({
  workspaceId: z.uuid(),
  createdAt: z.iso.datetime({ offset: true }),
  template: z.object({
    logicalPath: TemplateScenePathSchema,
    sha256: Sha256Schema,
    identity: FileIdentitySchema,
  }).strict(),
  scene: z.object({
    logicalPath: ManagedScenePathSchema,
    initialSha256: Sha256Schema,
    currentSha256: Sha256Schema,
    revision: z.int().nonnegative(),
  }).strict(),
  edits: z.array(ManifestEditSchema).max(100),
});

export const WorkspaceManifestV1Schema = ManifestCoreSchema.extend({
  manifestVersion: z.literal(1),
}).strict();

export const ManifestArtifactSchema = z.object({
  artifactId: z.uuid(),
  kind: z.enum(["image", "log"]),
  logicalPath: z.string().max(512),
  sha256: Sha256Schema,
  sizeBytes: z.int().positive(),
  mediaType: z.enum(["image/png", "text/plain"]),
  createdAt: z.iso.datetime({ offset: true }),
  sceneSha256: Sha256Schema,
  producer: z.object({
    kind: z.literal("job"),
    jobId: z.uuid(),
    operationId: z.uuid(),
  }).strict().optional(),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
}).strict();

export const WorkspaceManifestV2Schema = ManifestCoreSchema.extend({
  manifestVersion: z.literal(2),
  adapterId: z.literal(ADAPTER_ID),
  catalogVersion: z.literal(CATALOG_VERSION),
  capabilityProfile: z.literal("preview"),
  lifecycle: z.object({
    state: z.enum(["active", "archived", "quarantined"]),
    archivedAt: z.iso.datetime({ offset: true }).optional(),
    quarantinedAt: z.iso.datetime({ offset: true }).optional(),
    quarantineReason: z.enum(["job-transaction-conflict"]).optional(),
  }).strict(),
  artifacts: z.array(ManifestArtifactSchema).max(1_000),
}).strict();

export const WorkspaceManifestSchema = z.discriminatedUnion("manifestVersion", [
  WorkspaceManifestV1Schema,
  WorkspaceManifestV2Schema,
]);

export type WorkspaceManifestV1 = z.infer<typeof WorkspaceManifestV1Schema>;
export type WorkspaceManifestV2 = z.infer<typeof WorkspaceManifestV2Schema>;
export type WorkspaceManifest = z.infer<typeof WorkspaceManifestSchema>;
export type ManifestEdit = z.infer<typeof ManifestEditSchema>;
export type ManifestArtifact = z.infer<typeof ManifestArtifactSchema>;

export function createManifest(input: {
  workspaceId: string;
  templatePath: string;
  templateSha256: string;
  templateIdentity: FileIdentity;
  scenePath: string;
}): WorkspaceManifestV2 {
  return WorkspaceManifestV2Schema.parse({
    manifestVersion: 2,
    adapterId: ADAPTER_ID,
    catalogVersion: CATALOG_VERSION,
    capabilityProfile: "preview",
    workspaceId: input.workspaceId,
    createdAt: new Date().toISOString(),
    template: { logicalPath: input.templatePath, sha256: input.templateSha256, identity: input.templateIdentity },
    scene: {
      logicalPath: input.scenePath,
      initialSha256: input.templateSha256,
      currentSha256: input.templateSha256,
      revision: 0,
    },
    lifecycle: { state: "active" },
    edits: [],
    artifacts: [],
  });
}

export function requireManifestV2(manifest: WorkspaceManifest): WorkspaceManifestV2 {
  if (manifest.manifestVersion !== 2) throw new Error("WORKSPACE_UPGRADE_REQUIRED");
  return manifest;
}

function manifestPath(workspaceId: string): string {
  return `workspaces/${workspaceId}/manifest.json`;
}

function encode(manifest: WorkspaceManifest): Buffer {
  return Buffer.from(`${JSON.stringify(WorkspaceManifestSchema.parse(manifest), null, 2)}\n`, "utf8");
}

export async function writeNewManifest(policy: FilesystemPolicy, manifest: WorkspaceManifest): Promise<void> {
  await policy.writeNewManaged(manifestPath(manifest.workspaceId), encode(manifest));
}

export async function replaceManifest(policy: FilesystemPolicy, manifest: WorkspaceManifest): Promise<void> {
  await policy.replaceManaged(manifestPath(manifest.workspaceId), encode(manifest));
}

export async function readManifest(policy: FilesystemPolicy, workspaceId: string): Promise<WorkspaceManifest> {
  const admitted = await policy.readManaged(manifestPath(workspaceId));
  try {
    return WorkspaceManifestSchema.parse(JSON.parse(admitted.bytes.toString("utf8")));
  } catch {
    throw new Error("The workspace manifest is invalid.");
  }
}
