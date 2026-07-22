import { POLICY } from "./contracts.js";
import type { AdmittedFile } from "./fs-policy.js";

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export interface VerifiedPng {
  readonly sha256: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
}

export function verifyPng(file: AdmittedFile, expectedWidth: number, expectedHeight: number, maxBytes = POLICY.maxPngBytes): VerifiedPng {
  const bytes = file.bytes;
  if (bytes.length === 0 || bytes.length > maxBytes || bytes.length < 33) {
    throw new Error("ARTIFACT_INVALID_PNG");
  }
  if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE)) throw new Error("ARTIFACT_INVALID_PNG");
  if (bytes.readUInt32BE(8) !== 13 || bytes.subarray(12, 16).toString("ascii") !== "IHDR") {
    throw new Error("ARTIFACT_INVALID_PNG");
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  if (width !== expectedWidth || height !== expectedHeight) throw new Error("ARTIFACT_DIMENSION_MISMATCH");
  return { sha256: file.sha256, sizeBytes: bytes.length, width, height };
}
