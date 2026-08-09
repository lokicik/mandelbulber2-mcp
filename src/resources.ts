import { ResourceTemplate, type McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import { POLICY } from "./contracts.js";
import type { FoundationService } from "./foundation-service.js";
import { verifyPng } from "./png.js";

const UuidSchema = z.uuid();
const CategorySchema = z.enum(["all", "image-dimensions", "render-quality", "camera"]);

function variable(variables: Record<string, string | string[]>, name: string): string {
  const value = variables[name];
  if (typeof value !== "string") throw new Error("Invalid resource identifier.");
  return value;
}

export function registerResources(server: McpServer, service: FoundationService): void {
  const schemaTemplate = new ResourceTemplate("mandelbulber://schema/{adapter}/{category}", {
    list: async () => ({
      resources: ["all", "image-dimensions", "render-quality", "camera"].map((category) => ({
        uri: `mandelbulber://schema/${ADAPTER_ID}/${category}`,
        name: `Mandelbulber 2.34 ${category} schema`,
        mimeType: "application/json",
      })),
    }),
  });
  server.registerResource("scene-schema", schemaTemplate, {
    title: "Reviewed Mandelbulber scene schema",
    description: "Offline source-anchored parameter descriptors for an exact engine adapter.",
    mimeType: "application/json",
  }, async (uri, variables) => {
    const adapter = variable(variables, "adapter");
    const category = CategorySchema.parse(variable(variables, "category"));
    if (adapter !== ADAPTER_ID) throw new Error("Unsupported adapter resource.");
    return { contents: [{ uri: uri.href, mimeType: "application/json", text: service.schemaResource(category) }] };
  });

  const artifactTemplate = new ResourceTemplate(
    "mandelbulber://workspace/{workspaceId}/artifact/{artifactId}",
    { list: undefined },
  );
  server.registerResource("workspace-artifact", artifactTemplate, {
    title: "Verified workspace artifact",
    description: "A manifest-authorized rendered artifact addressed only by opaque identifiers.",
  }, async (uri, variables) => {
    const workspaceId = UuidSchema.parse(variable(variables, "workspaceId"));
    const artifactId = UuidSchema.parse(variable(variables, "artifactId"));
    const result = await service.renderableArtifactResource(workspaceId, artifactId);
    if (result.artifact.kind === "video") {
      if (result.artifact.mediaType !== "video/mp4" || result.artifact.width === undefined || result.artifact.height === undefined ||
          result.artifact.durationMs === undefined || result.artifact.fps === undefined || result.artifact.frameCount === undefined) {
        throw new Error("Artifact MIME metadata is invalid.");
      }
      return { contents: [{ uri: uri.href, mimeType: "video/mp4", blob: result.file.bytes.toString("base64") }] };
    }
    if (result.artifact.mediaType !== "image/png" || result.artifact.width === undefined || result.artifact.height === undefined) {
      throw new Error("Artifact MIME metadata is invalid.");
    }
    verifyPng(result.file, result.artifact.width, result.artifact.height);
    return { contents: [{ uri: uri.href, mimeType: "image/png", blob: result.file.bytes.toString("base64") }] };
  });

  const logTemplate = new ResourceTemplate(
    "mandelbulber://workspace/{workspaceId}/log/{logId}",
    { list: undefined },
  );
  server.registerResource("workspace-log", logTemplate, {
    title: "Bounded workspace log",
    description: "A manifest-authorized diagnostic log addressed only by opaque identifiers.",
    mimeType: "text/plain",
  }, async (uri, variables) => {
    const workspaceId = UuidSchema.parse(variable(variables, "workspaceId"));
    const logId = UuidSchema.parse(variable(variables, "logId"));
    const result = await service.artifactResource(workspaceId, logId, "log");
    if (result.artifact.mediaType !== "text/plain" || result.file.bytes.length > POLICY.maxCaptureBytes || result.file.bytes.includes(0)) {
      throw new Error("Log resource failed bounded MIME verification.");
    }
    return { contents: [{ uri: uri.href, mimeType: "text/plain", text: result.file.bytes.toString("utf8") }] };
  });
}
