import fs from 'node:fs';
import fsp from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { DatabaseSync } from 'node:sqlite';

const nodeRequire = createRequire(import.meta.url);
function openReadOnlySqlite(dbPath: string): DatabaseSync {
  const { DatabaseSync: Ctor } = nodeRequire('node:sqlite') as typeof import('node:sqlite');
  return new Ctor(dbPath, { readOnly: true });
}

export type IndexProbeState = 'no_palace' | 'missing_db' | 'clean' | 'dirty';

export interface LazyProbeOptions {
  readonly budgetMs?: number;
  readonly bypassCache?: boolean;
}

export interface LazyProbeResult {
  readonly palaceRoot: string | null;
  readonly incomingDir: string | null;
  readonly incomingCount: number;
  readonly incomingFiles: readonly string[];
  readonly indexState: IndexProbeState;
  readonly needsIncrementalSync: boolean;
  readonly dirtyMountDirs: readonly string[];
  readonly elapsedMs: number;
  readonly withinBudget: boolean;
}

interface IncomingCacheEntry {
  readonly mtimeMs: number;
  readonly files: readonly string[];
}

interface TrackedMountDir {
  readonly mountId: string;
  readonly relDir: string;
  readonly absDirPath: string;
  readonly recordedMtimeMs: number;
}

interface DbDirsCacheEntry {
  readonly signature: string;
  readonly ring0Root: string | null;
  readonly dirs: readonly TrackedMountDir[];
  cursor: number;
}

const MAX_DIRS_PER_PROBE = 14;
const PROBE_WINDOW_SIZE = 12;

const incomingCache = new Map<string, IncomingCacheEntry>();
const dbDirsCache = new Map<string, DbDirsCacheEntry>();

export function clearLazyProbeCache(): void {
  incomingCache.clear();
  dbDirsCache.clear();
}

async function statOrNullAsync(targetPath: string): Promise<fs.Stats | null> {
  try {
    return await fsp.stat(targetPath);
  } catch {
    return null;
  }
}

async function resolveIncomingFromStat(
  incomingDir: string,
  dirStat: fs.Stats | null,
  bypassCache: boolean
): Promise<{ readonly count: number; readonly files: readonly string[] }> {
  if (!dirStat || !dirStat.isDirectory()) {
    incomingCache.delete(incomingDir);
    return { count: 0, files: [] };
  }
  const cached = !bypassCache ? incomingCache.get(incomingDir) : undefined;
  if (cached && cached.mtimeMs === dirStat.mtimeMs) {
    return { count: cached.files.length, files: cached.files };
  }
  const entries = await fsp.readdir(incomingDir, { withFileTypes: true });
  const files = entries
    .filter((entry) => !entry.name.startsWith('.') && (entry.isFile() || entry.isDirectory()))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));
  incomingCache.set(incomingDir, { mtimeMs: dirStat.mtimeMs, files });
  return { count: files.length, files };
}

function resolveMountRootPath(absRoot: string, rawRootPath: string): string {
  return path.isAbsolute(rawRootPath) ? path.resolve(rawRootPath) : path.resolve(absRoot, rawRootPath);
}

function queryMountDirsFromDb(dbPath: string, signature: string, absRoot: string): DbDirsCacheEntry {
  let db: DatabaseSync | undefined;
  const dirs: TrackedMountDir[] = [];
  let ring0Root: string | null = null;
  try {
    db = openReadOnlySqlite(dbPath);
    const rows = db
      .prepare(
        `SELECT md.mount_id, md.rel_dir, md.mtime_ms, m.root_path
         FROM mount_dirs md
         JOIN mounts m ON m.mount_id = md.mount_id`
      )
      .all() as Array<Record<string, unknown>>;
    const rawDirs: TrackedMountDir[] = [];
    for (const row of rows) {
      const mountId = String(row['mount_id'] ?? '');
      const relDir = String(row['rel_dir'] ?? '');
      const rootPath = String(row['root_path'] ?? '');
      const recordedMtimeMs = Number(row['mtime_ms'] ?? 0);
      if (!mountId || !rootPath) continue;
      const resolvedMountRoot = resolveMountRootPath(absRoot, rootPath);
      if (mountId === 'ring0' && !ring0Root) ring0Root = resolvedMountRoot;
      const absDirPath = relDir === '.' || relDir === ''
        ? resolvedMountRoot
        : path.resolve(resolvedMountRoot, relDir);
      rawDirs.push({ mountId, relDir: relDir || '.', absDirPath, recordedMtimeMs });
    }
    if (!ring0Root) {
      const ring0Row = db
        .prepare("SELECT root_path FROM mounts WHERE mount_id = 'ring0' LIMIT 1")
        .get() as Record<string, unknown> | undefined;
      const rawRing0Root = String(ring0Row?.['root_path'] ?? '').trim();
      if (rawRing0Root) ring0Root = resolveMountRootPath(absRoot, rawRing0Root);
    }
    const normIncoming = path.resolve(ring0Root ?? absRoot, '05-Inbox', 'incoming');
    for (const d of rawDirs) {
      if (d.absDirPath !== normIncoming) dirs.push(d);
    }
  } catch {
    return { signature, ring0Root: null, dirs: [], cursor: 0 };
  } finally {
    try {
      db?.close();
    } catch {}
  }
  const entry: DbDirsCacheEntry = { signature, ring0Root, dirs, cursor: 0 };
  dbDirsCache.set(dbPath, entry);
  return entry;
}

function selectProbeWindow(entry: DbDirsCacheEntry): readonly TrackedMountDir[] {
  if (entry.dirs.length <= MAX_DIRS_PER_PROBE) return entry.dirs;
  const slice: TrackedMountDir[] = [];
  for (let i = 0; i < PROBE_WINDOW_SIZE; i += 1) {
    slice.push(entry.dirs[(entry.cursor + i) % entry.dirs.length]!);
  }
  entry.cursor = (entry.cursor + PROBE_WINDOW_SIZE) % entry.dirs.length;
  return slice;
}

function collectDirtyMountDirs(
  dirs: readonly TrackedMountDir[],
  stats: readonly (fs.Stats | null)[]
): readonly string[] {
  const dirty: string[] = [];
  for (let i = 0; i < dirs.length; i += 1) {
    const entry = dirs[i];
    const st = stats[i];
    if (!entry) continue;
    if (!st || !st.isDirectory() || Math.trunc(st.mtimeMs) !== Math.trunc(entry.recordedMtimeMs)) {
      dirty.push(`${entry.mountId}:${entry.relDir}`);
    }
  }
  return dirty;
}

function buildProbeResult(
  palaceRoot: string | null,
  incomingDir: string | null,
  incoming: { readonly count: number; readonly files: readonly string[] },
  indexState: IndexProbeState,
  dirtyMountDirs: readonly string[],
  startMs: number,
  budgetMs: number
): LazyProbeResult {
  const elapsedMs = performance.now() - startMs;
  return {
    palaceRoot,
    incomingDir,
    incomingCount: incoming.count,
    incomingFiles: incoming.files,
    indexState,
    needsIncrementalSync: indexState === 'missing_db' || indexState === 'dirty',
    dirtyMountDirs,
    elapsedMs,
    withinBudget: elapsedMs < budgetMs,
  };
}

/**
 * Perform a <5ms single-pass parallel lazy probe of `05-Inbox/incoming/` and `.pcos/palace.db` mount_dirs.
 */
export async function probePalaceLazy(
  palaceRoot: string | null | undefined,
  options?: LazyProbeOptions
): Promise<LazyProbeResult> {
  const startMs = performance.now();
  const budgetMs = options?.budgetMs ?? 5;
  const bypassCache = Boolean(options?.bypassCache);
  if (!palaceRoot) {
    return buildProbeResult(null, null, { count: 0, files: [] }, 'no_palace', [], startMs, budgetMs);
  }

  const absRoot = path.resolve(palaceRoot);
  const dbPath = path.join(absRoot, '.pcos', 'palace.db');
  const cachedDb = !bypassCache ? dbDirsCache.get(dbPath) : undefined;
  const initialIncomingDir = path.join(cachedDb?.ring0Root ?? absRoot, '05-Inbox', 'incoming');

  const windowDirs = cachedDb ? selectProbeWindow(cachedDb) : [];
  const [incomingStat, dbStat, walStat, ...warmStats] = await Promise.all([
    statOrNullAsync(initialIncomingDir),
    statOrNullAsync(dbPath),
    statOrNullAsync(`${dbPath}-wal`),
    ...windowDirs.map((d) => statOrNullAsync(d.absDirPath)),
  ]);

  if (path.basename(dbPath).toLowerCase() !== 'palace.db' || !dbStat || !dbStat.isFile()) {
    dbDirsCache.delete(dbPath);
    const fallbackDir = path.join(absRoot, '05-Inbox', 'incoming');
    const fallbackStat = fallbackDir === initialIncomingDir ? incomingStat : await statOrNullAsync(fallbackDir);
    const incoming = await resolveIncomingFromStat(fallbackDir, fallbackStat, bypassCache);
    return buildProbeResult(absRoot, fallbackDir, incoming, 'missing_db', [], startMs, budgetMs);
  }

  const sig = `${Math.trunc(dbStat.mtimeMs)}:${dbStat.size}:${walStat ? Math.trunc(walStat.mtimeMs) : 0}:${walStat?.size ?? 0}`;
  if (cachedDb && cachedDb.signature === sig) {
    const incoming = await resolveIncomingFromStat(initialIncomingDir, incomingStat, bypassCache);
    const dirty = collectDirtyMountDirs(windowDirs, warmStats);
    return buildProbeResult(absRoot, initialIncomingDir, incoming, dirty.length > 0 ? 'dirty' : 'clean', dirty, startMs, budgetMs);
  }

  const entry = queryMountDirsFromDb(dbPath, sig, absRoot);
  const resolvedIncomingDir = path.join(entry.ring0Root ?? absRoot, '05-Inbox', 'incoming');
  const coldWindow = selectProbeWindow(entry);
  const [resolvedIncomingStat, ...coldStats] = await Promise.all([
    resolvedIncomingDir === initialIncomingDir ? Promise.resolve(incomingStat) : statOrNullAsync(resolvedIncomingDir),
    ...coldWindow.map((d) => statOrNullAsync(d.absDirPath)),
  ]);
  const incoming = await resolveIncomingFromStat(resolvedIncomingDir, resolvedIncomingStat, bypassCache);
  const dirty = collectDirtyMountDirs(coldWindow, coldStats);
  return buildProbeResult(absRoot, resolvedIncomingDir, incoming, dirty.length > 0 ? 'dirty' : 'clean', dirty, startMs, budgetMs);
}
