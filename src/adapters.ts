export const ADAPTER_ID = "mandelbulber-2.34-windows" as const;
export const CATALOG_VERSION = 1 as const;

export type CapabilityProfile = "preview" | "creative" | "production" | "advanced" | "restricted";

const PROFILE_ORDER: Readonly<Record<CapabilityProfile, number>> = {
  preview: 0, creative: 1, production: 2, advanced: 3, restricted: 4,
};

export function profileAllows(configured: CapabilityProfile, required: CapabilityProfile): boolean {
  return PROFILE_ORDER[configured] >= PROFILE_ORDER[required];
}

export interface SourceAnchor {
  readonly path: string;
  readonly symbol: string;
  readonly line: number;
}

export interface ParameterDescriptor {
  readonly canonicalName: string;
  readonly category: "image-dimensions" | "render-quality" | "camera";
  readonly section: "main_parameters";
  readonly type: "integer" | "number" | "vector3" | "enum";
  readonly default: number | string | readonly [number, number, number];
  readonly upstreamBounds: Readonly<{ minimum: number; maximum: number }> | null;
  readonly mcpBounds: Readonly<{ minimum: number; maximum: number }> | null;
  readonly enumValues: readonly string[] | null;
  readonly serialization: "decimal-invariant" | "vector3-locale" | "enum-name";
  readonly formulaApplicability: "all";
  readonly riskTier: "preview" | "creative";
  readonly mutability: "existing-unique-unscripted" | "semantic-camera-only";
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

const initAnchor = (line: number): readonly SourceAnchor[] => [
  { path: "mandelbulber2/src/initparameters.cpp", symbol: "InitParams", line },
];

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
      canonicalName: "image_width", category: "image-dimensions", section: "main_parameters",
      type: "integer", default: 800,
      upstreamBounds: { minimum: 5, maximum: 65_535 }, mcpBounds: { minimum: 5, maximum: 512 },
      enumValues: null, serialization: "decimal-invariant", formulaApplicability: "all",
      riskTier: "preview", mutability: "existing-unique-unscripted", sourceAnchors: initAnchor(64),
    },
    {
      canonicalName: "image_height", category: "image-dimensions", section: "main_parameters",
      type: "integer", default: 600,
      upstreamBounds: { minimum: 5, maximum: 65_535 }, mcpBounds: { minimum: 5, maximum: 512 },
      enumValues: null, serialization: "decimal-invariant", formulaApplicability: "all",
      riskTier: "preview", mutability: "existing-unique-unscripted", sourceAnchors: initAnchor(65),
    },
    {
      canonicalName: "detail_level", category: "render-quality", section: "main_parameters",
      type: "number", default: 1,
      upstreamBounds: { minimum: 1e-8, maximum: 1e8 }, mcpBounds: { minimum: 0.01, maximum: 2 },
      enumValues: null, serialization: "decimal-invariant", formulaApplicability: "all",
      riskTier: "preview", mutability: "existing-unique-unscripted", sourceAnchors: initAnchor(180),
    },
    {
      canonicalName: "camera", category: "camera", section: "main_parameters",
      type: "vector3", default: [3, -6, 2] as const,
      upstreamBounds: null, mcpBounds: null, enumValues: null, serialization: "vector3-locale",
      formulaApplicability: "all", riskTier: "creative", mutability: "semantic-camera-only",
      sourceAnchors: initAnchor(113),
    },
    {
      canonicalName: "target", category: "camera", section: "main_parameters",
      type: "vector3", default: [0, 0, 0] as const,
      upstreamBounds: null, mcpBounds: null, enumValues: null, serialization: "vector3-locale",
      formulaApplicability: "all", riskTier: "creative", mutability: "semantic-camera-only",
      sourceAnchors: initAnchor(114),
    },
    {
      canonicalName: "camera_top", category: "camera", section: "main_parameters",
      type: "vector3", default: [-0.1277753, 0.2555506, 0.958314] as const,
      upstreamBounds: null, mcpBounds: null, enumValues: null, serialization: "vector3-locale",
      formulaApplicability: "all", riskTier: "creative", mutability: "semantic-camera-only",
      sourceAnchors: initAnchor(116),
    },
    {
      canonicalName: "camera_rotation", category: "camera", section: "main_parameters",
      type: "vector3", default: [26.565, -16.60154, 0] as const,
      upstreamBounds: null, mcpBounds: null, enumValues: null, serialization: "vector3-locale",
      formulaApplicability: "all", riskTier: "creative", mutability: "semantic-camera-only",
      sourceAnchors: initAnchor(118),
    },
    {
      canonicalName: "camera_distance_to_target", category: "camera", section: "main_parameters",
      type: "number", default: 7,
      upstreamBounds: { minimum: 0, maximum: 1e15 }, mcpBounds: { minimum: 1e-9, maximum: 1e12 },
      enumValues: null, serialization: "decimal-invariant", formulaApplicability: "all",
      riskTier: "creative", mutability: "semantic-camera-only", sourceAnchors: initAnchor(119),
    },
    {
      canonicalName: "fov", category: "camera", section: "main_parameters",
      type: "number", default: 53.13,
      upstreamBounds: { minimum: 0, maximum: 720 }, mcpBounds: { minimum: 0.1, maximum: 179 },
      enumValues: null, serialization: "decimal-invariant", formulaApplicability: "all",
      riskTier: "creative", mutability: "semantic-camera-only", sourceAnchors: initAnchor(120),
    },
    {
      canonicalName: "perspective_type", category: "camera", section: "main_parameters",
      type: "enum", default: "three_point", upstreamBounds: { minimum: 0, maximum: 3 }, mcpBounds: null,
      enumValues: ["three_point", "fish_eye", "equirectangular", "fish_eye_cut"] as const,
      serialization: "enum-name", formulaApplicability: "all", riskTier: "creative",
      mutability: "semantic-camera-only", sourceAnchors: initAnchor(121),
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
