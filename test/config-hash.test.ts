import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { CONFIG_ENV, ConfigurationError, loadConfigFromEnvironment } from "../src/config.js";

test("requires an executable SHA-256 whenever an executable is configured", () => {
  const root = path.resolve(path.parse(process.cwd()).root, "mandelbulber-config-hash-test");
  assert.throws(
    () => loadConfigFromEnvironment({
      [CONFIG_ENV.templateRoot]: path.join(root, "templates"),
      [CONFIG_ENV.workRoot]: path.join(root, "work"),
      [CONFIG_ENV.executableRoot]: path.join(root, "bin"),
      [CONFIG_ENV.executable]: path.join(root, "bin", "mandelbulber2.exe"),
    }),
    (error: unknown) => error instanceof ConfigurationError && error.code === "CONFIG_INCOMPLETE_EXECUTABLE",
  );
});
