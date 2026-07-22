import { FractPatchSafeInputSchema, type FractPatchSafeInput } from "./contracts.js";
import { applyApprovedValueEdits, applySafeEdits, parseFract, validateForMvp, type ParsedFract, type ValidationCheck } from "./fract.js";
import type { AdmittedFile, FilesystemPolicy } from "./fs-policy.js";
import { sha256 } from "./fs-policy.js";
import { withWorkspaceLock } from "./workspace-lock.js";
import {
  createManifest,
  readManifest,
  replaceManifest,
  writeNewManifest,
  WorkspaceManifestSchema,
  type WorkspaceManifest,
} from "./manifest.js";

function workspaceId(scenePath: string): string {
  const id = scenePath.split("/")[1];
  if (id === undefined) throw new Error("The managed scene path has no workspace ID.");
  return id;
}

export interface InspectionResult { readonly file: AdmittedFile; readonly parsed: ParsedFract }

export class SceneStore {
  constructor(readonly policy: FilesystemPolicy) {}

  async inspect(scenePath: string): Promise<InspectionResult> {
    const file = scenePath.startsWith("templates/")
      ? await this.policy.readTemplate(scenePath)
      : await this.policy.readManaged(scenePath);
    return { file, parsed: parseFract(file.bytes) };
  }

  async clone(templatePath: string, destinationName: string): Promise<{
    workspaceId: string; scene: AdmittedFile; manifest: WorkspaceManifest; template: AdmittedFile;
  }> {
    const template = await this.policy.readTemplate(templatePath);
    parseFract(template.bytes);
    const workspace = await this.policy.createWorkspace(destinationName);
    await this.policy.writeNewManaged(workspace.logicalScenePath, template.bytes);
    const manifest = createManifest({
      workspaceId: workspace.workspaceId,
      templatePath,
      templateSha256: template.sha256,
      templateIdentity: template.identity,
      scenePath: workspace.logicalScenePath,
    });
    await writeNewManifest(this.policy, manifest);
    return { workspaceId: workspace.workspaceId, scene: await this.policy.readManaged(workspace.logicalScenePath), manifest, template };
  }

  async patch(input: FractPatchSafeInput): Promise<{
    scene: AdmittedFile; previousSha256: string; revision: number;
    edits: readonly { section: "main_parameters"; name: "detail_level" | "image_width" | "image_height"; before: string; after: string }[];
  }> {
    return withWorkspaceLock(workspaceId(input.scenePath), () => this.patchUnlocked(input));
  }

  async patchAtRevision(input: FractPatchSafeInput, expectedRevision: number): Promise<{
    scene: AdmittedFile; previousSha256: string; revision: number;
    edits: readonly { section: "main_parameters"; name: "detail_level" | "image_width" | "image_height"; before: string; after: string }[];
  }> {
    return withWorkspaceLock(workspaceId(input.scenePath), () => this.patchUnlocked(input, expectedRevision));
  }

  private async patchUnlocked(input: FractPatchSafeInput, expectedRevision?: number): Promise<{
    scene: AdmittedFile; previousSha256: string; revision: number;
    edits: readonly { section: "main_parameters"; name: "detail_level" | "image_width" | "image_height"; before: string; after: string }[];
  }> {
    const validated = FractPatchSafeInputSchema.parse(input);
    const current = await this.requireProvenance(validated.scenePath, validated.expectedSha256);
    if (expectedRevision !== undefined && current.manifest.scene.revision !== expectedRevision) {
      throw new Error("WORKSPACE_STALE_REVISION");
    }
    const parsed = parseFract(current.scene.bytes);
    const applied = applySafeEdits(parsed, validated.edits);
    const newSha256 = sha256(applied.bytes);
    const revision = current.manifest.scene.revision + 1;
    const timestamp = new Date().toISOString();
    const updated = WorkspaceManifestSchema.parse({
      ...current.manifest,
      scene: { ...current.manifest.scene, currentSha256: newSha256, revision },
      edits: [
        ...current.manifest.edits,
        ...applied.edits.map((edit) => ({ ...edit, revision, timestamp, previousSha256: current.scene.sha256, newSha256 })),
      ],
    });
    await this.policy.replaceManaged(validated.scenePath, applied.bytes);
    await replaceManifest(this.policy, updated);
    return { scene: await this.policy.readManaged(validated.scenePath), previousSha256: current.scene.sha256, revision, edits: applied.edits };
  }

  async patchApprovedValues(input: {
    scenePath: string;
    expectedSha256: string;
    expectedRevision: number;
    edits: readonly { section: "main_parameters"; name: string; after: string }[];
  }): Promise<{
    scene: AdmittedFile; previousSha256: string; previousRevision: number; revision: number;
    edits: readonly { section: string; name: string; before: string; after: string }[];
  }> {
    return withWorkspaceLock(workspaceId(input.scenePath), async () => {
      const current = await this.requireProvenance(input.scenePath, input.expectedSha256);
      if (current.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
      const applied = applyApprovedValueEdits(parseFract(current.scene.bytes), input.edits);
      const newSha256 = sha256(applied.bytes);
      const revision = current.manifest.scene.revision + 1;
      const timestamp = new Date().toISOString();
      const updated = WorkspaceManifestSchema.parse({
        ...current.manifest,
        scene: { ...current.manifest.scene, currentSha256: newSha256, revision },
        edits: [
          ...current.manifest.edits,
          ...applied.edits.map((edit) => ({
            ...edit, revision, timestamp, previousSha256: current.scene.sha256, newSha256,
          })),
        ],
      });
      await this.policy.replaceManaged(input.scenePath, applied.bytes);
      await replaceManifest(this.policy, updated);
      return {
        scene: await this.policy.readManaged(input.scenePath),
        previousSha256: current.scene.sha256, previousRevision: current.manifest.scene.revision,
        revision, edits: applied.edits,
      };
    });
  }

  async validate(scenePath: string, expectedSha256: string): Promise<{ scene: AdmittedFile; checks: readonly ValidationCheck[] }> {
    const current = await this.requireProvenance(scenePath, expectedSha256);
    const parsed = parseFract(current.scene.bytes);
    return { scene: current.scene, checks: validateForMvp(parsed) };
  }

  async requireProvenance(scenePath: string, expectedSha256: string, requireActive = true): Promise<{
    scene: AdmittedFile; manifest: WorkspaceManifest;
  }> {
    const scene = await this.policy.readManaged(scenePath);
    if (scene.sha256 !== expectedSha256) throw new Error("PATCH_STALE_HASH");
    const manifest = await readManifest(this.policy, workspaceId(scenePath));
    if (requireActive && manifest.manifestVersion === 2 && manifest.lifecycle.state !== "active") {
      throw new Error(manifest.lifecycle.state === "quarantined" ? "WORKSPACE_QUARANTINED" : "WORKSPACE_ARCHIVED");
    }
    if (manifest.scene.logicalPath !== scenePath || manifest.scene.currentSha256 !== scene.sha256) {
      throw new Error("VALIDATION_UNAPPROVED_DELTA");
    }
    const template = await this.policy.readTemplate(manifest.template.logicalPath);
    if (template.sha256 !== manifest.template.sha256 || template.sha256 !== manifest.scene.initialSha256) {
      throw new Error("VALIDATION_UNAPPROVED_DELTA");
    }
    let replay: Buffer = Buffer.from(template.bytes);
    for (const edit of manifest.edits) {
      const parsed = parseFract(replay);
      const record = parsed.records.find((candidate) => candidate.section === edit.section && candidate.name === edit.name);
      if (record === undefined || record.rawValue.trim() !== edit.before) throw new Error("VALIDATION_UNAPPROVED_DELTA");
      replay = applyApprovedValueEdits(parsed, [{ section: edit.section, name: edit.name, after: edit.after }]).bytes;
    }
    if (sha256(replay) !== scene.sha256 || !replay.equals(scene.bytes)) throw new Error("VALIDATION_UNAPPROVED_DELTA");
    return { scene, manifest };
  }
}
