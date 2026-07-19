import type { Diagnostic, DiagnosticCode } from "./contracts.js";

const MAX_DIAGNOSTIC_MESSAGE_LENGTH = 1024;

function boundedMessage(message: string): string {
  return message.length <= MAX_DIAGNOSTIC_MESSAGE_LENGTH
    ? message
    : `${message.slice(0, MAX_DIAGNOSTIC_MESSAGE_LENGTH - 1)}…`;
}

export function createDiagnostic(
  severity: Diagnostic["severity"],
  code: DiagnosticCode,
  message: string,
  source: Diagnostic["source"] = "server",
): Diagnostic {
  return Object.freeze({ severity, code, message: boundedMessage(message), source });
}

export function internalFailureDiagnostic(): Diagnostic {
  return createDiagnostic(
    "error",
    "INTERNAL_FAILURE",
    "The operation failed unexpectedly. Use the operation ID to locate server-side diagnostics.",
  );
}

