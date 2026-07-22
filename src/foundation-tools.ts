import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  SceneSchemaInputSchema,
  SceneSchemaOutputSchema,
  TemplateListInputSchema,
  TemplateListOutputSchema,
  WorkspaceArchiveInputSchema,
  WorkspaceArchiveOutputSchema,
  WorkspaceDeleteInputSchema,
  WorkspaceDeleteOutputSchema,
  WorkspaceDiffInputSchema,
  WorkspaceDiffOutputSchema,
  WorkspaceListInputSchema,
  WorkspaceListOutputSchema,
  WorkspaceStatusInputSchema,
  WorkspaceStatusOutputSchema,
  WorkspaceUpgradeInputSchema,
  WorkspaceUpgradeOutputSchema,
} from "./foundation-contracts.js";
import {
  FormulaStackSetInputSchema, FormulaStackSetOutputSchema,
  LightManageInputSchema, LightManageOutputSchema,
  MaterialManageInputSchema, MaterialManageOutputSchema,
} from "./semantic-contracts.js";import type { FoundationService } from "./foundation-service.js";
import { CameraSetInputSchema, CameraSetOutputSchema } from "./camera-contracts.js";
import {
  SceneGetInputSchema, SceneGetOutputSchema,
  ScenePatchInputSchema, ScenePatchOutputSchema,
} from "./scene-contracts.js";

function response(result: { ok: boolean }): {
  content: [{ type: "text"; text: string }]; structuredContent: Record<string, unknown>; isError: boolean;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result as Record<string, unknown>,
    isError: !result.ok,
  };
}

export function registerFoundationTools(server: McpServer, service: FoundationService): void {
  server.registerTool("template_list", {
    title: "List trusted templates",
    description: "List bounded logical metadata for admitted .fract templates without exposing host paths.",
    inputSchema: TemplateListInputSchema,
    outputSchema: TemplateListOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.templateList(input)));

  server.registerTool("scene_schema", {
    title: "Query the reviewed scene schema",
    description: "Query the offline exact-adapter descriptor catalog; only reviewed descriptors are returned.",
    inputSchema: SceneSchemaInputSchema,
    outputSchema: SceneSchemaOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.sceneSchema(input)));

  server.registerTool("scene_get", {
    title: "Read typed scene parameters",
    description: "Read existing unique unscripted records through the reviewed exact-adapter descriptor catalog.",
    inputSchema: SceneGetInputSchema,
    outputSchema: SceneGetOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.sceneGet(input)));

  server.registerTool("scene_patch", {
    title: "Patch reviewed scene parameters",
    description: "Batch-edit reviewed existing records under exact scene-hash and workspace-revision preconditions.",
    inputSchema: ScenePatchInputSchema,
    outputSchema: ScenePatchOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.scenePatch(input)));

  server.registerTool("camera_set", {
    title: "Set a consistent camera",
    description: "Set camera/target and optional FOV/perspective while deriving top, rotation, and distance with the reviewed 2.34 camera model.",
    inputSchema: CameraSetInputSchema,
    outputSchema: CameraSetOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.cameraSet(input)));

  server.registerTool("light_manage", {
    title: "Manage reviewed lights",
    description: "List lights 1-5; create/remove lights 2-5; or patch reviewed typed fields under scene hash and revision preconditions.",
    inputSchema: LightManageInputSchema, outputSchema: LightManageOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.lightManage(input)));

  server.registerTool("material_manage", {
    title: "Manage reviewed materials",
    description: "List existing materials 1-64 or patch reviewed typed properties without accepting texture paths or dynamic suffixes.",
    inputSchema: MaterialManageInputSchema, outputSchema: MaterialManageOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.materialManage(input)));

  server.registerTool("formula_stack_set", {
    title: "Set a curated formula stack slot",
    description: "Select Mandelbulb, Mandelbox, or Menger Sponge in slots 1-9 and edit only reviewed applicable parameters.",
    inputSchema: FormulaStackSetInputSchema, outputSchema: FormulaStackSetOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.formulaStackSet(input)));
  server.registerTool("workspace_list", {
    title: "List managed workspaces",
    description: "List bounded logical workspace summaries, including legacy manifest versions and lifecycle state.",
    inputSchema: WorkspaceListInputSchema,
    outputSchema: WorkspaceListOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.workspaceList(input)));

  server.registerTool("workspace_status", {
    title: "Inspect workspace status",
    description: "Read one managed workspace manifest, current scene identity, lifecycle, and artifact identifiers.",
    inputSchema: WorkspaceStatusInputSchema,
    outputSchema: WorkspaceStatusOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.workspaceStatus(input)));

  server.registerTool("workspace_diff", {
    title: "Read approved workspace edits",
    description: "Return the provenance-replayable edit ledger under current hash and revision preconditions.",
    inputSchema: WorkspaceDiffInputSchema,
    outputSchema: WorkspaceDiffOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.workspaceDiff(input)));

  server.registerTool("workspace_archive", {
    title: "Archive a workspace",
    description: "Make a manifest-v2 workspace immutable and issue a short-lived single-workspace deletion token.",
    inputSchema: WorkspaceArchiveInputSchema,
    outputSchema: WorkspaceArchiveOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.workspaceArchive(input)));

  server.registerTool("workspace_delete", {
    title: "Delete an archived workspace",
    description: "Delete only an archived workspace using its short-lived token after a link and identity scan.",
    inputSchema: WorkspaceDeleteInputSchema,
    outputSchema: WorkspaceDeleteOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.workspaceDelete(input)));

  server.registerTool("workspace_upgrade", {
    title: "Upgrade a legacy workspace",
    description: "Clone and replay a manifest-v1 workspace into a new manifest-v2 workspace without mutating the source.",
    inputSchema: WorkspaceUpgradeInputSchema,
    outputSchema: WorkspaceUpgradeOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.workspaceUpgrade(input)));
}
