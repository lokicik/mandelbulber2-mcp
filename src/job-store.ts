import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { PublicRenderJobSchema } from "./job-contracts.js";
import { ManifestArtifactSchema } from "./manifest.js";
import type { FilesystemPolicy } from "./fs-policy.js";

const MAX_JOB_BYTES = 256 * 1024;
const MAX_JOB_STORE_BYTES = 64 * 1024 * 1024;
const MAX_JOBS = 10_000;

const InternalJobFields = {
  fixedArgv: z.array(z.string().min(1).max(2_048)).min(11).max(16),
  executableSha256: z.string().regex(/^[a-f0-9]{64}$/),
  runningPid: z.int().positive().nullable(),
} as const;

export const RenderJobRecordV1Schema = PublicRenderJobSchema.extend({
  recordVersion: z.literal(1),
  ...InternalJobFields,
}).strict();

export const RenderJobRecordV2Schema = PublicRenderJobSchema.extend({
  recordVersion: z.literal(2),
  requestSha256: z.string().regex(/^[a-f0-9]{64}$/),
  idempotencyKey: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/).optional(),
  submissionOperationId: z.uuid(),
  ...InternalJobFields,
}).strict();

export const RenderJobRecordSchema = z.union([RenderJobRecordV1Schema, RenderJobRecordV2Schema]);
export type RenderJobRecord = z.infer<typeof RenderJobRecordSchema>;

export const JobTransactionSchema = z.object({
  transactionVersion: z.literal(1),
  state: z.enum(["prepared", "manifest-committed"]),
  jobId: z.uuid(),
  workspaceId: z.uuid(),
  sceneSha256: z.string().regex(/^[a-f0-9]{64}$/),
  artifacts: z.array(ManifestArtifactSchema).min(1).max(2),
  createdAt: z.iso.datetime({ offset: true }),
}).strict();
export type JobTransaction = z.infer<typeof JobTransactionSchema>;

function encode(value: unknown, schema: { parse(input: unknown): unknown }): Buffer {
  return Buffer.from(`${JSON.stringify(schema.parse(value), null, 2)}\n`, "utf8");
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

export class JobStore {
  private writeTail: Promise<void> = Promise.resolve();

  private constructor(readonly root: string, readonly transactionRoot: string) {}

  static async create(policy: FilesystemPolicy): Promise<JobStore> {
    const root = path.join(policy.workRoot, "jobs");
    const transactionRoot = path.join(root, "transactions");
    await mkdir(transactionRoot, { recursive: true, mode: 0o700 });
    for (const directory of [root, transactionRoot]) {
      const stats = await lstat(directory);
      if (!stats.isDirectory() || stats.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
    }
    return new JobStore(root, transactionRoot);
  }

  create(record: RenderJobRecord): Promise<void> {
    return this.withWrite(() => this.createFile(this.filename(record.jobId), encode(record, RenderJobRecordSchema), true));
  }

  replace(record: RenderJobRecord): Promise<void> {
    return this.withWrite(async () => {
      const bytes = encode(record, RenderJobRecordSchema);
      await this.requireCapacity(bytes.length, record.jobId);
      await this.replaceFile(this.filename(record.jobId), bytes);
    });
  }

  createTransaction(transaction: JobTransaction): Promise<void> {
    return this.withWrite(() => this.createFile(
      this.transactionFilename(transaction.jobId), encode(transaction, JobTransactionSchema), false,
    ));
  }

  replaceTransaction(transaction: JobTransaction): Promise<void> {
    return this.withWrite(() => this.replaceFile(
      this.transactionFilename(transaction.jobId), encode(transaction, JobTransactionSchema),
    ));
  }

  deleteTransaction(jobId: string): Promise<void> {
    return this.withWrite(async () => {
      const filename = this.transactionFilename(jobId);
      const stats = await lstat(filename, { bigint: true }).catch(() => undefined);
      if (stats === undefined) return;
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) throw new Error("JOB_TRANSACTION_FAILED");
      await rm(filename, { force: false });
    });
  }

  private withWrite<T>(body: () => Promise<T>): Promise<T> {
    const operation = this.writeTail.then(body);
    this.writeTail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async createFile(filename: string, bytes: Buffer, countCapacity: boolean): Promise<void> {
    if (bytes.length > MAX_JOB_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    if (countCapacity) await this.requireCapacity(bytes.length);
    const handle = await open(filename, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
      const after = await handle.stat({ bigint: true });
      if (!after.isFile() || after.nlink !== 1n || after.size !== BigInt(bytes.length)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
    } finally { await handle.close(); }
  }

  private async replaceFile(destination: string, bytes: Buffer): Promise<void> {
    if (bytes.length > MAX_JOB_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    const current = await lstat(destination, { bigint: true }).catch(() => undefined);
    if (current === undefined || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1n) {
      throw new Error("JOB_PERSISTENCE_FAILED");
    }
    const temporary = `${destination}.${randomUUID()}.tmp`;
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
      const after = await handle.stat({ bigint: true });
      if (!after.isFile() || after.nlink !== 1n || after.size !== BigInt(bytes.length)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
    } finally { await handle.close(); }
    try { await replaceByRename(temporary, destination); }
    catch (error) { await rm(temporary, { force: true }); throw error; }
  }

  async read(jobId: string): Promise<RenderJobRecord> {
    return this.readFile(this.filename(jobId), RenderJobRecordSchema, "JOB_NOT_FOUND");
  }

  async readTransaction(jobId: string): Promise<JobTransaction> {
    return this.readFile(this.transactionFilename(jobId), JobTransactionSchema, "JOB_TRANSACTION_FAILED");
  }

  private async readFile<T>(filename: string, schema: { parse(input: unknown): T }, missingCode: string): Promise<T> {
    const before = await lstat(filename, { bigint: true }).catch(() => undefined);
    if (before === undefined) throw new Error(missingCode);
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(MAX_JOB_BYTES)) {
      throw new Error("JOB_PERSISTENCE_FAILED");
    }
    const handle = await open(filename, "r");
    try {
      const opened = await handle.stat({ bigint: true });
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1n) throw new Error("JOB_PERSISTENCE_FAILED");
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      if (after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.nlink !== 1n) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      return schema.parse(JSON.parse(bytes.toString("utf8")));
    } catch (error) {
      if (error instanceof Error && ["JOB_PERSISTENCE_FAILED", missingCode].includes(error.message)) throw error;
      throw new Error("JOB_PERSISTENCE_FAILED");
    } finally { await handle.close(); }
  }

  async list(): Promise<readonly RenderJobRecord[]> {
    const records: RenderJobRecord[] = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.name === "transactions" && entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      if (records.length >= MAX_JOBS) throw new Error("JOB_PERSISTENCE_FAILED");
      records.push(await this.read(entry.name.slice(0, -5)));
    }
    return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  async listTransactions(): Promise<readonly JobTransaction[]> {
    const transactions: JobTransaction[] = [];
    for (const entry of await readdir(this.transactionRoot, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) {
        throw new Error("JOB_TRANSACTION_FAILED");
      }
      transactions.push(await this.readTransaction(entry.name.slice(0, -5)));
      if (transactions.length > MAX_JOBS) throw new Error("JOB_TRANSACTION_FAILED");
    }
    return transactions;
  }

  async hasActiveWorkspace(workspaceId: string): Promise<boolean> {
    return (await this.list()).some((record) =>
      record.workspaceId === workspaceId && (record.state === "queued" || record.state === "running"));
  }
  async removeWorkspace(workspaceId: string): Promise<void> {
    await this.withWrite(async () => {
      for (const record of await this.list()) {
        if (record.workspaceId === workspaceId) await rm(this.filename(record.jobId), { force: false });
      }
      for (const transaction of await this.listTransactions()) {
        if (transaction.workspaceId === workspaceId) await rm(this.transactionFilename(transaction.jobId), { force: false });
      }
    });
  }

  async pruneTerminal(olderThanMs: number): Promise<void> {
    await this.withWrite(async () => {
      for (const record of await this.list()) {
        if (record.completedAt !== undefined && Date.parse(record.completedAt) < olderThanMs) {
          await rm(this.filename(record.jobId), { force: false });
        }
      }
    });
  }

  private async requireCapacity(incomingBytes: number, replacingJobId?: string): Promise<void> {
    let total = incomingBytes;
    let count = replacingJobId === undefined ? 1 : 0;
    const replacedName = replacingJobId === undefined ? undefined : `${replacingJobId}.json`;
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.name === "transactions" && entry.isDirectory() && !entry.isSymbolicLink()) continue;
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      const stats = await lstat(path.join(this.root, entry.name), { bigint: true });
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n || stats.size > BigInt(MAX_JOB_BYTES)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      if (entry.name !== replacedName) { total += Number(stats.size); count += 1; }
      if (total > MAX_JOB_STORE_BYTES || count > MAX_JOBS) throw new Error("POLICY_QUOTA_EXCEEDED");
    }
  }

  private filename(jobId: string): string {
    return path.join(this.root, `${z.uuid().parse(jobId)}.json`);
  }

  private transactionFilename(jobId: string): string {
    return path.join(this.transactionRoot, `${z.uuid().parse(jobId)}.json`);
  }
}
