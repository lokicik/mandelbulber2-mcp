import { deriveCameraOrientation, deriveCameraOrientationWithRoll, type Vector3 } from "./camera-control.js";
import {
  AnimationSubmitInputSchema,
  type AnimationEasing,
  type AnimationSubmit,
} from "./animation-contracts.js";
import { applyApprovedValueEdits, parseFract, parseFractNumberToken, type FractRecord } from "./fract.js";

type Rgb = readonly [number, number, number];

export interface SampledAnimationFrame {
  readonly index: number;
  readonly time: number;
  readonly camera: { readonly position: Vector3; readonly target: Vector3; readonly fov: number; readonly rollDegrees?: number };
  readonly lights: readonly {
    readonly lightId: number; readonly position: Vector3; readonly intensity: number; readonly color: Rgb;
    readonly size?: number; readonly visibility?: number;
  }[];
  readonly materials: readonly {
    readonly materialId: number; readonly surfaceColor: Rgb; readonly luminosity: number;
    readonly metallic: boolean; readonly surfaceRoughness: number;
    readonly reflectance?: number; readonly specular?: number; readonly specularWidth?: number;
  }[];
  readonly formulas: readonly { readonly slot: number; readonly formula: "mandelbulb"; readonly power: number }[];
}

function ease(value: number, easing: AnimationEasing): number {
  return easing === "smoothstep" ? value * value * (3 - 2 * value) : value;
}

function interpolateNumber(left: number, right: number, amount: number): number {
  const value = left + (right - left) * amount;
  return Object.is(value, -0) ? 0 : value;
}

function interpolateVector(left: Vector3, right: Vector3, amount: number): Vector3 {
  return [
    interpolateNumber(left[0], right[0], amount),
    interpolateNumber(left[1], right[1], amount),
    interpolateNumber(left[2], right[2], amount),
  ];
}

function interpolateRgb(left: Rgb, right: Rgb, amount: number): Rgb {
  return [
    Math.round(interpolateNumber(left[0], right[0], amount)),
    Math.round(interpolateNumber(left[1], right[1], amount)),
    Math.round(interpolateNumber(left[2], right[2], amount)),
  ];
}

function interpolateOptional(left: number | undefined, right: number | undefined, amount: number): number | undefined {
  if (left === undefined && right === undefined) return undefined;
  if (left === undefined || right === undefined) throw new Error("PATCH_INVALID_VALUE");
  return interpolateNumber(left, right, amount);
}

function segment<T extends { readonly time: number }>(keyframes: readonly T[], time: number): {
  readonly left: T; readonly right: T; readonly rawAmount: number;
} {
  if (time <= (keyframes[0] as T).time) return { left: keyframes[0] as T, right: keyframes[0] as T, rawAmount: 0 };
  if (time >= (keyframes.at(-1) as T).time) return { left: keyframes.at(-1) as T, right: keyframes.at(-1) as T, rawAmount: 1 };
  const rightIndex = keyframes.findIndex((frame) => frame.time >= time);
  const left = keyframes[rightIndex - 1] as T;
  const right = keyframes[rightIndex] as T;
  return { left, right, rawAmount: (time - left.time) / (right.time - left.time) };
}

export function sampleAnimation(inputValue: AnimationSubmit, index: number): SampledAnimationFrame {
  const input = AnimationSubmitInputSchema.parse(inputValue);
  const frameCount = input.durationSeconds * input.fps;
  if (!Number.isInteger(index) || index < 0 || index >= frameCount) throw new Error("ANIMATION_FRAME_OUT_OF_RANGE");
  const time = frameCount === 1 ? 0 : input.durationSeconds * index / (frameCount - 1);

  const cameraSegment = segment(input.camera.keyframes, time);
  const cameraAmount = ease(cameraSegment.rawAmount, input.camera.easing);
  const rollDegrees = interpolateOptional(cameraSegment.left.rollDegrees, cameraSegment.right.rollDegrees, cameraAmount);
  const camera = {
    position: interpolateVector(cameraSegment.left.position, cameraSegment.right.position, cameraAmount),
    target: interpolateVector(cameraSegment.left.target, cameraSegment.right.target, cameraAmount),
    fov: interpolateNumber(cameraSegment.left.fov, cameraSegment.right.fov, cameraAmount),
    ...(rollDegrees === undefined ? {} : { rollDegrees }),
  };
  const lights = input.lights.map((track) => {
    const current = segment(track.keyframes, time);
    const amount = ease(current.rawAmount, track.easing);
    const size = interpolateOptional(current.left.size, current.right.size, amount);
    const visibility = interpolateOptional(current.left.visibility, current.right.visibility, amount);
    return {
      lightId: track.lightId,
      position: interpolateVector(current.left.position, current.right.position, amount),
      intensity: interpolateNumber(current.left.intensity, current.right.intensity, amount),
      color: interpolateRgb(current.left.color, current.right.color, amount),
      ...(size === undefined ? {} : { size }),
      ...(visibility === undefined ? {} : { visibility }),
    };
  });
  const materials = input.materials.map((track) => {
    const current = segment(track.keyframes, time);
    const amount = ease(current.rawAmount, track.easing);
    const reflectance = interpolateOptional(current.left.reflectance, current.right.reflectance, amount);
    const specular = interpolateOptional(current.left.specular, current.right.specular, amount);
    const specularWidth = interpolateOptional(current.left.specularWidth, current.right.specularWidth, amount);
    return {
      materialId: track.materialId,
      surfaceColor: interpolateRgb(current.left.surfaceColor, current.right.surfaceColor, amount),
      luminosity: interpolateNumber(current.left.luminosity, current.right.luminosity, amount),
      metallic: amount >= 1 ? current.right.metallic : current.left.metallic,
      surfaceRoughness: interpolateNumber(current.left.surfaceRoughness, current.right.surfaceRoughness, amount),
      ...(reflectance === undefined ? {} : { reflectance }),
      ...(specular === undefined ? {} : { specular }),
      ...(specularWidth === undefined ? {} : { specularWidth }),
    };
  });
  const formulas = input.formulas.map((track) => {
    const current = segment(track.keyframes, time);
    const amount = ease(current.rawAmount, track.easing);
    return {
      slot: track.slot,
      formula: track.formula,
      power: interpolateNumber(current.left.power, current.right.power, amount),
    };
  });
  return { index, time, camera, lights, materials, formulas };
}

function recordExactlyOnce(records: readonly FractRecord[], name: string, section = "main_parameters"): FractRecord {
  const matches = records.filter((record) => record.section === section && record.name === name);
  if (matches.length !== 1) throw new Error("SCENE_DUPLICATE_RECORD");
  const record = matches[0] as FractRecord;
  if (record.scriptPresent) throw new Error("VALIDATION_UNSAFE_CONTENT");
  return record;
}

function parseVector(record: FractRecord): Vector3 {
  const parts = record.rawValue.trim().split(/\s+/);
  if (parts.length !== 3) throw new Error("PATCH_INVALID_VALUE");
  return parts.map((part) => parseFractNumberToken(part)) as unknown as Vector3;
}

function commaStyle(record: FractRecord): boolean {
  return record.rawValue.includes(",");
}

function serializeNumber(value: number, record: FractRecord): string {
  if (!Number.isFinite(value)) throw new Error("PATCH_INVALID_VALUE");
  const token = String(Object.is(value, -0) ? 0 : value);
  return commaStyle(record) ? token.replace(".", ",") : token;
}

function serializeVector(value: Vector3, record: FractRecord): string {
  return value.map((component) => serializeNumber(component, record)).join(" ");
}

function serializeRgb(value: Rgb): string {
  return value.map((component) => component.toString(16).padStart(4, "0")).join(" ");
}

function requireDefined(records: readonly FractRecord[], prefix: string): void {
  if (recordExactlyOnce(records, `${prefix}is_defined`).rawValue.trim() !== "true") throw new Error("PATCH_UNSUPPORTED_PARAMETER");
}

export function buildAnimationFrame(sceneBytes: Buffer, frame: SampledAnimationFrame): Buffer {
  const parsed = parseFract(sceneBytes);
  const cameraRecord = recordExactlyOnce(parsed.records, "camera");
  const targetRecord = recordExactlyOnce(parsed.records, "target");
  const topRecord = recordExactlyOnce(parsed.records, "camera_top");
  const rotationRecord = recordExactlyOnce(parsed.records, "camera_rotation");
  const distanceRecord = recordExactlyOnce(parsed.records, "camera_distance_to_target");
  const fovRecord = recordExactlyOnce(parsed.records, "fov");
  const orientation = frame.camera.rollDegrees === undefined
    ? deriveCameraOrientation(frame.camera.position, frame.camera.target, parseVector(topRecord))
    : deriveCameraOrientationWithRoll(frame.camera.position, frame.camera.target, frame.camera.rollDegrees);
  const edits = [
    { section: "main_parameters", name: "camera", after: serializeVector(frame.camera.position, cameraRecord) },
    { section: "main_parameters", name: "target", after: serializeVector(frame.camera.target, targetRecord) },
    { section: "main_parameters", name: "camera_top", after: serializeVector(orientation.top, topRecord) },
    { section: "main_parameters", name: "camera_rotation", after: serializeVector(orientation.rotationDegrees, rotationRecord) },
    { section: "main_parameters", name: "camera_distance_to_target", after: serializeNumber(orientation.distanceToTarget, distanceRecord) },
    { section: "main_parameters", name: "fov", after: serializeNumber(frame.camera.fov, fovRecord) },
  ];
  for (const light of frame.lights) {
    const prefix = `light${light.lightId}_`;
    requireDefined(parsed.records, prefix);
    const position = recordExactlyOnce(parsed.records, `${prefix}position`);
    const intensity = recordExactlyOnce(parsed.records, `${prefix}intensity`);
    recordExactlyOnce(parsed.records, `${prefix}color`);
    edits.push(
      { section: "main_parameters", name: `${prefix}position`, after: serializeVector(light.position, position) },
      { section: "main_parameters", name: `${prefix}intensity`, after: serializeNumber(light.intensity, intensity) },
      { section: "main_parameters", name: `${prefix}color`, after: serializeRgb(light.color) },
    );
    if (light.size !== undefined) {
      const size = recordExactlyOnce(parsed.records, `${prefix}size`);
      edits.push({ section: "main_parameters", name: `${prefix}size`, after: serializeNumber(light.size, size) });
    }
    if (light.visibility !== undefined) {
      const visibility = recordExactlyOnce(parsed.records, `${prefix}visibility`);
      edits.push({ section: "main_parameters", name: `${prefix}visibility`, after: serializeNumber(light.visibility, visibility) });
    }
  }
  for (const material of frame.materials) {
    const prefix = `mat${material.materialId}_`;
    requireDefined(parsed.records, prefix);
    recordExactlyOnce(parsed.records, `${prefix}surface_color`);
    const luminosity = recordExactlyOnce(parsed.records, `${prefix}luminosity`);
    recordExactlyOnce(parsed.records, `${prefix}metallic`);
    const roughness = recordExactlyOnce(parsed.records, `${prefix}surface_roughness`);
    edits.push(
      { section: "main_parameters", name: `${prefix}surface_color`, after: serializeRgb(material.surfaceColor) },
      { section: "main_parameters", name: `${prefix}luminosity`, after: serializeNumber(material.luminosity, luminosity) },
      { section: "main_parameters", name: `${prefix}metallic`, after: material.metallic ? "true" : "false" },
      { section: "main_parameters", name: `${prefix}surface_roughness`, after: serializeNumber(material.surfaceRoughness, roughness) },
    );
    if (material.reflectance !== undefined) {
      const reflectance = recordExactlyOnce(parsed.records, `${prefix}reflectance`);
      edits.push({ section: "main_parameters", name: `${prefix}reflectance`, after: serializeNumber(material.reflectance, reflectance) });
    }
    if (material.specular !== undefined) {
      const specular = recordExactlyOnce(parsed.records, `${prefix}specular`);
      edits.push({ section: "main_parameters", name: `${prefix}specular`, after: serializeNumber(material.specular, specular) });
    }
    if (material.specularWidth !== undefined) {
      const specularWidth = recordExactlyOnce(parsed.records, `${prefix}specular_width`);
      edits.push({ section: "main_parameters", name: `${prefix}specular_width`, after: serializeNumber(material.specularWidth, specularWidth) });
    }
  }
  for (const formula of frame.formulas) {
    const selection = recordExactlyOnce(parsed.records, `formula_${formula.slot}`);
    const formulaId = parseFractNumberToken(selection.rawValue);
    if (!Number.isInteger(formulaId) || formulaId !== 2 || formula.formula !== "mandelbulb") {
      throw new Error("PATCH_UNSUPPORTED_PARAMETER");
    }
    const section = `fractal_${formula.slot}`;
    const power = recordExactlyOnce(parsed.records, "power", section);
    edits.push({ section, name: "power", after: serializeNumber(formula.power, power) });
  }
  return applyApprovedValueEdits(parsed, edits).bytes;
}
