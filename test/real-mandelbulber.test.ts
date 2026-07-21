import assert from "node:assert/strict";
import test from "node:test";
import { loadConfigFromEnvironment } from "../src/config.js";
import { ToolService } from "../src/tool-service.js";

const enabled = process.env.MANDELBULBER_RUN_REAL_TEST === "1";

test("real Mandelbulber 2.34 probe and 64x48 preview workflow", { skip: !enabled }, async () => {
  const service = await ToolService.create(loadConfigFromEnvironment());
  const probe = await service.probe();
  assert.equal(probe.ok, true, JSON.stringify(probe.diagnostics));

  const clone = await service.clone({ templatePath: "templates/mandelbulb_power_2.fract", destinationName: `real-${Date.now()}` });
  assert.equal(clone.ok, true, JSON.stringify(clone.diagnostics));
  assert.equal(clone.clone?.manifestVersion, 2);
  assert.ok(clone.scene);

  const patch = await service.patch({
    scenePath: clone.scene.path,
    expectedSha256: clone.scene.sha256,
    edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
  });
  assert.equal(patch.ok, true, JSON.stringify(patch.diagnostics));
  assert.ok(patch.scene);

  const validation = await service.validate({ scenePath: patch.scene.path, expectedSha256: patch.scene.sha256 });
  assert.equal(validation.ok, true, JSON.stringify(validation.diagnostics));

  const render = await service.render({
    scenePath: patch.scene.path,
    expectedSha256: patch.scene.sha256,
    width: 64,
    height: 48,
    outputName: "preview",
  });
  assert.equal(render.ok, true, JSON.stringify(render.diagnostics));
  assert.equal(render.artifacts?.[0]?.width, 64);
  assert.equal(render.artifacts?.[0]?.height, 48);
  assert.match(render.artifacts?.[0]?.sha256 ?? "", /^[a-f0-9]{64}$/);
  const workspaceId = clone.scene.path.split("/")[1] as string;
  const status = await service.foundation.status(workspaceId);
  assert.equal(status.artifactCount, 1);
  assert.equal(status.artifacts[0]?.mediaType, "image/png");
});
