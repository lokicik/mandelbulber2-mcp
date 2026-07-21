export const ADAPTER_ID = "mandelbulber-2.34-windows" as const;
export const CATALOG_VERSION = 1 as const;

export type CapabilityProfile = "preview" | "creative" | "production" | "advanced" | "restricted";

export interface SourceAnchor {
  readonly path: string;
  readonly symbol: string;
  readonly line: number;
}

export interface ParameterDescriptor {
  readonly canonicalName: string;
  readonly category: "image-dimensions" | "render-quality";
  readonly section: "main_parameters";
  readonly type: "integer" | "number";
  readonly default: number;
  readonly upstreamBounds: Readonly<{ minimum: number; maximum: number }>;
  readonly mcpBounds: Readonly<{ minimum: number; maximum: number }>;
  readonly enumValues: null;
  readonly serialization: "decimal-invariant";
  readonly formulaApplicability: "all";
  readonly riskTier: "preview";
  readonly mutability: "existing-unique-unscripted";
  readonly sourceAnchors: readonly SourceAnchor[];
}

export interface EngineAdapter {
  readonly id: typeof ADAPTER_ID;
  readonly catalogVersion: typeof CATALOG_VERSION;
  readonly cliVersion: "2.34";
  readonly sourceTag: "2.34";
  readonly sourceCommit: "109fd69ae62f81ef199575d201a7f381fa5a5744";
  readonly settingsVersionCeiling: 2.34;
  readonly platform: "win32";
  readonly supportedOperations: readonly ["probe", "inspect", "patch", "validate", "still-preview"];
  readonly descriptors: readonly ParameterDescriptor[];
}

export const MANDELBULBER_234_WINDOWS_ADAPTER = Object.freeze({
  id: ADAPTER_ID,
  catalogVersion: CATALOG_VERSION,
  cliVersion: "2.34",
  sourceTag: "2.34",
  sourceCommit: "109fd69ae62f81ef199575d201a7f381fa5a5744",
  settingsVersionCeiling: 2.34,
  platform: "win32",
  supportedOperations: ["probe", "inspect", "patch", "validate", "still-preview"] as const,
  descriptors: [
    {
      canonicalName: "image_width",
      category: "image-dimensions",
      section: "main_parameters",
      type: "integer",
      default: 800,
      upstreamBounds: { minimum: 5, maximum: 65_535 },
      mcpBounds: { minimum: 5, maximum: 512 },
      enumValues: null,
      serialization: "decimal-invariant",
      formulaApplicability: "all",
      riskTier: "preview",
      mutability: "existing-unique-unscripted",
      sourceAnchors: [
        { path: "mandelbulber2/src/initparameters.cpp", symbol: "InitParams", line: 64 },
      ],
    },
    {
      canonicalName: "image_height",
      category: "image-dimensions",
      section: "main_parameters",
      type: "integer",
      default: 600,
      upstreamBounds: { minimum: 5, maximum: 65_535 },
      mcpBounds: { minimum: 5, maximum: 512 },
      enumValues: null,
      serialization: "decimal-invariant",
      formulaApplicability: "all",
      riskTier: "preview",
      mutability: "existing-unique-unscripted",
      sourceAnchors: [
        { path: "mandelbulber2/src/initparameters.cpp", symbol: "InitParams", line: 65 },
      ],
    },
    {
      canonicalName: "detail_level",
      category: "render-quality",
      section: "main_parameters",
      type: "number",
      default: 1,
      upstreamBounds: { minimum: 1e-8, maximum: 1e8 },
      mcpBounds: { minimum: 0.01, maximum: 2 },
      enumValues: null,
      serialization: "decimal-invariant",
      formulaApplicability: "all",
      riskTier: "preview",
      mutability: "existing-unique-unscripted",
      sourceAnchors: [
        { path: "mandelbulber2/src/initparameters.cpp", symbol: "InitParams", line: 180 },
      ],
    },
  ],
} satisfies EngineAdapter);

export const ENGINE_ADAPTERS = Object.freeze([MANDELBULBER_234_WINDOWS_ADAPTER] as const);

export function getAdapter(adapterId: string): EngineAdapter {
  const adapter = ENGINE_ADAPTERS.find((candidate) => candidate.id === adapterId);
  if (adapter === undefined) throw new Error("POLICY_UNSUPPORTED_CAPABILITY");
  return adapter;
}

export function descriptorCatalog(options: {
  adapterId: string;
  category?: string | undefined;
  name?: string | undefined;
}): readonly ParameterDescriptor[] {
  const adapter = getAdapter(options.adapterId);
  return adapter.descriptors.filter((descriptor) =>
    (options.category === undefined || descriptor.category === options.category) &&
    (options.name === undefined || descriptor.canonicalName === options.name));
}
