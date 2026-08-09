import { z } from "zod";
import catalogJson from "../catalogs/mandelbulber-2.34-windows.v2.json" with { type: "json" };

export const ADAPTER_ID = "mandelbulber-2.34-windows" as const;
export const CATALOG_VERSION = 2 as const;

export type CapabilityProfile = "preview" | "creative" | "production" | "advanced" | "restricted";
const PROFILE_ORDER: Readonly<Record<CapabilityProfile, number>> = {
  preview: 0, creative: 1, production: 2, advanced: 3, restricted: 4,
};
export function profileAllows(configured: CapabilityProfile, required: CapabilityProfile): boolean {
  return PROFILE_ORDER[configured] >= PROFILE_ORDER[required];
}

const BoundsSchema = z.object({ minimum: z.number().finite(), maximum: z.number().finite() }).strict();
const SourceAnchorSchema = z.object({
  path: z.string().min(1).max(512), symbol: z.string().min(1).max(128), line: z.int().positive(),
}).strict();
const ParameterDescriptorSchema = z.object({
  canonicalName: z.string().regex(/^[A-Za-z_][A-Za-z0-9_.]*$/).max(128),
  category: z.enum(["image-dimensions", "render-quality", "camera", "light", "material", "formula-stack", "formula-parameter"]),
  owner: z.enum(["main", "light-family", "material-family", "fractal-slot"]),
  section: z.string().regex(/^(?:main_parameters|fractal_\{slot\})$/),
  type: z.enum(["integer", "number", "boolean", "string", "vector3", "rgb", "enum"]),
  default: z.union([z.number().finite(), z.boolean(), z.string().max(128), z.tuple([z.number().finite(), z.number().finite(), z.number().finite()])]),
  upstreamBounds: BoundsSchema.nullable(), mcpBounds: BoundsSchema.nullable(),
  enumValues: z.array(z.string().min(1).max(64)).max(64).nullable(), enumCodes: z.record(z.string(), z.int()).nullable().optional(),
  serialization: z.enum(["decimal-invariant", "boolean-literal", "plain-string", "vector3-locale", "rgb-hex16", "enum-name", "integer-code"]),
  formulaApplicability: z.union([z.literal("all"), z.array(z.enum(["mandelbulb", "mandelbox", "menger_sponge"])).min(1)]),
  riskTier: z.enum(["preview", "creative"]),
  mutability: z.enum(["existing-unique-unscripted", "semantic-camera-only", "semantic-light", "semantic-material", "semantic-formula"]),
  sourceAnchors: z.array(SourceAnchorSchema).min(1).max(8), fixtureIds: z.array(z.string().max(128)).max(16),
  realRenderEvidenceIds: z.array(z.string().max(128)).max(16),
}).strict().superRefine((descriptor, context) => {
  const bounds = descriptor.mcpBounds;
  if (bounds !== null && bounds.minimum > bounds.maximum) context.addIssue({ code: "custom", path: ["mcpBounds"], message: "minimum exceeds maximum" });
  if (descriptor.type === "enum" && descriptor.enumValues === null) context.addIssue({ code: "custom", path: ["enumValues"], message: "enum descriptors require values" });
  if (descriptor.serialization === "integer-code" && descriptor.enumCodes == null) context.addIssue({ code: "custom", path: ["enumCodes"], message: "integer-code descriptors require a reviewed mapping" });
});
const CatalogSchema = z.object({
  catalogVersion: z.literal(CATALOG_VERSION), adapterId: z.literal(ADAPTER_ID), sourceTag: z.literal("2.34"),
  sourceCommit: z.literal("109fd69ae62f81ef199575d201a7f381fa5a5744"), reviewedAt: z.iso.date(),
  descriptors: z.array(ParameterDescriptorSchema).min(1).max(512),
}).strict();

export type SourceAnchor = z.infer<typeof SourceAnchorSchema>;
export type ParameterDescriptor = z.infer<typeof ParameterDescriptorSchema>;
const REVIEWED_CATALOG = CatalogSchema.parse(catalogJson);

export interface EngineAdapter {
  readonly id: typeof ADAPTER_ID;
  readonly catalogVersion: typeof CATALOG_VERSION;
  readonly cliVersion: "2.34";
  readonly sourceTag: "2.34";
  readonly sourceCommit: "109fd69ae62f81ef199575d201a7f381fa5a5744";
  readonly settingsVersionCeiling: 2.34;
  readonly platform: "win32";
  readonly supportedOperations: readonly string[];
  readonly descriptors: readonly ParameterDescriptor[];
}

export const MANDELBULBER_234_WINDOWS_ADAPTER: EngineAdapter = Object.freeze({
  id: ADAPTER_ID, catalogVersion: CATALOG_VERSION, cliVersion: "2.34", sourceTag: "2.34",
  sourceCommit: "109fd69ae62f81ef199575d201a7f381fa5a5744", settingsVersionCeiling: 2.34,
  platform: "win32",
  supportedOperations: ["probe", "inspect", "patch", "validate", "still-preview", "camera", "lights", "materials", "formula-stack", "finite-animation"],
  descriptors: Object.freeze(REVIEWED_CATALOG.descriptors),
});
export const ENGINE_ADAPTERS = Object.freeze([MANDELBULBER_234_WINDOWS_ADAPTER] as const);

export function getAdapter(adapterId: string): EngineAdapter {
  const adapter = ENGINE_ADAPTERS.find((candidate) => candidate.id === adapterId);
  if (adapter === undefined) throw new Error("POLICY_UNSUPPORTED_CAPABILITY");
  return adapter;
}
export function descriptorCatalog(options: {
  adapterId: string; category?: string | undefined; name?: string | undefined;
  formula?: string | undefined; mutability?: string | undefined; riskTier?: string | undefined;
}): readonly ParameterDescriptor[] {
  const adapter = getAdapter(options.adapterId);
  return adapter.descriptors.filter((descriptor) =>
    (options.category === undefined || descriptor.category === options.category) &&
    (options.name === undefined || descriptor.canonicalName === options.name) &&
    (options.mutability === undefined || descriptor.mutability === options.mutability) &&
    (options.riskTier === undefined || descriptor.riskTier === options.riskTier) &&
    (options.formula === undefined || descriptor.formulaApplicability === "all" || descriptor.formulaApplicability.includes(options.formula as never)));
}
