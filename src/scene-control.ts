import { ADAPTER_ID, CATALOG_VERSION, descriptorCatalog, type ParameterDescriptor } from "./adapters.js";
import { parseFract, parseFractNumberToken } from "./fract.js";
import { requireCatalogV2 } from "./manifest.js";
import { SceneGetInputSchema, ScenePatchInputSchema, type SceneGetInput, type ScenePatchInput } from "./scene-contracts.js";
import type { SceneStore } from "./scene-store.js";

function descriptor(name:string):ParameterDescriptor {
  const found=descriptorCatalog({adapterId:ADAPTER_ID,name}).find((candidate)=>candidate.owner==="main" && candidate.mutability==="existing-unique-unscripted");
  if(found===undefined) throw new Error("PATCH_UNSUPPORTED_PARAMETER"); return found;
}
function typedValue(raw:string, descriptor:ParameterDescriptor):number|boolean {
  if(descriptor.type==="boolean") { const value=raw.trim(); if(value!=="true"&&value!=="false") throw new Error("PATCH_INVALID_VALUE"); return value==="true"; }
  const value=parseFractNumberToken(raw); if(descriptor.type==="integer"&&!Number.isInteger(value)) throw new Error("PATCH_INVALID_VALUE"); return value;
}
function serialize(value:number|boolean, descriptor:ParameterDescriptor, before:string):string {
  if(descriptor.type==="boolean") { if(typeof value!=="boolean") throw new Error("PATCH_INVALID_VALUE"); return value?"true":"false"; }
  if(typeof value!=="number"||!Number.isFinite(value)||(descriptor.type==="integer"&&!Number.isInteger(value))) throw new Error("PATCH_INVALID_VALUE");
  const bounds=descriptor.mcpBounds; if(bounds!==null&&(value<bounds.minimum||value>bounds.maximum)) throw new Error("PATCH_INVALID_VALUE");
  const serialized=String(value); return before.trim().includes(",")?serialized.replace(".",","):serialized;
}

export class SceneControlStore {
  constructor(readonly scenes:SceneStore) {}
  async get(input:SceneGetInput) {
    input=SceneGetInputSchema.parse(input);
    const current=await this.scenes.requireProvenance(input.scenePath,input.expectedSha256); requireCatalogV2(current.manifest);
    if(current.manifest.scene.revision!==input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    const parsed=parseFract(current.scene.bytes);
    const records=input.names.map((name)=>{const item=descriptor(name);const matches=parsed.records.filter((record)=>record.section===item.section&&record.name===name);if(matches.length!==1)throw new Error("SCENE_DUPLICATE_RECORD");const record=matches[0];if(record===undefined||record.scriptPresent)throw new Error("VALIDATION_UNSAFE_CONTENT");return{name,section:"main_parameters" as const,type:item.type as "integer"|"number"|"boolean",value:typedValue(record.rawValue,item),rawValue:record.rawValue,line:record.line,scriptPresent:false as const};});
    return{scene:current.scene,revision:current.manifest.scene.revision,records};
  }
  async patch(input:ScenePatchInput) {
    input=ScenePatchInputSchema.parse(input);
    const current=await this.scenes.requireProvenance(input.scenePath,input.expectedSha256); requireCatalogV2(current.manifest);
    if(current.manifest.scene.revision!==input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
    const parsed=parseFract(current.scene.bytes);
    const edits=input.edits.map((edit)=>{const item=descriptor(edit.name);const matches=parsed.records.filter((record)=>record.section==="main_parameters"&&record.name===edit.name);if(matches.length!==1)throw new Error("SCENE_DUPLICATE_RECORD");const record=matches[0];if(record===undefined||record.scriptPresent)throw new Error("VALIDATION_UNSAFE_CONTENT");typedValue(record.rawValue,item);return{section:"main_parameters" as const,name:edit.name,after:serialize(edit.value,item,record.rawValue)};});
    const patched=await this.scenes.patchApprovedValues({scenePath:input.scenePath,expectedSha256:input.expectedSha256,expectedRevision:input.expectedRevision,edits});
    return{...patched,adapterId:ADAPTER_ID,catalogVersion:CATALOG_VERSION};
  }
}