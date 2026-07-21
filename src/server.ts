import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "./config.js";
import { FoundationService } from "./foundation-service.js";
import { registerFoundationTools } from "./foundation-tools.js";
import { registerResources } from "./resources.js";
import { ToolService } from "./tool-service.js";
import { registerTools } from "./tools.js";

export const SERVER_NAME = "mandelbulber2-mcp" as const;
export const SERVER_VERSION = "0.2.0" as const;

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
  registerTools(server, toolService);
  registerFoundationTools(server, foundationService);
  registerResources(server, foundationService);
  return server;
}
