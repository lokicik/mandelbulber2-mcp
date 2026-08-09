import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { ADAPTER_ID } from "../src/adapters.js";
import { CameraControlStore, deriveCameraOrientation, deriveCameraOrientationWithRoll } from "../src/camera-control.js";
import type { ServerConfig } from "../src/config.js";
import { FoundationService } from "../src/foundation-service.js";
import { FilesystemPolicy } from "../src/fs-policy.js";
import { SceneStore } from "../src/scene-store.js";

const template = "# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ncamera 3 -6 2;\ncamera_distance_to_target 7;\ncamera_rotation 26,565 -16,60154 0;\ncamera_top -0,1277753 0,2555506 0,958314;\ndetail_level 2;\nfov 53,13;\nimage_width 800;\nimage_height 600;\nperspective_type three_point;\ntarget 0 0 0;\n[fractal_1]\npower 8;\n";

async function fixture(profile: "preview" | "creative" = "creative") {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-camera-control-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot); await mkdir(workRoot);
  await writeFile(path.join(templateRoot, "camera.fract"), template);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
    capabilityProfile: profile,
  };
  const policy = await FilesystemPolicy.create(config);
  const scenes = new SceneStore(policy);
  return { root, config, policy, scenes, camera: new CameraControlStore(scenes) };
}

function close(actual: number, expected: number, tolerance = 1e-5): void {
  assert.ok(Math.abs(actual - expected) <= tolerance, `${actual} is not within ${tolerance} of ${expected}`);
}

test("camera orientation matches the reviewed cCameraTarget default geometry", () => {
  const result = deriveCameraOrientation(
    [3, -6, 2], [0, 0, 0], [-0.1277753, 0.2555506, 0.958314],
  );
  close(result.distanceToTarget, 7, 1e-12);
  close(result.rotationDegrees[0], 26.565, 1e-4);
  close(result.rotationDegrees[1], -16.60154, 1e-4);
  close(result.rotationDegrees[2], 0, 1e-4);
  close(result.top[0], -0.1277753, 1e-6);
  close(result.top[1], 0.2555506, 1e-6);
  close(result.top[2], 0.958314, 1e-6);
});

test("camera roll banks around the view axis without changing distance", () => {
  const flat = deriveCameraOrientationWithRoll([3, -6, 2], [0, 0, 0], 0);
  const banked = deriveCameraOrientationWithRoll([3, -6, 2], [0, 0, 0], 30);
  close(flat.distanceToTarget, banked.distanceToTarget, 1e-12);
  close(banked.rotationDegrees[2], 30, 1e-9);
  assert.notDeepEqual(banked.top, flat.top);
  assert.throws(() => deriveCameraOrientationWithRoll([3, -6, 2], [0, 0, 0], 46), /PATCH_INVALID_VALUE/);
});

test("camera_set updates a consistent reviewed record group and preserves locale style", async () => {
  const { root, policy, scenes, camera } = await fixture();
  try {
    const clone = await scenes.clone("templates/camera.fract", "camera");
    const result = await camera.set({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      camera: [3, -6, 2],
      target: [0, 0, 0],
      fov: 45.5,
      perspective: "fish_eye",
    });
    assert.equal(result.revision, 1);
    assert.equal(result.edits.length, 7);
    assert.equal(result.fov, 45.5);
    assert.equal(result.perspective, "fish_eye");
    const text = await readFile(policy.managedPath(clone.scene.logicalPath), "utf8");
    assert.match(text, /fov 45,5;/);
    assert.match(text, /perspective_type fish_eye;/);
    assert.match(text, /camera_distance_to_target 7;/);
    const validated = await scenes.validate(result.scene.logicalPath, result.scene.sha256);
    assert.equal(validated.checks.every((check) => check.passed), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("camera_set is registered but fails closed below the creative administrator profile", async () => {
  const { root, config, scenes } = await fixture("preview");
  try {
    const clone = await scenes.clone("templates/camera.fract", "camera");
    const service = await FoundationService.create(config);
    const result = await service.cameraSet({
      adapterId: ADAPTER_ID,
      scenePath: clone.scene.logicalPath,
      expectedSha256: clone.scene.sha256,
      expectedRevision: 0,
      camera: [3, -6, 2],
      target: [0, 0, 0],
    });
    assert.equal(result.ok, false);
    assert.equal(result.diagnostics[0]?.code, "POLICY_UNSUPPORTED_CAPABILITY");
    assert.equal((await readFile(clone.scene.absolutePath)).equals(clone.scene.bytes), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});
