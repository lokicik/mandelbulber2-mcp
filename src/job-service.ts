import { randomUUID } from "node:crypto";
import { z } from "zod";
import { ADAPTER_ID, profileAllows } from "./adapters.js";
import { AuditLogger } from "./audit-log.js";
import type { AuditRecord } from "./audit.js";
import type { ServerConfig } from "./config.js";
import { DIAGNOSTIC_CODES, POLICY, type BaseResult, type Diagnostic, type ToolName } from "./contracts.js";
import { createDiagnostic, internalFailureDiagnostic } from "./diagnostics.js";
import {
  PublicRenderJobSchema,
  RenderCancelOutputSchema,
  RenderStatusOutputSchema,
  RenderSubmitOutputSchema,
  type PublicRenderJob,
  type RenderCancelInput,
  type RenderStatusInput,
  type RenderSubmitInput,
} from "./job-contracts.js";
import { JobStore, RenderJobRecordSchema, type RenderJobRecord } from "./job-store.js";
import type { ManifestArtifact } from "./manifest.js";
import type { ToolService } from "./tool-service.js";
import { withWorkspaceLock } from "./workspace-lock.js";

type SubmitOutput = z.infer<typeof RenderSubmitOutputSchema>;
type StatusOutput = z.infer<typeof RenderStatusOutputSchema>;
type CancelOutput = z.infer<typeof RenderCancelOutputSchema>;

const SAFE_MESSAGES: Partial<Record<(typeof DIAGNOSTIC_CODES)[number], string>> = {
  POLICY_UNSUPPORTED_CAPABILITY: "The administrator capability ceiling does not allow persistent render jobs.",
  PATCH_STALE_HASH: "The submitted scene hash is stale.",
  WORKSPACE_STALE_REVISION: "The submitted workspace revision is stale.",
  VALIDATION_UNAPPROVED_DELTA: "The submitted scene no longer matches approved provenance.",
  JOB_NOT_FOUND: "The render job does not exist.",
  JOB_NOT_CANCELLABLE: "The render job is already terminal and cannot be cancelled.",
  JOB_INTERRUPTED: "The server recovered an interrupted render job. Its stale process identifier was not reused for termination.",
  JOB_PERSISTENCE_FAILED: "The render job record failed strict persistence validation.",
  ARTIFACT_UNEXPECTED_FILE: "The requested job output name is already reserved or present.",
};

function diagnosticFromError(error: unknown): Diagnostic {
  if (error instanceof Error && (DIAGNOSTIC_CODES as readonly string[]).includes(error.message)) {
    const code = error.message as (typeof DIAGNOSTIC_CODES)[number];
    return createDiagnostic("error", code, SAFE_MESSAGES[code] ?? "The render job operation was rejected.");
  }
  return internalFailureDiagnostic();
}

function publicJob(record: RenderJobRecord): PublicRenderJob {
  const { recordVersion: _recordVersion, fixedArgv: _fixedArgv, executableSha256: _hash, runningPid: _pid, ...value } = record;
  return PublicRenderJobSchema.parse(value);
}

function processForJob(process: NonNullable<Awaited<ReturnType<ToolService["render"]>>["process"]>) {
  return {
    started: process.started,
    exitCode: process.exitCode,
    durationMs: process.durationMs,
    timedOut: process.timedOut,
    stdout: process.stdout,
    stderr: process.stderr,
    stdoutTruncated: process.stdoutTruncated,
    stderrTruncated: process.stderrTruncated,
  };
}

export class JobService {
  private readonly queue: string[] = [];
  private readonly controllers = new Map<string, AbortController>();
  private readonly pidWrites = new Map<string, Promise<void>>();
  private readonly jobTails = new Map<string, Promise<void>>();
  private readonly active = new Map<string, Promise<void>>();
  private draining = false;
  private shuttingDown = false;

  private constructor(
    readonly config: ServerConfig,
    readonly renderService: ToolService,
    readonly store: JobStore,
    readonly audit: AuditLogger,
  ) {}

  static async create(config: ServerConfig, renderService: ToolService): Promise<JobService> {
    const store = await JobStore.create(renderService.policy);
    const service = new JobService(config, renderService, store, new AuditLogger(renderService.policy));
    await service.recover();
    service.schedule();
    return service;
  }

  private async execute<T extends BaseResult>(
    tool: ToolName,
    body: (operationId: string) => Promise<T>,
    outputSchema: { parse(value: unknown): T },
  ): Promise<T> {
    const operationId = randomUUID();
    await this.writeAudit({ schemaVersion: 1, timestamp: new Date().toISOString(), operationId, event: "started", tool, diagnosticCodes: [] });
    let result: T;
    try { result = await body(operationId); }
    catch (error) {
      result = outputSchema.parse({
        ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnosticFromError(error)],
      });
    }
    await this.writeAudit({
      schemaVersion: 1, timestamp: new Date().toISOString(), operationId,
      event: result.ok ? "completed" : "failed", tool, ok: result.ok,
      diagnosticCodes: result.diagnostics.map((diagnostic) => diagnostic.code),
    });
    return result;
  }

  private async writeAudit(record: AuditRecord): Promise<void> {
    await this.audit.write(record);
  }

  async submit(input: RenderSubmitInput): Promise<SubmitOutput> {
    return this.execute("render_submit", async (operationId) => {
      this.requireProduction();
      if (this.shuttingDown) throw new Error("POLICY_BUSY");
      if (this.config.executableSha256 === undefined) throw new Error("EXECUTABLE_UNAVAILABLE");
      const admitted = await this.renderService.scenes.requireProvenance(input.scenePath, input.expectedSha256);
      if (admitted.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
      const workspaceId = admitted.manifest.workspaceId;
      const output = `${input.outputName}.png`;
      const log = `${input.outputName}.log`;
      const existing = await this.renderService.policy.listWorkspaceOutput(workspaceId);
      if (existing.includes(output) || existing.includes(log)) throw new Error("ARTIFACT_UNEXPECTED_FILE");
      for (const job of await this.store.list()) {
        if ((job.state === "queued" || job.state === "running") && job.workspaceId === workspaceId && job.request.outputName === input.outputName) {
          throw new Error("ARTIFACT_UNEXPECTED_FILE");
        }
      }
      const jobId = randomUUID();
      const outputAbsolute = this.renderService.policy.managedPath(`workspaces/${workspaceId}/output/${output}`);
      const logAbsolute = this.renderService.policy.managedPath(`workspaces/${workspaceId}/output/${log}`);
      const record = RenderJobRecordSchema.parse({
        recordVersion: 1,
        jobId,
        workspaceId,
        state: "queued",
        progress: { phase: "queued", percent: 0 },
        adapterId: ADAPTER_ID,
        capabilityProfile: "production",
        scene: { path: input.scenePath, sha256: input.expectedSha256, revision: input.expectedRevision },
        request: {
          width: input.width, height: input.height, outputName: input.outputName,
          format: "png", timeoutMs: POLICY.renderTimeoutMs,
        },
        createdAt: new Date().toISOString(),
        cancellationRequested: false,
        diagnostics: [],
        fixedArgv: [
          "--nogui", "--no-cli-color", "--format", "png", "--res", `${input.width}x${input.height}`,
          "--output", outputAbsolute, "--logfilepath", logAbsolute, admitted.scene.absolutePath,
        ],
        executableSha256: this.config.executableSha256,
        runningPid: null,
      });
      await this.store.create(record);
      this.queue.push(jobId);
      this.schedule();
      return RenderSubmitOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(record),
      });
    }, RenderSubmitOutputSchema);
  }

  async status(input: RenderStatusInput): Promise<StatusOutput> {
    return this.execute("render_status", async (operationId) => {
      const record = await this.store.read(input.jobId);
      return RenderStatusOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(record),
      });
    }, RenderStatusOutputSchema);
  }

  async cancel(input: RenderCancelInput): Promise<CancelOutput> {
    return this.execute("render_cancel", async (operationId) => {
      await this.pidWrites.get(input.jobId)?.catch(() => undefined);
      let record = await this.withJobLock(input.jobId, async () => {
        let current = await this.store.read(input.jobId);
        if (current.state === "succeeded" || current.state === "failed" || current.state === "cancelled") {
          throw new Error("JOB_NOT_CANCELLABLE");
        }
        current = RenderJobRecordSchema.parse({ ...current, cancellationRequested: true });
        if (current.state === "queued") {
          const index = this.queue.indexOf(current.jobId);
          if (index >= 0) this.queue.splice(index, 1);
          current = RenderJobRecordSchema.parse({
            ...current, state: "cancelled", progress: { phase: "cancelled", percent: 100 },
            completedAt: new Date().toISOString(), runningPid: null,
          });
        }
        await this.store.replace(current);
        return current;
      });
      if (record.state === "running") {
        this.controllers.get(record.jobId)?.abort();
        await this.active.get(record.jobId);
        record = await this.store.read(record.jobId);
      }

      return RenderCancelOutputSchema.parse({
        ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(record),
      });
    }, RenderCancelOutputSchema);
  }
  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const [jobId, controller] of this.controllers) {
      await this.pidWrites.get(jobId)?.catch(() => undefined);
      await this.withJobLock(jobId, async () => {
        const record = await this.store.read(jobId);
        if (record.state === "running") {
          await this.store.replace(RenderJobRecordSchema.parse({ ...record, cancellationRequested: true }));
        }
      });
      controller.abort();
    }
    await Promise.allSettled(this.active.values());
  }

  private withJobLock<T>(jobId: string, body: () => Promise<T>): Promise<T> {
    const previous = this.jobTails.get(jobId) ?? Promise.resolve();
    const operation = previous.then(body);
    const settled = operation.then(() => undefined, () => undefined);
    this.jobTails.set(jobId, settled);
    void settled.then(() => {
      if (this.jobTails.get(jobId) === settled) this.jobTails.delete(jobId);
    });
    return operation;
  }

  private cleanupOutputs(record: RenderJobRecord): Promise<void> {
    return withWorkspaceLock(record.workspaceId, () =>
      this.renderService.policy.removeWorkspaceOutputs(record.workspaceId, [
        `${record.request.outputName}.png`, `${record.request.outputName}.log`,
      ]));
  }

  private requireProduction(): void {
    if (!profileAllows(this.config.capabilityProfile ?? "preview", "production")) {
      throw new Error("POLICY_UNSUPPORTED_CAPABILITY");
    }
  }

  private schedule(): void {
    if (this.draining || this.shuttingDown) return;
    this.draining = true;
    queueMicrotask(() => { void this.drain().catch(() => undefined); });
  }

  private async drain(): Promise<void> {
    try {
      while (!this.shuttingDown && this.active.size < POLICY.renderConcurrency && this.queue.length > 0) {
        const jobId = this.queue.shift();
        if (jobId === undefined) break;
        const work = this.runOne(jobId).finally(() => {
          this.active.delete(jobId);
          this.controllers.delete(jobId);
        });
        this.active.set(jobId, work);
        await work;
      }
    } finally {
      this.draining = false;
      if (!this.shuttingDown && this.queue.length > 0) this.schedule();
    }
  }

  private async runOne(jobId: string): Promise<void> {
    const started = await this.withJobLock(jobId, async () => {
      let current = await this.store.read(jobId);
      if (current.state !== "queued") return undefined;
      current = RenderJobRecordSchema.parse({
        ...current, state: "running", progress: { phase: "rendering", percent: 5 },
        startedAt: new Date().toISOString(), runningPid: null,
      });
      await this.store.replace(current);
      return current;
    });
    if (started === undefined) return;
    let record = started;
    const controller = new AbortController();
    this.controllers.set(jobId, controller);
    let pidPersistence = Promise.resolve();
    let artifactAdmitted = false;
    try {
      const result = await this.renderService.render({
        scenePath: record.scene.path,
        expectedSha256: record.scene.sha256,
        width: record.request.width,
        height: record.request.height,
        outputName: record.request.outputName,
      }, controller.signal, (pid) => {
        const pidWrite = this.withJobLock(jobId, async () => {
          const current = await this.store.read(jobId);
          if (current.state !== "running") return;
          record = RenderJobRecordSchema.parse({ ...current, runningPid: pid });
          await this.store.replace(record);
        });
        pidPersistence = pidWrite;
        this.pidWrites.set(jobId, pidWrite);
        void pidWrite.finally(() => {
          if (this.pidWrites.get(jobId) === pidWrite) this.pidWrites.delete(jobId);
        }).catch(() => undefined);
      }, false);
      await pidPersistence;
      await this.withJobLock(jobId, async () => {
        const current = await this.store.read(jobId);
        record = RenderJobRecordSchema.parse({
          ...current, progress: { phase: "verifying", percent: 90 }, runningPid: null,
          process: result.process === undefined ? undefined : processForJob(result.process),
          diagnostics: result.diagnostics,
        });
        await this.store.replace(record);

        if (record.cancellationRequested || controller.signal.aborted) {
          await this.cleanupOutputs(record);
          record = RenderJobRecordSchema.parse({
            ...record, state: "cancelled", progress: { phase: "cancelled", percent: 100 },
            completedAt: new Date().toISOString(), runningPid: null,
          });
        } else if (result.ok && result.artifacts?.[0] !== undefined) {
          const rendered = result.artifacts[0];
          const inputs: Array<Omit<ManifestArtifact, "artifactId" | "createdAt">> = [{
            kind: "image", logicalPath: rendered.path, sha256: rendered.sha256,
            sizeBytes: rendered.sizeBytes, mediaType: "image/png", sceneSha256: record.scene.sha256,
            width: rendered.width, height: rendered.height,
          }];
          if (result.process?.logPath !== undefined) {
            const log = await this.renderService.policy.readManaged(result.process.logPath);
            inputs.push({
              kind: "log", logicalPath: result.process.logPath, sha256: log.sha256,
              sizeBytes: log.bytes.length, mediaType: "text/plain", sceneSha256: record.scene.sha256,
            });
          }
          const admitted = await withWorkspaceLock(record.workspaceId, () =>
            this.renderService.foundation.recordArtifacts(inputs));
          const image = admitted.find((artifact) => artifact.kind === "image");
          if (image === undefined) throw new Error("JOB_PERSISTENCE_FAILED");
          artifactAdmitted = true;
          record = RenderJobRecordSchema.parse({
            ...record, state: "succeeded", progress: { phase: "complete", percent: 100 },
            completedAt: new Date().toISOString(), runningPid: null,
            artifact: {
              artifactId: image.artifactId,
              uri: `mandelbulber://workspace/${record.workspaceId}/artifact/${image.artifactId}`,
              sha256: rendered.sha256, sizeBytes: rendered.sizeBytes, mediaType: "image/png",
              width: rendered.width, height: rendered.height,
            },
          });
        } else {
          await this.cleanupOutputs(record);
          record = RenderJobRecordSchema.parse({
            ...record, state: "failed", progress: { phase: "failed", percent: 100 },
            completedAt: new Date().toISOString(), runningPid: null,
          });
        }
        await this.store.replace(record);
      });
    } catch (error) {
      await pidPersistence.catch(() => undefined);
      await this.withJobLock(jobId, async () => {
        const current = await this.store.read(jobId).catch(() => record);
        record = RenderJobRecordSchema.parse({
          ...current, cancellationRequested: current.cancellationRequested || controller.signal.aborted,
        });
        if (!artifactAdmitted) await this.cleanupOutputs(record).catch(() => undefined);
        const diagnostic = diagnosticFromError(error);
        const cancelled = record.cancellationRequested || controller.signal.aborted;
        record = RenderJobRecordSchema.parse({
          ...record, state: cancelled ? "cancelled" : "failed",
          progress: cancelled ? { phase: "cancelled", percent: 100 } : { phase: "failed", percent: 100 },
          completedAt: new Date().toISOString(), runningPid: null,
          diagnostics: [...record.diagnostics, diagnostic].slice(0, 100),
        });
        await this.store.replace(record);
      });
    }
  }
  private async recover(): Promise<void> {
    for (let record of await this.store.list()) {
      if (record.state === "running") {
        record = RenderJobRecordSchema.parse({
          ...record, state: "failed", progress: { phase: "failed", percent: 100 },
          completedAt: new Date().toISOString(), runningPid: null,
          diagnostics: [...record.diagnostics, createDiagnostic("error", "JOB_INTERRUPTED", SAFE_MESSAGES.JOB_INTERRUPTED as string)].slice(0, 100),
        });
        await this.store.replace(record);
      } else if (record.state === "queued") {
        if (profileAllows(this.config.capabilityProfile ?? "preview", "production")) this.queue.push(record.jobId);
        else {
          record = RenderJobRecordSchema.parse({
            ...record, state: "failed", progress: { phase: "failed", percent: 100 },
            completedAt: new Date().toISOString(),
            diagnostics: [...record.diagnostics, createDiagnostic("error", "POLICY_UNSUPPORTED_CAPABILITY", SAFE_MESSAGES.POLICY_UNSUPPORTED_CAPABILITY as string)].slice(0, 100),
          });
          await this.store.replace(record);
        }
      }
    }
  }
}
