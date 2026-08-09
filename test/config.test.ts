import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { CONFIG_ENV, ConfigurationError, loadConfigFromEnvironment } from "../src/config.js";

function absolute(...segments: string[]): string {
  return path.resolve(path.parse(process.cwd()).root, "mandelbulber-mcp-tests", ...segments);
}

function baseEnvironment(): Record<string, string> {
  return {
    [CONFIG_ENV.templateRoot]: absolute("templates"),
    [CONFIG_ENV.workRoot]: absolute("work"),
  };
}

test("loads and freezes the minimum configuration", () => {
  const config = loadConfigFromEnvironment(baseEnvironment());

  assert.equal(config.templateRoot, absolute("templates"));
  assert.equal(config.workRoot, absolute("work"));
  assert.equal(config.executable, undefined);
  assert.equal(config.executableRoot, undefined);
  assert.equal(config.executableSha256, undefined);
  assert.equal(config.capabilityProfile, "preview");
  assert.equal(config.jobRetentionDays, 30);
  assert.equal(config.supervisor, undefined);
  assert.equal(Object.isFrozen(config), true);
});

test("normalizes a complete executable configuration", () => {
  const environment = {
    ...baseEnvironment(),
    [CONFIG_ENV.executableRoot]: absolute("install"),
    [CONFIG_ENV.executable]: absolute("install", "mandelbulber2.exe"),
    [CONFIG_ENV.executableSha256]: "A".repeat(64),
  };

  const config = loadConfigFromEnvironment(environment);

  assert.equal(config.executable, absolute("install", "mandelbulber2.exe"));
  assert.equal(config.executableSha256, "a".repeat(64));
});

test("normalizes a complete supervisor configuration", () => {
  const config = loadConfigFromEnvironment({
    ...baseEnvironment(),
    [CONFIG_ENV.supervisor]: absolute("native", "mandelbulber-supervisor.exe"),
    [CONFIG_ENV.supervisorSha256]: "B".repeat(64),
  });
  assert.equal(config.supervisor, absolute("native", "mandelbulber-supervisor.exe"));
  assert.equal(config.supervisorSha256, "b".repeat(64));
});

test("normalizes only a complete hash-pinned animation encoder configuration", () => {
  const complete = loadConfigFromEnvironment({
    ...baseEnvironment(),
    [CONFIG_ENV.encoderRoot]: absolute("encoder"),
    [CONFIG_ENV.ffmpeg]: absolute("encoder", "ffmpeg.exe"),
    [CONFIG_ENV.ffmpegSha256]: "C".repeat(64),
    [CONFIG_ENV.ffprobe]: absolute("encoder", "ffprobe.exe"),
    [CONFIG_ENV.ffprobeSha256]: "D".repeat(64),
  });
  assert.equal(complete.ffmpeg, absolute("encoder", "ffmpeg.exe"));
  assert.equal(complete.ffmpegSha256, "c".repeat(64));
  assert.equal(complete.ffprobeSha256, "d".repeat(64));
  assert.throws(
    () => loadConfigFromEnvironment({ ...baseEnvironment(), [CONFIG_ENV.encoderRoot]: absolute("encoder") }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INCOMPLETE_EXECUTABLE",
  );
  assert.throws(
    () => loadConfigFromEnvironment({
      ...baseEnvironment(), [CONFIG_ENV.encoderRoot]: absolute("encoder"),
      [CONFIG_ENV.ffmpeg]: absolute("outside", "ffmpeg.exe"), [CONFIG_ENV.ffmpegSha256]: "c".repeat(64),
      [CONFIG_ENV.ffprobe]: absolute("encoder", "ffprobe.exe"), [CONFIG_ENV.ffprobeSha256]: "d".repeat(64),
    }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_EXECUTABLE_OUTSIDE_ROOT",
  );
});

test("rejects incomplete supervisor configuration", () => {
  assert.throws(
    () => loadConfigFromEnvironment({
      ...baseEnvironment(),
      [CONFIG_ENV.supervisor]: absolute("native", "mandelbulber-supervisor.exe"),
    }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INCOMPLETE_SUPERVISOR",
  );
});


test("validates job retention days", () => {
  const config = loadConfigFromEnvironment({
    ...baseEnvironment(), [CONFIG_ENV.jobRetentionDays]: "90",
  });
  assert.equal(config.jobRetentionDays, 90);
  assert.throws(
    () => loadConfigFromEnvironment({ ...baseEnvironment(), [CONFIG_ENV.jobRetentionDays]: "0" }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_LIMIT",
  );
});
test("rejects missing required roots without echoing path values", () => {
  assert.throws(
    () => loadConfigFromEnvironment({}),
    (error: unknown) =>
      error instanceof ConfigurationError &&
      error.code === "CONFIG_MISSING" &&
      error.message.includes(CONFIG_ENV.templateRoot),
  );
});

test("rejects relative paths", () => {
  assert.throws(
    () =>
      loadConfigFromEnvironment({
        [CONFIG_ENV.templateRoot]: "relative/templates",
        [CONFIG_ENV.workRoot]: absolute("work"),
      }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_PATH",
  );
});

test("rejects overlapping template and work roots", () => {
  assert.throws(
    () =>
      loadConfigFromEnvironment({
        [CONFIG_ENV.templateRoot]: absolute("shared"),
        [CONFIG_ENV.workRoot]: absolute("shared", "work"),
      }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_OVERLAPPING_ROOTS",
  );
});

test("rejects incomplete executable configuration and malformed hashes", () => {
  assert.throws(
    () =>
      loadConfigFromEnvironment({
        ...baseEnvironment(),
        [CONFIG_ENV.executable]: absolute("install", "mandelbulber2.exe"),
      }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INCOMPLETE_EXECUTABLE",
  );

  assert.throws(
    () =>
      loadConfigFromEnvironment({
        ...baseEnvironment(),
        [CONFIG_ENV.executableRoot]: absolute("install"),
        [CONFIG_ENV.executable]: absolute("install", "mandelbulber2.exe"),
        [CONFIG_ENV.executableSha256]: "not-a-hash",
      }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_HASH",
  );
});

test("rejects an executable outside its configured root", () => {
  assert.throws(
    () =>
      loadConfigFromEnvironment({
        ...baseEnvironment(),
        [CONFIG_ENV.executableRoot]: absolute("install"),
        [CONFIG_ENV.executable]: absolute("other", "mandelbulber2.exe"),
        [CONFIG_ENV.executableSha256]: "a".repeat(64),
      }),
    (error: unknown) =>
      error instanceof ConfigurationError && error.code === "CONFIG_EXECUTABLE_OUTSIDE_ROOT",
  );
});

test("validates the administrator capability profile", () => {
  const creative = loadConfigFromEnvironment({
    ...baseEnvironment(),
    [CONFIG_ENV.capabilityProfile]: "creative",
  });
  assert.equal(creative.capabilityProfile, "creative");
  assert.throws(
    () => loadConfigFromEnvironment({
      ...baseEnvironment(),
      [CONFIG_ENV.capabilityProfile]: "unrestricted",
    }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_PROFILE",
  );
});
test("production rendering is disabled by default and uses bounded defaults", () => {
  const config = loadConfigFromEnvironment(baseEnvironment());
  assert.equal(config.productionEnabled, false);
  assert.equal(config.dedicatedAccountConfirmed, false);
  assert.deepEqual(config.productionLimits, {
    maxDimension: 2048, maxPixels: 4_194_304, timeoutMs: 600_000,
    maxPngBytes: 256 * 1024 * 1024, memoryBytes: 4 * 1024 * 1024 * 1024,
    processLimit: 4, renderConcurrency: 1, workRootQuotaBytes: 10 * 1024 * 1024 * 1024,
  });
});

test("production enablement requires explicit profile, executable, supervisor, and account confirmation", () => {
  const complete = {
    ...baseEnvironment(),
    [CONFIG_ENV.capabilityProfile]: "production",
    [CONFIG_ENV.productionEnabled]: "true",
    [CONFIG_ENV.dedicatedAccountConfirmed]: "true",
    [CONFIG_ENV.executableRoot]: absolute("install"),
    [CONFIG_ENV.executable]: absolute("install", "mandelbulber2.exe"),
    [CONFIG_ENV.executableSha256]: "a".repeat(64),
    [CONFIG_ENV.supervisor]: absolute("native", "mandelbulber-supervisor.exe"),
    [CONFIG_ENV.supervisorSha256]: "b".repeat(64),
    [CONFIG_ENV.productionMaxDimension]: "1024",
    [CONFIG_ENV.productionMaxPixels]: "1048576",
    [CONFIG_ENV.productionTimeoutMs]: "300000",
  };
  const config = loadConfigFromEnvironment(complete);
  assert.equal(config.productionEnabled, true);
  assert.equal(config.productionLimits?.maxDimension, 1024);
  assert.equal(config.productionLimits?.timeoutMs, 300_000);
  assert.throws(
    () => loadConfigFromEnvironment({ ...complete, [CONFIG_ENV.dedicatedAccountConfirmed]: "false" }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_PROFILE",
  );
  assert.throws(
    () => loadConfigFromEnvironment({ ...complete, [CONFIG_ENV.productionMaxDimension]: "4097" }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_LIMIT",
  );
  assert.throws(
    () => loadConfigFromEnvironment({ ...complete, [CONFIG_ENV.productionMemoryBytes]: String(8 * 1024 * 1024 * 1024 + 1) }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INVALID_LIMIT",
  );
});
