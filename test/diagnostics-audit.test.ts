import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { AuditLogger } from "../src/audit-log.js";
import { serializeAuditRecord, type AuditRecord } from "../src/audit.js";
import type { ServerConfig } from "../src/config.js";
import { createDiagnostic, internalFailureDiagnostic } from "../src/diagnostics.js";
import { FilesystemPolicy } from "../src/fs-policy.js";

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

function auditRecord(): AuditRecord {
  return {
    schemaVersion: 1,
    timestamp: new Date().toISOString(),
    operationId: randomUUID(),
    event: "completed",
    tool: "mandelbulber_probe",
    ok: true,
    diagnosticCodes: [],
  };
}

async function auditFixture(): Promise<{ root: string; policy: FilesystemPolicy }> {
  const root = await mkdtemp(path.join(os.tmpdir(), "mandelbulber-audit-"));
  const templateRoot = path.join(root, "templates");
  const workRoot = path.join(root, "work");
  await mkdir(templateRoot);
  await mkdir(workRoot);
  const config: ServerConfig = {
    templateRoot, workRoot, executable: undefined, executableRoot: undefined, executableSha256: undefined,
  };
  return { root, policy: await FilesystemPolicy.create(config) };
}

test("audit writers serialize bounded JSON lines across service instances", async () => {
  const { root, policy } = await auditFixture();
  try {
    const first = new AuditLogger(policy);
    const second = new AuditLogger(policy);
    await Promise.all(Array.from({ length: 50 }, (_, index) =>
      (index % 2 === 0 ? first : second).write(auditRecord())));
    const lines = (await readFile(path.join(policy.workRoot, "audit.jsonl"), "utf8")).trim().split("\n");
    assert.equal(lines.length, 50);
    assert.equal(lines.every((line) => JSON.parse(line).schemaVersion === 1), true);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test("audit writes reject a hard-linked destination before appending", async () => {
  const { root, policy } = await auditFixture();
  try {
    const outside = path.join(root, "outside-audit.log");
    await writeFile(outside, "immutable");
    await link(outside, path.join(policy.workRoot, "audit.jsonl"));
    await assert.rejects(new AuditLogger(policy).write(auditRecord()), /PATH_LINK_REJECTED/);
    assert.equal(await readFile(outside, "utf8"), "immutable");
  } finally { await rm(root, { recursive: true, force: true }); }
});

