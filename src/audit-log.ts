import { lstat, open } from "node:fs/promises";
import path from "node:path";
import { serializeAuditRecord, type AuditRecord } from "./audit.js";
import type { FilesystemPolicy } from "./fs-policy.js";

const MAX_AUDIT_BYTES = 64 * 1024 * 1024;

export class AuditLogger {
  private readonly filename: string;

  constructor(policy: FilesystemPolicy) {
    this.filename = path.join(policy.workRoot, "audit.jsonl");
  }

  async write(record: AuditRecord): Promise<void> {
    const existing = await lstat(this.filename, { bigint: true }).catch(() => undefined);
    if (existing?.isSymbolicLink()) throw new Error("PATH_LINK_REJECTED");
    if (existing !== undefined && (!existing.isFile() || existing.size > BigInt(MAX_AUDIT_BYTES))) {
      throw new Error("POLICY_QUOTA_EXCEEDED");
    }
    const handle = await open(this.filename, "a", 0o600);
    try {
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile()) throw new Error("PATH_WRONG_TYPE");
      if (existing !== undefined && (existing.dev !== opened.dev || existing.ino !== opened.ino)) {
        throw new Error("PATH_LINK_REJECTED");
      }
      await handle.writeFile(serializeAuditRecord(record), "utf8");
      await handle.sync();
    } finally { await handle.close(); }
  }
}
