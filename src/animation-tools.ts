import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  AnimationCancelInputSchema, AnimationCancelOutputSchema,
  AnimationStatusInputSchema, AnimationStatusOutputSchema,
  AnimationSubmitInputSchema, AnimationSubmitOutputSchema,
} from "./animation-contracts.js";
import type { AnimationService } from "./animation-service.js";

function response(result: { ok: boolean }) {
  return { content: [{ type: "text" as const, text: JSON.stringify(result) }], structuredContent: result as Record<string, unknown>, isError: !result.ok };
}

export function registerAnimationTools(server: McpServer, service: AnimationService): void {
  server.registerTool("animation_submit", {
    title: "Submit a finite animation",
    description: "Persist one bounded camera/light/material animation under the administrator advanced capability ceiling.",
    inputSchema: AnimationSubmitInputSchema, outputSchema: AnimationSubmitOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.submit(input)));
  server.registerTool("animation_status", {
    title: "Read animation job status",
    description: "Read bounded progress and verified output metadata for one opaque animation job.",
    inputSchema: AnimationStatusInputSchema, outputSchema: AnimationStatusOutputSchema,
    annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async (input) => response(await service.status(input)));
  server.registerTool("animation_cancel", {
    title: "Cancel an animation job",
    description: "Cancel a queued animation or terminate the supervised process tree for its active frame or encoder.",
    inputSchema: AnimationCancelInputSchema, outputSchema: AnimationCancelOutputSchema,
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false },
  }, async (input) => response(await service.cancel(input)));
}
