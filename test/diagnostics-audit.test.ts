import assert from "node:assert/strict";
import test from "node:test";
import { serializeAuditRecord } from "../src/audit.js";
import { createDiagnostic, internalFailureDiagnostic } from "../src/diagnostics.js";

test("diagnostics are bounded and internal failures do not disclose exceptions", () => {
  const diagnostic = createDiagnostic("warning", "PROCESS_OUTPUT_TRUNCATED", "x".repeat(2000), "process");
  assert.equal(diagnostic.message.length, 1024);
  assert.equal(diagnostic.message.endsWith("…"), true);

  const internal = internalFailureDiagnostic();
  assert.equal(internal.code, "INTERNAL_FAILURE");
  assert.equal(internal.message.includes("stack"), false);
});

test("audit serialization is a validated single JSON line", () => {
  const line = serializeAuditRecord({
    schemaVersion: 1,
    timestamp: "2026-07-19T12:00:00.000Z",
    operationId: "11111111-1111-4111-8111-111111111111",
    event: "completed",
    tool: "mandelbulber_probe",
    ok: true,
    diagnosticCodes: [],
  });

  assert.equal(line.endsWith("\n"), true);
  assert.equal(line.slice(0, -1).includes("\n"), false);
  assert.equal(JSON.parse(line).schemaVersion, 1);
});

test("audit records reject unknown fields", () => {
  assert.throws(() =>
    serializeAuditRecord({
      schemaVersion: 1,
      timestamp: "2026-07-19T12:00:00.000Z",
      operationId: "11111111-1111-4111-8111-111111111111",
      event: "failed",
      diagnosticCodes: ["INTERNAL_FAILURE"],
      absolutePath: "C:/secret",
    } as never),
  );
});

