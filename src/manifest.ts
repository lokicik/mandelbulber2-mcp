import { createHash } from "node:crypto";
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
  operation: z.enum(["replace", "insert", "remove", "insert-section"]).default("replace"),
  section: z.string().regex(/^(?:main_parameters|fractal_[1-9])$/),
  name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128),
  before: z.string().max(64 * 1024),
  after: z.string().max(64 * 1024),
  previousSha256: Sha256Schema,
  newSha256: Sha256Schema,
  previousJournalHash: Sha256Schema.nullable().optional(),
  journalHash: Sha256Schema.optional(),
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
  kind: z.enum(["image", "log", "video"]),
  logicalPath: z.string().max(512),
  sha256: Sha256Schema,
  sizeBytes: z.int().positive(),
  mediaType: z.enum(["image/png", "text/plain", "video/mp4"]),
  createdAt: z.iso.datetime({ offset: true }),
  sceneSha256: Sha256Schema,
  producer: z.object({
    kind: z.literal("job"),
    jobId: z.uuid(),
    operationId: z.uuid(),
  }).strict().optional(),
  width: z.int().positive().optional(),
  height: z.int().positive().optional(),
  durationMs: z.int().positive().optional(),
  fps: z.int().positive().optional(),
  frameCount: z.int().positive().optional(),
}).strict().superRefine((artifact, context) => {
  const videoFields = [artifact.durationMs, artifact.fps, artifact.frameCount];
  if (artifact.kind === "image" && (artifact.mediaType !== "image/png" || artifact.width === undefined || artifact.height === undefined || videoFields.some((value) => value !== undefined))) {
    context.addIssue({ code: "custom", path: ["kind"], message: "Image artifact metadata is inconsistent." });
  }
  if (artifact.kind === "log" && (artifact.mediaType !== "text/plain" || artifact.width !== undefined || artifact.height !== undefined || videoFields.some((value) => value !== undefined))) {
    context.addIssue({ code: "custom", path: ["kind"], message: "Log artifact metadata is inconsistent." });
  }
  if (artifact.kind === "video" && (artifact.mediaType !== "video/mp4" || artifact.width === undefined || artifact.height === undefined || videoFields.some((value) => value === undefined))) {
    context.addIssue({ code: "custom", path: ["kind"], message: "Video artifact metadata is inconsistent." });
  }
});

export const WorkspaceManifestV2Schema = ManifestCoreSchema.extend({
  manifestVersion: z.literal(2),
  adapterId: z.literal(ADAPTER_ID),
  catalogVersion: z.union([z.literal(1), z.literal(CATALOG_VERSION)]),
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

export type JournalEditInput = Omit<ManifestEdit, "previousJournalHash" | "journalHash">;

function journalHash(edit: JournalEditInput, previousJournalHash: string | null): string {
  return createHash("sha256").update(JSON.stringify({
    revision: edit.revision, timestamp: edit.timestamp, operation: edit.operation,
    section: edit.section, name: edit.name, before: edit.before, after: edit.after,
    previousSha256: edit.previousSha256, newSha256: edit.newSha256, previousJournalHash,
  })).digest("hex");
}

export function appendJournalEdits(existing: readonly ManifestEdit[], additions: readonly JournalEditInput[]): ManifestEdit[] {
  const result = [...existing];
  let previous = result.at(-1)?.journalHash ?? null;
  for (const addition of additions) {
    const next = ManifestEditSchema.parse({ ...addition, previousJournalHash: previous, journalHash: journalHash(addition, previous) });
    result.push(next); previous = next.journalHash ?? null;
  }
  return result;
}

function verifyJournal(manifest: WorkspaceManifest): void {
  if (manifest.manifestVersion !== 2 || manifest.catalogVersion !== CATALOG_VERSION) return;
  let previous: string | null = null;
  for (const edit of manifest.edits) {
    if (edit.previousJournalHash !== previous || edit.journalHash !== journalHash(edit, previous)) throw new Error("The workspace revision journal is invalid.");
    previous = edit.journalHash;
  }
}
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

export function requireCatalogV2(manifest: WorkspaceManifest): WorkspaceManifestV2 {
  const current = requireManifestV2(manifest);
  if (current.catalogVersion !== CATALOG_VERSION) throw new Error("WORKSPACE_UPGRADE_REQUIRED");
  return current;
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
    const manifest = WorkspaceManifestSchema.parse(JSON.parse(admitted.bytes.toString("utf8")));
    verifyJournal(manifest);
    return manifest;
  } catch {
    throw new Error("The workspace manifest is invalid.");
  }
}
