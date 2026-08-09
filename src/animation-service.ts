import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { ADAPTER_ID, profileAllows } from "./adapters.js";
import { AuditLogger } from "./audit-log.js";
import type { AuditRecord } from "./audit.js";
import {
  AnimationCancelOutputSchema,
  AnimationStatusOutputSchema,
  AnimationSubmitInputSchema,
  AnimationSubmitOutputSchema,
  PublicAnimationJobSchema,
  type AnimationCancelInput,
  type AnimationStatusInput,
  type AnimationSubmitInput,
  type PublicAnimationJob,
} from "./animation-contracts.js";
import { buildAnimationFrame, sampleAnimation } from "./animation-keyframes.js";
import { AnimationJobRecordSchema, AnimationStore, AnimationTransactionSchema, type AnimationJobRecord } from "./animation-store.js";
import type { ServerConfig } from "./config.js";
import { DIAGNOSTIC_CODES, type BaseResult, type Diagnostic, type ToolName } from "./contracts.js";
import { createDiagnostic, internalFailureDiagnostic } from "./diagnostics.js";
import type { ToolService } from "./tool-service.js";
import type { ManifestArtifact } from "./manifest.js";
import { withWorkspaceLock } from "./workspace-lock.js";

type SubmitOutput = z.infer<typeof AnimationSubmitOutputSchema>;
type StatusOutput = z.infer<typeof AnimationStatusOutputSchema>;
type CancelOutput = z.infer<typeof AnimationCancelOutputSchema>;
type AnimationArtifact = NonNullable<PublicAnimationJob["artifact"]>;
type AnimationProcess = NonNullable<PublicAnimationJob["process"]>;
type ProgressPhase = "rendering" | "encoding" | "verifying" | "admitting";

export interface AnimationExecutionResult {
  readonly preparedArtifact: ManifestArtifact;
  readonly process?: AnimationProcess;
  readonly diagnostics: readonly Diagnostic[];
}

export interface AnimationExecutor {
  admit(): Promise<void>;
  execute(record: AnimationJobRecord, callbacks: {
    readonly signal: AbortSignal;
    readonly onSpawn: (pid: number) => void;
    readonly onProgress: (phase: ProgressPhase, completedFrames: number) => void;
  }): Promise<AnimationExecutionResult>;
  verifyPrepared(record: AnimationJobRecord, artifact: ManifestArtifact): Promise<void>;
  cleanup(record: AnimationJobRecord, keepFinal?: boolean): Promise<void>;
}

const unavailableExecutor: AnimationExecutor = {
  async admit() { throw new Error("ENCODER_UNAVAILABLE"); },
  async execute() { throw new Error("ENCODER_UNAVAILABLE"); },
  async verifyPrepared() { throw new Error("ENCODER_UNAVAILABLE"); },
  async cleanup() {},
};

const SAFE_MESSAGES: Partial<Record<(typeof DIAGNOSTIC_CODES)[number], string>> = {
  POLICY_UNSUPPORTED_CAPABILITY: "The administrator has not enabled finite animations.",
  PATCH_STALE_HASH: "The submitted scene hash is stale.",
  WORKSPACE_STALE_REVISION: "The submitted workspace revision is stale.",
  VALIDATION_UNAPPROVED_DELTA: "The submitted scene no longer matches approved provenance.",
  VALIDATION_UNSAFE_CONTENT: "An animation target record is scripted or otherwise unsafe.",
  SCENE_DUPLICATE_RECORD: "Every animation target record must exist exactly once.",
  PATCH_UNSUPPORTED_PARAMETER: "A referenced light or material is not fully reviewed and defined.",
  JOB_NOT_FOUND: "The animation job does not exist.",
  JOB_NOT_CANCELLABLE: "The animation job is already terminal.",
  JOB_PERSISTENCE_FAILED: "The animation job record failed strict persistence validation.",
  JOB_IDEMPOTENCY_CONFLICT: "The idempotency key was already used for a different animation.",
  ENCODER_UNAVAILABLE: "The administrator-configured animation encoder is unavailable.",
  ENCODER_IDENTITY_CHANGED: "An animation encoder binary no longer matches its reviewed hash.",
  ANIMATION_INTERRUPTED: "The server recovered an interrupted animation without exposing partial output.",
  ARTIFACT_UNEXPECTED_FILE: "The animation output name is already reserved or present.",
};

function diagnosticFromError(error: unknown): Diagnostic {
  if (error instanceof Error && (DIAGNOSTIC_CODES as readonly string[]).includes(error.message)) {
    const code = error.message as (typeof DIAGNOSTIC_CODES)[number];
    return createDiagnostic("error", code, SAFE_MESSAGES[code] ?? "The animation operation was rejected.");
  }
  return internalFailureDiagnostic();
}

function publicJob(record: AnimationJobRecord): PublicAnimationJob {
  const {
    recordVersion: _version, timeline: _timeline, requestSha256: _requestSha256,
    idempotencyKey: _idempotencyKey, submissionOperationId: _operationId, runningPid: _runningPid,
    ...value
  } = record;
  return PublicAnimationJobSchema.parse(value);
}

function requestHash(input: z.output<typeof AnimationSubmitInputSchema>): string {
  return createHash("sha256").update(JSON.stringify(input)).digest("hex");
}

function publicArtifact(workspaceId: string, artifact: ManifestArtifact): AnimationArtifact {
  if (artifact.kind !== "video" || artifact.mediaType !== "video/mp4" || artifact.width === undefined || artifact.height === undefined ||
      artifact.durationMs === undefined || artifact.fps === undefined || artifact.frameCount === undefined) throw new Error("JOB_TRANSACTION_FAILED");
  return {
    artifactId: artifact.artifactId, uri: `mandelbulber://workspace/${workspaceId}/artifact/${artifact.artifactId}`,
    sha256: artifact.sha256, sizeBytes: artifact.sizeBytes, mediaType: "video/mp4",
    width: artifact.width, height: artifact.height, durationMs: artifact.durationMs, fps: artifact.fps, frameCount: artifact.frameCount,
  };
}

export class AnimationService {
  private readonly queue: string[] = [];
  private readonly controllers = new Map<string, AbortController>();
  private readonly active = new Map<string, Promise<void>>();
  private readonly tails = new Map<string, Promise<void>>();
  private shuttingDown = false;

  private constructor(
    readonly config: ServerConfig,
    readonly tools: ToolService,
    readonly store: AnimationStore,
    readonly executor: AnimationExecutor,
    readonly audit: AuditLogger,
  ) {}

  static async create(config: ServerConfig, tools: ToolService, executor: AnimationExecutor = unavailableExecutor): Promise<AnimationService> {
    const store = await AnimationStore.create(tools.policy);
    await store.pruneTerminal(Date.now() - (config.jobRetentionDays ?? 30) * 86_400_000);
    const service = new AnimationService(config, tools, store, executor, new AuditLogger(tools.policy));
    await service.recover();
    service.schedule();
    return service;
  }

  async submit(rawInput: AnimationSubmitInput): Promise<SubmitOutput> {
    return this.executeTool("animation_submit", async (operationId) => {
      const input = AnimationSubmitInputSchema.parse(rawInput);
      if (!profileAllows(this.config.capabilityProfile ?? "preview", "advanced")) throw new Error("POLICY_UNSUPPORTED_CAPABILITY");
      if (this.shuttingDown) throw new Error("POLICY_BUSY");
      await this.executor.admit();
      const admitted = await this.tools.scenes.requireProvenance(input.scenePath, input.expectedSha256);
      if (admitted.manifest.scene.revision !== input.expectedRevision) throw new Error("WORKSPACE_STALE_REVISION");
      const frameCount = input.durationSeconds * input.fps;
      buildAnimationFrame(admitted.scene.bytes, sampleAnimation(input, 0));
      buildAnimationFrame(admitted.scene.bytes, sampleAnimation(input, frameCount - 1));
      const normalizedHash = requestHash(input);
      const jobs = await this.store.list();
      if (input.idempotencyKey !== undefined) {
        const prior = jobs.find((job) => job.workspaceId === admitted.manifest.workspaceId && job.idempotencyKey === input.idempotencyKey);
        if (prior !== undefined) {
          if (prior.requestSha256 !== normalizedHash) throw new Error("JOB_IDEMPOTENCY_CONFLICT");
          return AnimationSubmitOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(prior) });
        }
      }
      const expectedOutput = `${input.outputName}.mp4`;
      if ((await this.tools.policy.listWorkspaceOutput(admitted.manifest.workspaceId)).includes(expectedOutput) ||
          jobs.some((job) => ["queued", "running"].includes(job.state) && job.workspaceId === admitted.manifest.workspaceId && job.request.outputName === input.outputName)) {
        throw new Error("ARTIFACT_UNEXPECTED_FILE");
      }
      const jobId = randomUUID();
      const record = AnimationJobRecordSchema.parse({
        recordVersion: 1, jobId, workspaceId: admitted.manifest.workspaceId, state: "queued",
        progress: { phase: "queued", percent: 0, completedFrames: 0, totalFrames: frameCount },
        adapterId: ADAPTER_ID, capabilityProfile: "advanced",
        scene: { path: input.scenePath, sha256: input.expectedSha256, revision: input.expectedRevision },
        request: {
          width: input.width, height: input.height, durationSeconds: input.durationSeconds, fps: input.fps,
          frameCount, outputName: input.outputName, cameraKeyframes: input.camera.keyframes.length,
          lightIds: input.lights.map((track) => track.lightId), materialIds: input.materials.map((track) => track.materialId),
          formulaSlots: input.formulas.map((track) => track.slot),
          format: "video/mp4", timeoutMs: 900_000,
        },
        timeline: { camera: input.camera, lights: input.lights, materials: input.materials, formulas: input.formulas },
        createdAt: new Date().toISOString(), cancellationRequested: false, diagnostics: [],
        requestSha256: normalizedHash, submissionOperationId: operationId, runningPid: null,
        ...(input.idempotencyKey === undefined ? {} : { idempotencyKey: input.idempotencyKey }),
      });
      await this.store.create(record);
      this.queue.push(jobId); this.schedule();
      return AnimationSubmitOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(record) });
    }, AnimationSubmitOutputSchema);
  }

  async status(input: AnimationStatusInput): Promise<StatusOutput> {
    return this.executeTool("animation_status", async (operationId) => AnimationStatusOutputSchema.parse({
      ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(await this.store.read(input.jobId)),
    }), AnimationStatusOutputSchema);
  }

  async cancel(input: AnimationCancelInput): Promise<CancelOutput> {
    return this.executeTool("animation_cancel", async (operationId) => {
      let record = await this.withLock(input.jobId, async () => {
        let current = await this.store.read(input.jobId);
        if (["succeeded", "failed", "cancelled"].includes(current.state)) throw new Error("JOB_NOT_CANCELLABLE");
        current = AnimationJobRecordSchema.parse({ ...current, cancellationRequested: true });
        if (current.state === "queued") {
          const index = this.queue.indexOf(current.jobId); if (index >= 0) this.queue.splice(index, 1);
          current = AnimationJobRecordSchema.parse({
            ...current, state: "cancelled", progress: { ...current.progress, phase: "cancelled", percent: 100 },
            completedAt: new Date().toISOString(), runningPid: null,
          });
        }
        await this.store.replace(current); return current;
      });
      if (record.state === "running") {
        this.controllers.get(record.jobId)?.abort();
        await this.active.get(record.jobId); record = await this.store.read(record.jobId);
      }
      return AnimationCancelOutputSchema.parse({ ok: true, operationId, mandelbulberVersion: "2.34", diagnostics: [], job: publicJob(record) });
    }, AnimationCancelOutputSchema);
  }

  async shutdown(): Promise<void> {
    this.shuttingDown = true;
    for (const controller of this.controllers.values()) controller.abort();
    await Promise.allSettled(this.active.values());
  }

  private schedule(): void {
    if (this.shuttingDown || this.active.size > 0 || this.queue.length === 0) return;
    const jobId = this.queue.shift(); if (jobId === undefined) return;
    const work = this.runOne(jobId).finally(() => { this.active.delete(jobId); this.schedule(); });
    this.active.set(jobId, work);
  }

  private async runOne(jobId: string): Promise<void> {
    let record = await this.withLock(jobId, async () => {
      const current = await this.store.read(jobId);
      if (current.state !== "queued") return current;
      const running = AnimationJobRecordSchema.parse({
        ...current, state: "running", progress: { ...current.progress, phase: "rendering", percent: 1 },
        startedAt: new Date().toISOString(), runningPid: null,
      });
      await this.store.replace(running); return running;
    });
    if (record.state !== "running") return;
    const controller = new AbortController(); this.controllers.set(jobId, controller);
    let transactionPrepared = false;
    try {
      const result = await this.executor.execute(record, {
        signal: controller.signal,
        onSpawn: (pid) => { void this.update(jobId, { runningPid: pid }); },
        onProgress: (phase, completedFrames) => {
          const percent = phase === "rendering"
            ? Math.min(85, Math.floor(completedFrames / record.request.frameCount * 85))
            : phase === "encoding" ? 90 : phase === "verifying" ? 95 : 98;
          void this.update(jobId, { progress: { phase, percent, completedFrames, totalFrames: record.request.frameCount } });
        },
      });
      if (controller.signal.aborted) throw new Error("PROCESS_TIMEOUT");
      let transaction = AnimationTransactionSchema.parse({
        transactionVersion: 1, state: "prepared", jobId: record.jobId, workspaceId: record.workspaceId,
        sceneSha256: record.scene.sha256, artifact: result.preparedArtifact, createdAt: new Date().toISOString(),
      });
      await this.store.createTransaction(transaction); transactionPrepared = true;
      const admitted = await withWorkspaceLock(record.workspaceId, () => this.tools.foundation.recordPreparedArtifacts([result.preparedArtifact]));
      transaction = AnimationTransactionSchema.parse({ ...transaction, state: "manifest-committed" });
      await this.store.replaceTransaction(transaction);
      const video = admitted.find((artifact) => artifact.kind === "video");
      if (video === undefined || video.width === undefined || video.height === undefined || video.durationMs === undefined || video.fps === undefined || video.frameCount === undefined) throw new Error("JOB_TRANSACTION_FAILED");
      record = await this.withLock(jobId, async () => {
        const current = await this.store.read(jobId);
        const cancelled = current.cancellationRequested || controller.signal.aborted;
        const terminal = AnimationJobRecordSchema.parse(cancelled ? {
          ...current, state: "cancelled", progress: { ...current.progress, phase: "cancelled", percent: 100 },
          completedAt: new Date().toISOString(), runningPid: null,
        } : {
          ...current, state: "succeeded", progress: { phase: "complete", percent: 100, completedFrames: current.request.frameCount, totalFrames: current.request.frameCount },
          completedAt: new Date().toISOString(), runningPid: null, process: result.process,
          diagnostics: result.diagnostics, artifact: publicArtifact(record.workspaceId, video),
        });
        await this.store.replace(terminal); return terminal;
      });
      if (record.state === "succeeded") {
        await this.store.deleteTransaction(record.jobId);
        await this.executor.cleanup(record, true).catch(() => undefined);
      } else await this.executor.cleanup(record, transactionPrepared);
    } catch (error) {
      await this.withLock(jobId, async () => {
        const current = await this.store.read(jobId).catch(() => record);
        const cancelled = current.cancellationRequested || controller.signal.aborted;
        await this.executor.cleanup(current, transactionPrepared).catch(() => undefined);
        await this.store.replace(AnimationJobRecordSchema.parse({
          ...current, state: cancelled ? "cancelled" : "failed",
          progress: { ...current.progress, phase: cancelled ? "cancelled" : "failed", percent: 100 },
          completedAt: new Date().toISOString(), runningPid: null,
          diagnostics: [...current.diagnostics, diagnosticFromError(error)].slice(0, 100),
        }));
      });
    } finally { this.controllers.delete(jobId); }
  }

  private update(jobId: string, patch: Partial<Pick<AnimationJobRecord, "runningPid" | "progress">>): Promise<void> {
    return this.withLock(jobId, async () => {
      const current = await this.store.read(jobId);
      if (current.state !== "running") return;
      await this.store.replace(AnimationJobRecordSchema.parse({ ...current, ...patch }));
    });
  }

  private async recover(): Promise<void> {
    await this.reconcileTransactions();
    for (let record of await this.store.list()) {
      if (record.state === "running") {
        await this.executor.cleanup(record).catch(() => undefined);
        record = AnimationJobRecordSchema.parse({
          ...record, state: "failed", progress: { ...record.progress, phase: "failed", percent: 100 },
          completedAt: new Date().toISOString(), runningPid: null,
          diagnostics: [...record.diagnostics, createDiagnostic("error", "ANIMATION_INTERRUPTED", SAFE_MESSAGES.ANIMATION_INTERRUPTED as string)].slice(0, 100),
        });
        await this.store.replace(record);
      } else if (record.state === "queued") {
        try { await this.executor.admit(); this.queue.push(record.jobId); }
        catch {
          record = AnimationJobRecordSchema.parse({
            ...record, state: "failed", progress: { ...record.progress, phase: "failed", percent: 100 },
            completedAt: new Date().toISOString(), diagnostics: [...record.diagnostics, createDiagnostic("error", "ENCODER_UNAVAILABLE", SAFE_MESSAGES.ENCODER_UNAVAILABLE as string)].slice(0, 100),
          });
          await this.store.replace(record);
        }
      }
    }
  }

  private async reconcileTransactions(): Promise<void> {
    for (const transaction of await this.store.listTransactions()) {
      try {
        let record = await this.store.read(transaction.jobId);
        if (record.workspaceId !== transaction.workspaceId || record.scene.sha256 !== transaction.sceneSha256) throw new Error("JOB_TRANSACTION_FAILED");
        await this.executor.verifyPrepared(record, transaction.artifact);
        const admitted = await withWorkspaceLock(record.workspaceId, () => this.tools.foundation.recordPreparedArtifacts([transaction.artifact]));
        if (transaction.state === "prepared") await this.store.replaceTransaction(AnimationTransactionSchema.parse({ ...transaction, state: "manifest-committed" }));
        const video = admitted.find((artifact) => artifact.kind === "video");
        if (video === undefined || video.width === undefined || video.height === undefined || video.durationMs === undefined || video.fps === undefined || video.frameCount === undefined) throw new Error("JOB_TRANSACTION_FAILED");
        record = AnimationJobRecordSchema.parse({
          ...record, state: "succeeded", progress: { phase: "complete", percent: 100, completedFrames: record.request.frameCount, totalFrames: record.request.frameCount },
          completedAt: record.completedAt ?? new Date().toISOString(), runningPid: null, artifact: publicArtifact(record.workspaceId, video),
        });
        await this.store.replace(record); await this.store.deleteTransaction(record.jobId); await this.executor.cleanup(record, true);
      } catch {
        await this.tools.foundation.quarantine(transaction.workspaceId).catch(() => undefined);
        const record = await this.store.read(transaction.jobId).catch(() => undefined);
        if (record !== undefined) await this.store.replace(AnimationJobRecordSchema.parse({
          ...record, state: "failed", progress: { ...record.progress, phase: "failed", percent: 100 },
          completedAt: record.completedAt ?? new Date().toISOString(), runningPid: null,
          diagnostics: [...record.diagnostics, createDiagnostic("error", "JOB_TRANSACTION_FAILED", "The animation transaction could not be reconciled safely.")].slice(0, 100),
        })).catch(() => undefined);
      }
    }
  }

  private withLock<T>(jobId: string, body: () => Promise<T>): Promise<T> {
    const previous = this.tails.get(jobId) ?? Promise.resolve();
    const operation = previous.then(body); const settled = operation.then(() => undefined, () => undefined);
    this.tails.set(jobId, settled); void settled.then(() => { if (this.tails.get(jobId) === settled) this.tails.delete(jobId); });
    return operation;
  }

  private async executeTool<T extends BaseResult>(tool: ToolName, body: (operationId: string) => Promise<T>, schema: { parse(value: unknown): T }): Promise<T> {
    const operationId = randomUUID();
    await this.writeAudit({ schemaVersion: 1, timestamp: new Date().toISOString(), operationId, event: "started", tool, diagnosticCodes: [] });
    let result: T;
    try { result = await body(operationId); }
    catch (error) { result = schema.parse({ ok: false, operationId, mandelbulberVersion: null, diagnostics: [diagnosticFromError(error)] }); }
    await this.writeAudit({
      schemaVersion: 1, timestamp: new Date().toISOString(), operationId,
      event: result.ok ? "completed" : "failed", tool, ok: result.ok,
      diagnosticCodes: result.diagnostics.map((diagnostic) => diagnostic.code),
    });
    return result;
  }

  private async writeAudit(record: AuditRecord): Promise<void> { await this.audit.write(record); }
}
