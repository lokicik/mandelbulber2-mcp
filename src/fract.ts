import type { DiagnosticCode } from "./contracts.js";
import { POLICY } from "./contracts.js";

export class FractError extends Error {
  readonly code: DiagnosticCode;

  constructor(code: DiagnosticCode, message: string) {
    super(message);
    this.name = "FractError";
    this.code = code;
  }
}

export interface FractHeader {
  readonly identifier: string;
  readonly fileVersion: number;
  readonly format: "condensed" | "full" | "application";
}

export interface FractRecord {
  readonly section: string;
  readonly name: string;
  readonly rawValue: string;
  readonly line: number;
  readonly scriptPresent: boolean;
  readonly valueStart: number;
  readonly valueEnd: number;
  readonly lineStart: number;
  readonly lineEnd: number;
}

export interface FractSection {
  readonly name: string;
  readonly line: number;
  readonly records: readonly FractRecord[];
  readonly start: number;
  readonly end: number;
}
export interface ParsedFract {
  readonly bytes: Buffer;
  readonly header: FractHeader;
  readonly sections: readonly FractSection[];
  readonly records: readonly FractRecord[];
  readonly duplicateKeys: readonly string[];
  readonly newline: "lf" | "crlf" | "none";
}

interface Line {
  readonly number: number;
  readonly start: number;
  readonly bytes: Buffer;
  readonly end: number;
  readonly endIncludingNewline: number;
}
const decoder = new TextDecoder("utf-8", { fatal: true });
const SECTION_PATTERN = /^\[([A-Za-z0-9_]+)\]$/;
const NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;

function splitLines(bytes: Buffer): { lines: Line[]; newline: ParsedFract["newline"] } {
  const lines: Line[] = [];
  let start = 0;
  let lf = 0;
  let crlf = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    if (bytes[index] !== 0x0a) continue;
    const hasCarriageReturn = index > start && bytes[index - 1] === 0x0d;
    const end = hasCarriageReturn ? index - 1 : index;
    if (hasCarriageReturn) crlf += 1;
    else lf += 1;
    lines.push({ number: lines.length + 1, start, bytes: bytes.subarray(start, end), end, endIncludingNewline: index + 1 });
    start = index + 1;
  }
  if (start < bytes.length || bytes.length === 0) {
    lines.push({ number: lines.length + 1, start, bytes: bytes.subarray(start), end: bytes.length, endIncludingNewline: bytes.length });
  }
  if (lf > 0 && crlf > 0) {
    throw new FractError("SCENE_MALFORMED_RECORD", "Mixed newline styles are not accepted by the MVP.");
  }
  return { lines, newline: crlf > 0 ? "crlf" : lf > 0 ? "lf" : "none" };
}

function decodeLine(line: Line): string {
  if (line.bytes.length > POLICY.maxLineBytes) {
    throw new FractError("SCENE_RESOURCE_LIMIT", `Line ${line.number} exceeds the byte limit.`);
  }
  try {
    return decoder.decode(line.bytes);
  } catch {
    throw new FractError("SCENE_MALFORMED_RECORD", `Line ${line.number} is not valid UTF-8.`);
  }
}

function parseHeader(lines: readonly Line[]): FractHeader {
  if (lines.length < 3) throw new FractError("SCENE_INVALID_HEADER", "The three-line settings header is missing.");
  const first = decodeLine(lines[0] as Line).replace(/^\uFEFF/, "");
  const second = decodeLine(lines[1] as Line);
  const third = decodeLine(lines[2] as Line);
  if (!first.includes("Mandelbulber settings file")) {
    throw new FractError("SCENE_INVALID_HEADER", "The settings-file identifier is missing.");
  }
  const match = /version\s+([0-9]+(?:\.[0-9]+)?)/.exec(second);
  if (match === null) throw new FractError("SCENE_INVALID_HEADER", "The file version is missing or malformed.");
  const fileVersion = Number(match[1]);
  if (!Number.isFinite(fileVersion)) throw new FractError("SCENE_INVALID_HEADER", "The file version is invalid.");
  const format = third.includes("only modified parameters")
    ? "condensed"
    : third.includes("all parameters")
      ? "full"
      : third.includes("application settings")
        ? "application"
        : undefined;
  if (format === undefined) throw new FractError("SCENE_INVALID_HEADER", "The settings format is missing.");
  return { identifier: "Mandelbulber settings file", fileVersion, format };
}

function parseRecord(line: Line, text: string, section: string): FractRecord {
  const firstSpace = text.indexOf(" ");
  const firstSemicolon = text.indexOf(";");
  if (firstSpace <= 0 || firstSemicolon <= firstSpace || !NAME_PATTERN.test(text.slice(0, firstSpace))) {
    throw new FractError("SCENE_MALFORMED_RECORD", `Line ${line.number} is not a valid name/value record.`);
  }
  const tail = text.slice(firstSemicolon + 1);
  let scriptPresent = false;
  if (tail.trim().length > 0) {
    const secondSemicolon = tail.indexOf(";");
    if (secondSemicolon < 0 || tail.slice(secondSemicolon + 1).trim().length > 0) {
      throw new FractError("SCENE_MALFORMED_RECORD", `Line ${line.number} has malformed script syntax.`);
    }
    scriptPresent = true;
  }
  const prefix = text.slice(0, firstSpace + 1);
  const rawValue = text.slice(firstSpace + 1, firstSemicolon);
  return {
    section,
    name: text.slice(0, firstSpace),
    rawValue,
    line: line.number,
    scriptPresent,
    valueStart: line.start + Buffer.byteLength(prefix, "utf8"),
    valueEnd: line.start + Buffer.byteLength(text.slice(0, firstSemicolon), "utf8"),
    lineStart: line.start, lineEnd: line.endIncludingNewline,
  };
}

export function parseFract(bytes: Buffer): ParsedFract {
  if (bytes.length > POLICY.maxSceneBytes) throw new FractError("SCENE_RESOURCE_LIMIT", "The scene exceeds the byte limit.");
  if (bytes.includes(0)) throw new FractError("SCENE_MALFORMED_RECORD", "NUL bytes are not allowed.");
  const { lines, newline } = splitLines(bytes);
  if (lines.length > POLICY.maxLines) throw new FractError("SCENE_RESOURCE_LIMIT", "The scene exceeds the line limit.");
  const header = parseHeader(lines);
  const mutableSections: Array<{ name: string; line: number; records: FractRecord[]; start: number; end: number }> = [];
  const records: FractRecord[] = [];
  let current: { name: string; line: number; records: FractRecord[]; start: number; end: number } | undefined;
  for (const line of lines.slice(3)) {
    const text = decodeLine(line);
    const sectionMatch = SECTION_PATTERN.exec(text);
    if (sectionMatch !== null) {
      if (current !== undefined) current.end = line.start;
      current = { name: sectionMatch[1] as string, line: line.number, records: [], start: line.start, end: bytes.length };
      mutableSections.push(current);
      continue;
    }
    if (text.length === 0) continue;
    if (current === undefined) throw new FractError("SCENE_MALFORMED_RECORD", `Line ${line.number} appears before a section.`);
    if (["description", "frames", "keyframes"].includes(current.name)) continue;
    if (text.startsWith("#")) continue;
    const record = parseRecord(line, text, current.name);
    current.records.push(record);
    records.push(record);
    if (records.length > POLICY.maxRecords) throw new FractError("SCENE_RESOURCE_LIMIT", "The scene exceeds the record limit.");
  }
  const counts = new Map<string, number>();
  for (const record of records) {
    const key = `${record.section}.${record.name}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const duplicateKeys = [...counts].filter(([, count]) => count > 1).map(([key]) => key).sort();
  return { bytes, header, sections: mutableSections, records, duplicateKeys, newline };
}

export interface SafeEdit {
  readonly section: "main_parameters";
  readonly name: "detail_level" | "image_width" | "image_height";
  readonly value: number;
}

export function parseFractNumberToken(rawValue: string): number {
  const token = rawValue.trim();
  if (!/^[+-]?(?:\d+(?:[.,]\d*)?|[.,]\d+)(?:[eE][+-]?\d+)?$/.test(token) ||
      (token.includes(".") && token.includes(","))) {
    throw new FractError("PATCH_INVALID_VALUE", "The numeric record is not canonical.");
  }
  const value = Number(token.replace(",", "."));
  if (!Number.isFinite(value)) throw new FractError("PATCH_INVALID_VALUE", "The numeric record is not finite.");
  return value;
}

export interface ApprovedValueEdit {
  readonly section: string;
  readonly name: string;
  readonly after: string;
}

export interface AppliedValueEdit extends ApprovedValueEdit {
  readonly before: string;
}

export function applyApprovedValueEdits(
  parsed: ParsedFract, edits: readonly ApprovedValueEdit[],
): { bytes: Buffer; edits: AppliedValueEdit[] } {
  const replacements: Array<{ start: number; end: number; bytes: Buffer }> = [];
  const applied: AppliedValueEdit[] = [];
  const keys = new Set<string>();
  for (const edit of edits) {
    const key = `${edit.section}.${edit.name}`;
    if (keys.has(key)) throw new FractError("SCENE_DUPLICATE_RECORD", `${key} was edited more than once.`);
    keys.add(key);
    if (edit.after.length === 0 || edit.after.length > 64 * 1024 || /[;\r\n]/.test(edit.after)) {
      throw new FractError("PATCH_INVALID_VALUE", `${key} has an unsafe serialized value.`);
    }
    const matches = parsed.records.filter((record) => record.section === edit.section && record.name === edit.name);
    if (matches.length !== 1) throw new FractError("SCENE_DUPLICATE_RECORD", `${key} must exist exactly once.`);
    const record = matches[0] as FractRecord;
    if (record.scriptPresent) throw new FractError("VALIDATION_UNSAFE_CONTENT", `${key} is scripted.`);
    const leading = record.rawValue.match(/^\s*/)?.[0] ?? "";
    const trailing = record.rawValue.match(/\s*$/)?.[0] ?? "";
    replacements.push({
      start: record.valueStart, end: record.valueEnd,
      bytes: Buffer.from(`${leading}${edit.after}${trailing}`, "utf8"),
    });
    applied.push({ ...edit, before: record.rawValue.trim() });
  }
  replacements.sort((left, right) => right.start - left.start);
  let result = Buffer.from(parsed.bytes);
  for (const replacement of replacements) {
    result = Buffer.concat([result.subarray(0, replacement.start), replacement.bytes, result.subarray(replacement.end)]);
  }
  return { bytes: result, edits: applied };
}

export interface ApprovedRecordChange {
  readonly operation: "replace" | "insert" | "remove" | "insert-section";
  readonly section: string;
  readonly name: string;
  readonly after?: string;
}
export interface AppliedRecordChange {
  readonly operation: ApprovedRecordChange["operation"];
  readonly section: string;
  readonly name: string;
  readonly before: string;
  readonly after: string;
}
function safeSerializedValue(key: string, value: string | undefined): string {
  if (value === undefined || value.length === 0 || value.length > 64 * 1024 || /[;\r\n]/.test(value)) throw new FractError("PATCH_INVALID_VALUE", `${key} has an unsafe serialized value.`);
  return value;
}
export function applyApprovedRecordChanges(parsed: ParsedFract, changes: readonly ApprovedRecordChange[]): { bytes: Buffer; edits: AppliedRecordChange[] } {
  const replacements: Array<{ start: number; end: number; bytes: Buffer }> = [];
  const insertions = new Map<number, string[]>(); const newSections = new Map<string, string[]>();
  const edits: AppliedRecordChange[] = []; const keys = new Set<string>();
  const newline = parsed.newline === "crlf" ? "\r\n" : parsed.newline === "lf" ? "\n" : undefined;
  for (const change of changes) {
    if (!NAME_PATTERN.test(change.name) || !SECTION_PATTERN.test(`[${change.section}]`)) throw new FractError("PATCH_UNSUPPORTED_PARAMETER", "The record name or section is not admissible.");
    const key = `${change.section}.${change.name}`; if (keys.has(key)) throw new FractError("SCENE_DUPLICATE_RECORD", `${key} was changed more than once.`); keys.add(key);
    const matches = parsed.records.filter((record) => record.section === change.section && record.name === change.name);
    if (change.operation === "insert-section") {
      if (change.name !== "__section__" || parsed.sections.some((section) => section.name === change.section) || newSections.has(change.section) || newline === undefined) throw new FractError("SCENE_DUPLICATE_RECORD", `${change.section} cannot be inserted.`);
      newSections.set(change.section, []); edits.push({ ...change, before: "", after: `[${change.section}]` }); continue;
    }
    if (change.operation === "insert") {
      const after = safeSerializedValue(key, change.after); if (matches.length !== 0) throw new FractError("SCENE_DUPLICATE_RECORD", `${key} already exists.`);
      const sections = parsed.sections.filter((section) => section.name === change.section); if (newline === undefined) throw new FractError("SCENE_MALFORMED_RECORD", `${change.section} requires a newline style.`);
      if (sections.length === 0 && newSections.has(change.section)) newSections.get(change.section)?.push(`${change.name} ${after};${newline}`);
      else { if (sections.length !== 1) throw new FractError("SCENE_MALFORMED_RECORD", `${change.section} must exist exactly once.`); const section = sections[0] as FractSection; const lines = insertions.get(section.end) ?? []; lines.push(`${change.name} ${after};${newline}`); insertions.set(section.end, lines); }
      edits.push({ ...change, before: "", after }); continue;
    }
    if (matches.length !== 1) throw new FractError("SCENE_DUPLICATE_RECORD", `${key} must exist exactly once.`);
    const record = matches[0] as FractRecord; if (record.scriptPresent) throw new FractError("VALIDATION_UNSAFE_CONTENT", `${key} is scripted.`); const before = record.rawValue.trim();
    if (change.operation === "remove") { replacements.push({ start: record.lineStart, end: record.lineEnd, bytes: Buffer.alloc(0) }); edits.push({ ...change, before, after: "" }); }
    else { const after = safeSerializedValue(key, change.after); const leading = record.rawValue.match(/^\s*/)?.[0] ?? ""; const trailing = record.rawValue.match(/\s*$/)?.[0] ?? ""; replacements.push({ start: record.valueStart, end: record.valueEnd, bytes: Buffer.from(`${leading}${after}${trailing}`, "utf8") }); edits.push({ ...change, before, after }); }
  }
  if (newSections.size > 0) { const lines = insertions.get(parsed.bytes.length) ?? []; for (const [section, records] of newSections) lines.push(`[${section}]${newline}${records.join("")}`); insertions.set(parsed.bytes.length, lines); }
  for (const [position, lines] of insertions) { const prefix = position === parsed.bytes.length && parsed.bytes.length > 0 && parsed.bytes.at(-1) !== 0x0a ? newline ?? "" : ""; replacements.push({ start: position, end: position, bytes: Buffer.from(`${prefix}${lines.join("")}`, "utf8") }); }
  replacements.sort((left, right) => right.start - left.start || right.end - left.end); let result = Buffer.from(parsed.bytes);
  for (const replacement of replacements) result = Buffer.concat([result.subarray(0, replacement.start), replacement.bytes, result.subarray(replacement.end)]);
  return { bytes: result, edits };
}
export interface AppliedEdit {
  readonly section: "main_parameters";
  readonly name: SafeEdit["name"];
  readonly before: string;
  readonly after: string;
}

export function applySafeEdits(parsed: ParsedFract, edits: readonly SafeEdit[]): { bytes: Buffer; edits: AppliedEdit[] } {
  const replacements: Array<{ start: number; end: number; bytes: Buffer }> = [];
  const applied: AppliedEdit[] = [];
  for (const edit of edits) {
    const matches = parsed.records.filter((record) => record.section === edit.section && record.name === edit.name);
    if (matches.length !== 1) throw new FractError("SCENE_DUPLICATE_RECORD", `${edit.section}.${edit.name} must exist exactly once.`);
    const record = matches[0] as FractRecord;
    if (record.scriptPresent) throw new FractError("VALIDATION_UNSAFE_CONTENT", `${edit.section}.${edit.name} is scripted.`);
    const before = record.rawValue.trim();
    const numericPattern = edit.name === "detail_level" ? /^(?:0|[1-9][0-9]*)(?:[.,][0-9]+)?$/ : /^(?:0|[1-9][0-9]*)$/;
    if (!numericPattern.test(before)) throw new FractError("PATCH_INVALID_VALUE", `${edit.section}.${edit.name} has a non-canonical value.`);
    const after = before.includes(",") ? String(edit.value).replace(".", ",") : String(edit.value);
    const leading = record.rawValue.match(/^\s*/)?.[0] ?? "";
    const trailing = record.rawValue.match(/\s*$/)?.[0] ?? "";
    replacements.push({ start: record.valueStart, end: record.valueEnd, bytes: Buffer.from(`${leading}${after}${trailing}`, "utf8") });
    applied.push({ section: edit.section, name: edit.name, before, after });
  }
  replacements.sort((left, right) => right.start - left.start);
  let result = Buffer.from(parsed.bytes);
  for (const replacement of replacements) {
    result = Buffer.concat([result.subarray(0, replacement.start), replacement.bytes, result.subarray(replacement.end)]);
  }
  return { bytes: result, edits: applied };
}

export interface ValidationCheck { readonly name: string; readonly passed: boolean }

export function validateForMvp(parsed: ParsedFract): readonly ValidationCheck[] {
  const sectionNames = new Set(parsed.sections.map((section) => section.name));
  const allowedSection = (name: string): boolean =>
    name === "description" || name === "main_parameters" || /^fractal_[1-9]$/.test(name);
  return [
    { name: "version-at-most-2.34", passed: parsed.header.fileVersion <= 2.34 },
    { name: "renderable-settings-format", passed: parsed.header.format !== "application" },
    { name: "main-parameters-present", passed: sectionNames.has("main_parameters") },
    { name: "sections-allowed-for-still-preview", passed: parsed.sections.every((section) => allowedSection(section.name)) },
    { name: "no-duplicate-records", passed: parsed.duplicateKeys.length === 0 },
    { name: "no-runtime-scripts", passed: parsed.records.every((record) => !record.scriptPresent) },
    { name: "no-custom-formula-code", passed: parsed.records.every((record) => record.name !== "formula_code") },
  ];
}
