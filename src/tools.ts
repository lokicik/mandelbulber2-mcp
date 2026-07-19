import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  FractCloneInputSchema,
  FractCloneOutputSchema,
  FractInspectInputSchema,
  FractInspectOutputSchema,
  FractPatchSafeInputSchema,
  FractPatchSafeOutputSchema,
  FractRenderPreviewInputSchema,
  FractRenderPreviewOutputSchema,
  FractValidateInputSchema,
  FractValidateOutputSchema,
  MandelbulberProbeInputSchema,
  MandelbulberProbeOutputSchema,
} from "./contracts.js";
import type { ToolService } from "./tool-service.js";

function response(result: { ok: boolean }): {
  content: [{ type: "text"; text: string }]; structuredContent: Record<string, unknown>; isError: boolean;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result as Record<string, unknown>,
    isError: !result.ok,
  };
}

export function registerTools(server: McpServer, service: ToolService): void {
  server.registerTool("mandelbulber_probe", {
    title: "Probe Mandelbulber 2.34",
    description: "Verify the administrator-configured executable and report the deliberately limited MVP capabilities.",
    inputSchema: MandelbulberProbeInputSchema,
    outputSchema: MandelbulberProbeOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async () => response(await service.probe()));

  server.registerTool("fract_inspect", {
    title: "Inspect a .fract scene",
    description: "Return lexical header, section, record, duplicate, script, and hash metadata without claiming full semantic validity.",
    inputSchema: FractInspectInputSchema,
    outputSchema: FractInspectOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.inspect(input)));

  server.registerTool("fract_clone", {
    title: "Clone a trusted scene",
    description: "Copy a trusted template byte-for-byte into a new managed workspace and record immutable provenance.",
    inputSchema: FractCloneInputSchema,
    outputSchema: FractCloneOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.clone(input)));

  server.registerTool("fract_patch_safe", {
    title: "Patch safe scene parameters",
    description: "Atomically change existing unique unscripted allowlisted parameters under an expected-hash precondition.",
    inputSchema: FractPatchSafeInputSchema,
    outputSchema: FractPatchSafeOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.patch(input)));

  server.registerTool("fract_validate", {
    title: "Validate an MVP scene",
    description: "Apply the conservative static preview subset and verify the scene against its trusted-template edit history.",
    inputSchema: FractValidateInputSchema,
    outputSchema: FractValidateOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.validate(input)));

  server.registerTool("fract_render_preview", {
    title: "Render a safe PNG preview",
    description: "Render one CPU-only bounded still and independently verify its PNG signature, IHDR, dimensions, and hash.",
    inputSchema: FractRenderPreviewInputSchema,
    outputSchema: FractRenderPreviewOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input, extra) => response(await service.render(input, extra.signal)));
}
