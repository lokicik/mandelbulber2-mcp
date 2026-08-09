import { randomUUID } from "node:crypto";
import { lstat, readdir, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION, descriptorCatalog } from "./adapters.js";
import type {
  SceneSchemaInput,
  TemplateListInput,
  WorkspaceListInput,
  WorkspaceUpgradeInput,
} from "./foundation-contracts.js";
import type { AdmittedFile, FilesystemPolicy } from "./fs-policy.js";
import {
  readManifest,
  ManifestArtifactSchema,
  replaceManifest,
  requireManifestV2,
  WorkspaceManifestV2Schema,
  type ManifestArtifact,
  type WorkspaceManifest,
  type WorkspaceManifestV2,
} from "./manifest.js";
import type { SceneStore } from "./scene-store.js";
import { withWorkspaceLock } from "./workspace-lock.js";

const WorkspaceIdSchema = z.uuid();
const MAX_LIST_SCAN = 10_000;
type LegacyPatchName = "detail_level" | "image_width" | "image_height";
function isLegacyPatchName(name: string): name is LegacyPatchName {
  return name === "detail_level" || name === "image_width" || name === "image_height";
}

function encodeCursor(offset: number): string {
  return Buffer.from(`v1:${offset}`, "utf8").toString("base64url");
}

function decodeCursor(cursor: string | undefined): number {
  if (cursor === undefined) return 0;
  let decoded: string;
  try { decoded = Buffer.from(cursor, "base64url").toString("utf8"); }
  catch { throw new Error("PATH_INVALID_LOGICAL"); }
  if (!/^v1:\d+$/.test(decoded)) throw new Error("PATH_INVALID_LOGICAL");
  const offset = Number(decoded.slice(3));
  if (!Number.isSafeInteger(offset) || offset < 0 || offset > MAX_LIST_SCAN) {
    throw new Error("PATH_INVALID_LOGICAL");
  }
  return offset;
}

function page<T>(items: readonly T[], cursor: string | undefined, limit: number): {
  readonly items: readonly T[];
  readonly nextCursor: string | null;
} {
  const offset = decodeCursor(cursor);
  if (offset > items.length) throw new Error("PATH_INVALID_LOGICAL");
  const selected = items.slice(offset, offset + limit);
  const nextOffset = offset + selected.length;
  return { items: selected, nextCursor: nextOffset < items.length ? encodeCursor(nextOffset) : null };
}

function summary(manifest: WorkspaceManifest) {
  return {
    workspaceId: manifest.workspaceId,
    manifestVersion: manifest.manifestVersion,
    adapterId: manifest.manifestVersion === 2 ? manifest.adapterId : null,
    state: manifest.manifestVersion === 2 ? manifest.lifecycle.state : "legacy" as const,
    scenePath: manifest.scene.logicalPath,
    sceneSha256: manifest.scene.currentSha256,
    revision: manifest.scene.revision,
    createdAt: manifest.createdAt,
    artifactCount: manifest.manifestVersion === 2 ? manifest.artifacts.length : 0,
  };
}

function requireArtifactPath(logicalPath: string, workspaceId: string, kind: "image" | "log" | "video"): void {
  const segments = logicalPath.split("/");
  const extension = kind === "image" ? ".png" : kind === "video" ? ".mp4" : ".log";
  if (segments.length !== 4 || segments[0] !== "workspaces" || segments[1] !== workspaceId ||
      segments[2] !== "output" || !segments[3]?.toLocaleLowerCase("en-US").endsWith(extension)) {
    throw new Error("PATH_ESCAPE");
  }
}

export class FoundationStore {
  constructor(readonly policy: FilesystemPolicy, readonly scenes: SceneStore) {}

  schema(input: SceneSchemaInput) {
    const catalog = [...descriptorCatalog(input)].sort((left, right) =>
      left.canonicalName.localeCompare(right.canonicalName, "en"));
    const selected = page(catalog, input.cursor, input.limit);
    return {
      adapterId: ADAPTER_ID,
      catalogVersion: CATALOG_VERSION,
      descriptors: selected.items,
      nextCursor: selected.nextCursor,
    };
  }

  async listTemplates(input: TemplateListInput) {
    const discovered: string[] = [];
    let scanned = 0;
    const pending: Array<{ absolute: string; relative: string }> = [{ absolute: this.policy.templateRoot, relative: "" }];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) break;
      const entries = await readdir(current.absolute, { withFileTypes: true });
      for (const entry of entries) {
        if (++scanned > MAX_LIST_SCAN) throw new Error("SCENE_RESOURCE_LIMIT");
        if (entry.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
        const relative = current.relative.length === 0 ? entry.name : `${current.relative}/${entry.name}`;
        if (entry.isDirectory()) pending.push({ absolute: path.join(current.absolute, entry.name), relative });
        else if (entry.isFile() && entry.name.toLocaleLowerCase("en-US").endsWith(".fract")) discovered.push(`templates/${relative}`);
      }
    }
    discovered.sort((left, right) => left.localeCompare(right, "en"));
    const selected = page(discovered, input.cursor, input.limit);
    const templates = [];
    for (const logicalPath of selected.items) {
      const admitted = await this.policy.readTemplate(logicalPath);
      templates.push({ logicalPath, sha256: admitted.sha256, sizeBytes: admitted.bytes.length });
    }
    return { templates, nextCursor: selected.nextCursor };
  }

  async listWorkspaces(input: WorkspaceListInput) {
    const ids = await this.workspaceIds();
    const selected = page(ids, input.cursor, input.limit);
    const workspaces = [];
    for (const workspaceId of selected.items) workspaces.push(summary(await readManifest(this.policy, workspaceId)));
    return { workspaces, nextCursor: selected.nextCursor };
  }

  async status(workspaceId: string) {
    const manifest = await readManifest(this.policy, workspaceId);
    const scene = await this.policy.readManaged(manifest.scene.logicalPath);
    if (scene.sha256 !== manifest.scene.currentSha256) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    return {
      ...summary(manifest),
      templatePath: manifest.template.logicalPath,
      templateSha256: manifest.template.sha256,
      catalogVersion: manifest.manifestVersion === 2 ? manifest.catalogVersion : null,
      capabilityProfile: manifest.manifestVersion === 2 ? manifest.capabilityProfile : null,
      artifacts: manifest.manifestVersion === 2 ? manifest.artifacts.map((artifact) => ({
        artifactId: artifact.artifactId,
        kind: artifact.kind,
        mediaType: artifact.mediaType,
        sha256: artifact.sha256,
        sizeBytes: artifact.sizeBytes,
        createdAt: artifact.createdAt,
      })) : [],
    };
  }

  async diff(workspaceId: string, expectedSha256: string, expectedRevision: number) {
    const manifest = await readManifest(this.policy, workspaceId);
    if (manifest.scene.revision !== expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    await this.scenes.requireProvenance(manifest.scene.logicalPath, expectedSha256, false);
    return {
      workspaceId,
      templateSha256: manifest.template.sha256,
      currentSha256: manifest.scene.currentSha256,
      revision: manifest.scene.revision,
      edits: manifest.edits,
      bytePreservingOutsideApprovedValues: true as const,
    };
  }

  async archive(workspaceId: string, expectedSha256: string, expectedRevision: number): Promise<WorkspaceManifestV2> {
    return withWorkspaceLock(workspaceId, () => this.archiveUnlocked(workspaceId, expectedSha256, expectedRevision));
  }

  private async archiveUnlocked(workspaceId: string, expectedSha256: string, expectedRevision: number): Promise<WorkspaceManifestV2> {
    const current = await readManifest(this.policy, workspaceId);
    const manifest = requireManifestV2(current);
    if (manifest.scene.revision !== expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    if (manifest.lifecycle.state === "archived") {
      await this.scenes.requireProvenance(manifest.scene.logicalPath, expectedSha256, false);
      return manifest;
    }
    await this.scenes.requireProvenance(manifest.scene.logicalPath, expectedSha256);
    const updated = WorkspaceManifestV2Schema.parse({
      ...manifest,
      lifecycle: { state: "archived", archivedAt: new Date().toISOString() },
    });
    await replaceManifest(this.policy, updated);
    return updated;
  }

  async deleteArchived(workspaceId: string): Promise<void> {
    return withWorkspaceLock(workspaceId, () => this.deleteArchivedUnlocked(workspaceId));
  }

  private async deleteArchivedUnlocked(workspaceId: string): Promise<void> {
    const manifest = requireManifestV2(await readManifest(this.policy, workspaceId));
    if (manifest.lifecycle.state !== "archived") throw new Error("WORKSPACE_ARCHIVED");
    const root = this.policy.managedPath(`workspaces/${workspaceId}`);
    const pending = [root];
    let seen = 0;
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) break;
      const currentStats = await lstat(current, { bigint: true });
      if (currentStats.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
      if (!currentStats.isDirectory()) throw new Error("PATH_WRONG_TYPE");
      for (const entry of await readdir(current, { withFileTypes: true })) {
        if (++seen > MAX_LIST_SCAN) throw new Error("SCENE_RESOURCE_LIMIT");
        const entryPath = path.join(current, entry.name);
        const entryStats = await lstat(entryPath, { bigint: true });
        if (entryStats.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
        if (entryStats.isDirectory()) pending.push(entryPath);
        else if (!entryStats.isFile() || entryStats.nlink !== 1n) throw new Error("PATH_LINK_REJECTED");
      }
    }
    await rm(root, { recursive: true, force: false, maxRetries: 0 });
  }

  async upgrade(input: WorkspaceUpgradeInput) {
    const sourceWorkspaceId = input.scenePath.split("/")[1];
    if (sourceWorkspaceId === undefined) throw new Error("PATH_INVALID_LOGICAL");
    return withWorkspaceLock(sourceWorkspaceId, () => this.upgradeUnlocked(input));
  }

  private async upgradeUnlocked(input: WorkspaceUpgradeInput) {
    const source = await this.scenes.requireProvenance(input.scenePath, input.expectedSha256, false);
    if (source.manifest.manifestVersion === 2 && source.manifest.catalogVersion !== 1) throw new Error("WORKSPACE_UPGRADE_REQUIRED");
    if (source.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    const clone = await this.scenes.clone(source.manifest.template.logicalPath, input.destinationName);
    let scene = clone.scene;
    let revision = 0;
    const grouped = new Map<number, typeof source.manifest.edits>();
    for (const edit of source.manifest.edits) grouped.set(edit.revision, [...(grouped.get(edit.revision) ?? []), edit]);
    for (const edits of grouped.values()) {
      if (edits.some((edit) => edit.operation !== "replace")) throw new Error("WORKSPACE_UPGRADE_REQUIRED");
      const patched = await this.scenes.patchApprovedValues({
        scenePath: scene.logicalPath,
        expectedSha256: scene.sha256,
        expectedRevision: revision,
        edits: edits.map((edit) => ({ section: edit.section, name: edit.name, after: edit.after })),
      });
      scene = patched.scene;
      revision = patched.revision;
    }
    if (scene.sha256 !== source.scene.sha256 || !scene.bytes.equals(source.scene.bytes)) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    const destinationManifest = requireManifestV2(await readManifest(this.policy, clone.workspaceId));
    return { source: source.manifest, destination: destinationManifest, scene };
  }
  async recordArtifact(input: Omit<ManifestArtifact, "artifactId" | "createdAt">): Promise<ManifestArtifact> {
    const artifacts = await this.recordArtifacts([input]);
    const artifact = artifacts[0];
    if (artifact === undefined) throw new Error("RESOURCE_NOT_FOUND");
    return artifact;
  }

  async recordArtifacts(
    inputs: readonly Omit<ManifestArtifact, "artifactId" | "createdAt">[],
  ): Promise<readonly ManifestArtifact[]> {
    const timestamp = new Date().toISOString();
    return this.recordPreparedArtifacts(inputs.map((input) => ({
      ...input, artifactId: randomUUID(), createdAt: timestamp,
    } satisfies ManifestArtifact)));
  }

  async recordPreparedArtifacts(artifacts: readonly ManifestArtifact[]): Promise<readonly ManifestArtifact[]> {
    if (artifacts.length < 1 || artifacts.length > 2) throw new Error("POLICY_QUOTA_EXCEEDED");
    const workspaceId = artifacts[0]?.logicalPath.split("/")[1];
    if (workspaceId === undefined) throw new Error("PATH_INVALID_LOGICAL");
    const sceneSha256 = artifacts[0]?.sceneSha256;
    for (const artifact of artifacts) {
      ManifestArtifactSchema.parse(artifact);
      if (artifact.logicalPath.split("/")[1] !== workspaceId || artifact.sceneSha256 !== sceneSha256) {
        throw new Error("VALIDATION_UNAPPROVED_DELTA");
      }
      requireArtifactPath(artifact.logicalPath, workspaceId, artifact.kind);
    }
    const current = requireManifestV2(await readManifest(this.policy, workspaceId));
    if (current.lifecycle.state === "quarantined") throw new Error("WORKSPACE_QUARANTINED");
    const existing = artifacts.map((artifact) => current.artifacts.find((item) => item.artifactId === artifact.artifactId));
    if (existing.every((artifact) => artifact !== undefined)) {
      if (existing.some((artifact, index) => JSON.stringify(artifact) !== JSON.stringify(artifacts[index]))) {
        throw new Error("JOB_TRANSACTION_FAILED");
      }
      return existing as ManifestArtifact[];
    }
    if (existing.some((artifact) => artifact !== undefined)) throw new Error("JOB_TRANSACTION_FAILED");
    if (current.lifecycle.state !== "active") throw new Error("WORKSPACE_ARCHIVED");
    if (current.scene.currentSha256 !== sceneSha256) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    const updated = WorkspaceManifestV2Schema.parse({
      ...current, artifacts: [...current.artifacts, ...artifacts],
    });
    await replaceManifest(this.policy, updated);
    return artifacts;
  }

  async quarantine(workspaceId: string): Promise<void> {
    await withWorkspaceLock(workspaceId, async () => {
      const current = requireManifestV2(await readManifest(this.policy, workspaceId));
      if (current.lifecycle.state === "quarantined") return;
      const updated = WorkspaceManifestV2Schema.parse({
        ...current,
        lifecycle: {
          state: "quarantined", quarantinedAt: new Date().toISOString(),
          quarantineReason: "job-transaction-conflict",
        },
      });
      await replaceManifest(this.policy, updated);
    });
  }

  async readArtifact(workspaceId: string, artifactId: string, expectedKind: "image" | "log" | "video"): Promise<{
    readonly artifact: ManifestArtifact;
    readonly file: AdmittedFile;
  }> {
    const manifest = requireManifestV2(await readManifest(this.policy, workspaceId));
    const artifact = manifest.artifacts.find((candidate) => candidate.artifactId === artifactId && candidate.kind === expectedKind);
    if (artifact === undefined) throw new Error("RESOURCE_NOT_FOUND");
    requireArtifactPath(artifact.logicalPath, workspaceId, expectedKind);
    const file = expectedKind === "video"
      ? await this.policy.readManagedArtifact(artifact.logicalPath, 128 * 1024 * 1024)
      : await this.policy.readManaged(artifact.logicalPath);
    if (file.sha256 !== artifact.sha256 || file.bytes.length !== artifact.sizeBytes) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    return { artifact, file };
  }

  async readRenderableArtifact(workspaceId: string, artifactId: string): Promise<{ readonly artifact: ManifestArtifact; readonly file: AdmittedFile }> {
    const manifest = requireManifestV2(await readManifest(this.policy, workspaceId));
    const artifact = manifest.artifacts.find((candidate) => candidate.artifactId === artifactId && (candidate.kind === "image" || candidate.kind === "video"));
    if (artifact === undefined) throw new Error("RESOURCE_NOT_FOUND");
    requireArtifactPath(artifact.logicalPath, workspaceId, artifact.kind);
    const file = artifact.kind === "video"
      ? await this.policy.readManagedArtifact(artifact.logicalPath, 128 * 1024 * 1024)
      : await this.policy.readManaged(artifact.logicalPath);
    if (file.sha256 !== artifact.sha256 || file.bytes.length !== artifact.sizeBytes) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    return { artifact, file };
  }

  private async workspaceIds(): Promise<readonly string[]> {
    const root = path.join(this.policy.workRoot, "workspaces");
    const rootStats = await lstat(root).catch(() => undefined);
    if (rootStats === undefined) return [];
    if (rootStats.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
    if (!rootStats.isDirectory()) throw new Error("PATH_WRONG_TYPE");
    const ids = [];
    for (const entry of await readdir(root, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
      if (!entry.isDirectory() || !WorkspaceIdSchema.safeParse(entry.name).success) throw new Error("PATH_WRONG_TYPE");
      ids.push(entry.name);
      if (ids.length > MAX_LIST_SCAN) throw new Error("SCENE_RESOURCE_LIMIT");
    }
    return ids.sort((left, right) => left.localeCompare(right, "en"));
  }
}
