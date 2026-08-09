import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

function required(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`${name} is required.`);
  return value;
}

function resultContent(result, name) {
  if (result.isError || typeof result.structuredContent !== "object" || result.structuredContent === null) {
    throw new Error(`${name} failed: ${JSON.stringify(result.structuredContent ?? result.content)}`);
  }
  return result.structuredContent;
}

async function call(client, name, args) {
  return resultContent(await client.callTool({ name, arguments: args }), name);
}

const environment = Object.fromEntries(Object.entries(process.env).filter((entry) => entry[1] !== undefined));
for (const name of [
  "MANDELBULBER_EXECUTABLE", "MANDELBULBER_EXECUTABLE_ROOT", "MANDELBULBER_EXECUTABLE_SHA256",
  "MANDELBULBER_TEMPLATE_ROOT", "MANDELBULBER_WORK_ROOT", "MANDELBULBER_SUPERVISOR", "MANDELBULBER_SUPERVISOR_SHA256",
  "MANDELBULBER_ENCODER_ROOT", "MANDELBULBER_FFMPEG", "MANDELBULBER_FFMPEG_SHA256", "MANDELBULBER_FFPROBE", "MANDELBULBER_FFPROBE_SHA256",
]) required(name);
environment.MANDELBULBER_CAPABILITY_PROFILE = "advanced";

const transport = new StdioClientTransport({
  command: process.execPath, args: [fileURLToPath(new URL("../dist/src/index.js", import.meta.url))],
  cwd: process.cwd(), env: environment, stderr: "pipe",
});
const client = new Client({ name: "mandelbulber-real-complex-animation", version: "0.10.0" });

try {
  await client.connect(transport);
  const probe = await call(client, "mandelbulber_probe", {});
  if (probe.probe?.capabilities?.animations !== true) throw new Error(`Animation capability is not admitted: ${JSON.stringify(probe)}`);

  const destinationName = `complex-animation-${Date.now()}`;
  const cloned = await call(client, "fract_clone", { templatePath: "templates/mandelbulb_power_2.fract", destinationName });
  let scenePath = cloned.scene.path; let sha256 = cloned.scene.sha256; let revision = 0;

  const quality = await call(client, "scene_patch", {
    scenePath, expectedSha256: sha256, expectedRevision: revision,
    edits: [{ name: "detail_level", value: 0.5 }],
  });
  sha256 = quality.scene.sha256; revision = quality.patch.revision;

  const light1 = await call(client, "light_manage", {
    action: "patch", scenePath, expectedSha256: sha256, expectedRevision: revision, lightId: 1,
    values: { position: [2.5, -2.5, 3], intensity: 1.1, size: 0.6, visibility: 0.5, color: [65535, 24000, 8000] },
  });
  sha256 = light1.scene.sha256; revision = light1.lightResult.revision;

  const light2 = await call(client, "light_manage", {
    action: "create", scenePath, expectedSha256: sha256, expectedRevision: revision, lightId: 2,
    values: { enabled: true, position: [-2.5, 2, 1.5], intensity: 0.45, size: 0.8, visibility: 0.4, color: [6000, 26000, 65535] },
  });
  sha256 = light2.scene.sha256; revision = light2.lightResult.revision;

  const light3 = await call(client, "light_manage", {
    action: "create", scenePath, expectedSha256: sha256, expectedRevision: revision, lightId: 3,
    values: { enabled: true, position: [0, 3, -1], intensity: 0.3, size: 1.2, visibility: 0.3, color: [18000, 65535, 24000] },
  });
  sha256 = light3.scene.sha256; revision = light3.lightResult.revision;

  const material = await call(client, "material_manage", {
    action: "patch", scenePath, expectedSha256: sha256, expectedRevision: revision, materialId: 1,
    values: {
      surface_color: [62000, 18000, 5000], luminosity: 0.08, metallic: false,
      surface_roughness: 0.25, reflectance: 0.1, specular: 4, specular_width: 0.063,
    },
  });
  sha256 = material.scene.sha256; revision = material.materialResult.revision;

  const formula = await call(client, "formula_stack_set", {
    scenePath, expectedSha256: sha256, expectedRevision: revision,
    slot: 1, formula: "mandelbulb", parameters: { power: 2 },
  });
  sha256 = formula.scene.sha256; revision = formula.formulaResult.revision;

  const animation = await call(client, "animation_submit", {
    scenePath, expectedSha256: sha256, expectedRevision: revision, outputName: "complex-morph-orbit",
    width: 320, height: 240, durationSeconds: 10, fps: 12, idempotencyKey: "real-complex-animation-v3",
    camera: { easing: "smoothstep", keyframes: [
      { time: 0, position: [-2.13, -2.66, 0.79], target: [-0.5, 0, 0], fov: 53.13, rollDegrees: 0 },
      { time: 2, position: [0.5, -3.35, 1.2], target: [-0.4, 0, 0.05], fov: 46, rollDegrees: -18 },
      { time: 4, position: [2.75, -0.8, 2.1], target: [-0.45, 0, 0], fov: 40, rollDegrees: 28 },
      { time: 6, position: [1.6, 2.65, 1.55], target: [-0.55, 0, -0.08], fov: 44, rollDegrees: 12 },
      { time: 8, position: [-1.35, 2.8, 1.15], target: [-0.55, 0, 0], fov: 49, rollDegrees: -22 },
      { time: 10, position: [-2.13, -2.66, 0.79], target: [-0.5, 0, 0], fov: 53.13, rollDegrees: 0 },
    ] },
    lights: [
      { lightId: 1, easing: "smoothstep", keyframes: [
        { time: 0, position: [2.5, -2.5, 3], intensity: 1.1, size: 0.6, visibility: 0.5, color: [65535, 24000, 8000] },
        { time: 3.3, position: [2.5, 2.5, 2], intensity: 1.3, size: 1.8, visibility: 0.7, color: [65535, 8000, 30000] },
        { time: 6.6, position: [-2.5, 2, 3.5], intensity: 0.8, size: 0.4, visibility: 0.4, color: [18000, 50000, 65535] },
        { time: 10, position: [2.5, -2.5, 3], intensity: 1.1, size: 0.6, visibility: 0.5, color: [65535, 24000, 8000] },
      ] },
      { lightId: 2, easing: "smoothstep", keyframes: [
        { time: 0, position: [-2.5, 2, 1.5], intensity: 0.45, size: 0.8, visibility: 0.4, color: [6000, 26000, 65535] },
        { time: 3.3, position: [-3, -1, 3], intensity: 0.75, size: 1.4, visibility: 0.6, color: [16000, 65535, 26000] },
        { time: 6.6, position: [2, -2.5, 1], intensity: 0.6, size: 0.5, visibility: 0.5, color: [65535, 50000, 5000] },
        { time: 10, position: [-2.5, 2, 1.5], intensity: 0.45, size: 0.8, visibility: 0.4, color: [6000, 26000, 65535] },
      ] },
      { lightId: 3, easing: "smoothstep", keyframes: [
        { time: 0, position: [0, 3, -1], intensity: 0.3, size: 1.2, visibility: 0.3, color: [18000, 65535, 24000] },
        { time: 3.3, position: [3, 0, 0.5], intensity: 0.55, size: 0.7, visibility: 0.5, color: [50000, 12000, 65535] },
        { time: 6.6, position: [-1, -3, 2], intensity: 0.45, size: 1.8, visibility: 0.4, color: [65535, 30000, 10000] },
        { time: 10, position: [0, 3, -1], intensity: 0.3, size: 1.2, visibility: 0.3, color: [18000, 65535, 24000] },
      ] },
    ],
    materials: [{ materialId: 1, easing: "smoothstep", keyframes: [
      { time: 0, surfaceColor: [62000, 18000, 5000], luminosity: 0.08, metallic: false, surfaceRoughness: 0.25, reflectance: 0.1, specular: 4, specularWidth: 0.063 },
      { time: 3.3, surfaceColor: [6000, 28000, 50000], luminosity: 0.12, metallic: true, surfaceRoughness: 0.12, reflectance: 0.45, specular: 12, specularWidth: 0.18 },
      { time: 6.6, surfaceColor: [42000, 6000, 48000], luminosity: 0.08, metallic: true, surfaceRoughness: 0.55, reflectance: 0.25, specular: 8, specularWidth: 0.5 },
      { time: 10, surfaceColor: [62000, 18000, 5000], luminosity: 0.08, metallic: false, surfaceRoughness: 0.25, reflectance: 0.1, specular: 4, specularWidth: 0.063 },
    ] }],
    formulas: [{ slot: 1, formula: "mandelbulb", easing: "smoothstep", keyframes: [
      { time: 0, power: 2 }, { time: 2.5, power: 3.2 }, { time: 5, power: 5 },
      { time: 7.5, power: 3.2 }, { time: 10, power: 2 },
    ] }],
  });

  let job = animation.job; let lastProgress = "";
  const deadline = Date.now() + 15 * 60_000;
  while (!["succeeded", "failed", "cancelled"].includes(job.state)) {
    if (Date.now() > deadline) {
      await call(client, "animation_cancel", { jobId: job.jobId }).catch(() => undefined);
      throw new Error("The real animation exceeded the 15-minute harness deadline.");
    }
    const progress = `${job.progress.phase}:${job.progress.completedFrames}/${job.progress.totalFrames}`;
    if (progress !== lastProgress) { console.error(progress); lastProgress = progress; }
    await new Promise((resolve) => setTimeout(resolve, 250));
    job = (await call(client, "animation_status", { jobId: job.jobId })).job;
  }
  if (job.state !== "succeeded" || !job.artifact) throw new Error(`Animation failed: ${JSON.stringify(job.diagnostics)}`);
  const resource = await client.readResource({ uri: job.artifact.uri });
  const content = resource.contents[0];
  if (!content || content.mimeType !== "video/mp4" || typeof content.blob !== "string") throw new Error("The video resource was not returned as a verified MP4 blob.");
  const bytes = Buffer.from(content.blob, "base64"); const resourceSha256 = createHash("sha256").update(bytes).digest("hex");
  if (bytes.length !== job.artifact.sizeBytes || resourceSha256 !== job.artifact.sha256) throw new Error("The opaque video resource does not match admitted artifact metadata.");
  console.log(JSON.stringify({
    ok: true, workspaceId: job.workspaceId, scenePath, sceneSha256: sha256, revision,
    jobId: job.jobId, artifact: job.artifact, resourceVerified: true,
  }, null, 2));
} finally {
  await client.close();
}
