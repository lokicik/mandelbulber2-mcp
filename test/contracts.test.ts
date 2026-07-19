import assert from "node:assert/strict";
import test from "node:test";
import {
  BaseResultSchema,
  FractCloneInputSchema,
  FractPatchSafeInputSchema,
  FractRenderPreviewInputSchema,
  ManagedScenePathSchema,
  POLICY,
  SafeBasenameSchema,
  ScenePathSchema,
  TemplateScenePathSchema,
} from "../src/contracts.js";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const managedScene = `workspaces/${workspaceId}/scene.fract`;
const hash = "a".repeat(64);

test("accepts only namespaced logical scene paths", () => {
  assert.equal(TemplateScenePathSchema.parse("templates/toolbar/mandelbulb power 2.fract"), "templates/toolbar/mandelbulb power 2.fract");
  assert.equal(ManagedScenePathSchema.parse(managedScene), managedScene);
  assert.equal(ScenePathSchema.safeParse("C:/scene.fract").success, false);
  assert.equal(ScenePathSchema.safeParse("templates/../scene.fract").success, false);
  assert.equal(ScenePathSchema.safeParse("templates\\scene.fract").success, false);
  assert.equal(ScenePathSchema.safeParse("workspaces/not-a-uuid/scene.fract").success, false);
});

test("rejects unsafe destination names", () => {
  for (const value of ["-preview", "CON", "name/escape", "name:stream", "trailing."]) {
    assert.equal(SafeBasenameSchema.safeParse(value).success, false, value);
  }
  assert.equal(SafeBasenameSchema.parse("preview-01"), "preview-01");
});

test("clone input is strict and template-scoped", () => {
  assert.deepEqual(
    FractCloneInputSchema.parse({
      templatePath: "templates/toolbar/source.fract",
      destinationName: "preview",
    }),
    { templatePath: "templates/toolbar/source.fract", destinationName: "preview" },
  );
  assert.equal(
    FractCloneInputSchema.safeParse({
      templatePath: managedScene,
      destinationName: "preview",
    }).success,
    false,
  );
  assert.equal(
    FractCloneInputSchema.safeParse({
      templatePath: "templates/source.fract",
      destinationName: "preview",
      extra: true,
    }).success,
    false,
  );
});

test("safe patch enforces allowlist, ranges, uniqueness, and dimension pairing", () => {
  assert.equal(
    FractPatchSafeInputSchema.safeParse({
      scenePath: managedScene,
      expectedSha256: hash,
      edits: [{ section: "main_parameters", name: "detail_level", value: 1 }],
    }).success,
    true,
  );

  for (const edits of [
    [{ section: "main_parameters", name: "detail_level", value: 3 }],
    [{ section: "main_parameters", name: "camera", value: 1 }],
    [{ section: "main_parameters", name: "image_width", value: 64 }],
    [
      { section: "main_parameters", name: "detail_level", value: 1 },
      { section: "main_parameters", name: "detail_level", value: 1.5 },
    ],
  ]) {
    assert.equal(
      FractPatchSafeInputSchema.safeParse({ scenePath: managedScene, expectedSha256: hash, edits }).success,
      false,
    );
  }

  assert.equal(
    FractPatchSafeInputSchema.safeParse({
      scenePath: managedScene,
      expectedSha256: hash,
      edits: [
        { section: "main_parameters", name: "image_width", value: 512 },
        { section: "main_parameters", name: "image_height", value: 512 },
      ],
    }).success,
    true,
  );
});

test("render input applies safe defaults and pixel limits", () => {
  const parsed = FractRenderPreviewInputSchema.parse({
    scenePath: managedScene,
    expectedSha256: hash,
    outputName: "preview",
  });
  assert.equal(parsed.width, POLICY.previewDefaultWidth);
  assert.equal(parsed.height, POLICY.previewDefaultHeight);

  assert.equal(
    FractRenderPreviewInputSchema.safeParse({
      scenePath: managedScene,
      expectedSha256: hash,
      outputName: "preview",
      width: 512,
      height: 512,
    }).success,
    true,
  );
  assert.equal(
    FractRenderPreviewInputSchema.safeParse({
      scenePath: managedScene,
      expectedSha256: hash,
      outputName: "preview",
      width: 513,
      height: 5,
    }).success,
    false,
  );
});

test("base result pins Mandelbulber to exact 2.34 and rejects unknown fields", () => {
  const base = {
    ok: true,
    operationId: workspaceId,
    mandelbulberVersion: "2.34",
    diagnostics: [],
  };
  assert.equal(BaseResultSchema.safeParse(base).success, true);
  assert.equal(BaseResultSchema.safeParse({ ...base, mandelbulberVersion: "2.35-dev" }).success, false);
  assert.equal(BaseResultSchema.safeParse({ ...base, absolutePath: "C:/secret" }).success, false);
});

