import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { ServerConfig } from "./config.js";
import { ToolService } from "./tool-service.js";
import { registerTools } from "./tools.js";

export const SERVER_NAME = "mandelbulber2-mcp" as const;
export const SERVER_VERSION = "0.1.0" as const;

export async function createMcpServer(config: ServerConfig): Promise<McpServer> {
  const server = new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Safely inspect, clone, patch, statically validate, and render bounded PNG previews from trusted Mandelbulber 2.34 scene templates.",
    },
  );
  registerTools(server, await ToolService.create(config));
  return server;
}

