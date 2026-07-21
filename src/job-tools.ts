import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  RenderCancelInputSchema,
  RenderCancelOutputSchema,
  RenderStatusInputSchema,
  RenderStatusOutputSchema,
  RenderSubmitInputSchema,
  RenderSubmitOutputSchema,
} from "./job-contracts.js";
import type { JobService } from "./job-service.js";

function response(result: { ok: boolean }): {
  content: [{ type: "text"; text: string }]; structuredContent: Record<string, unknown>; isError: boolean;
} {
  return {
    content: [{ type: "text", text: JSON.stringify(result) }],
    structuredContent: result as Record<string, unknown>,
    isError: !result.ok,
  };
}

export function registerJobTools(server: McpServer, service: JobService): void {
  server.registerTool("render_submit", {
    title: "Submit a finite render job",
    description: "Persist and schedule one bounded CPU PNG still under the administrator production capability ceiling.",
    inputSchema: RenderSubmitInputSchema,
    outputSchema: RenderSubmitOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.submit(input)));

  server.registerTool("render_status", {
    title: "Read render job status",
    description: "Read bounded public status for one opaque server-owned render job.",
    inputSchema: RenderStatusInputSchema,
    outputSchema: RenderStatusOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.status(input)));

  server.registerTool("render_cancel", {
    title: "Cancel a render job",
    description: "Cancel a queued job or terminate the process tree owned by a currently running job.",
    inputSchema: RenderCancelInputSchema,
    outputSchema: RenderCancelOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.cancel(input)));
}
