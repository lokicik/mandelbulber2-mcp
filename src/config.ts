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
  jobRetentionDays: "MANDELBULBER_JOB_RETENTION_DAYS",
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

export interface ServerConfig {
  readonly executable: string | undefined;
  readonly executableRoot: string | undefined;
  readonly executableSha256: string | undefined;
  readonly templateRoot: string;
  readonly workRoot: string;
  readonly capabilityProfile?: CapabilityProfile;
  readonly supervisor?: string;
  readonly supervisorSha256?: string;
  readonly jobRetentionDays?: number;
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
  const retentionValue = optionalValue(environment, CONFIG_ENV.jobRetentionDays);
  if ((executableValue === undefined) !== (executableRootValue === undefined)) {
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

  return Object.freeze({
    executable,
    executableRoot,
    executableSha256,
    templateRoot,
    workRoot,
    capabilityProfile,
    jobRetentionDays,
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

