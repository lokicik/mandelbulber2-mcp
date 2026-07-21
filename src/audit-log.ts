import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { serializeAuditRecord, type AuditRecord } from "./audit.js";
import type { FilesystemPolicy } from "./fs-policy.js";

const MAX_AUDIT_BYTES = 64 * 1024 * 1024;
let auditTail: Promise<void> = Promise.resolve();

export class AuditLogger {
  private readonly filename: string;

  constructor(policy: FilesystemPolicy) {
    this.filename = path.join(policy.workRoot, "audit.jsonl");
  }

  write(record: AuditRecord): Promise<void> {
    const pending = auditTail.then(() => this.writeUnlocked(record));
    auditTail = pending.catch(() => undefined);
    return pending;
  }

  private async writeUnlocked(record: AuditRecord): Promise<void> {
    const line = serializeAuditRecord(record);
    const lineBytes = Buffer.byteLength(line, "utf8");
    const existing = await lstat(this.filename, { bigint: true }).catch(() => undefined);
    if (existing !== undefined && (existing.isSymbolicLink() || existing.nlink !== 1n)) throw new Error("PATH_LINK_REJECTED");
    if (existing !== undefined && (!existing.isFile() || existing.size + BigInt(lineBytes) > BigInt(MAX_AUDIT_BYTES))) {
      throw new Error("POLICY_QUOTA_EXCEEDED");
    }
    const handle = await open(this.filename, "a", 0o600);
    try {
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile()) throw new Error("PATH_WRONG_TYPE");
      if (opened.size + BigInt(lineBytes) > BigInt(MAX_AUDIT_BYTES)) throw new Error("POLICY_QUOTA_EXCEEDED");
      if (opened.nlink !== 1n || (existing !== undefined && (existing.dev !== opened.dev || existing.ino !== opened.ino))) {
        throw new Error("PATH_LINK_REJECTED");
      }
      await handle.writeFile(line, "utf8");
      await handle.sync();
      const after = await handle.stat({ bigint: true });
      if (after.dev !== opened.dev || after.ino !== opened.ino || after.nlink !== 1n) {
        throw new Error("PATH_LINK_REJECTED");
      }
    } finally { await handle.close(); }
  }
}
