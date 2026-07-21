import { ADAPTER_ID, CATALOG_VERSION, descriptorCatalog } from "./adapters.js";
import { FractPatchSafeInputSchema } from "./contracts.js";
import { parseFract, parseFractNumberToken } from "./fract.js";
import type { SceneGetInput, ScenePatchInput } from "./scene-contracts.js";
import type { SceneStore } from "./scene-store.js";


export class SceneControlStore {
  constructor(readonly scenes: SceneStore) {}

  async get(input: SceneGetInput) {
    const current = await this.scenes.requireProvenance(input.scenePath, input.expectedSha256);
    if (current.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    const parsed = parseFract(current.scene.bytes);
    const descriptors = descriptorCatalog({ adapterId: input.adapterId });
    const records = input.names.map((name) => {
      const descriptor = descriptors.find((candidate) => candidate.canonicalName === name);
      if (descriptor === undefined) throw new Error("PATCH_UNSUPPORTED_PARAMETER");
      const matches = parsed.records.filter((record) => record.section === descriptor.section && record.name === name);
      if (matches.length !== 1) throw new Error("SCENE_DUPLICATE_RECORD");
      const record = matches[0];
      if (record === undefined || record.scriptPresent) throw new Error("VALIDATION_UNSAFE_CONTENT");
      const value = parseFractNumberToken(record.rawValue);
      if (descriptor.type === "integer" && !Number.isInteger(value)) throw new Error("PATCH_INVALID_VALUE");
      return {
        name,
        section: descriptor.section,
        type: descriptor.type,
        value,
        rawValue: record.rawValue,
        line: record.line,
        scriptPresent: false as const,
      };
    });
    return { scene: current.scene, revision: current.manifest.scene.revision, records };
  }

  async patch(input: ScenePatchInput) {
    const validated = FractPatchSafeInputSchema.parse({
      scenePath: input.scenePath,
      expectedSha256: input.expectedSha256,
      edits: input.edits.map((edit) => ({ section: "main_parameters", name: edit.name, value: edit.value })),
    });
    const patched = await this.scenes.patchAtRevision(validated, input.expectedRevision);
    return {
      ...patched,
      adapterId: ADAPTER_ID,
      catalogVersion: CATALOG_VERSION,
      previousRevision: input.expectedRevision,
    };
  }
}
