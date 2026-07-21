import { pathToFileURL } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { formatConfigurationError, loadConfigFromEnvironment } from "./config.js";
import { createMcpServer, shutdownMcpServer } from "./server.js";

export async function runStdioServer(): Promise<void> {
  const config = loadConfigFromEnvironment();

  const server = await createMcpServer(config);
  const transport = new StdioServerTransport();
  let closing = false;

  const shutdown = async (): Promise<void> => {
    if (closing) return;
    closing = true;
    await shutdownMcpServer(server);
    await server.close();
  };

  process.once("SIGINT", () => void shutdown());
  process.once("SIGTERM", () => void shutdown());
  process.stdin.once("end", () => void shutdown());
  await server.connect(transport);
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && import.meta.url === pathToFileURL(entry).href;
}

if (isEntryPoint()) {
  runStdioServer().catch((error: unknown) => {
    process.stderr.write(`${formatConfigurationError(error)}\n`);
    process.exitCode = 1;
  });
}
