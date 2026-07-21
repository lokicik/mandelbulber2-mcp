import { randomUUID } from "node:crypto";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { PublicRenderJobSchema } from "./job-contracts.js";
import type { FilesystemPolicy } from "./fs-policy.js";

const MAX_JOB_BYTES = 256 * 1024;
const MAX_JOB_STORE_BYTES = 64 * 1024 * 1024;
const MAX_JOBS = 10_000;

export const RenderJobRecordSchema = PublicRenderJobSchema.extend({
  recordVersion: z.literal(1),
  fixedArgv: z.array(z.string().min(1).max(2_048)).min(11).max(16),
  executableSha256: z.string().regex(/^[a-f0-9]{64}$/),
  runningPid: z.int().positive().nullable(),
}).strict();

export type RenderJobRecord = z.infer<typeof RenderJobRecordSchema>;

function encode(record: RenderJobRecord): Buffer {
  return Buffer.from(`${JSON.stringify(RenderJobRecordSchema.parse(record), null, 2)}\n`, "utf8");
}

export class JobStore {
  private writeTail: Promise<void> = Promise.resolve();

  private constructor(readonly root: string) {}

  static async create(policy: FilesystemPolicy): Promise<JobStore> {
    const root = path.join(policy.workRoot, "jobs");
    await mkdir(root, { recursive: true, mode: 0o700 });
    const rootStats = await lstat(root);
    if (!rootStats.isDirectory() || rootStats.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
    return new JobStore(root);
  }

  create(record: RenderJobRecord): Promise<void> {
    return this.withWrite(() => this.createUnlocked(record));
  }

  replace(record: RenderJobRecord): Promise<void> {
    return this.withWrite(() => this.replaceUnlocked(record));
  }

  private withWrite<T>(body: () => Promise<T>): Promise<T> {
    const operation = this.writeTail.then(body);
    this.writeTail = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async createUnlocked(record: RenderJobRecord): Promise<void> {
    const bytes = encode(record);
    if (bytes.length > MAX_JOB_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    await this.requireCapacity(bytes.length);
    const handle = await open(this.filename(record.jobId), "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
      const after = await handle.stat({ bigint: true });
      if (!after.isFile() || after.nlink !== 1n || after.size !== BigInt(bytes.length)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
    } finally { await handle.close(); }
  }

  private async replaceUnlocked(record: RenderJobRecord): Promise<void> {
    const bytes = encode(record);
    if (bytes.length > MAX_JOB_BYTES) throw new Error("JOB_PERSISTENCE_FAILED");
    const destination = this.filename(record.jobId);
    const current = await lstat(destination, { bigint: true }).catch(() => undefined);
    if (current === undefined || !current.isFile() || current.isSymbolicLink() || current.nlink !== 1n) {
      throw new Error("JOB_PERSISTENCE_FAILED");
    }
    await this.requireCapacity(bytes.length, record.jobId);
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
    try { await rename(temporary, destination); }
    catch (error) { await rm(temporary, { force: true }); throw error; }
  }

  async read(jobId: string): Promise<RenderJobRecord> {
    const filename = this.filename(jobId);
    const before = await lstat(filename, { bigint: true }).catch(() => undefined);
    if (before === undefined) throw new Error("JOB_NOT_FOUND");
    if (!before.isFile() || before.isSymbolicLink() || before.nlink !== 1n || before.size > BigInt(MAX_JOB_BYTES)) {
      throw new Error("JOB_PERSISTENCE_FAILED");
    }
    const handle = await open(filename, "r");
    try {
      const opened = await handle.stat({ bigint: true });
      if (opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1n) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      const bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      if (after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.nlink !== 1n) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      return RenderJobRecordSchema.parse(JSON.parse(bytes.toString("utf8")));
    } catch (error) {
      if (error instanceof Error && error.message === "JOB_PERSISTENCE_FAILED") throw error;
      throw new Error("JOB_PERSISTENCE_FAILED");
    } finally { await handle.close(); }
  }

  async list(): Promise<readonly RenderJobRecord[]> {
    const records: RenderJobRecord[] = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.isSymbolicLink()) throw new Error("JOB_PERSISTENCE_FAILED");
      if (!entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) throw new Error("JOB_PERSISTENCE_FAILED");
      if (records.length >= MAX_JOBS) throw new Error("JOB_PERSISTENCE_FAILED");
      records.push(await this.read(entry.name.slice(0, -5)));
    }
    return records.sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  }

  private async requireCapacity(incomingBytes: number, replacingJobId?: string): Promise<void> {
    let total = incomingBytes;
    let count = replacingJobId === undefined ? 1 : 0;
    const replacedName = replacingJobId === undefined ? undefined : `${replacingJobId}.json`;
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (entry.isSymbolicLink() || !entry.isFile() || !/^[0-9a-f-]{36}\.json$/.test(entry.name)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      const stats = await lstat(path.join(this.root, entry.name), { bigint: true });
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n || stats.size > BigInt(MAX_JOB_BYTES)) {
        throw new Error("JOB_PERSISTENCE_FAILED");
      }
      if (entry.name !== replacedName) {
        total += Number(stats.size);
        count += 1;
      }
      if (total > MAX_JOB_STORE_BYTES || count > MAX_JOBS) throw new Error("POLICY_QUOTA_EXCEEDED");
    }
  }

  private filename(jobId: string): string {
    const parsed = z.uuid().parse(jobId);
    return path.join(this.root, `${parsed}.json`);
  }
}
