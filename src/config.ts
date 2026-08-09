import path from "node:path";
import type { CapabilityProfile } from "./adapters.js";

export const SUPPORTED_MANDELBULBER_VERSION = "2.34" as const;
export const IMPLEMENTATION_BASELINE_COMMIT =
  "109fd69ae62f81ef199575d201a7f381fa5a5744" as const;

export const CONFIG_ENV = {
  executable: "MANDELBULBER_EXECUTABLE",
  executableRoot: "MANDELBULBER_EXECUTABLE_ROOT",
  executableSha256: "MANDELBULBER_EXECUTABLE_SHA256",
  templateRoot: "MANDELBULBER_TEMPLATE_ROOT",
  workRoot: "MANDELBULBER_WORK_ROOT",
  capabilityProfile: "MANDELBULBER_CAPABILITY_PROFILE",
  supervisor: "MANDELBULBER_SUPERVISOR",
  supervisorSha256: "MANDELBULBER_SUPERVISOR_SHA256",
  encoderRoot: "MANDELBULBER_ENCODER_ROOT",
  ffmpeg: "MANDELBULBER_FFMPEG",
  ffmpegSha256: "MANDELBULBER_FFMPEG_SHA256",
  ffprobe: "MANDELBULBER_FFPROBE",
  ffprobeSha256: "MANDELBULBER_FFPROBE_SHA256",
  jobRetentionDays: "MANDELBULBER_JOB_RETENTION_DAYS",
  productionEnabled: "MANDELBULBER_PRODUCTION_ENABLED",
  dedicatedAccountConfirmed: "MANDELBULBER_DEDICATED_ACCOUNT_CONFIRMED",
  productionMaxDimension: "MANDELBULBER_PRODUCTION_MAX_DIMENSION",
  productionMaxPixels: "MANDELBULBER_PRODUCTION_MAX_PIXELS",
  productionTimeoutMs: "MANDELBULBER_PRODUCTION_TIMEOUT_MS",
  productionMaxPngBytes: "MANDELBULBER_PRODUCTION_MAX_PNG_BYTES",
  productionMemoryBytes: "MANDELBULBER_PRODUCTION_MEMORY_BYTES",
  productionProcessLimit: "MANDELBULBER_PRODUCTION_PROCESS_LIMIT",
  renderConcurrency: "MANDELBULBER_RENDER_CONCURRENCY",
  workRootQuotaBytes: "MANDELBULBER_WORK_ROOT_QUOTA_BYTES",
} as const;

export type ConfigurationErrorCode =
  | "CONFIG_MISSING"
  | "CONFIG_INVALID_PATH"
  | "CONFIG_INVALID_HASH"
  | "CONFIG_INCOMPLETE_EXECUTABLE"
  | "CONFIG_EXECUTABLE_OUTSIDE_ROOT"
  | "CONFIG_OVERLAPPING_ROOTS"
  | "CONFIG_INVALID_PROFILE"
  | "CONFIG_INVALID_LIMIT"
  | "CONFIG_INCOMPLETE_SUPERVISOR";

export class ConfigurationError extends Error {
  readonly code: ConfigurationErrorCode;

  constructor(code: ConfigurationErrorCode, message: string) {
    super(message);
    this.name = "ConfigurationError";
    this.code = code;
  }
}

export interface ProductionLimits {
  readonly maxDimension: number;
  readonly maxPixels: number;
  readonly timeoutMs: number;
  readonly maxPngBytes: number;
  readonly memoryBytes: number;
  readonly processLimit: number;
  readonly renderConcurrency: number;
  readonly workRootQuotaBytes: number;
}

export const DEFAULT_PRODUCTION_LIMITS: ProductionLimits = Object.freeze({
  maxDimension: 2048,
  maxPixels: 4_194_304,
  timeoutMs: 600_000,
  maxPngBytes: 256 * 1024 * 1024,
  memoryBytes: 4 * 1024 * 1024 * 1024,
  processLimit: 4,
  renderConcurrency: 1,
  workRootQuotaBytes: 10 * 1024 * 1024 * 1024,
});

export const HARD_PRODUCTION_LIMITS: ProductionLimits = Object.freeze({
  maxDimension: 4096,
  maxPixels: 16_777_216,
  timeoutMs: 3_600_000,
  maxPngBytes: 256 * 1024 * 1024,
  memoryBytes: 8 * 1024 * 1024 * 1024,
  processLimit: 4,
  renderConcurrency: 2,
  workRootQuotaBytes: 50 * 1024 * 1024 * 1024,
});
export interface ServerConfig {
  readonly executable: string | undefined;
  readonly executableRoot: string | undefined;
  readonly executableSha256: string | undefined;
  readonly templateRoot: string;
  readonly workRoot: string;
  readonly capabilityProfile?: CapabilityProfile;
  readonly supervisor?: string;
  readonly supervisorSha256?: string;
  readonly encoderRoot?: string;
  readonly ffmpeg?: string;
  readonly ffmpegSha256?: string;
  readonly ffprobe?: string;
  readonly ffprobeSha256?: string;
  readonly jobRetentionDays?: number;
  readonly productionEnabled?: boolean;
  readonly dedicatedAccountConfirmed?: boolean;
  readonly productionLimits?: ProductionLimits;
}

type Environment = Readonly<Record<string, string | undefined>>;

function optionalValue(environment: Environment, name: string): string | undefined {
  const value = environment[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
}

function requiredValue(environment: Environment, name: string): string {
  const value = optionalValue(environment, name);
  if (value === undefined) {
    throw new ConfigurationError("CONFIG_MISSING", `Required environment variable ${name} is missing.`);
  }
  return value;
}

function requireAbsolutePath(value: string, name: string): string {
  if (!path.isAbsolute(value)) {
    throw new ConfigurationError(
      "CONFIG_INVALID_PATH",
      `Environment variable ${name} must contain an absolute path.`,
    );
  }
  return path.resolve(value);
}

function comparisonPath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved;
}

function containsPath(root: string, candidate: string): boolean {
  const relative = path.relative(comparisonPath(root), comparisonPath(candidate));
  return relative === "" || (!relative.startsWith(`..${path.sep}`) && relative !== ".." && !path.isAbsolute(relative));
}

function requireDisjoint(first: string, second: string, firstName: string, secondName: string): void {
  if (containsPath(first, second) || containsPath(second, first)) {
    throw new ConfigurationError(
      "CONFIG_OVERLAPPING_ROOTS",
      `Environment variables ${firstName} and ${secondName} must identify disjoint roots.`,
    );
  }
}

function booleanSetting(environment: Environment, name: string, defaultValue = false): boolean {
  const value = optionalValue(environment, name);
  if (value === undefined) return defaultValue;
  if (value !== "true" && value !== "false") {
    throw new ConfigurationError("CONFIG_INVALID_LIMIT", `${name} must be true or false.`);
  }
  return value === "true";
}

function integerSetting(
  environment: Environment,
  name: string,
  fallback: number,
  minimum: number,
  maximum: number,
): number {
  const raw = optionalValue(environment, name);
  const value = raw === undefined ? fallback : Number(raw);
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    throw new ConfigurationError("CONFIG_INVALID_LIMIT", `${name} is outside its supported integer range.`);
  }
  return value;
}
export function loadConfigFromEnvironment(environment: Environment = process.env): ServerConfig {
  const templateRoot = requireAbsolutePath(
    requiredValue(environment, CONFIG_ENV.templateRoot),
    CONFIG_ENV.templateRoot,
  );
  const workRoot = requireAbsolutePath(requiredValue(environment, CONFIG_ENV.workRoot), CONFIG_ENV.workRoot);
  requireDisjoint(templateRoot, workRoot, CONFIG_ENV.templateRoot, CONFIG_ENV.workRoot);

  const configuredProfile = optionalValue(environment, CONFIG_ENV.capabilityProfile) ?? "preview";
  const profiles: readonly CapabilityProfile[] = ["preview", "creative", "production", "advanced", "restricted"];
  if (!(profiles as readonly string[]).includes(configuredProfile)) {
    throw new ConfigurationError(
      "CONFIG_INVALID_PROFILE",
      `${CONFIG_ENV.capabilityProfile} must be one of: ${profiles.join(", ")}.`,
    );
  }
  const capabilityProfile = configuredProfile as CapabilityProfile;

  const executableValue = optionalValue(environment, CONFIG_ENV.executable);
  const executableRootValue = optionalValue(environment, CONFIG_ENV.executableRoot);
  const executableSha256 = optionalValue(environment, CONFIG_ENV.executableSha256)?.toLowerCase();

  const supervisorValue = optionalValue(environment, CONFIG_ENV.supervisor);
  const supervisorSha256 = optionalValue(environment, CONFIG_ENV.supervisorSha256)?.toLowerCase();
  const encoderRootValue = optionalValue(environment, CONFIG_ENV.encoderRoot);
  const ffmpegValue = optionalValue(environment, CONFIG_ENV.ffmpeg);
  const ffmpegSha256 = optionalValue(environment, CONFIG_ENV.ffmpegSha256)?.toLowerCase();
  const ffprobeValue = optionalValue(environment, CONFIG_ENV.ffprobe);
  const ffprobeSha256 = optionalValue(environment, CONFIG_ENV.ffprobeSha256)?.toLowerCase();
  const retentionValue = optionalValue(environment, CONFIG_ENV.jobRetentionDays);
  const productionEnabled = booleanSetting(environment, CONFIG_ENV.productionEnabled);
  const dedicatedAccountConfirmed = booleanSetting(environment, CONFIG_ENV.dedicatedAccountConfirmed);
  const productionLimits: ProductionLimits = Object.freeze({
    maxDimension: integerSetting(
      environment, CONFIG_ENV.productionMaxDimension, DEFAULT_PRODUCTION_LIMITS.maxDimension,
      512, HARD_PRODUCTION_LIMITS.maxDimension,
    ),
    maxPixels: integerSetting(
      environment, CONFIG_ENV.productionMaxPixels, DEFAULT_PRODUCTION_LIMITS.maxPixels,
      262_144, HARD_PRODUCTION_LIMITS.maxPixels,
    ),
    timeoutMs: integerSetting(
      environment, CONFIG_ENV.productionTimeoutMs, DEFAULT_PRODUCTION_LIMITS.timeoutMs,
      120_000, HARD_PRODUCTION_LIMITS.timeoutMs,
    ),
    maxPngBytes: integerSetting(
      environment, CONFIG_ENV.productionMaxPngBytes, DEFAULT_PRODUCTION_LIMITS.maxPngBytes,
      64 * 1024 * 1024, HARD_PRODUCTION_LIMITS.maxPngBytes,
    ),
    memoryBytes: integerSetting(
      environment, CONFIG_ENV.productionMemoryBytes, DEFAULT_PRODUCTION_LIMITS.memoryBytes,
      512 * 1024 * 1024, HARD_PRODUCTION_LIMITS.memoryBytes,
    ),
    processLimit: integerSetting(
      environment, CONFIG_ENV.productionProcessLimit, DEFAULT_PRODUCTION_LIMITS.processLimit,
      1, HARD_PRODUCTION_LIMITS.processLimit,
    ),
    renderConcurrency: integerSetting(
      environment, CONFIG_ENV.renderConcurrency, DEFAULT_PRODUCTION_LIMITS.renderConcurrency,
      1, HARD_PRODUCTION_LIMITS.renderConcurrency,
    ),
    workRootQuotaBytes: integerSetting(
      environment, CONFIG_ENV.workRootQuotaBytes, DEFAULT_PRODUCTION_LIMITS.workRootQuotaBytes,
      1024 * 1024 * 1024, HARD_PRODUCTION_LIMITS.workRootQuotaBytes,
    ),
  });  if ((executableValue === undefined) !== (executableRootValue === undefined)) {
    throw new ConfigurationError(
      "CONFIG_INCOMPLETE_EXECUTABLE",
      `${CONFIG_ENV.executable} and ${CONFIG_ENV.executableRoot} must be configured together.`,
    );
  }

  if (executableSha256 !== undefined && !/^[a-f0-9]{64}$/.test(executableSha256)) {
    throw new ConfigurationError(
      "CONFIG_INVALID_HASH",
      `Environment variable ${CONFIG_ENV.executableSha256} must be a lowercase or uppercase SHA-256 value.`,
    );
  }

  if (executableValue !== undefined && executableSha256 === undefined) {
    throw new ConfigurationError(
      "CONFIG_INCOMPLETE_EXECUTABLE",
      `${CONFIG_ENV.executable} requires ${CONFIG_ENV.executableSha256}.`,
    );
  }

  if (executableSha256 !== undefined && executableValue === undefined) {
    throw new ConfigurationError(
      "CONFIG_INCOMPLETE_EXECUTABLE",
      `${CONFIG_ENV.executableSha256} requires ${CONFIG_ENV.executable}.`,
    );
  }

  const jobRetentionDays = retentionValue === undefined ? 30 : Number(retentionValue);
  if (!Number.isSafeInteger(jobRetentionDays) || jobRetentionDays < 1 || jobRetentionDays > 3_650) {
    throw new ConfigurationError(
      "CONFIG_INVALID_LIMIT",
      `${CONFIG_ENV.jobRetentionDays} must be an integer between 1 and 3650.`,
    );
  }

  let executable: string | undefined;

  const encoderValues = [encoderRootValue, ffmpegValue, ffmpegSha256, ffprobeValue, ffprobeSha256];
  const encoderCount = encoderValues.filter((value) => value !== undefined).length;
  if (encoderCount !== 0 && encoderCount !== encoderValues.length) {
    throw new ConfigurationError("CONFIG_INCOMPLETE_EXECUTABLE", "The encoder root, FFmpeg, FFprobe, and both reviewed hashes must be configured together.");
  }
  for (const [name, hash] of [[CONFIG_ENV.ffmpegSha256, ffmpegSha256], [CONFIG_ENV.ffprobeSha256, ffprobeSha256]] as const) {
    if (hash !== undefined && !/^[a-f0-9]{64}$/.test(hash)) throw new ConfigurationError("CONFIG_INVALID_HASH", `Environment variable ${name} must contain a SHA-256 value.`);
  }

  if ((supervisorValue === undefined) !== (supervisorSha256 === undefined)) {
    throw new ConfigurationError(
      "CONFIG_INCOMPLETE_SUPERVISOR",
      `${CONFIG_ENV.supervisor} and ${CONFIG_ENV.supervisorSha256} must be configured together.`,
    );
  }
  if (supervisorSha256 !== undefined && !/^[a-f0-9]{64}$/.test(supervisorSha256)) {
    throw new ConfigurationError(
      "CONFIG_INVALID_HASH",
      `Environment variable ${CONFIG_ENV.supervisorSha256} must be a lowercase or uppercase SHA-256 value.`,
    );
  }
  let executableRoot: string | undefined;
  if (executableValue !== undefined && executableRootValue !== undefined) {
    executable = requireAbsolutePath(executableValue, CONFIG_ENV.executable);
    executableRoot = requireAbsolutePath(executableRootValue, CONFIG_ENV.executableRoot);
    if (!containsPath(executableRoot, executable) || comparisonPath(executableRoot) === comparisonPath(executable)) {
      throw new ConfigurationError(
        "CONFIG_EXECUTABLE_OUTSIDE_ROOT",
        `${CONFIG_ENV.executable} must identify a file below ${CONFIG_ENV.executableRoot}.`,
      );
    }
    requireDisjoint(executableRoot, workRoot, CONFIG_ENV.executableRoot, CONFIG_ENV.workRoot);
  }

  let encoderRoot: string | undefined; let ffmpeg: string | undefined; let ffprobe: string | undefined;
  if (encoderRootValue !== undefined && ffmpegValue !== undefined && ffprobeValue !== undefined) {
    encoderRoot = requireAbsolutePath(encoderRootValue, CONFIG_ENV.encoderRoot);
    ffmpeg = requireAbsolutePath(ffmpegValue, CONFIG_ENV.ffmpeg);
    ffprobe = requireAbsolutePath(ffprobeValue, CONFIG_ENV.ffprobe);
    for (const [name, candidate] of [[CONFIG_ENV.ffmpeg, ffmpeg], [CONFIG_ENV.ffprobe, ffprobe]] as const) {
      if (!containsPath(encoderRoot, candidate) || comparisonPath(encoderRoot) === comparisonPath(candidate)) {
        throw new ConfigurationError("CONFIG_EXECUTABLE_OUTSIDE_ROOT", `${name} must identify a file below ${CONFIG_ENV.encoderRoot}.`);
      }
    }
    requireDisjoint(encoderRoot, workRoot, CONFIG_ENV.encoderRoot, CONFIG_ENV.workRoot);
  }

  if (productionEnabled && (!dedicatedAccountConfirmed || capabilityProfile !== "production" || executable === undefined || supervisorValue === undefined)) {
    throw new ConfigurationError("CONFIG_INVALID_PROFILE", "Production enablement requires the production profile, a configured executable and supervisor, and dedicated-account confirmation.");
  }

  return Object.freeze({
    executable,
    executableRoot,
    executableSha256,
    templateRoot,
    workRoot,
    capabilityProfile,
    jobRetentionDays,
    productionEnabled,
    dedicatedAccountConfirmed,
    productionLimits,
    ...(encoderRoot === undefined || ffmpeg === undefined || ffmpegSha256 === undefined || ffprobe === undefined || ffprobeSha256 === undefined ? {} : {
      encoderRoot, ffmpeg, ffmpegSha256, ffprobe, ffprobeSha256,
    }),
    ...(supervisorValue === undefined || supervisorSha256 === undefined ? {} : {
      supervisor: requireAbsolutePath(supervisorValue, CONFIG_ENV.supervisor),
      supervisorSha256,
    }),
  });
}

export function formatConfigurationError(error: unknown): string {
  if (error instanceof ConfigurationError) {
    return `${error.code}: ${error.message}`;
  }
  return "INTERNAL_FAILURE: Server configuration could not be loaded.";
}
