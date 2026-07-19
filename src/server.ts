import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

export const SERVER_NAME = "mandelbulber2-mcp" as const;
export const SERVER_VERSION = "0.0.0" as const;

export function createMcpServer(): McpServer {
  return new McpServer(
    { name: SERVER_NAME, version: SERVER_VERSION },
    {
      instructions:
        "Mandelbulber 2.34 MCP scaffold. Tools remain disabled until their filesystem and process security stages are implemented.",
    },
  );
}

