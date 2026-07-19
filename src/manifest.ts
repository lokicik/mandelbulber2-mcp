import { z } from "zod";
import { ManagedScenePathSchema, TemplateScenePathSchema } from "./contracts.js";
import type { FileIdentity, FilesystemPolicy } from "./fs-policy.js";

const Sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const FileIdentitySchema = z.object({
  device: z.string(), inode: z.string(), sizeBytes: z.int().nonnegative(), modifiedNs: z.string(),
}).strict();

const ManifestEditSchema = z.object({
  revision: z.int().positive(),
  timestamp: z.iso.datetime({ offset: true }),
  section: z.literal("main_parameters"),
  name: z.enum(["detail_level", "image_width", "image_height"]),
  before: z.string(),
  after: z.string(),
  previousSha256: Sha256Schema,
  newSha256: Sha256Schema,
}).strict();

export const WorkspaceManifestSchema = z.object({
  manifestVersion: z.literal(1),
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
}).strict();

export type WorkspaceManifest = z.infer<typeof WorkspaceManifestSchema>;
export type ManifestEdit = z.infer<typeof ManifestEditSchema>;

export function createManifest(input: {
  workspaceId: string;
  templatePath: string;
  templateSha256: string;
  templateIdentity: FileIdentity;
  scenePath: string;
}): WorkspaceManifest {
  return WorkspaceManifestSchema.parse({
    manifestVersion: 1,
    workspaceId: input.workspaceId,
    createdAt: new Date().toISOString(),
    template: { logicalPath: input.templatePath, sha256: input.templateSha256, identity: input.templateIdentity },
    scene: {
      logicalPath: input.scenePath,
      initialSha256: input.templateSha256,
      currentSha256: input.templateSha256,
      revision: 0,
    },
    edits: [],
  });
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
