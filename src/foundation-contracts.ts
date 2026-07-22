import { z } from "zod";
import { ADAPTER_ID, CATALOG_VERSION } from "./adapters.js";
import { BaseResultSchema, ManagedScenePathSchema, SafeBasenameSchema, TemplateScenePathSchema } from "./contracts.js";

const Sha256Schema=z.string().regex(/^[a-f0-9]{64}$/); const WorkspaceIdSchema=z.uuid();
const CursorSchema=z.string().min(1).max(128).regex(/^[A-Za-z0-9_-]+$/); const PageInput={cursor:CursorSchema.optional(),limit:z.int().min(1).max(100).default(25)};
const CategorySchema=z.enum(["image-dimensions","render-quality","camera","light","material","formula-stack","formula-parameter"]);
const MutabilitySchema=z.enum(["existing-unique-unscripted","semantic-camera-only","semantic-light","semantic-material","semantic-formula"]);
const RiskTierSchema=z.enum(["preview","creative"]);

export const TemplateListInputSchema=z.object(PageInput).strict();
export const SceneSchemaInputSchema=z.object({adapterId:z.literal(ADAPTER_ID).default(ADAPTER_ID),category:CategorySchema.optional(),name:z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*$/).max(128).optional(),formula:z.enum(["mandelbulb","mandelbox","menger_sponge"]).optional(),mutability:MutabilitySchema.optional(),riskTier:RiskTierSchema.optional(),...PageInput}).strict();
export const WorkspaceListInputSchema=z.object(PageInput).strict();
export const WorkspaceStatusInputSchema=z.object({workspaceId:WorkspaceIdSchema}).strict();
export const WorkspaceDiffInputSchema=z.object({workspaceId:WorkspaceIdSchema,expectedSha256:Sha256Schema,expectedRevision:z.int().nonnegative()}).strict();
export const WorkspaceArchiveInputSchema=WorkspaceDiffInputSchema;
export const WorkspaceDeleteInputSchema=z.object({workspaceId:WorkspaceIdSchema,deletionToken:z.string().regex(/^[a-f0-9]{64}$/)}).strict();
export const WorkspaceUpgradeInputSchema=z.object({scenePath:ManagedScenePathSchema,expectedSha256:Sha256Schema,expectedRevision:z.int().nonnegative(),destinationName:SafeBasenameSchema}).strict();
const PaginationSchema=z.object({nextCursor:CursorSchema.nullable()}).strict();
export const TemplateListOutputSchema=BaseResultSchema.extend({templates:z.array(z.object({logicalPath:TemplateScenePathSchema,sha256:Sha256Schema,sizeBytes:z.int().nonnegative()}).strict()).max(100).optional(),pagination:PaginationSchema.optional()}).strict();

const BoundsSchema=z.object({minimum:z.number().finite(),maximum:z.number().finite()}).strict();
const SourceAnchorSchema=z.object({path:z.string().max(512),symbol:z.string().max(128),line:z.int().positive()}).strict();
export const ParameterDescriptorSchema=z.object({canonicalName:z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*$/).max(128),category:CategorySchema,owner:z.enum(["main","light-family","material-family","fractal-slot"]),section:z.string().regex(/^(?:main_parameters|fractal_\{slot\})$/),type:z.enum(["integer","number","boolean","string","vector3","rgb","enum"]),default:z.union([z.number().finite(),z.boolean(),z.string(),z.tuple([z.number(),z.number(),z.number()])]),upstreamBounds:BoundsSchema.nullable(),mcpBounds:BoundsSchema.nullable(),enumValues:z.array(z.string()).max(64).nullable(),enumCodes:z.record(z.string(),z.int()).nullable().optional(),serialization:z.enum(["decimal-invariant","boolean-literal","plain-string","vector3-locale","rgb-hex16","enum-name","integer-code"]),formulaApplicability:z.union([z.literal("all"),z.array(z.enum(["mandelbulb","mandelbox","menger_sponge"]))]),riskTier:RiskTierSchema,mutability:MutabilitySchema,sourceAnchors:z.array(SourceAnchorSchema).min(1).max(8),fixtureIds:z.array(z.string().max(128)).max(16),realRenderEvidenceIds:z.array(z.string().max(128)).max(16)}).strict();
export const SceneSchemaOutputSchema=BaseResultSchema.extend({schema:z.object({adapterId:z.literal(ADAPTER_ID),catalogVersion:z.literal(CATALOG_VERSION),descriptors:z.array(ParameterDescriptorSchema).max(100)}).strict().optional(),pagination:PaginationSchema.optional()}).strict();

export const WorkspaceSummarySchema=z.object({workspaceId:WorkspaceIdSchema,manifestVersion:z.union([z.literal(1),z.literal(2)]),adapterId:z.literal(ADAPTER_ID).nullable(),state:z.enum(["active","archived","quarantined","legacy"]),scenePath:ManagedScenePathSchema,sceneSha256:Sha256Schema,revision:z.int().nonnegative(),createdAt:z.iso.datetime({offset:true}),artifactCount:z.int().nonnegative()}).strict();
export const WorkspaceListOutputSchema=BaseResultSchema.extend({workspaces:z.array(WorkspaceSummarySchema).max(100).optional(),pagination:PaginationSchema.optional()}).strict();
const ArtifactSchema=z.object({artifactId:z.uuid(),kind:z.enum(["image","log"]),mediaType:z.enum(["image/png","text/plain"]),sha256:Sha256Schema,sizeBytes:z.int().positive(),createdAt:z.iso.datetime({offset:true})}).strict();
export const WorkspaceStatusOutputSchema=BaseResultSchema.extend({workspace:WorkspaceSummarySchema.extend({templatePath:TemplateScenePathSchema,templateSha256:Sha256Schema,catalogVersion:z.union([z.literal(1),z.literal(2)]).nullable(),capabilityProfile:z.literal("preview").nullable(),artifacts:z.array(ArtifactSchema).max(1000)}).strict().optional()}).strict();

const ManifestEditOutputSchema=z.object({revision:z.int().positive(),timestamp:z.iso.datetime({offset:true}),operation:z.enum(["replace","insert","remove","insert-section"]).default("replace"),section:z.string().regex(/^(?:main_parameters|fractal_[1-9])$/),name:z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/).max(128),before:z.string().max(65536),after:z.string().max(65536),previousSha256:Sha256Schema,newSha256:Sha256Schema}).strict();
export const WorkspaceDiffOutputSchema=BaseResultSchema.extend({diff:z.object({workspaceId:WorkspaceIdSchema,templateSha256:Sha256Schema,currentSha256:Sha256Schema,revision:z.int().nonnegative(),edits:z.array(ManifestEditOutputSchema).max(100),bytePreservingOutsideApprovedValues:z.literal(true)}).strict().optional()}).strict();
export const WorkspaceArchiveOutputSchema=BaseResultSchema.extend({archive:z.object({workspaceId:WorkspaceIdSchema,state:z.literal("archived"),deletionToken:z.string().regex(/^[a-f0-9]{64}$/),expiresAt:z.iso.datetime({offset:true})}).strict().optional()}).strict();
export const WorkspaceDeleteOutputSchema=BaseResultSchema.extend({deletion:z.object({workspaceId:WorkspaceIdSchema,deleted:z.literal(true)}).strict().optional()}).strict();
export const WorkspaceUpgradeOutputSchema=BaseResultSchema.extend({upgrade:z.object({sourceWorkspaceId:WorkspaceIdSchema,destinationWorkspaceId:WorkspaceIdSchema,sourceManifestVersion:z.union([z.literal(1),z.literal(2)]),sourceCatalogVersion:z.union([z.literal(1),z.literal(2)]).nullable(),destinationManifestVersion:z.literal(2),destinationCatalogVersion:z.literal(CATALOG_VERSION),destinationScenePath:ManagedScenePathSchema,destinationSha256:Sha256Schema,revision:z.int().nonnegative()}).strict().optional()}).strict();

export type TemplateListInput=z.infer<typeof TemplateListInputSchema>; export type SceneSchemaInput=z.infer<typeof SceneSchemaInputSchema>;
export type WorkspaceListInput=z.infer<typeof WorkspaceListInputSchema>; export type WorkspaceStatusInput=z.infer<typeof WorkspaceStatusInputSchema>;
export type WorkspaceDiffInput=z.infer<typeof WorkspaceDiffInputSchema>; export type WorkspaceArchiveInput=z.infer<typeof WorkspaceArchiveInputSchema>;
export type WorkspaceDeleteInput=z.infer<typeof WorkspaceDeleteInputSchema>; export type WorkspaceUpgradeInput=z.infer<typeof WorkspaceUpgradeInputSchema>;