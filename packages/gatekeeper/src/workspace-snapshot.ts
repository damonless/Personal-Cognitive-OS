import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Sha256 } from '@pcos/contracts';
import { rollbackFromSnapshot, type TelemetryDb } from '@pcos/telemetry';

export interface WorkspaceRollbackSnapshot {
  readonly rootDir: string;
  readonly sig: ReadonlyMap<string, string>;
  readonly contents: ReadonlyMap<string, Buffer>;
  readonly dirs: ReadonlySet<string>;
  readonly gitDirtyFiles: ReadonlySet<string>;
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', '.codegraph', 'dist', 'build', '.pcos']);
const MAX_CONTENT_BYTES = 2 * 1024 * 1024;
const TOTAL_CONTENT_BUDGET = 64 * 1024 * 1024;

function computeFileSig(fullPath: string, stat: fs.Stats): string {
  const base = `${stat.size}:${Math.floor(stat.mtimeMs)}`;
  if (stat.size > 64 * 1024) return base;
  try {
    const digest = createHash('sha1').update(fs.readFileSync(fullPath)).digest('hex').slice(0, 8);
    return `${base}:${digest}`;
  } catch {
    return base;
  }
}

function readGitDirtyPaths(rootDir: string): Set<string> {
  const dirty = new Set<string>();
  try {
    const res = spawnSync('git', ['-c', 'core.quotePath=false', 'status', '--porcelain', '-uall'], {
      cwd: rootDir,
      encoding: 'utf8',
      timeout: 3000,
    });
    for (const line of (res.stdout ?? '').split(/\r?\n/)) {
      if (!line.trim()) continue;
      let rel = line.slice(3).trim();
      if (rel.includes(' -> ')) rel = rel.split(' -> ').pop()!.trim();
      if (rel.startsWith('"') && rel.endsWith('"')) rel = rel.slice(1, -1);
      rel = rel.replace(/\\/g, '/');
      if (rel && !rel.startsWith('.pcos/')) dirty.add(rel);
    }
  } catch {
    // Non-git directories return empty dirty set.
  }
  return dirty;
}

function walkWorkspaceTree(
  rootDir: string,
  maxFiles: number,
  collectContents: boolean
): {
  sig: Map<string, string>;
  contents: Map<string, Buffer>;
  dirs: Set<string>;
} {
  const sig = new Map<string, string>();
  const contents = new Map<string, Buffer>();
  const dirs = new Set<string>();
  let totalBytes = 0;

  const walk = (currentDir: string, depth: number): void => {
    if (depth > 12 || sig.size >= maxFiles) return;
    const relDir = path.relative(rootDir, currentDir).replace(/\\/g, '/');
    if (relDir && relDir !== '.') dirs.add(relDir);
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (sig.size >= maxFiles) break;
      if (IGNORED_DIRS.has(entry.name) || entry.isSymbolicLink()) continue;
      const fullPath = path.join(currentDir, entry.name);
      const relPath = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (entry.isDirectory()) {
        dirs.add(relPath);
        walk(fullPath, depth + 1);
      } else if (entry.isFile()) {
        const stat = fs.statSync(fullPath);
        sig.set(relPath, computeFileSig(fullPath, stat));
        if (collectContents && stat.size <= MAX_CONTENT_BYTES && totalBytes + stat.size <= TOTAL_CONTENT_BUDGET) {
          const buf = fs.readFileSync(fullPath);
          contents.set(relPath, buf);
          totalBytes += buf.length;
        }
      }
    }
  };

  if (rootDir && fs.existsSync(rootDir)) walk(path.resolve(rootDir), 0);
  return { sig, contents, dirs };
}

export function captureWorkspaceMutationSignature(rootDir: string, maxFiles = 10000): Map<string, string> {
  return walkWorkspaceTree(rootDir, maxFiles, false).sig;
}

export function captureWorkspaceSnapshot(rootDir: string, maxFiles = 10000): WorkspaceRollbackSnapshot {
  const resolved = path.resolve(rootDir);
  const gitDirtyFiles = fs.existsSync(resolved) ? readGitDirtyPaths(resolved) : new Set<string>();
  const { sig, contents, dirs } = walkWorkspaceTree(resolved, maxFiles, true);
  return { rootDir: resolved, sig, contents, dirs, gitDirtyFiles };
}

function pruneEmptyCreatedParents(rootDir: string, relFile: string, preservedDirs: ReadonlySet<string>): void {
  let parent = path.dirname(relFile).replace(/\\/g, '/');
  while (parent && parent !== '.' && !preservedDirs.has(parent)) {
    const fullParent = path.join(rootDir, parent);
    try {
      if (fs.existsSync(fullParent) && fs.readdirSync(fullParent).length === 0) {
        fs.rmdirSync(fullParent);
        const next = path.dirname(parent).replace(/\\/g, '/');
        if (next === parent) break;
        parent = next;
      } else {
        break;
      }
    } catch {
      break;
    }
  }
}

function restoreSingleFile(
  rootDir: string,
  relPath: string,
  snapshot: WorkspaceRollbackSnapshot
): boolean {
  const fullPath = path.join(rootDir, relPath);
  const saved = snapshot.contents.get(relPath);
  if (saved !== undefined) {
    fs.mkdirSync(path.dirname(fullPath), { recursive: true });
    fs.writeFileSync(fullPath, saved);
    return true;
  }
  if (!snapshot.gitDirtyFiles.has(relPath)) {
    const gitRes = spawnSync('git', ['checkout', '--', relPath], { cwd: rootDir });
    return gitRes.status === 0;
  }
  return false;
}

/**
 * Restore workspace files to a pre-mutation snapshot (removing newly created files and restoring modified/deleted ones).
 */
export function restoreWorkspaceSnapshot(
  rootDir: string,
  preSnapshot: WorkspaceRollbackSnapshot,
  postSig: ReadonlyMap<string, string> = captureWorkspaceMutationSignature(rootDir)
): { readonly mutatedFiles: string[]; readonly restoredFiles: string[] } {
  const mutatedFiles: string[] = [];
  const restoredFiles: string[] = [];

  for (const [relPath, curSig] of postSig.entries()) {
    const prevSig = preSnapshot.sig.get(relPath);
    if (prevSig === undefined) {
      if (preSnapshot.gitDirtyFiles.has(relPath)) continue;
      mutatedFiles.push(relPath);
      const fullPath = path.join(rootDir, relPath);
      if (fs.existsSync(fullPath)) {
        fs.unlinkSync(fullPath);
        restoredFiles.push(relPath);
      }
      pruneEmptyCreatedParents(rootDir, relPath, preSnapshot.dirs);
    } else if (prevSig !== curSig) {
      mutatedFiles.push(relPath);
      if (restoreSingleFile(rootDir, relPath, preSnapshot)) restoredFiles.push(relPath);
    }
  }

  for (const relPath of preSnapshot.sig.keys()) {
    if (!postSig.has(relPath)) {
      mutatedFiles.push(relPath);
      if (restoreSingleFile(rootDir, relPath, preSnapshot)) restoredFiles.push(relPath);
    }
  }

  return { mutatedFiles, restoredFiles };
}

/**
 * Copy a bounded workspace into an isolated temp stage directory (physical copy, zero symlinks/junctions).
 */
export function prepareEphemeralStageWorkspace(
  realRootDir: string,
  stageRootDir?: string
): { readonly stageDir: string; readonly preSnapshot: WorkspaceRollbackSnapshot } {
  const resolved = path.resolve(realRootDir);
  const stageDir = stageRootDir
    ? path.join(stageRootDir, 'ws')
    : fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-stage-'));
  fs.mkdirSync(stageDir, { recursive: true });
  const { sig, dirs } = walkWorkspaceTree(resolved, 1500, false);
  for (const d of dirs) fs.mkdirSync(path.join(stageDir, d), { recursive: true });
  for (const rel of sig.keys()) {
    const dest = path.join(stageDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(path.join(resolved, rel), dest);
  }
  return { stageDir, preSnapshot: captureWorkspaceSnapshot(stageDir) };
}

export async function rollbackDocumentSnapshot(
  telemetryDb: TelemetryDb,
  snapshotId: string
): Promise<{ readonly snapshot_id: string; readonly abs_path: string; readonly restored_sha256: Sha256 | null }> {
  return rollbackFromSnapshot(telemetryDb, snapshotId);
}
