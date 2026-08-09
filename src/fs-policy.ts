import { createHash, randomUUID } from "node:crypto";
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  rename,
  rm,
  stat,
} from "node:fs/promises";
import path from "node:path";
import type { BigIntStats } from "node:fs";
import type { DiagnosticCode } from "./contracts.js";
import { POLICY } from "./contracts.js";
import type { ServerConfig } from "./config.js";

export class PolicyError extends Error {
  readonly code: DiagnosticCode;

  constructor(code: DiagnosticCode, message: string) {
    super(message);
    this.name = "PolicyError";
    this.code = code;
  }
}

export interface FileIdentity {
  readonly device: string;
  readonly inode: string;
  readonly sizeBytes: number;
  readonly modifiedNs: string;
}

export interface AdmittedFile {
  readonly absolutePath: string;
  readonly logicalPath: string;
  readonly bytes: Buffer;
  readonly sha256: string;
  readonly identity: FileIdentity;
}

function comparisonPath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === "win32" ? resolved.toLocaleLowerCase("en-US") : resolved;
}

function isContained(root: string, candidate: string): boolean {
  const relative = path.relative(comparisonPath(root), comparisonPath(candidate));
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(`..${path.sep}`));
}

function logicalSegments(logicalPath: string): readonly string[] {
  if (logicalPath.includes("\\") || logicalPath.includes(":") || logicalPath.includes("\0")) {
    throw new PolicyError("PATH_INVALID_LOGICAL", "The logical path contains a forbidden character.");
  }
  const segments = logicalPath.split("/");
  if (
    segments.length === 0 ||
    segments.some(
      (segment) =>
        segment.length === 0 || segment === "." || segment === ".." || segment.length > 255,
    )
  ) {
    throw new PolicyError("PATH_INVALID_LOGICAL", "The logical path contains an unsafe segment.");
  }
  return segments;
}

async function requireDirectory(absolutePath: string): Promise<string> {
  const linkStats = await lstat(absolutePath).catch(() => undefined);
  if (linkStats === undefined) {
    throw new PolicyError("PATH_WRONG_TYPE", "A configured root is missing or is not a directory.");
  }
  if (linkStats.isSymbolicLink()) {
    throw new PolicyError("PATH_LINK_REJECTED", "Configured roots cannot be symbolic links or junctions.");
  }
  if (!linkStats.isDirectory()) {
    throw new PolicyError("PATH_WRONG_TYPE", "A configured root is missing or is not a directory.");
  }
  return realpath(absolutePath);
}

async function rejectLinkedComponents(root: string, candidate: string, includeLeaf: boolean): Promise<void> {
  if (!isContained(root, candidate)) {
    throw new PolicyError("PATH_ESCAPE", "The resolved path escapes its configured root.");
  }
  const relative = path.relative(root, candidate);
  const segments = relative === "" ? [] : relative.split(path.sep);
  const checkedSegments = includeLeaf ? segments : segments.slice(0, -1);
  let current = root;
  for (const segment of checkedSegments) {
    current = path.join(current, segment);
    const currentStats = await lstat(current).catch(() => undefined);
    if (currentStats === undefined) {
      throw new PolicyError("PATH_WRONG_TYPE", "A required path component does not exist.");
    }
    if (currentStats.isSymbolicLink()) {
      throw new PolicyError("PATH_LINK_REJECTED", "Symbolic links and junctions are not allowed.");
    }
  }
}

function identityFromStats(fileStats: BigIntStats): FileIdentity {
  return Object.freeze({
    device: fileStats.dev.toString(),
    inode: fileStats.ino.toString(),
    sizeBytes: Number(fileStats.size),
    modifiedNs: fileStats.mtimeNs.toString(),
  });
}

export function sha256(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

export class FilesystemPolicy {
  readonly templateRoot: string;
  readonly workRoot: string;
  readonly maxWorkRootBytes: number;

  private constructor(templateRoot: string, workRoot: string, maxWorkRootBytes: number) {
    this.templateRoot = templateRoot;
    this.workRoot = workRoot;
    this.maxWorkRootBytes = maxWorkRootBytes;
  }

  static async create(config: ServerConfig): Promise<FilesystemPolicy> {
    const templateRoot = await requireDirectory(config.templateRoot);
    const workRoot = await requireDirectory(config.workRoot);
    if (isContained(templateRoot, workRoot) || isContained(workRoot, templateRoot)) {
      throw new PolicyError("CONFIG_OVERLAPPING_ROOTS", "Template and work roots must be disjoint.");
    }
    return new FilesystemPolicy(templateRoot, workRoot, config.productionEnabled ? config.productionLimits?.workRootQuotaBytes ?? POLICY.maxWorkRootBytes : POLICY.maxWorkRootBytes);
  }

  templatePath(logicalPath: string): string {
    const segments = logicalSegments(logicalPath);
    if (segments[0] !== "templates" || segments.length < 2) {
      throw new PolicyError("PATH_INVALID_LOGICAL", "Expected a templates/... logical path.");
    }
    const candidate = path.join(this.templateRoot, ...segments.slice(1));
    if (!isContained(this.templateRoot, candidate)) {
      throw new PolicyError("PATH_ESCAPE", "The template path escapes the configured root.");
    }
    return candidate;
  }

  managedPath(logicalPath: string): string {
    const segments = logicalSegments(logicalPath);
    if (segments[0] !== "workspaces" || segments.length < 2) {
      throw new PolicyError("PATH_INVALID_LOGICAL", "Expected a workspaces/... logical path.");
    }
    const candidate = path.join(this.workRoot, ...segments);
    if (!isContained(this.workRoot, candidate)) {
      throw new PolicyError("PATH_ESCAPE", "The managed path escapes the configured root.");
    }
    return candidate;
  }

  async readTemplate(logicalPath: string): Promise<AdmittedFile> {
    return this.readFile(this.templateRoot, this.templatePath(logicalPath), logicalPath);
  }

  async readManaged(logicalPath: string): Promise<AdmittedFile> {
    return this.readFile(this.workRoot, this.managedPath(logicalPath), logicalPath, POLICY.maxSceneBytes);
  }

  async readManagedArtifact(logicalPath: string, maximumBytes: number): Promise<AdmittedFile> {
    if (!Number.isSafeInteger(maximumBytes) || maximumBytes < 1 || maximumBytes > 256 * 1024 * 1024) {
      throw new PolicyError("SCENE_RESOURCE_LIMIT", "The artifact read limit is invalid.");
    }
    return this.readFile(this.workRoot, this.managedPath(logicalPath), logicalPath, maximumBytes);
  }

  async createWorkspace(destinationName: string): Promise<{ workspaceId: string; logicalScenePath: string }> {
    await this.assertWorkspaceQuota(POLICY.maxSceneBytes);
    const workspaceId = randomUUID();
    const workspacePath = path.join(this.workRoot, "workspaces", workspaceId);
    await mkdir(workspacePath, { mode: 0o700 });
    await mkdir(path.join(workspacePath, "output"), { mode: 0o700 });
    await mkdir(path.join(workspacePath, "profile"), { mode: 0o700 });
    const logicalScenePath = `workspaces/${workspaceId}/${destinationName}.fract`;
    return { workspaceId, logicalScenePath };
  }

  async writeNewManaged(logicalPath: string, bytes: Uint8Array): Promise<void> {
    const destination = this.managedPath(logicalPath);
    await rejectLinkedComponents(this.workRoot, destination, false);
    const handle = await open(destination, "wx", 0o600).catch((error: unknown) => {
      throw new PolicyError("PATH_WRONG_TYPE", `Refused to create the managed file: ${error instanceof Error ? error.message : "unknown error"}`);
    });
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
  }

  async replaceManaged(logicalPath: string, bytes: Uint8Array): Promise<void> {
    const destination = this.managedPath(logicalPath);
    await rejectLinkedComponents(this.workRoot, destination, true);
    const temporary = `${destination}.${randomUUID()}.tmp`;
    const handle = await open(temporary, "wx", 0o600);
    try {
      await handle.writeFile(bytes);
      await handle.sync();
    } finally {
      await handle.close();
    }
    try {
      await rename(temporary, destination);
    } catch (error) {
      await rm(temporary, { force: true });
      throw error;
    }
  }

  async listWorkspaceOutput(workspaceId: string): Promise<readonly string[]> {
    const outputPath = this.managedPath(`workspaces/${workspaceId}/output`);
    await rejectLinkedComponents(this.workRoot, outputPath, true);
    return readdir(outputPath);
  }

  async removeWorkspaceOutputs(workspaceId: string, filenames: readonly string[]): Promise<void> {
    for (const filename of filenames) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}\.(?:png|log|mp4)$/.test(filename)) {
        throw new PolicyError("PATH_INVALID_LOGICAL", "The output filename is invalid.");
      }
      const logicalPath = `workspaces/${workspaceId}/output/${filename}`;
      const absolutePath = this.managedPath(logicalPath);
      await rejectLinkedComponents(this.workRoot, absolutePath, false);
      const stats = await lstat(absolutePath, { bigint: true }).catch(() => undefined);
      if (stats === undefined) continue;
      if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) {
        throw new PolicyError("PATH_LINK_REJECTED", "A staged output is linked or has the wrong type.");
      }
      await rm(absolutePath, { force: false });
    }
  }

  async removeManagedRegular(logicalPath: string): Promise<void> {
    const absolutePath = this.managedPath(logicalPath);
    await rejectLinkedComponents(this.workRoot, absolutePath, false);
    const stats = await lstat(absolutePath, { bigint: true }).catch(() => undefined);
    if (stats === undefined) return;
    if (!stats.isFile() || stats.isSymbolicLink() || stats.nlink !== 1n) throw new PolicyError("PATH_LINK_REJECTED", "A managed staging file is linked or has the wrong type.");
    await rm(absolutePath, { force: false });
  }

  private async readFile(root: string, absolutePath: string, logicalPath: string, maximumBytes = POLICY.maxSceneBytes): Promise<AdmittedFile> {
    await rejectLinkedComponents(root, absolutePath, true);
    const before = await stat(absolutePath, { bigint: true }).catch(() => undefined);
    if (before === undefined || !before.isFile()) {
      throw new PolicyError("PATH_WRONG_TYPE", "The requested path is not a regular file.");
    }
    if (before.nlink !== 1n) {
      throw new PolicyError("PATH_LINK_REJECTED", "Hard-linked files are not allowed.");
    }
    if (before.size > BigInt(maximumBytes)) {
      throw new PolicyError("SCENE_RESOURCE_LIMIT", "The file exceeds the configured byte limit.");
    }
    const handle = await open(absolutePath, "r");
    let bytes: Buffer;
    try {
      const opened = await handle.stat({ bigint: true });
      if (!opened.isFile() || opened.dev !== before.dev || opened.ino !== before.ino || opened.nlink !== 1n) {
        throw new PolicyError("PATH_LINK_REJECTED", "The file identity changed during admission.");
      }
      bytes = await handle.readFile();
      const after = await handle.stat({ bigint: true });
      if (after.size !== opened.size || after.mtimeNs !== opened.mtimeNs || after.nlink !== 1n) {
        throw new PolicyError("PATH_LINK_REJECTED", "The file changed while it was being read.");
      }
      return Object.freeze({
        absolutePath,
        logicalPath,
        bytes,
        sha256: sha256(bytes),
        identity: identityFromStats(after),
      });
    } finally {
      await handle.close();
    }
  }

  async assertWorkspaceQuota(reserveBytes = 0): Promise<void> {
    if (!Number.isSafeInteger(reserveBytes) || reserveBytes < 0 || reserveBytes > this.maxWorkRootBytes) {
      throw new PolicyError("POLICY_QUOTA_EXCEEDED", "The requested workspace reservation exceeds policy.");
    }
    const workspacesRoot = path.join(this.workRoot, "workspaces");
    await mkdir(workspacesRoot, { recursive: true, mode: 0o700 });
    let total = reserveBytes;
    const pending = [workspacesRoot];
    while (pending.length > 0) {
      const current = pending.pop();
      if (current === undefined) break;
      for (const entry of await readdir(current, { withFileTypes: true })) {
        if (entry.isSymbolicLink()) {
          throw new PolicyError("PATH_LINK_REJECTED", "A link was found inside the managed workspace root.");
        }
        const entryPath = path.join(current, entry.name);
        if (entry.isDirectory()) pending.push(entryPath);
        else if (entry.isFile()) {
          const entryStats = await stat(entryPath, { bigint: true });
          if (entryStats.nlink !== 1n) {
            throw new PolicyError("PATH_LINK_REJECTED", "A hard-linked file was found inside the managed workspace root.");
          }
          total += Number(entryStats.size);
        }
        if (total > this.maxWorkRootBytes) {
          throw new PolicyError("POLICY_QUOTA_EXCEEDED", "The managed workspace quota is exhausted.");
        }
      }
    }
  }
}
