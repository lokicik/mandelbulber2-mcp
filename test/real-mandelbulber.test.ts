import assert from "node:assert/strict";
import test from "node:test";
import { loadConfigFromEnvironment } from "../src/config.js";
import { ToolService } from "../src/tool-service.js";
import { FoundationService } from "../src/foundation-service.js";
import { JobService } from "../src/job-service.js";

const enabled = process.env.MANDELBULBER_RUN_REAL_TEST === "1";

test("real Mandelbulber 2.34 probe and 64x48 preview workflow", { skip: !enabled }, async () => {
  const config = { ...loadConfigFromEnvironment(), capabilityProfile: "production" as const };
  const service = await ToolService.create(config);
  const foundation = await FoundationService.create(config);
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

  const camera = await foundation.cameraSet({
    adapterId: "mandelbulber-2.34-windows",
    scenePath: patch.scene.path, expectedSha256: patch.scene.sha256, expectedRevision: 1,
    camera: [-2.13099957597042, -2.65981125399026, 0.789064324930775],
    target: [-0.5, 0, 0], fov: 50,
  });
  assert.equal(camera.ok, true, JSON.stringify(camera.diagnostics));
  assert.ok(camera.scene);
  const cameraRender = await service.render({
    scenePath: camera.scene.path, expectedSha256: camera.scene.sha256,
    width: 64, height: 48, outputName: "camera-preview",
  });
  assert.equal(cameraRender.ok, true, JSON.stringify(cameraRender.diagnostics));
  assert.equal((await service.foundation.status(workspaceId)).artifactCount, 2);

  const jobs = await JobService.create(config, service);
  try {
    const submitted = await jobs.submit({
      adapterId: "mandelbulber-2.34-windows",
      scenePath: camera.scene.path,
      expectedSha256: camera.scene.sha256,
      expectedRevision: 2,
      width: 64,
      height: 48,
      outputName: "job-preview",
    });
    assert.equal(submitted.ok, true, JSON.stringify(submitted.diagnostics));
    assert.ok(submitted.job);
    let state = await jobs.status({ jobId: submitted.job.jobId });
    for (let attempt = 0; attempt < 200 && (state.job?.state === "queued" || state.job?.state === "running"); attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      state = await jobs.status({ jobId: submitted.job.jobId });
    }
    assert.equal(state.job?.state, "succeeded", JSON.stringify(state.job?.diagnostics));
    assert.equal(state.job?.artifact?.width, 64);
    assert.equal(state.job?.artifact?.height, 48);

    const slower = await foundation.scenePatch({
      adapterId: "mandelbulber-2.34-windows",
      scenePath: camera.scene.path,
      expectedSha256: camera.scene.sha256,
      expectedRevision: 2,
      edits: [{ name: "detail_level", value: 0.01 }],
    });
    assert.equal(slower.ok, true, JSON.stringify(slower.diagnostics));
    assert.ok(slower.scene);
    const cancelling = await jobs.submit({
      adapterId: "mandelbulber-2.34-windows",
      scenePath: slower.scene.path,
      expectedSha256: slower.scene.sha256,
      expectedRevision: 3,
      width: 512,
      height: 512,
      outputName: "cancelled-job",
    });
    assert.equal(cancelling.ok, true, JSON.stringify(cancelling.diagnostics));
    assert.ok(cancelling.job);
    let renderPid: number | null = null;
    for (let attempt = 0; attempt < 200 && renderPid === null; attempt += 1) {
      const internal = await jobs.store.read(cancelling.job.jobId);
      renderPid = internal.runningPid;
      if (internal.state !== "queued" && internal.state !== "running") break;
      if (renderPid === null) await new Promise((resolve) => setTimeout(resolve, 10));
    }
    assert.ok(renderPid, "The real render process must start before cancellation.");
    const cancelledJob = await jobs.cancel({ jobId: cancelling.job.jobId });
    assert.equal(cancelledJob.ok, true, JSON.stringify(cancelledJob.diagnostics));
    assert.equal(cancelledJob.job?.state, "cancelled");
    assert.equal((await service.foundation.status(workspaceId)).artifactCount, 3);
    assert.equal((await service.policy.listWorkspaceOutput(workspaceId)).some((name) => name.startsWith("cancelled-job")), false);
    await new Promise((resolve) => setTimeout(resolve, 100));
    let stillAlive = true;
    try { process.kill(renderPid, 0); } catch { stillAlive = false; }
    assert.equal(stillAlive, false, "The cancelled Mandelbulber PID must be gone.");
  } finally {
    await jobs.shutdown();
  }
});
