import { z } from "zod";
import { DiagnosticCodeSchema, ToolNameSchema } from "./contracts.js";

export const AuditRecordSchema = z
  .object({
    schemaVersion: z.literal(1),
    timestamp: z.iso.datetime({ offset: true }),
    operationId: z.uuid(),
    event: z.enum(["started", "completed", "failed", "cancelled"]),
    tool: ToolNameSchema.optional(),
    ok: z.boolean().optional(),
    diagnosticCodes: z.array(DiagnosticCodeSchema).max(100),
    sceneSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    artifactSha256: z.string().regex(/^[a-f0-9]{64}$/).optional(),
  })
  .strict();

export type AuditRecord = z.infer<typeof AuditRecordSchema>;

const MAX_AUDIT_RECORD_BYTES = 4096;

export function serializeAuditRecord(record: AuditRecord): string {
  const parsed = AuditRecordSchema.parse(record);
  const line = `${JSON.stringify(parsed)}\n`;
  if (Buffer.byteLength(line, "utf8") > MAX_AUDIT_RECORD_BYTES) {
    throw new Error("Audit record exceeds the 4096-byte limit.");
  }
  return line;
}

