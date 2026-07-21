import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "./config.js";
import { FoundationService } from "./foundation-service.js";
import { registerFoundationTools } from "./foundation-tools.js";
import { JobService } from "./job-service.js";
import { registerJobTools } from "./job-tools.js";
import { registerResources } from "./resources.js";
import { ToolService } from "./tool-service.js";
import { registerTools } from "./tools.js";

export const SERVER_NAME = "mandelbulber2-mcp" as const;
export const SERVER_VERSION = "0.4.0" as const;

const shutdownHooks = new WeakMap<McpServer, () => Promise<void>>();

export async function shutdownMcpServer(server: McpServer): Promise<void> {
  await shutdownHooks.get(server)?.();
}

export async function createMcpServer(config: ServerConfig): Promise<McpServer> {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Safely manage trusted Mandelbulber 2.34 scene workspaces, query reviewed schemas, and render bounded verified PNG previews.",
    },
  );
  const toolService = await ToolService.create(config);
  const foundationService = await FoundationService.create(config);
  const jobService = await JobService.create(config, toolService);
  registerTools(server, toolService);
  registerFoundationTools(server, foundationService);
  registerJobTools(server, jobService);
  registerResources(server, foundationService);
  shutdownHooks.set(server, () => jobService.shutdown());
  server.server.onclose = () => { void jobService.shutdown(); };
  return server;
}
