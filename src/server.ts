import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { AnimationService } from "./animation-service.js";
import { AnimationRuntime } from "./animation-runtime.js";
import { registerAnimationTools } from "./animation-tools.js";
import type { ServerConfig } from "./config.js";
import { FoundationService } from "./foundation-service.js";
import { registerFoundationTools } from "./foundation-tools.js";
import { JobService } from "./job-service.js";
import { registerJobTools } from "./job-tools.js";
import { registerResources } from "./resources.js";
import { ToolService } from "./tool-service.js";
import { registerTools } from "./tools.js";

export const SERVER_NAME = "mandelbulber2-mcp" as const;
export const SERVER_VERSION = "0.11.0" as const;

const shutdownHooks = new WeakMap<McpServer, () => Promise<void>>();

export async function shutdownMcpServer(server: McpServer): Promise<void> {
  await shutdownHooks.get(server)?.();
}

export async function createMcpServer(config: ServerConfig): Promise<McpServer> {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Safely manage trusted Mandelbulber 2.34 scene workspaces and render bounded verified PNG stills or finite H.264 MP4 animations.",
    },
  );
  const toolService = await ToolService.create(config);
  const foundationService = await FoundationService.create(config);
  const jobService = await JobService.create(config, toolService);
  const animationService = await AnimationService.create(config, toolService, new AnimationRuntime(config, toolService));
  registerTools(server, toolService);
  registerFoundationTools(server, foundationService);
  registerJobTools(server, jobService);
  registerAnimationTools(server, animationService);
  registerResources(server, foundationService);
  shutdownHooks.set(server, async () => { await Promise.all([jobService.shutdown(), animationService.shutdown()]); });
  server.server.onclose = () => { void Promise.all([jobService.shutdown(), animationService.shutdown()]); };
  return server;
}
