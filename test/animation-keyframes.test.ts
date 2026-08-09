import assert from "node:assert/strict";
import test from "node:test";
import { AnimationSubmitInputSchema, type AnimationSubmit, type AnimationSubmitInput } from "../src/animation-contracts.js";
import { buildAnimationFrame, sampleAnimation } from "../src/animation-keyframes.js";

const scene = Buffer.from(`# Mandelbulber settings file\n# version 2.34\n# only modified parameters\n[main_parameters]\ncamera -2,-1 0 1;\ncamera_distance_to_target 2,0;\ncamera_rotation 0 0 0;\ncamera_top 0 0 1;\nformula_1 2;\nfov 50,0;\nlight1_is_defined true;\nlight1_position 1,0 0 2;\nlight1_intensity 1,0;\nlight1_color ffff ffff ffff;\nlight1_size 0,5;\nlight1_visibility 1,0;\nmat1_is_defined true;\nmat1_surface_color ffff 0000 0000;\nmat1_luminosity 0,0;\nmat1_metallic false;\nmat1_surface_roughness 0,2;\nmat1_reflectance 0,1;\nmat1_specular 4,0;\nmat1_specular_width 0,063;\ntarget 0 0 0;\n[fractal_1]\npower 8;\n`);

function input(overrides: Partial<AnimationSubmitInput> = {}): AnimationSubmit {
  return AnimationSubmitInputSchema.parse({
    scenePath: "workspaces/11111111-1111-4111-8111-111111111111/scene.fract",
    expectedSha256: "a".repeat(64), expectedRevision: 0, outputName: "orbit",
    width: 320, height: 240, durationSeconds: 2, fps: 6,
    camera: { easing: "linear", keyframes: [
      { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 40 },
      { time: 2, position: [2, 0, 3], target: [0, 1, 0], fov: 60 },
    ] },
    lights: [{ lightId: 1, easing: "linear", keyframes: [
      { time: 0, position: [1, 0, 2], intensity: 1, color: [65535, 0, 0] },
      { time: 2, position: [-1, 2, 4], intensity: 3, color: [0, 0, 65535] },
    ] }],
    materials: [{ materialId: 1, easing: "linear", keyframes: [
      { time: 0, surfaceColor: [65535, 0, 0], luminosity: 0, metallic: false, surfaceRoughness: 0.2 },
      { time: 2, surfaceColor: [0, 65535, 0], luminosity: 2, metallic: true, surfaceRoughness: 0.8 },
    ] }],
    ...overrides,
  });
}

test("animation contract rejects unsafe dimensions, frame counts, timelines, and duplicate families", () => {
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), width: 321 }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), durationSeconds: 10, fps: 12, camera: { keyframes: [
    { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 40 },
    { time: 9, position: [2, 0, 3], target: [0, 1, 0], fov: 60 },
  ] } }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), durationSeconds: 1.1, fps: 6, camera: { keyframes: [
    { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 40 },
    { time: 1.1, position: [2, 0, 3], target: [0, 1, 0], fov: 60 },
  ] } }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), lights: [input().lights[0], input().lights[0]] }).success, false);
  const formula = { slot: 1, formula: "mandelbulb" as const, easing: "linear" as const, keyframes: [
    { time: 0, power: 2 }, { time: 2, power: 8 },
  ] };
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), formulas: [formula, formula] }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), formulas: [{ ...formula, keyframes: [
    { time: 0, power: 0.5 }, { time: 2, power: 8 },
  ] }] }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), camera: { easing: "linear", keyframes: [
    { time: 0, position: [-2, 0, 1], target: [0, 0, 0], fov: 40, rollDegrees: 10 },
    { time: 2, position: [2, 0, 3], target: [0, 1, 0], fov: 60 },
  ] } }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), lights: [{ lightId: 1, easing: "linear", keyframes: [
    { time: 0, position: [1, 0, 2], intensity: 1, color: [65535, 0, 0], size: 0.5 },
    { time: 2, position: [-1, 2, 4], intensity: 3, color: [0, 0, 65535] },
  ] }] }).success, false);
  assert.equal(AnimationSubmitInputSchema.safeParse({ ...input(), materials: [{ materialId: 1, easing: "linear", keyframes: [
    { time: 0, surfaceColor: [65535, 0, 0], luminosity: 0, metallic: false, surfaceRoughness: 0.2, reflectance: 0.1 },
    { time: 2, surfaceColor: [0, 65535, 0], luminosity: 2, metallic: true, surfaceRoughness: 0.8 },
  ] }] }).success, false);
});

test("cinematic roll, light, and material fields interpolate and preserve locale style", () => {
  const base = input();
  const camera0 = base.camera.keyframes[0] as NonNullable<typeof base.camera.keyframes[0]>;
  const camera1 = base.camera.keyframes[1] as NonNullable<typeof base.camera.keyframes[1]>;
  const light0 = base.lights[0]?.keyframes[0] as NonNullable<(typeof base.lights)[number]["keyframes"][number]>;
  const light1 = base.lights[0]?.keyframes[1] as NonNullable<(typeof base.lights)[number]["keyframes"][number]>;
  const material0 = base.materials[0]?.keyframes[0] as NonNullable<(typeof base.materials)[number]["keyframes"][number]>;
  const material1 = base.materials[0]?.keyframes[1] as NonNullable<(typeof base.materials)[number]["keyframes"][number]>;
  const animation = input({
    camera: { easing: "linear", keyframes: [
      { ...camera0, rollDegrees: -20 },
      { ...camera1, rollDegrees: 20 },
    ] },
    lights: [{ lightId: 1, easing: "linear", keyframes: [
      { ...light0, size: 0.5, visibility: 1 },
      { ...light1, size: 2.5, visibility: 4 },
    ] }],
    materials: [{ materialId: 1, easing: "linear", keyframes: [
      { ...material0, reflectance: 0.1, specular: 4, specularWidth: 0.063 },
      { ...material1, reflectance: 0.9, specular: 20, specularWidth: 0.5 },
    ] }],
  });
  const first = sampleAnimation(animation, 0); const last = sampleAnimation(animation, 11);
  assert.equal(first.camera.rollDegrees, -20); assert.equal(last.camera.rollDegrees, 20);
  assert.equal(last.lights[0]?.size, 2.5); assert.equal(last.lights[0]?.visibility, 4);
  assert.equal(last.materials[0]?.reflectance, 0.9); assert.equal(last.materials[0]?.specular, 20);
  const result = buildAnimationFrame(scene, last).toString("utf8");
  assert.match(result, /light1_size 2,5;/); assert.match(result, /light1_visibility 4;/);
  assert.match(result, /mat1_reflectance 0,9;/); assert.match(result, /mat1_specular 20;/);
  assert.match(result, /mat1_specular_width 0,5;/);
  assert.doesNotMatch(result, /camera_top 0 0 1;/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("light1_size 0,5;\n", "")), last), /SCENE_DUPLICATE_RECORD/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("mat1_reflectance 0,1;", "mat1_reflectance 0,1;script;")), last), /VALIDATION_UNSAFE_CONTENT/);
});

test("reviewed Mandelbulb power tracks interpolate and patch only the selected fractal slot", () => {
  const animation = input({ formulas: [{
    slot: 1, formula: "mandelbulb", easing: "linear",
    keyframes: [{ time: 0, power: 2 }, { time: 2, power: 12 }],
  }] });
  assert.equal(sampleAnimation(animation, 0).formulas[0]?.power, 2);
  assert.equal(sampleAnimation(animation, 11).formulas[0]?.power, 12);
  const sampled = sampleAnimation(animation, 11);
  const result = buildAnimationFrame(scene, sampled).toString("utf8");
  assert.match(result, /\[fractal_1\]\npower 12;\n$/);
  const withoutFormula = buildAnimationFrame(scene, { ...sampled, formulas: [] }).toString("utf8");
  assert.equal(result.replace("power 12;", "power 8;"), withoutFormula);
});

test("sampling is deterministic, reaches both endpoints, and switches booleans only at the next keyframe", () => {
  const animation = input();
  const first = sampleAnimation(animation, 0);
  const last = sampleAnimation(animation, 11);
  assert.deepEqual(first.camera.position, [-2, 0, 1]);
  assert.deepEqual(last.camera.position, [2, 0, 3]);
  assert.equal(first.materials[0]?.metallic, false);
  assert.equal(sampleAnimation(animation, 10).materials[0]?.metallic, false);
  assert.equal(last.materials[0]?.metallic, true);
  assert.deepEqual(sampleAnimation(animation, 4), sampleAnimation(animation, 4));
  assert.throws(() => sampleAnimation(animation, 12), /ANIMATION_FRAME_OUT_OF_RANGE/);
});

test("smoothstep changes interpolation without changing exact endpoints", () => {
  const animation = input({
    durationSeconds: 1, fps: 6,
    camera: { easing: "smoothstep", keyframes: [
      { time: 0, position: [0, 0, 1], target: [0, 0, 0], fov: 40 },
      { time: 1, position: [10, 0, 1], target: [0, 0, 0], fov: 60 },
    ] },
    lights: [], materials: [],
  });
  assert.deepEqual(sampleAnimation(animation, 0).camera.position, [0, 0, 1]);
  assert.deepEqual(sampleAnimation(animation, 5).camera.position, [10, 0, 1]);
  assert.ok((sampleAnimation(animation, 1).camera.position[0]) < 2);
});

test("frame building patches only reviewed values and preserves locale and unrelated bytes", () => {
  const frame = sampleAnimation(input(), 11);
  const result = buildAnimationFrame(scene, frame).toString("utf8");
  assert.match(result, /camera 2 0 3;/);
  assert.match(result, /target 0 1 0;/);
  assert.match(result, /fov 60;/);
  assert.match(result, /light1_position -1 2 4;/);
  assert.match(result, /light1_intensity 3;/);
  assert.match(result, /light1_color 0000 0000 ffff;/);
  assert.match(result, /mat1_surface_color 0000 ffff 0000;/);
  assert.match(result, /mat1_luminosity 2;/);
  assert.match(result, /mat1_metallic true;/);
  assert.match(result, /mat1_surface_roughness 0,8;/);
  assert.match(result, /\[fractal_1\]\npower 8;\n$/);
});

test("frame building rejects missing, duplicate, disabled, and scripted track records", () => {
  const frame = sampleAnimation(input(), 0);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("light1_intensity 1,0;\n", "")), frame), /SCENE_DUPLICATE_RECORD/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("light1_is_defined true;", "light1_is_defined false;")), frame), /PATCH_UNSUPPORTED_PARAMETER/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("mat1_metallic false;", "mat1_metallic false;true;")), frame), /VALIDATION_UNSAFE_CONTENT/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("fov 50,0;", "fov 50,0;\nfov 51;")), frame), /SCENE_DUPLICATE_RECORD/);
  const formulaFrame = sampleAnimation(input({ formulas: [{
    slot: 1, formula: "mandelbulb", easing: "linear",
    keyframes: [{ time: 0, power: 2 }, { time: 2, power: 8 }],
  }] }), 0);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("formula_1 2;", "formula_1 8;")), formulaFrame), /PATCH_UNSUPPORTED_PARAMETER/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("power 8;", "power 8;script;")), formulaFrame), /VALIDATION_UNSAFE_CONTENT/);
  assert.throws(() => buildAnimationFrame(Buffer.from(scene.toString().replace("power 8;", "power 8;\npower 9;")), formulaFrame), /SCENE_DUPLICATE_RECORD/);
});
