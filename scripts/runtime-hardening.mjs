import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { runProcess } from "../dist/src/process-runner.js";

const executable = process.env.MANDELBULBER_EXECUTABLE;
const sourceTemplate = process.env.MANDELBULBER_SOURCE_TEMPLATE;
const resultRoot = process.env.MANDELBULBER_HARDENING_ROOT;

if (executable === undefined || sourceTemplate === undefined || resultRoot === undefined) {
  throw new Error(
    "MANDELBULBER_EXECUTABLE, MANDELBULBER_SOURCE_TEMPLATE, and MANDELBULBER_HARDENING_ROOT are required.",
  );
}
for (const [name, value] of Object.entries({ executable, sourceTemplate, resultRoot })) {
  if (!path.isAbsolute(value)) throw new Error(`${name} must be an absolute path.`);
}

const runRoot = path.join(resultRoot, `run-${Date.now()}-${randomUUID()}`);
const workRoot = path.join(runRoot, "work");
const renderRoot = path.join(runRoot, "render");
const profileRoot = path.join(runRoot, "profile");
await mkdir(workRoot, { recursive: true });
await mkdir(renderRoot);
await mkdir(path.join(profileRoot, "AppData", "Roaming"), { recursive: true });
await mkdir(path.join(profileRoot, "AppData", "Local"), { recursive: true });
await mkdir(path.join(profileRoot, "Temp"), { recursive: true });

const scene = path.join(workRoot, "scene.fract");
await copyFile(sourceTemplate, scene);

const environment = {
  ...process.env,
  HOME: profileRoot,
  USERPROFILE: profileRoot,
  APPDATA: path.join(profileRoot, "AppData", "Roaming"),
  LOCALAPPDATA: path.join(profileRoot, "AppData", "Local"),
  TEMP: path.join(profileRoot, "Temp"),
  TMP: path.join(profileRoot, "Temp"),
  LANG: "C",
  LC_ALL: "C",
};

async function fileMetadata(filename) {
  try {
    const bytes = await readFile(filename);
    return {
      exists: true,
      sizeBytes: bytes.length,
      sha256: createHash("sha256").update(bytes).digest("hex"),
    };
  } catch (error) {
    if (error?.code === "ENOENT") return { exists: false };
    throw error;
  }
}

async function invoke(name, args, timeoutMs, artifact) {
  const processResult = await runProcess({
    command: executable,
    args,
    cwd: path.dirname(executable),
    env: environment,
    timeoutMs,
  });
  return {
    name,
    args,
    process: processResult,
    ...(artifact === undefined ? {} : { artifact: await fileMetadata(artifact) }),
  };
}

const results = [];

const badResolutionOutput = path.join(renderRoot, "bad-resolution.png");
results.push(await invoke(
  "invalid-resolution",
  ["--nogui", "--no-cli-color", "--format", "png", "--res", "0x48", "--output", badResolutionOutput, scene],
  20_000,
  badResolutionOutput,
));

const badFormatOutput = path.join(renderRoot, "bad-format.png");
results.push(await invoke(
  "invalid-format",
  ["--nogui", "--no-cli-color", "--format", "gif", "--res", "64x48", "--output", badFormatOutput, scene],
  20_000,
  badFormatOutput,
));

const missingSceneOutput = path.join(renderRoot, "missing-scene.png");
results.push(await invoke(
  "missing-scene",
  ["--nogui", "--no-cli-color", "--format", "png", "--res", "64x48", "--output", missingSceneOutput, path.join(workRoot, "missing.fract")],
  120_000,
  missingSceneOutput,
));

const unknownOverrideOutput = path.join(renderRoot, "unknown-override.png");
results.push(await invoke(
  "unknown-override",
  [
    "--nogui", "--no-cli-color", "--override", "definitely_unknown_parameter=1",
    "--format", "png", "--res", "64x48", "--output", unknownOverrideOutput, scene,
  ],
  120_000,
  unknownOverrideOutput,
));

const sourceText = await readFile(sourceTemplate, "utf8");
const newline = sourceText.includes("\r\n") ? "\r\n" : "\n";
const malformedScene = path.join(workRoot, "malformed.fract");
const malformedText = sourceText.replace(
  "[main_parameters]",
  `[main_parameters]${newline}definitely_unknown_parameter 1;`,
);
await writeFile(malformedScene, malformedText, "utf8");
const malformedOutput = path.join(renderRoot, "malformed.png");
results.push(await invoke(
  "malformed-scene",
  ["--nogui", "--no-cli-color", "--format", "png", "--res", "64x48", "--output", malformedOutput, malformedScene],
  120_000,
  malformedOutput,
));

const validTouchScene = path.join(workRoot, "touch-valid.fract");
await copyFile(scene, validTouchScene);
const validTouchBefore = await fileMetadata(validTouchScene);
const validTouchResult = await invoke("touch-valid", ["--touch", validTouchScene], 30_000, validTouchScene);
results.push({ ...validTouchResult, before: validTouchBefore });

const touchScene = path.join(workRoot, "touch-malformed.fract");
await copyFile(malformedScene, touchScene);
const touchBefore = await fileMetadata(touchScene);
const touchResult = await invoke("touch-malformed", ["--touch", touchScene], 30_000, touchScene);
const touchAfterText = await readFile(touchScene, "utf8");
results.push({
  ...touchResult,
  before: touchBefore,
  unknownRecordPresentAfter: touchAfterText.includes("definitely_unknown_parameter"),
});

const absentParent = path.join(runRoot, `absent-${randomUUID()}`);
const unavailableOutput = path.join(absentParent, "preview.png");
results.push(await invoke(
  "unavailable-output-parent",
  ["--nogui", "--no-cli-color", "--format", "png", "--res", "64x48", "--output", unavailableOutput, scene],
  120_000,
  unavailableOutput,
));

const logOutput = path.join(renderRoot, "log-routing.png");
const requestedLog = path.join(renderRoot, "requested.log");
const logResult = await invoke(
  "requested-log-routing",
  [
    "--nogui", "--no-cli-color", "--format", "png", "--res", "64x48",
    "--output", logOutput, "--logfilepath", requestedLog, scene,
  ],
  120_000,
  logOutput,
);
results.push({ ...logResult, requestedLog: await fileMetadata(requestedLog) });

const report = {
  schemaVersion: 1,
  createdAt: new Date().toISOString(),
  executable: await fileMetadata(executable),
  template: await fileMetadata(sourceTemplate),
  runRoot,
  results,
};
const reportPath = path.join(runRoot, "runtime-hardening-report.json");
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");

const summary = results.map((result) => ({
  name: result.name,
  started: result.process.started,
  exitCode: result.process.exitCode,
  timedOut: result.process.timedOut,
  artifactExists: result.artifact?.exists,
  artifactSizeBytes: result.artifact?.sizeBytes,
  requestedLogExists: result.requestedLog?.exists,
  unknownRecordPresentAfter: result.unknownRecordPresentAfter,
}));

process.stdout.write(`${JSON.stringify({ reportPath, summary }, null, 2)}\n`);
