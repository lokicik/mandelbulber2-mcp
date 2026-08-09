import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { AnimationStore } from "./animation-store.js";
import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION, descriptorCatalog, profileAllows, type CapabilityProfile } from "./adapters.js";
import { AuditLogger } from "./audit-log.js";
import type { AuditRecord } from "./audit.js";
import { DIAGNOSTIC_CODES, type BaseResult, type Diagnostic, type ToolName } from "./contracts.js";
import { createDiagnostic, internalFailureDiagnostic } from "./diagnostics.js";
import {
  SceneSchemaOutputSchema,
  TemplateListOutputSchema,
  WorkspaceArchiveOutputSchema,
  WorkspaceDeleteOutputSchema,
  WorkspaceDiffOutputSchema,
  WorkspaceListOutputSchema,
  WorkspaceStatusOutputSchema,
  WorkspaceUpgradeOutputSchema,
  type SceneSchemaInput,
  type TemplateListInput,
  type WorkspaceArchiveInput,
  type WorkspaceDeleteInput,
  type WorkspaceDiffInput,
  type WorkspaceListInput,
  type WorkspaceStatusInput,
  type WorkspaceUpgradeInput,
} from "./foundation-contracts.js";
import { FoundationStore } from "./foundation-store.js";
import { FilesystemPolicy, PolicyError } from "./fs-policy.js";
import { FractError } from "./fract.js";
import type { ServerConfig } from "./config.js";
import { SceneStore } from "./scene-store.js";
import { SceneControlStore } from "./scene-control.js";
import { CameraControlStore } from "./camera-control.js";
import { CameraSetOutputSchema, type CameraSetInput } from "./camera-contracts.js";
import { SemanticControlStore } from "./semantic-control.js";
import {
  FormulaStackSetOutputSchema, LightManageOutputSchema, MaterialManageOutputSchema,
  type FormulaStackSetInput, type LightManageInput, type MaterialManageInput,
} from "./semantic-contracts.js";import { JobStore } from "./job-store.js";
import {
  SceneGetOutputSchema, ScenePatchOutputSchema,
  type SceneGetInput, type ScenePatchInput,
} from "./scene-contracts.js";

type TemplateListOutput = z.infer<typeof TemplateListOutputSchema>;
type SceneSchemaOutput = z.infer<typeof SceneSchemaOutputSchema>;
type SceneGetOutput = z.infer<typeof SceneGetOutputSchema>;
type ScenePatchOutput = z.infer<typeof ScenePatchOutputSchema>;
type CameraSetOutput = z.infer<typeof CameraSetOutputSchema>;
type LightManageOutput = z.infer<typeof LightManageOutputSchema>;
type MaterialManageOutput = z.infer<typeof MaterialManageOutputSchema>;
type FormulaStackSetOutput = z.infer<typeof FormulaStackSetOutputSchema>;
type WorkspaceListOutput = z.infer<typeof WorkspaceListOutputSchema>;
type WorkspaceStatusOutput = z.infer<typeof WorkspaceStatusOutputSchema>;
type WorkspaceDiffOutput = z.infer<typeof WorkspaceDiffOutputSchema>;
type WorkspaceArchiveOutput = z.infer<typeof WorkspaceArchiveOutputSchema>;
type WorkspaceDeleteOutput = z.infer<typeof WorkspaceDeleteOutputSchema>;
type WorkspaceUpgradeOutput = z.infer<typeof WorkspaceUpgradeOutputSchema>;

const DELETE_TOKEN_TTL_MS = 5 * 60_000;

const SAFE_MESSAGES: Partial<Record<(typeof DIAGNOSTIC_CODES)[number], string>> = {
  PATH_INVALID_LOGICAL: "The requested logical identifier or cursor is invalid.",
  PATH_ESCAPE: "The requested path escaped its configured root.",
  PATH_LINK_REJECTED: "A link, hard link, or file-identity change was rejected.",
  PATH_WRONG_TYPE: "A managed path is missing or has the wrong type.",
  SCENE_RESOURCE_LIMIT: "The operation exceeded a configured resource limit.",
  PATCH_STALE_HASH: "The expected scene hash is stale.",
  VALIDATION_UNAPPROVED_DELTA: "The workspace no longer matches its approved provenance.",
  POLICY_UNSUPPORTED_CAPABILITY: "The requested adapter capability is not supported.",
  WORKSPACE_NOT_FOUND: "The managed workspace does not exist.",
  WORKSPACE_ARCHIVED: "The workspace lifecycle state does not permit this operation.",
  WORKSPACE_QUARANTINED: "The workspace is quarantined after a transaction conflict.",
  WORKSPACE_STALE_REVISION: "The expected workspace revision is stale.",
  WORKSPACE_UPGRADE_REQUIRED: "This operation requires an explicit legacy-workspace upgrade.",
  WORKSPACE_DELETE_TOKEN_INVALID: "The deletion token is missing, expired, or invalid.",
  RESOURCE_NOT_FOUND: "The managed resource does not exist or is not authorized.",
};

function diagnosticFromError(error: unknown): Diagnostic {
  if (error instanceof PolicyError || error instanceof FractError) {
    return createDiagnostic("error", error.code, SAFE_MESSAGES[error.code] ?? "The operation was rejected.");
  }
  if (error instanceof Error && (DIAGNOSTIC_CODES as readonly string[]).includes(error.message)) {
    const code = error.message as (typeof DIAGNOSTIC_CODES)[number];
    return createDiagnostic("error", code, SAFE_MESSAGES[code] ?? "The operation was rejected.");
  }
  return internalFailureDiagnostic();
}

function tokenHash(token: string): Buffer {
  return createHash("sha256").update(token, "utf8").digest();
}

export class FoundationService {
  readonly store: FoundationStore;
  readonly control: SceneControlStore;
  readonly camera: CameraControlStore;
  readonly semantic: SemanticControlStore;
  private readonly deletionTokens = new Map<string, { readonly hash: Buffer; readonly expiresAtMs: number }>();

  private constructor(
    readonly policy: FilesystemPolicy,
    readonly scenes: SceneStore,
    readonly audit: AuditLogger,
    readonly capabilityProfile: CapabilityProfile,
    readonly jobs: JobStore,
    readonly animations: AnimationStore,
  ) {
    this.store = new FoundationStore(policy, scenes);
    this.control = new SceneControlStore(scenes);
    this.camera = new CameraControlStore(scenes);
    this.semantic = new SemanticControlStore(scenes);
  }

  static async create(config: ServerConfig): Promise<FoundationService> {
    const policy = await FilesystemPolicy.create(config);
    const jobs = await JobStore.create(policy);
    const animations = await AnimationStore.create(policy);
    return new FoundationService(
      policy, new SceneStore(policy), new AuditLogger(policy), config.capabilityProfile ?? "preview", jobs, animations,
    );
  }

  requireProfile(required: CapabilityProfile): void {
    if (!profileAllows(this.capabilityProfile, required)) throw new Error("POLICY_UNSUPPORTED_CAPABILITY");
  }

  private async execute<T extends BaseResult>(
    tool: ToolName,
    body: (operationId: string) => Promise<T>,
    outputSchema: { parse(value: unknown): T },
  ): Promise<T> {
    const operationId = randomUUID();
    await this.writeAudit({ schemaVersion: 1, timestamp: new Date().toISOString(), operationId, event: "started", tool, diagnosticCodes: [] });
    let result: T;
    try { result = await body(operationId); }
    catch (error) {
      result = outputSchema.parse({
        ok: false,
        operationId,
        mandelbulberVersion: null,
        diagnostics: [diagnosticFromError(error)],
      });
    }
    await this.writeAudit({
      schemaVersion: 1,
      timestamp: new Date().toISOString(),
      operationId,
      event: result.ok ? "completed" : "failed",
      tool,
      ok: result.ok,
      diagnosticCodes: result.diagnostics.map((diagnostic) => diagnostic.code),
      ...(result.scene === undefined ? {} : { sceneSha256: result.scene.sha256 }),
      ...(result.artifacts?.[0] === undefined ? {} : { artifactSha256: result.artifacts[0].sha256 }),
    });
    return result;
  }

  private async writeAudit(record: AuditRecord): Promise<void> {
    await this.audit.write(record);
  }

  async templateList(input: TemplateListInput): Promise<TemplateListOutput> {
    return this.execute("template_list", async (operationId) => {
      const result = await this.store.listTemplates(input);
      return TemplateListOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        templates: result.templates, pagination: { nextCursor: result.nextCursor },
      });
    }, TemplateListOutputSchema);
  }

  async sceneSchema(input: SceneSchemaInput): Promise<SceneSchemaOutput> {
    return this.execute("scene_schema", async (operationId) => {
      const result = this.store.schema(input);
      return SceneSchemaOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        schema: { adapterId: result.adapterId, catalogVersion: result.catalogVersion, descriptors: result.descriptors },
        pagination: { nextCursor: result.nextCursor },
      });
    }, SceneSchemaOutputSchema);
  }

  async sceneGet(input: SceneGetInput): Promise<SceneGetOutput> {
    return this.execute("scene_get", async (operationId) => {
      const result = await this.control.get(input);
      return SceneGetOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        values: { adapterId: input.adapterId, catalogVersion: CATALOG_VERSION, revision: result.revision, records: result.records },
      });
    }, SceneGetOutputSchema);
  }

  async scenePatch(input: ScenePatchInput): Promise<ScenePatchOutput> {
    if (input.edits.some((edit) => !["detail_level", "image_width", "image_height"].includes(edit.name))) this.requireProfile("creative");
    return this.execute("scene_patch", async (operationId) => {
      const result = await this.control.patch(input);
      return ScenePatchOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        patch: {
          adapterId: result.adapterId, catalogVersion: result.catalogVersion,
          previousSha256: result.previousSha256, newSha256: result.scene.sha256,
          previousRevision: result.previousRevision, revision: result.revision,
          edits: result.edits, unrelatedBytesPreserved: true,
        },
      });
    }, ScenePatchOutputSchema);
  }

  async cameraSet(input: CameraSetInput): Promise<CameraSetOutput> {
    return this.execute("camera_set", async (operationId) => {
      this.requireProfile("creative");
      const result = await this.camera.set(input);
      return CameraSetOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        camera: {
          adapterId: result.adapterId, catalogVersion: result.catalogVersion,
          position: result.position, target: result.target, top: result.top,
          rotationDegrees: result.rotationDegrees, distanceToTarget: result.distanceToTarget,
          fov: result.fov, perspective: result.perspective,
          previousRevision: result.previousRevision, revision: result.revision,
          unrelatedBytesPreserved: true,
        },
      });
    }, CameraSetOutputSchema);
  }

  async lightManage(input: LightManageInput): Promise<LightManageOutput> {
    return this.execute("light_manage", async (operationId) => {
      this.requireProfile("creative"); const result = await this.semantic.light(input);
      const mutation = result.mutation === undefined ? undefined : {
        previousSha256: result.mutation.previousSha256, newSha256: result.mutation.scene.sha256,
        previousRevision: result.mutation.previousRevision, revision: result.mutation.revision,
        changes: result.mutation.edits, unrelatedBytesPreserved: true as const,
      };
      return LightManageOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        lightResult: { adapterId: ADAPTER_ID, catalogVersion: CATALOG_VERSION, action: result.action,
          revision: result.revision, lights: result.lights, ...(mutation === undefined ? {} : { mutation }) } });
    }, LightManageOutputSchema);
  }

  async materialManage(input: MaterialManageInput): Promise<MaterialManageOutput> {
    return this.execute("material_manage", async (operationId) => {
      this.requireProfile("creative"); const result = await this.semantic.material(input);
      const mutation = result.mutation === undefined ? undefined : {
        previousSha256: result.mutation.previousSha256, newSha256: result.mutation.scene.sha256,
        previousRevision: result.mutation.previousRevision, revision: result.mutation.revision,
        changes: result.mutation.edits, unrelatedBytesPreserved: true as const,
      };
      return MaterialManageOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        materialResult: { adapterId: ADAPTER_ID, catalogVersion: CATALOG_VERSION, action: result.action,
          revision: result.revision, materials: result.materials, ...(mutation === undefined ? {} : { mutation }) } });
    }, MaterialManageOutputSchema);
  }

  async formulaStackSet(input: FormulaStackSetInput): Promise<FormulaStackSetOutput> {
    return this.execute("formula_stack_set", async (operationId) => {
      this.requireProfile("creative"); const result = await this.semantic.formula(input);
      return FormulaStackSetOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        formulaResult: { adapterId: ADAPTER_ID, catalogVersion: CATALOG_VERSION, slot: result.slot,
          formula: result.formula, formulaId: result.formulaId, parameters: result.parameters, revision: result.revision,
          mutation: { previousSha256: result.mutation.previousSha256, newSha256: result.mutation.scene.sha256,
            previousRevision: result.mutation.previousRevision, revision: result.mutation.revision,
            changes: result.mutation.edits, unrelatedBytesPreserved: true } } });
    }, FormulaStackSetOutputSchema);
  }
  async workspaceList(input: WorkspaceListInput): Promise<WorkspaceListOutput> {
    return this.execute("workspace_list", async (operationId) => {
      const result = await this.store.listWorkspaces(input);
      return WorkspaceListOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        workspaces: result.workspaces, pagination: { nextCursor: result.nextCursor },
      });
    }, WorkspaceListOutputSchema);
  }

  async workspaceStatus(input: WorkspaceStatusInput): Promise<WorkspaceStatusOutput> {
    return this.execute("workspace_status", async (operationId) => WorkspaceStatusOutputSchema.parse({
      ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
      workspace: await this.store.status(input.workspaceId),
    }), WorkspaceStatusOutputSchema);
  }

  async workspaceDiff(input: WorkspaceDiffInput): Promise<WorkspaceDiffOutput> {
    return this.execute("workspace_diff", async (operationId) => WorkspaceDiffOutputSchema.parse({
      ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
      diff: await this.store.diff(input.workspaceId, input.expectedSha256, input.expectedRevision),
    }), WorkspaceDiffOutputSchema);
  }

  async workspaceArchive(input: WorkspaceArchiveInput): Promise<WorkspaceArchiveOutput> {
    return this.execute("workspace_archive", async (operationId) => {
      await this.store.archive(input.workspaceId, input.expectedSha256, input.expectedRevision);
      const deletionToken = randomBytes(32).toString("hex");
      const expiresAtMs = Date.now() + DELETE_TOKEN_TTL_MS;
      this.deletionTokens.set(input.workspaceId, { hash: tokenHash(deletionToken), expiresAtMs });
      return WorkspaceArchiveOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        archive: {
          workspaceId: input.workspaceId,
          state: "archived",
          deletionToken,
          expiresAt: new Date(expiresAtMs).toISOString(),
        },
      });
    }, WorkspaceArchiveOutputSchema);
  }

  async workspaceDelete(input: WorkspaceDeleteInput): Promise<WorkspaceDeleteOutput> {
    return this.execute("workspace_delete", async (operationId) => {
      const admitted = this.deletionTokens.get(input.workspaceId);
      const presented = tokenHash(input.deletionToken);
      if (admitted === undefined || admitted.expiresAtMs < Date.now() ||
          admitted.hash.length !== presented.length || !timingSafeEqual(admitted.hash, presented)) {
        throw new Error("WORKSPACE_DELETE_TOKEN_INVALID");
      }
      if (await this.jobs.hasActiveWorkspace(input.workspaceId) || await this.animations.hasActiveWorkspace(input.workspaceId)) throw new Error("POLICY_BUSY");
      await this.store.deleteArchived(input.workspaceId);
      await this.jobs.removeWorkspace(input.workspaceId);
      await this.animations.removeWorkspace(input.workspaceId);
      this.deletionTokens.delete(input.workspaceId);
      return WorkspaceDeleteOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        deletion: { workspaceId: input.workspaceId, deleted: true },
      });
    }, WorkspaceDeleteOutputSchema);
  }

  async workspaceUpgrade(input: WorkspaceUpgradeInput): Promise<WorkspaceUpgradeOutput> {
    return this.execute("workspace_upgrade", async (operationId) => {
      const result = await this.store.upgrade(input);
      return WorkspaceUpgradeOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [],
        scene: { path: result.scene.logicalPath, sha256: result.scene.sha256, sizeBytes: result.scene.bytes.length },
        upgrade: {
          sourceWorkspaceId: result.source.workspaceId,
          destinationWorkspaceId: result.destination.workspaceId,
          sourceManifestVersion: result.source.manifestVersion,
          sourceCatalogVersion: result.source.manifestVersion === 2 ? result.source.catalogVersion : null,
          destinationManifestVersion: 2,
          destinationCatalogVersion: CATALOG_VERSION,
          destinationScenePath: result.scene.logicalPath,
          destinationSha256: result.scene.sha256,
          revision: result.destination.scene.revision,
        },
      });
    }, WorkspaceUpgradeOutputSchema);
  }

  schemaResource(category: "all" | "image-dimensions" | "render-quality" | "camera"): string {
    const descriptors = descriptorCatalog({
      adapterId: ADAPTER_ID,
      ...(category === "all" ? {} : { category }),
    });
    return `${JSON.stringify({ adapterId: ADAPTER_ID, catalogVersion: CATALOG_VERSION, category, descriptors }, null, 2)}\n`;
  }

  async artifactResource(workspaceId: string, artifactId: string, kind: "image" | "log" | "video") {
    return this.store.readArtifact(workspaceId, artifactId, kind);
  }

  async renderableArtifactResource(workspaceId: string, artifactId: string) {
    return this.store.readRenderableArtifact(workspaceId, artifactId);
  }
}
