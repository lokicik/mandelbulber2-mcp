import { randomUUID } from "node:crypto";
import { z } from "zod";
import { profileAllows } from "./adapters.js";
import { AuditLogger } from "./audit-log.js";
import type { AuditRecord } from "./audit.js";
import type { ServerConfig } from "./config.js";
import {
  DIAGNOSTIC_CODES,
  FractCloneOutputSchema,
  FractInspectOutputSchema,
  FractPatchSafeOutputSchema,
  FractRenderPreviewOutputSchema,
  FractValidateOutputSchema,
  MandelbulberProbeOutputSchema,
  type Diagnostic,
  type FractCloneInput,
  type FractInspectInput,
  type FractPatchSafeInput,
  type FractRenderPreviewInput,
  type FractValidateInput,
  type ToolName,
} from "./contracts.js";
import { createDiagnostic, internalFailureDiagnostic } from "./diagnostics.js";
import { FractError } from "./fract.js";
import { FoundationStore } from "./foundation-store.js";
import type { ManifestArtifact } from "./manifest.js";
import { FilesystemPolicy, PolicyError } from "./fs-policy.js";
import { IMPLEMENTATION_BASELINE_COMMIT, MandelbulberRuntime } from "./mandelbulber.js";
import type { ProcessExecutor, RenderExecutionPolicy } from "./mandelbulber.js";
import type { ProcessResult } from "./process-runner.js";
import { SceneStore } from "./scene-store.js";
import { withWorkspaceLock } from "./workspace-lock.js";

type ProbeOutput = z.infer<typeof MandelbulberProbeOutputSchema>;
type InspectOutput = z.infer<typeof FractInspectOutputSchema>;
type CloneOutput = z.infer<typeof FractCloneOutputSchema>;
type PatchOutput = z.infer<typeof FractPatchSafeOutputSchema>;
type ValidateOutput = z.infer<typeof FractValidateOutputSchema>;
type RenderOutput = z.infer<typeof FractRenderPreviewOutputSchema>;
type ToolOutput = ProbeOutput | InspectOutput | CloneOutput | PatchOutput | ValidateOutput | RenderOutput;

const SAFE_MESSAGES: Partial<Record<(typeof DIAGNOSTIC_CODES)[number], string>> = {
  PATH_INVALID_LOGICAL: "The requested logical path is invalid.",
  PATH_ESCAPE: "The requested path escaped its configured root.",
  PATH_LINK_REJECTED: "A symbolic link, junction, or file-identity change was rejected.",
  PATH_WRONG_TYPE: "A required path is missing or has the wrong file type.",
  SCENE_INVALID_HEADER: "The scene does not have a supported Mandelbulber settings header.",
  SCENE_UNSUPPORTED_VERSION: "The scene version is newer than the supported 2.34 baseline.",
  SCENE_MALFORMED_RECORD: "The scene contains a malformed record.",
  SCENE_DUPLICATE_RECORD: "A targeted scene record is missing or duplicated.",
  SCENE_RESOURCE_LIMIT: "The scene exceeds a configured resource limit.",
  PATCH_STALE_HASH: "The expected scene hash is stale.",
  PATCH_INVALID_VALUE: "A targeted record does not contain a canonical safe value.",
  VALIDATION_FAILED: "The scene failed the static MVP validation subset.",
  VALIDATION_UNAPPROVED_DELTA: "The scene cannot be reproduced from its trusted template and approved edit manifest.",
  VALIDATION_UNSAFE_CONTENT: "The scene contains a runtime script or other unsupported content.",
  EXECUTABLE_UNAVAILABLE: "The configured Mandelbulber executable is unavailable or unapproved.",
  EXECUTABLE_IDENTITY_CHANGED: "The Mandelbulber executable does not match its configured identity.",
  EXECUTABLE_VERSION_MISMATCH: "The executable did not report the exact supported Mandelbulber 2.34 version.",
  PROCESS_SPAWN_FAILED: "Mandelbulber could not be started.",
  PROCESS_TIMEOUT: "Mandelbulber exceeded the operation timeout and its process tree was terminated.",
  PROCESS_NONZERO_EXIT: "Mandelbulber exited with a nonzero code.",
  PROCESS_OUTPUT_TRUNCATED: "Process output exceeded the capture limit and was truncated.",
  ARTIFACT_MISSING: "Mandelbulber did not create the requested PNG.",
  ARTIFACT_INVALID_PNG: "The output is not a structurally valid PNG preview.",
  ARTIFACT_DIMENSION_MISMATCH: "The PNG dimensions do not match the requested preview dimensions.",
  ARTIFACT_UNEXPECTED_FILE: "The render created an unexpected file in the managed output directory.",
  POLICY_BUSY: "The configured render concurrency limit is currently in use.",
  POLICY_QUOTA_EXCEEDED: "A managed storage quota was exceeded.",
  SUPERVISOR_HOST_UNSAFE: "Production rendering requires a non-elevated process, NTFS/reparse-free roots, writable work storage, and non-writable executable/template roots.",
};

function diagnosticFromError(error: unknown): Diagnostic {
  if (error instanceof PolicyError || error instanceof FractError) {
    return createDiagnostic("error", error.code, SAFE_MESSAGES[error.code] ?? error.message);
  }
  if (error instanceof Error && (DIAGNOSTIC_CODES as readonly string[]).includes(error.message)) {
    const code = error.message as (typeof DIAGNOSTIC_CODES)[number];
    return createDiagnostic("error", code, SAFE_MESSAGES[code] ?? "The operation was rejected.");
  }
  return internalFailureDiagnostic();
}

function processMetadata(process: ProcessResult, logPath?: string): NonNullable<ProbeOutput["process"]> {
  return {
    started: process.started,
    exitCode: process.exitCode,
    durationMs: process.durationMs,
    timedOut: process.timedOut,
    stdout: process.stdout,
    stderr: process.stderr,
    stdoutTruncated: process.stdoutTruncated,
    stderrTruncated: process.stderrTruncated,
    ...(logPath === undefined ? {} : { logPath }),
  };
}

function sceneMetadata(file: { logicalPath: string; sha256: string; bytes: Buffer }): NonNullable<InspectOutput["scene"]> {
  return { path: file.logicalPath, sha256: file.sha256, sizeBytes: file.bytes.length };
}

export class ToolService {
  private constructor(
    readonly policy: FilesystemPolicy,
    readonly scenes: SceneStore,
    readonly foundation: FoundationStore,
    readonly runtime: MandelbulberRuntime,
    readonly audit: AuditLogger,
  ) {}

  static async create(
    config: ServerConfig,
    execute?: ProcessExecutor,
    hostCheckExecute?: ProcessExecutor,
  ): Promise<ToolService> {
    const policy = await FilesystemPolicy.create(config);
    const scenes = new SceneStore(policy);
    const runtime = execute === undefined
      ? new MandelbulberRuntime(config, policy)
      : new MandelbulberRuntime(config, policy, execute, hostCheckExecute);
    return new ToolService(
      policy, scenes, new FoundationStore(policy, scenes),
      runtime, new AuditLogger(policy),
    );
  }

  private async execute<T extends ToolOutput>(
    tool: ToolName,
    body: (operationId: string) => Promise<T>,
    failure: (operationId: string, diagnostic: Diagnostic) => T,
  ): Promise<T> {
    const operationId = randomUUID();
    await this.writeAudit({ schemaVersion: 1, timestamp: new Date().toISOString(), operationId, event: "started", tool, diagnosticCodes: [] });
    let result: T;
    try { result = await body(operationId); }
    catch (error) { result = failure(operationId, diagnosticFromError(error)); }
    await this.writeAudit({
      schemaVersion: 1, timestamp: new Date().toISOString(), operationId,
      event: result.ok ? "completed" : "failed", tool, ok: result.ok,
      diagnosticCodes: result.diagnostics.map((diagnostic) => diagnostic.code),
      ...(result.scene === undefined ? {} : { sceneSha256: result.scene.sha256 }),
      ...(result.artifacts?.[0] === undefined ? {} : { artifactSha256: result.artifacts[0].sha256 }),
    });
    return result;
  }

  private async writeAudit(record: AuditRecord): Promise<void> {
    await this.audit.write(record);
  }

  async probe(): Promise<ProbeOutput> {
    const animationConfigured = profileAllows(this.runtime.config.capabilityProfile ?? "preview", "advanced") &&
      this.runtime.config.encoderRoot !== undefined && this.runtime.config.ffmpeg !== undefined && this.runtime.config.ffmpegSha256 !== undefined &&
      this.runtime.config.ffprobe !== undefined && this.runtime.config.ffprobeSha256 !== undefined &&
      this.runtime.config.supervisor !== undefined && this.runtime.config.supervisorSha256 !== undefined;
    const build = (operationId: string, diagnostic?: Diagnostic): ProbeOutput => MandelbulberProbeOutputSchema.parse({
      ok: diagnostic === undefined,
      operationId,
      mandelbulberVersion: diagnostic === undefined ? "2.34" : null,
      diagnostics: diagnostic === undefined ? [] : [diagnostic],
      probe: {
        available: diagnostic === undefined,
        configuredPathId: null,
        versionOutput: "",
        versionMatched: diagnostic === undefined,
        implementationBaselineCommit: IMPLEMENTATION_BASELINE_COMMIT,
        executableSha256: null,
        build: { openclEvidence: "unknown", mvpMode: "cpu-only" },
        capabilities: { inspect: true, targetedPatch: true, staticValidation: true, stillPreview: diagnostic === undefined, animations: false, queues: false, netrender: false, gpu: false },
      },
    });
    return this.execute("mandelbulber_probe", async (operationId) => {
      const probe = await this.runtime.probe();
      const diagnostics: Diagnostic[] = [];
      if (probe.process?.stdoutTruncated || probe.process?.stderrTruncated) diagnostics.push(createDiagnostic("warning", "PROCESS_OUTPUT_TRUNCATED", SAFE_MESSAGES.PROCESS_OUTPUT_TRUNCATED as string, "process"));
      if (!probe.versionMatched) {
        const code = probe.process === undefined ? (probe.admissionError ?? "EXECUTABLE_UNAVAILABLE") : probe.process.timedOut ? "PROCESS_TIMEOUT" : !probe.process.started ? "PROCESS_SPAWN_FAILED" : probe.process.exitCode !== 0 ? "PROCESS_NONZERO_EXIT" : "EXECUTABLE_VERSION_MISMATCH";
        diagnostics.push(createDiagnostic("error", code, SAFE_MESSAGES[code] as string, "process"));
      }
      return MandelbulberProbeOutputSchema.parse({
        ok: probe.versionMatched,
        operationId,
        mandelbulberVersion: probe.versionMatched ? "2.34" : null,
        diagnostics,
        ...(probe.process === undefined ? {} : { process: processMetadata(probe.process) }),
        probe: {
          available: probe.available, configuredPathId: probe.configuredPathId,
          versionOutput: probe.versionOutput, versionMatched: probe.versionMatched,
          implementationBaselineCommit: IMPLEMENTATION_BASELINE_COMMIT,
          executableSha256: probe.executableSha256,
          build: { openclEvidence: probe.openclEvidence, mvpMode: "cpu-only" },
          capabilities: { inspect: true, targetedPatch: true, staticValidation: true, stillPreview: probe.versionMatched, animations: probe.versionMatched && animationConfigured, queues: false, netrender: false, gpu: false },
        },
      });
    }, build);
  }

  async inspect(input: FractInspectInput): Promise<InspectOutput> {
    return this.execute("fract_inspect", async (operationId) => {
      const { file, parsed } = await this.scenes.inspect(input.scenePath);
      return FractInspectOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [], scene: sceneMetadata(file),
        inspection: {
          header: parsed.header,
          sections: parsed.sections.map((section) => ({
            name: section.name, line: section.line,
            records: section.records.map((record) => ({ name: record.name, rawValue: record.rawValue, line: record.line, scriptPresent: record.scriptPresent })),
          })),
          duplicateKeys: parsed.duplicateKeys,
          validationStrength: "lexical",
        },
      });
    }, (operationId, diagnostic) => FractInspectOutputSchema.parse({ ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnostic] }));
  }

  async clone(input: FractCloneInput): Promise<CloneOutput> {
    return this.execute("fract_clone", async (operationId) => {
      const result = await this.scenes.clone(input.templatePath, input.destinationName);
      return FractCloneOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [], scene: sceneMetadata(result.scene),
        clone: {
          workspaceId: result.workspaceId, templatePath: input.templatePath,
          templateSha256: result.template.sha256, destinationSha256: result.scene.sha256,
          bytesIdentical: result.template.bytes.equals(result.scene.bytes), manifestVersion: result.manifest.manifestVersion,
        },
      });
    }, (operationId, diagnostic) => FractCloneOutputSchema.parse({ ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnostic] }));
  }

  async patch(input: FractPatchSafeInput): Promise<PatchOutput> {
    return this.execute("fract_patch_safe", async (operationId) => {
      const result = await this.scenes.patch(input);
      return FractPatchSafeOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: null, diagnostics: [], scene: sceneMetadata(result.scene),
        patch: {
          previousSha256: result.previousSha256, newSha256: result.scene.sha256,
          revision: result.revision, edits: result.edits, unrelatedBytesPreserved: true,
        },
      });
    }, (operationId, diagnostic) => FractPatchSafeOutputSchema.parse({ ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnostic] }));
  }

  async validate(input: FractValidateInput): Promise<ValidateOutput> {
    return this.execute("fract_validate", async (operationId) => {
      const result = await this.scenes.validate(input.scenePath, input.expectedSha256);
      const valid = result.checks.every((check) => check.passed);
      const diagnostics = valid ? [] : [createDiagnostic("error", "VALIDATION_FAILED", SAFE_MESSAGES.VALIDATION_FAILED as string, "static-validator")];
      return FractValidateOutputSchema.parse({
        ok: valid, operationId, mandelbulberVersion: null, diagnostics, scene: sceneMetadata(result.scene),
        validation: { validForMvpPreview: valid, validationStrength: "static-subset", checks: result.checks },
      });
    }, (operationId, diagnostic) => FractValidateOutputSchema.parse({ ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnostic] }));
  }

  async render(
    input: FractRenderPreviewInput,
    signal?: AbortSignal,
    onSpawn?: (pid: number) => void,
    recordArtifacts = true,
    executionPolicy?: RenderExecutionPolicy,
  ): Promise<RenderOutput> {
    const workspaceId = input.scenePath.split("/")[1];
    if (workspaceId === undefined) throw new Error("PATH_INVALID_LOGICAL");
    return withWorkspaceLock(workspaceId, () => this.renderUnlocked(input, signal, onSpawn, recordArtifacts, executionPolicy));
  }

  private async renderUnlocked(
    input: FractRenderPreviewInput,
    signal?: AbortSignal,
    onSpawn?: (pid: number) => void,
    recordArtifacts = true,
    executionPolicy?: RenderExecutionPolicy,
  ): Promise<RenderOutput> {
    const failure = (operationId: string, diagnostic: Diagnostic): RenderOutput => FractRenderPreviewOutputSchema.parse({
      ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnostic],
      render: { requestedWidth: input.width, requestedHeight: input.height, format: "png", validationStrength: "static-subset" },
    });
    return this.execute("fract_render_preview", async (operationId) => {
      const validated = await this.scenes.validate(input.scenePath, input.expectedSha256);
      if (!validated.checks.every((check) => check.passed)) throw new Error("VALIDATION_FAILED");
      const workspaceId = input.scenePath.split("/")[1] as string;
      const result = await this.runtime.render({
        workspaceId, sceneAbsolutePath: validated.scene.absolutePath,
        width: input.width, height: input.height, outputName: input.outputName,
        ...(signal === undefined ? {} : { signal }),
        ...(onSpawn === undefined ? {} : { onSpawn }),
        ...(executionPolicy === undefined ? {} : { executionPolicy }),
      });
      const diagnostics: Diagnostic[] = [];
      if (result.process.stdoutTruncated || result.process.stderrTruncated) diagnostics.push(createDiagnostic("warning", "PROCESS_OUTPUT_TRUNCATED", SAFE_MESSAGES.PROCESS_OUTPUT_TRUNCATED as string, "process"));
      if (result.process.timedOut) diagnostics.push(createDiagnostic("error", "PROCESS_TIMEOUT", SAFE_MESSAGES.PROCESS_TIMEOUT as string, "process"));
      else if (!result.process.started) diagnostics.push(createDiagnostic("error", "PROCESS_SPAWN_FAILED", SAFE_MESSAGES.PROCESS_SPAWN_FAILED as string, "process"));
      else if (result.process.exitCode !== 0) diagnostics.push(createDiagnostic("error", "PROCESS_NONZERO_EXIT", SAFE_MESSAGES.PROCESS_NONZERO_EXIT as string, "process"));
      if (result.unexpectedFiles.length > 0) diagnostics.push(createDiagnostic("error", "ARTIFACT_UNEXPECTED_FILE", SAFE_MESSAGES.ARTIFACT_UNEXPECTED_FILE as string));
      if (result.artifactFile === undefined) diagnostics.push(createDiagnostic("error", "ARTIFACT_MISSING", SAFE_MESSAGES.ARTIFACT_MISSING as string));
      if (result.artifactError !== undefined) diagnostics.push(createDiagnostic("error", result.artifactError, SAFE_MESSAGES[result.artifactError] as string));
      if (!result.logExists) diagnostics.push(createDiagnostic("warning", "ARTIFACT_MISSING", "Mandelbulber did not create the requested diagnostic log; PNG verification is unaffected."));
      const ok = diagnostics.every((diagnostic) => diagnostic.severity !== "error") && result.png !== undefined && result.artifactFile !== undefined;
      const cleanupExpectedOutputs = () => this.policy.removeWorkspaceOutputs(workspaceId, [
        `${input.outputName}.png`, `${input.outputName}.log`,
      ]);
      if (!ok) {
        await cleanupExpectedOutputs();
      }
      if (ok && result.png !== undefined && result.artifactFile !== undefined && recordArtifacts) {
        const artifacts: Array<Omit<ManifestArtifact, "artifactId" | "createdAt">> = [{
          kind: "image", logicalPath: result.pngLogicalPath, sha256: result.png.sha256,
          sizeBytes: result.png.sizeBytes, mediaType: "image/png",
          sceneSha256: validated.scene.sha256, width: result.png.width, height: result.png.height,
        }];
        if (result.logExists) {
          const log = await this.policy.readManaged(result.logLogicalPath);
          artifacts.push({
            kind: "log", logicalPath: result.logLogicalPath, sha256: log.sha256,
            sizeBytes: log.bytes.length, mediaType: "text/plain", sceneSha256: validated.scene.sha256,
          });
        }
        try {
          await this.foundation.recordArtifacts(artifacts);
        } catch (error) {
          await cleanupExpectedOutputs().catch(() => undefined);
          throw error;
        }
      }
      return FractRenderPreviewOutputSchema.parse({
        ok, operationId, mandelbulberVersion: "2.34", diagnostics, scene: sceneMetadata(validated.scene),
        process: processMetadata(result.process, ok && result.logExists ? result.logLogicalPath : undefined),
        ...(!ok || result.png === undefined || result.artifactFile === undefined ? {} : { artifacts: [{
          path: result.pngLogicalPath, sha256: result.png.sha256, sizeBytes: result.png.sizeBytes,
          mediaType: "image/png", width: result.png.width, height: result.png.height,
        }] }),
        render: { requestedWidth: input.width, requestedHeight: input.height, format: "png", validationStrength: "static-subset" },
      });
    }, failure);
  }
}
