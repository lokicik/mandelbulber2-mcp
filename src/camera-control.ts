import { ADAPTER_ID, CATALOG_VERSION } from "./adapters.js";
import type { CameraSetInput } from "./camera-contracts.js";
import { parseFract, parseFractNumberToken, type FractRecord } from "./fract.js";
import type { SceneStore } from "./scene-store.js";

export type Vector3 = readonly [number, number, number];
const PERSPECTIVES = ["three_point", "fish_eye", "equirectangular", "fish_eye_cut"] as const;
const RADIANS_TO_DEGREES = 180 / Math.PI;
const DEGREES_TO_RADIANS = Math.PI / 180;

function length(vector: Vector3): number {
  return Math.hypot(vector[0], vector[1], vector[2]);
}

function normalize(vector: Vector3): Vector3 {
  const magnitude = length(vector);
  if (!Number.isFinite(magnitude) || magnitude < 1e-15) throw new Error("PATCH_INVALID_VALUE");
  return [vector[0] / magnitude, vector[1] / magnitude, vector[2] / magnitude];
}

function dot(left: Vector3, right: Vector3): number {
  return left[0] * right[0] + left[1] * right[1] + left[2] * right[2];
}

function cross(left: Vector3, right: Vector3): Vector3 {
  return [
    left[1] * right[2] - left[2] * right[1],
    -left[0] * right[2] + left[2] * right[0],
    left[0] * right[1] - left[1] * right[0],
  ];
}

function add(left: Vector3, right: Vector3): Vector3 {
  return [left[0] + right[0], left[1] + right[1], left[2] + right[2]];
}

function scale(vector: Vector3, scalar: number): Vector3 {
  return [vector[0] * scalar, vector[1] * scalar, vector[2] * scalar];
}

function rotate(vector: Vector3, axis: Vector3, angle: number): Vector3 {
  return add(
    add(scale(vector, Math.cos(angle)), scale(cross(axis, vector), Math.sin(angle))),
    scale(axis, dot(axis, vector) * (1 - Math.cos(angle))),
  );
}

function correctAngle(angle: number): number {
  return ((angle + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
}

export function deriveCameraOrientation(camera: Vector3, target: Vector3, currentTop: Vector3): {
  readonly top: Vector3;
  readonly rotationDegrees: Vector3;
  readonly distanceToTarget: number;
} {
  const delta: Vector3 = [target[0] - camera[0], target[1] - camera[1], target[2] - camera[2]];
  const distanceToTarget = length(delta);
  if (!Number.isFinite(distanceToTarget) || distanceToTarget < 1e-9 || distanceToTarget > 1e12) {
    throw new Error("PATCH_INVALID_VALUE");
  }
  const forward = normalize(delta);
  let yaw = Math.atan2(forward[1], forward[0]) - 0.5 * Math.PI;
  let pitch = Math.atan2(forward[2], Math.hypot(forward[0], forward[1]));
  let topTemporary = normalize(currentTop);
  topTemporary = rotate(topTemporary, [0, 0, 1], -yaw);
  topTemporary = rotate(topTemporary, [1, 0, 0], -pitch);
  let roll = -Math.atan2(topTemporary[2], topTemporary[0]) + 0.5 * Math.PI;
  yaw = correctAngle(yaw);
  pitch = correctAngle(pitch);
  roll = correctAngle(roll);
  let top: Vector3 = [0, 0, 1];
  top = rotate(top, [0, 1, 0], roll);
  top = rotate(top, [1, 0, 0], pitch);
  top = rotate(top, [0, 0, 1], yaw);
  return {
    top,
    rotationDegrees: [yaw * RADIANS_TO_DEGREES, pitch * RADIANS_TO_DEGREES, roll * RADIANS_TO_DEGREES],
    distanceToTarget,
  };
}

export function deriveCameraOrientationWithRoll(camera: Vector3, target: Vector3, rollDegrees: number): {
  readonly top: Vector3;
  readonly rotationDegrees: Vector3;
  readonly distanceToTarget: number;
} {
  if (!Number.isFinite(rollDegrees) || rollDegrees < -45 || rollDegrees > 45) throw new Error("PATCH_INVALID_VALUE");
  const base = deriveCameraOrientation(camera, target, [0, 0, 1]);
  const forward = normalize([target[0] - camera[0], target[1] - camera[1], target[2] - camera[2]]);
  const rolledTop = rotate(base.top, forward, rollDegrees * DEGREES_TO_RADIANS);
  return deriveCameraOrientation(camera, target, rolledTop);
}

function recordExactlyOnce(records: readonly FractRecord[], name: string): FractRecord {
  const matches = records.filter((record) => record.section === "main_parameters" && record.name === name);
  if (matches.length !== 1) throw new Error("SCENE_DUPLICATE_RECORD");
  const record = matches[0] as FractRecord;
  if (record.scriptPresent) throw new Error("VALIDATION_UNSAFE_CONTENT");
  return record;
}

function parseVector(rawValue: string): Vector3 {
  const tokens = rawValue.trim().split(/\s+/);
  if (tokens.length !== 3) throw new Error("PATCH_INVALID_VALUE");
  return [
    parseFractNumberToken(tokens[0] as string),
    parseFractNumberToken(tokens[1] as string),
    parseFractNumberToken(tokens[2] as string),
  ];
}

function formatNumber(value: number, comma: boolean): string {
  if (!Number.isFinite(value)) throw new Error("PATCH_INVALID_VALUE");
  const serialized = String(Object.is(value, -0) ? 0 : value);
  return comma ? serialized.replace(".", ",") : serialized;
}

function usesDecimalComma(rawValue: string): boolean {
  return rawValue.trim().split(/\s+/).some((token) => token.includes(","));
}

function serializeVector(value: Vector3, record: FractRecord): string {
  const comma = usesDecimalComma(record.rawValue);
  return value.map((component) => formatNumber(component, comma)).join(" ");
}

function serializeNumber(value: number, record: FractRecord): string {
  return formatNumber(value, usesDecimalComma(record.rawValue));
}

function parsePerspective(rawValue: string): (typeof PERSPECTIVES)[number] {
  const token = rawValue.trim();
  const named = PERSPECTIVES.find((candidate) => candidate === token);
  if (named !== undefined) return named;
  const index = Number(token);
  if (Number.isInteger(index) && index >= 0 && index < PERSPECTIVES.length) {
    return PERSPECTIVES[index] as (typeof PERSPECTIVES)[number];
  }
  throw new Error("PATCH_INVALID_VALUE");
}

export class CameraControlStore {
  constructor(readonly scenes: SceneStore) {}

  async set(input: CameraSetInput) {
    const current = await this.scenes.requireProvenance(input.scenePath, input.expectedSha256);
    if (current.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    const parsed = parseFract(current.scene.bytes);
    const cameraRecord = recordExactlyOnce(parsed.records, "camera");
    const targetRecord = recordExactlyOnce(parsed.records, "target");
    const topRecord = recordExactlyOnce(parsed.records, "camera_top");
    const rotationRecord = recordExactlyOnce(parsed.records, "camera_rotation");
    const distanceRecord = recordExactlyOnce(parsed.records, "camera_distance_to_target");
    const derived = deriveCameraOrientation(input.camera, input.target, parseVector(topRecord.rawValue));
    const fovRecord = input.fov === undefined
      ? parsed.records.find((record) => record.section === "main_parameters" && record.name === "fov")
      : recordExactlyOnce(parsed.records, "fov");
    const perspectiveRecord = input.perspective === undefined
      ? parsed.records.find((record) => record.section === "main_parameters" && record.name === "perspective_type")
      : recordExactlyOnce(parsed.records, "perspective_type");
    if (fovRecord?.scriptPresent || perspectiveRecord?.scriptPresent) throw new Error("VALIDATION_UNSAFE_CONTENT");
    const fov = input.fov ?? (fovRecord === undefined ? 53.13 : parseFractNumberToken(fovRecord.rawValue));
    if (fov < 0.1 || fov > 179) throw new Error("PATCH_INVALID_VALUE");
    const perspective = input.perspective ?? (perspectiveRecord === undefined ? "three_point" : parsePerspective(perspectiveRecord.rawValue));
    const edits = [
      { section: "main_parameters" as const, name: "camera", after: serializeVector(input.camera, cameraRecord) },
      { section: "main_parameters" as const, name: "target", after: serializeVector(input.target, targetRecord) },
      { section: "main_parameters" as const, name: "camera_top", after: serializeVector(derived.top, topRecord) },
      { section: "main_parameters" as const, name: "camera_rotation", after: serializeVector(derived.rotationDegrees, rotationRecord) },
      { section: "main_parameters" as const, name: "camera_distance_to_target", after: serializeNumber(derived.distanceToTarget, distanceRecord) },
      ...(input.fov === undefined ? [] : [
        { section: "main_parameters" as const, name: "fov", after: serializeNumber(fov, fovRecord as FractRecord) },
      ]),
      ...(input.perspective === undefined ? [] : [
        { section: "main_parameters" as const, name: "perspective_type", after: perspective },
      ]),
    ];
    const patched = await this.scenes.patchApprovedValues({
      scenePath: input.scenePath,
      expectedSha256: input.expectedSha256,
      expectedRevision: input.expectedRevision,
      edits,
    });
    return {
      ...patched,
      adapterId: ADAPTER_ID,
      catalogVersion: CATALOG_VERSION,
      position: input.camera,
      target: input.target,
      top: derived.top,
      rotationDegrees: derived.rotationDegrees,
      distanceToTarget: derived.distanceToTarget,
      fov,
      perspective,
    };
  }
}
