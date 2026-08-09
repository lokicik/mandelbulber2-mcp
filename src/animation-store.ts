import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ADAPTER_ID } from "./adapters.js";
import { AnimationTimelineSchema, PublicAnimationJobSchema } from "./animation-contracts.js";
import type { FilesystemPolicy } from "./fs-policy.js";
import { ManifestArtifactSchema } from "./manifest.js";

const MAX_RECORD_BYTES = 512 * 1024;
const MAX_STORE_BYTES = 64 * 1024 * 1024;
const MAX_RECORDS = 2_000;

export const AnimationJobRecordSchema = PublicAnimationJobSchema.extend({
  recordVersion: z.literal(1),
  timeline: AnimationTimelineSchema,
  requestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/).optional(),
  submissionOperationId: z.uuid(), runningPid: z.int().positive().nullable(),
}).strict();
export type AnimationJobRecord = z.infer<typeof AnimationJobRecordSchema>;
export const AnimationTransactionSchema = z.object({
  transactionVersion: z.literal(1), state: z.enum(["prepared", "manifest-committed"]),
  jobId: z.uuid(), workspaceId: z.uuid(), sceneSha256: z.string().regex(/^[a-f0-9]{64}$/),
  artifact: ManifestArtifactSchema,
  createdAt: z.iso.datetime({ offset: true }),
}).strict();
export type AnimationTransaction = z.infer<typeof AnimationTransactionSchema>;

function encode(record: AnimationJobRecord): Buffer {
  return Buffer.from(`${JSON.stringify(AnimationJobRecordSchema.parse(record), null, 2)}\n`, "utf8");
}

async function replaceByRename(temporary: string, destination: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try { await rename(temporary, destination); return; }
    catch (error) {
      const code = error instanceof Error && "code" in error ? String(error.code) : "";
      if (!["EPERM", "EACCES", "EBUSY"].includes(code) || attempt === 19) throw error;
      await new Promise((resolve) => setTimeout(resolve, 5 * (attempt + 1)));
    }
  }
}

export class AnimationStore {
  private writeTail: Promise<void> = Promise.resolve();
  private constructor(readonly root: string, readonly transactionRoot: string) {}

  static async create(policy: FilesystemPolicy): Promise<AnimationStore> {
    const root = path.join(policy.workRoot, "animation-jobs");
    const transactionRoot = path.join(root, "transactions");
    await mkdir(transactionRoot, { recursive: true, mode: 0o700 });
    for (const directory of [root, transactionRoot]) {
      const stats = await lstat(directory);
      if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("JOB_PERSISTENCE_FAILED");
    }
    return new AnimationStore(root, transactionRoot);
  }

  createTransaction(transaction: AnimationTransaction): Promise<void> {
    return this.withWrite(() => this.createRaw(this.transactionFilename(transaction.jobId), Buffer.from(`${JSON.stringify(AnimationTransactionSchema.parse(transaction), null, 2)}\n`, "utf8"), false));
  }

  replaceTransaction(transaction: AnimationTransaction): Promise<void> {
    return this.withWrite(() => this.replaceRaw(this.transactionFilename(transaction.jobId), Buffer.from(`${JSON.stringify(AnimationTransactionSchema.parse(transaction), null, 2)}\n`, "utf8")));
  }

  async readTransaction(jobId: string): Promise<AnimationTransaction> {
    return this.readRaw(this.transactionFilename(jobId), AnimationTransactionSchema, "JOB_TRANSACTION_FAILED");
  }

  async listTransactions(): Promise<readonly AnimationTransaction[]> {
    const values: AnimationTransaction[] = [];
    for (const entry of await readdir(this.transactionRoot, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) throw new Error("JOB_TRANSACTION_FAILED");
      values.push(await this.readTransaction(entry.name.slice(0, -5)));
    }
    return values;
  }

  deleteTransaction(jobId: string): Promise<void> {
    return this.withWrite(async () => {
      const filename = this.transactionFilename(jobId); const stats = await lstat(filename, { bigint: true }).catch(() => undefined);
      if (stats === undefined) return;
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) throw new Error("JOB_TRANSACTION_FAILED");
      await rm(filename, { force: false });
    });
  }

  create(record: AnimationJobRecord): Promise<void> {
    return this.withWrite(() => this.createFile(this.filename(record.jobId), encode(record)));
  }

  replace(record: AnimationJobRecord): Promise<void> {
    return this.withWrite(async () => {
      const bytes = encode(record);
      await this.requireCapacity(bytes.length, record.jobId);
      const destination = this.filename(record.jobId);
      const current = await lstat(destination, { bigint: true }).catch(() => undefined);
      if (current === undefined || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1n) throw new Error("JOB_PERSISTENCE_FAILED");
      const temporary = `${destination}.${randomUUID()}.tmp`;
      const handle = await open(temporary, "wx", 0o600);
      try { await handle.writeFile(bytes); await handle.sync(); }
      finally { await handle.close(); }
      try { await replaceByRename(temporary, destination); }
      catch (error) { await rm(temporary, { force: true }); throw error; }
    });
  }

  async read(jobId: string): Promise<AnimationJobRecord> {
    return this.readRaw(this.filename(jobId), AnimationJobRecordSchema, "JOB_NOT_FOUND");
  }

  private async readRaw<T>(filename: string, schema: { parse(value: unknown): T }, missingCode: string): Promise<T> {
    const before = await lstat(filename, { bigint: true }).catch(() => undefined);
    if (before === undefined) throw new Error(missingCode);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(MAX_RECORD_BYTES)) throw new Error("JOB_PERSISTENCE_FAILED");
    const handle = await open(filename, "r");
    try {
      const opened = await handle.stat({ bigint: true });
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1n) throw new Error("JOB_PERSISTENCE_FAILED");
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      if (after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.nlink !== 1n) throw new Error("JOB_PERSISTENCE_FAILED");
      return schema.parse(JSON.parse(bytes.toString("utf8")));
    } catch (error) {
      if (error instanceof Error && [missingCode, "JOB_PERSISTENCE_FAILED"].includes(error.message)) throw error;
      throw new Error("JOB_PERSISTENCE_FAILED");
    } finally { await handle.close(); }
  }

  async list(): Promise<readonly AnimationJobRecord[]> {
    const records: AnimationJobRecord[] = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.name === "transactions" && entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) throw new Error("JOB_PERSISTENCE_FAILED");
      if (records.length >= MAX_RECORDS) throw new Error("JOB_PERSISTENCE_FAILED");
      records.push(await this.read(entry.name.slice(0, -5)));
    }
    return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async hasActiveWorkspace(workspaceId: string): Promise<boolean> {
    return (await this.list()).some((record) => record.workspaceId === workspaceId && ["queued", "running"].includes(record.state));
  }

  async removeWorkspace(workspaceId: string): Promise<void> {
    await this.withWrite(async () => {
      for (const record of await this.list()) if (record.workspaceId === workspaceId) await rm(this.filename(record.jobId), { force: false });
      for (const transaction of await this.listTransactions()) if (transaction.workspaceId === workspaceId) await rm(this.transactionFilename(transaction.jobId), { force: false });
    });
  }

  async pruneTerminal(olderThanMs: number): Promise<void> {
    await this.withWrite(async () => {
      for (const record of await this.list()) {
        if (record.completedAt !== undefined && Date.parse(record.completedAt) < olderThanMs) await rm(this.filename(record.jobId), { force: false });
      }
    });
  }

  private withWrite<T>(body: () => Promise<T>): Promise<T> {
    const operation = this.writeTail.then(body);
    this.writeTail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async createFile(filename: string, bytes: Buffer): Promise<void> {
    if (bytes.length > MAX_RECORD_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    await this.requireCapacity(bytes.length);
    await this.createRaw(filename, bytes, false);
  }

  private async createRaw(filename: string, bytes: Buffer, countCapacity: boolean): Promise<void> {
    if (bytes.length > MAX_RECORD_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    if (countCapacity) await this.requireCapacity(bytes.length);
    const handle = await open(filename, "wx", 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); }
    finally { await handle.close(); }
  }

  private async replaceRaw(destination: string, bytes: Buffer): Promise<void> {
    const current = await lstat(destination, { bigint: true }).catch(() => undefined);
    if (current === undefined || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1n) throw new Error("JOB_PERSISTENCE_FAILED");
    const temporary = `${destination}.${randomUUID()}.tmp`; const handle = await open(temporary, "wx", 0o600);
    try { await handle.writeFile(bytes); await handle.sync(); } finally { await handle.close(); }
    try { await replaceByRename(temporary, destination); } catch (error) { await rm(temporary, { force: true }); throw error; }
  }

  private async requireCapacity(incomingBytes: number, replacingJobId?: string): Promise<void> {
    let total = incomingBytes; let count = replacingJobId === undefined ? 1 : 0;
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.name === "transactions" && entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) throw new Error("JOB_PERSISTENCE_FAILED");
      if (entry.name === `${replacingJobId}.json`) continue;
      const stats = await lstat(path.join(this.root, entry.name), { bigint: true });
      if (!stats.isFile() || stats.nlink !== 1n || stats.size > BigInt(MAX_RECORD_BYTES)) throw new Error("JOB_PERSISTENCE_FAILED");
      total += Number(stats.size); count += 1;
      if (total > MAX_STORE_BYTES || count > MAX_RECORDS) throw new Error("POLICY_QUOTA_EXCEEDED");
    }
  }

  private filename(jobId: string): string {
    return path.join(this.root, `${z.uuid().parse(jobId)}.json`);
  }

  private transactionFilename(jobId: string): string {
    return path.join(this.transactionRoot, `${z.uuid().parse(jobId)}.json`);
  }
}
