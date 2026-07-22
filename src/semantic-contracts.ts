import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION } from "./adapters.js";
import { BaseResultSchema, ManagedScenePathSchema } from "./contracts.js";
const Sha256=z.string().regex(/^[a-f0-9]{64}$/); const Revision=z.int().nonnegative();
const Preconditions={scenePath:ManagedScenePathSchema,expectedSha256:Sha256,expectedRevision:Revision};
const Vector3=z.tuple([z.number().finite().min(-1e9).max(1e9),z.number().finite().min(-1e9).max(1e9),z.number().finite().min(-1e9).max(1e9)]);
const Rgb=z.tuple([z.int().min(0).max(65535),z.int().min(0).max(65535),z.int().min(0).max(65535)]);
const TypedValue=z.union([z.number().finite(),z.boolean(),z.string().max(128),Vector3,Rgb]);
const LightValues=z.object({enabled:z.boolean().optional(),cast_shadows:z.boolean().optional(),penetrating:z.boolean().optional(),relative_position:z.boolean().optional(),volumetric:z.boolean().optional(),cone_angle:z.number().finite().min(.1).max(180).optional(),cone_soft_angle:z.number().finite().min(.1).max(180).optional(),intensity:z.number().finite().min(0).max(100).optional(),visibility:z.number().finite().min(0).max(100).optional(),volumetric_visibility:z.number().finite().min(0).max(100).optional(),size:z.number().finite().min(0).max(1000).optional(),soft_shadow_cone:z.number().finite().min(0).max(180).optional(),contour_sharpness:z.number().finite().min(0).max(100).optional(),position:Vector3.optional(),rotation:Vector3.optional(),use_target_point:z.boolean().optional(),target:Vector3.optional(),color:Rgb.optional(),type:z.enum(["directional","point","spot","projection","beam"]).optional(),decayFunction:z.enum(["1/r","1/r2","1/r3"]).optional(),repeat_texture:z.boolean().optional(),projection_horizonal_angle:z.number().finite().min(0).max(179.9).optional(),projection_vertical_angle:z.number().finite().min(0).max(179.9).optional()}).strict();
const NonemptyLightValues=LightValues.refine((value)=>Object.keys(value).length>0,"At least one reviewed light field is required.");
export const LightManageInputSchema=z.discriminatedUnion("action",[
 z.object({action:z.literal("list"),...Preconditions}).strict(),
 z.object({action:z.literal("create"),...Preconditions,lightId:z.int().min(2).max(5),values:LightValues.default({})}).strict(),
 z.object({action:z.literal("patch"),...Preconditions,lightId:z.int().min(1).max(5),values:NonemptyLightValues}).strict(),
 z.object({action:z.literal("remove"),...Preconditions,lightId:z.int().min(2).max(5)}).strict(),
]);
const Change=z.object({operation:z.enum(["replace","insert","remove","insert-section"]),section:z.string(),name:z.string(),before:z.string(),after:z.string()}).strict();
const Mutation=z.object({previousSha256:Sha256,newSha256:Sha256,previousRevision:Revision,revision:z.int().positive(),changes:z.array(Change).max(64),unrelatedBytesPreserved:z.literal(true)}).strict();
const LightEntry=z.object({lightId:z.int().min(1).max(5),defined:z.boolean(),values:z.record(z.string(),TypedValue),rawRecords:z.record(z.string(),z.string().max(65536))}).strict();
export const LightManageOutputSchema=BaseResultSchema.extend({lightResult:z.object({adapterId:z.literal(ADAPTER_ID),catalogVersion:z.literal(CATALOG_VERSION),action:z.enum(["list","create","patch","remove"]),revision:Revision,lights:z.array(LightEntry).max(5),mutation:Mutation.optional()}).strict().optional()}).strict();

const MaterialValues=z.object({surface_color:Rgb.optional(),metallic:z.boolean().optional(),reflectance:z.number().finite().min(0).max(1).optional(),shading:z.number().finite().min(0).max(10).optional(),specular:z.number().finite().min(0).max(100).optional(),specular_width:z.number().finite().min(.0001).max(10).optional(),specular_color:Rgb.optional(),surface_roughness:z.number().finite().min(0).max(1).optional(),luminosity:z.number().finite().min(0).max(100).optional(),transparency_of_surface:z.number().finite().min(0).max(1).optional(),transparency_of_interior:z.number().finite().min(0).max(1).optional(),transparency_index_of_refraction:z.number().finite().min(1).max(4).optional(),transparency_color:Rgb.optional(),transparency_interior_color:Rgb.optional(),fresnel_reflectance:z.boolean().optional()}).strict();
export const MaterialManageInputSchema=z.discriminatedUnion("action",[
 z.object({action:z.literal("list"),...Preconditions}).strict(),
 z.object({action:z.literal("patch"),...Preconditions,materialId:z.int().min(1).max(64),values:MaterialValues.refine((value)=>Object.keys(value).length>0,"At least one reviewed material field is required.")}).strict(),
]);
const MaterialEntry=z.object({materialId:z.int().min(1).max(64),defined:z.boolean(),values:z.record(z.string(),TypedValue),rawRecords:z.record(z.string(),z.string().max(65536))}).strict();
export const MaterialManageOutputSchema=BaseResultSchema.extend({materialResult:z.object({adapterId:z.literal(ADAPTER_ID),catalogVersion:z.literal(CATALOG_VERSION),action:z.enum(["list","patch"]),revision:Revision,materials:z.array(MaterialEntry).max(64),mutation:Mutation.optional()}).strict().optional()}).strict();

export const FormulaStackSetInputSchema=z.object({...Preconditions,slot:z.int().min(1).max(9),formula:z.enum(["mandelbulb","mandelbox","menger_sponge"]),parameters:z.object({power:z.number().finite().min(1).max(16).optional()}).strict().default({})}).strict().superRefine((input,context)=>{if(input.formula!=="mandelbulb"&&input.parameters.power!==undefined)context.addIssue({code:"custom",path:["parameters","power"],message:"power is reviewed only for Mandelbulb."});});
export const FormulaStackSetOutputSchema=BaseResultSchema.extend({formulaResult:z.object({adapterId:z.literal(ADAPTER_ID),catalogVersion:z.literal(CATALOG_VERSION),slot:z.int().min(1).max(9),formula:z.enum(["mandelbulb","mandelbox","menger_sponge"]),formulaId:z.union([z.literal(2),z.literal(7),z.literal(8)]),parameters:z.object({power:z.number().finite().optional()}).strict(),revision:z.int().positive(),mutation:Mutation}).strict().optional()}).strict();
export type LightManageInput=z.infer<typeof LightManageInputSchema>; export type MaterialManageInput=z.infer<typeof MaterialManageInputSchema>; export type FormulaStackSetInput=z.infer<typeof FormulaStackSetInputSchema>;