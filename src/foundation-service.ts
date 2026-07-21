import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION, descriptorCatalog } from "./adapters.js";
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

type TemplateListOutput = z.infer<typeof TemplateListOutputSchema>;
type SceneSchemaOutput = z.infer<typeof SceneSchemaOutputSchema>;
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
  private readonly deletionTokens = new Map<string, { readonly hash: Buffer; readonly expiresAtMs: number }>();

  private constructor(
    readonly policy: FilesystemPolicy,
    readonly scenes: SceneStore,
    readonly audit: AuditLogger,
  ) {
    this.store = new FoundationStore(policy, scenes);
  }

  static async create(config: ServerConfig): Promise<FoundationService> {
    const policy = await FilesystemPolicy.create(config);
    return new FoundationService(policy, new SceneStore(policy), new AuditLogger(policy));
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
      await this.store.deleteArchived(input.workspaceId);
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
          sourceManifestVersion: 1,
          destinationManifestVersion: 2,
          destinationScenePath: result.scene.logicalPath,
          destinationSha256: result.scene.sha256,
          revision: result.destination.scene.revision,
        },
      });
    }, WorkspaceUpgradeOutputSchema);
  }

  schemaResource(category: "all" | "image-dimensions" | "render-quality"): string {
    const descriptors = descriptorCatalog({
      adapterId: ADAPTER_ID,
      ...(category === "all" ? {} : { category }),
    });
    return `${JSON.stringify({ adapterId: ADAPTER_ID, catalogVersion: CATALOG_VERSION, category, descriptors }, null, 2)}\n`;
  }

  async artifactResource(workspaceId: string, artifactId: string, kind: "image" | "log") {
    return this.store.readArtifact(workspaceId, artifactId, kind);
  }
}
