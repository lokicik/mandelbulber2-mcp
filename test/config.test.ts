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