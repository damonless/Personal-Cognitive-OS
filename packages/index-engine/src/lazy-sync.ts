import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { computeSha256, type PalaceFs, type ResolvedMount } from '@pcos/palace-fs';
import type { PalaceDb } from './db.js';
import {
  commitMountPlan,
  purgeRemovedMounts,
  type ExistingDocMeta,
  type MountDiffPlan,
  type SyncSkippedError,
} from './sync-store.js';

export type { SyncSkippedError } from './sync-store.js';

export interface LazySyncResult {
  readonly lazy_sync_ms: number;
  readonly state: 'CLEAN' | 'UPDATED';
  readonly upserted: number;
  readonly deleted: number;
  readonly hash_noop: number;
  readonly mounts_synced: number;
  readonly skipped_errors: readonly SyncSkippedError[];
}

export interface LazySyncOptions {
  readonly fullScan?: boolean;
  readonly strictConfidentiality?: boolean;
  readonly excludedPrefixes?: readonly string[];
}

export interface MountWatchState {
  readonly mountId: string;
  readonly rootPath: string;
  watcher: fs.FSWatcher | null;
  readonly dirtyFiles: Set<string>;
  readonly dirtyDirs: Set<string>;
  overflow: boolean;
}

function isExcludedPath(relPosix: string, hasAdapter: boolean, extra: readonly string[]): boolean {
  const norm = relPosix.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!norm) return false;
  const parts = norm.split('/');
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules' || p === '_tools' || p === '_config')) return true;
  if (parts[parts.length - 1]?.includes('.pcos-tmp-')) return true;
  if (norm === '05-Inbox/incoming' || norm.startsWith('05-Inbox/incoming/')) return true;
  if (hasAdapter && (norm === '90-Templates' || norm.startsWith('90-Templates/'))) return true;
  return extra.some((prefix) => norm === prefix || norm.startsWith(`${prefix.replace(/\/+$/, '')}/`));
}

export function attachMountWatcher(mount: ResolvedMount, extraExcluded: readonly string[]): MountWatchState {
  const state: MountWatchState = {
    mountId: mount.id,
    rootPath: mount.root_path,
    watcher: null,
    dirtyFiles: new Set(),
    dirtyDirs: new Set(),
    overflow: false,
  };
  if (!fs.existsSync(mount.root_path)) return state;
  try {
    const hasAdapter = Boolean(mount.schema_adapter);
    const watcher = fs.watch(mount.root_path, { recursive: true }, (evt, rawName) => {
      if (!rawName) {
        state.overflow = true;
        return;
      }
      const rel = String(rawName).replace(/\\/g, '/').replace(/^\/+/, '');
      if (isExcludedPath(rel, hasAdapter, extraExcluded)) return;
      if (rel.toLowerCase().endsWith('.md')) {
        state.dirtyFiles.add(rel);
      } else if (evt === 'rename') {
        state.dirtyDirs.add(rel);
      }
    });
    watcher.unref();
    state.watcher = watcher;
  } catch {
    state.watcher = null;
  }
  return state;
}

function walkMount(
  rootPath: string,
  hasAdapter: boolean,
  extraExcluded: readonly string[],
  skipFileStat = false
): { files: Map<string, { mtimeMs: number; size: number }>; dirs: Map<string, number> } {
  const files = new Map<string, { mtimeMs: number; size: number }>();
  const dirs = new Map<string, number>();
  const visit = (absDir: string, relDir: string): void => {
    try {
      dirs.set(relDir, Math.trunc(fs.statSync(absDir).mtimeMs));
    } catch {
      return;
    }
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
      const rel = relDir ? `${relDir}/${ent.name}` : ent.name;
      if (isExcludedPath(rel, hasAdapter, extraExcluded)) continue;
      const full = path.join(absDir, ent.name);
      if (ent.isDirectory()) {
        visit(full, rel);
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        if (skipFileStat) {
          files.set(rel, { mtimeMs: 0, size: 0 });
        } else {
          const st = fs.statSync(full);
          files.set(rel, { mtimeMs: Math.trunc(st.mtimeMs), size: st.size });
        }
      }
    }
  };
  if (fs.existsSync(rootPath)) visit(rootPath, '');
  return { files, dirs };
}

function classifySingleFile(
  absPath: string,
  relPath: string,
  stat: { mtimeMs: number; size: number },
  existing: ExistingDocMeta | undefined,
  plan: MountDiffPlan
): void {
  const mtimeMs = Math.trunc(stat.mtimeMs);
  if (!existing) {
    plan.toUpsert.push(relPath);
    return;
  }
  if (existing.mtime_ms === mtimeMs && existing.size_bytes === stat.size) return;
  const sha = computeSha256(fs.readFileSync(absPath));
  if (sha === existing.sha256) {
    plan.mtimeOnly.push({ doc_key: existing.doc_key, mtime_ms: mtimeMs, size_bytes: stat.size });
  } else {
    plan.toUpsert.push(relPath);
  }
}

function buildFullDiffPlan(
  mount: ResolvedMount,
  existingDocs: Map<string, ExistingDocMeta>,
  extraExcluded: readonly string[]
): MountDiffPlan {
  const isFresh = existingDocs.size === 0;
  const { files, dirs } = walkMount(mount.root_path, Boolean(mount.schema_adapter), extraExcluded, isFresh);
  const plan: MountDiffPlan = {
    toUpsert: [],
    toDelete: [],
    mtimeOnly: [],
    dirs,
    replaceAllDirs: true,
    isFreshMount: isFresh,
  };
  for (const [relPath, st] of files.entries()) {
    classifySingleFile(path.join(mount.root_path, relPath), relPath, st, existingDocs.get(relPath), plan);
  }
  for (const [relPath, meta] of existingDocs.entries()) {
    if (!files.has(relPath)) plan.toDelete.push(meta);
  }
  return plan;
}

function buildDirtyDiffPlan(
  mount: ResolvedMount,
  existingDocs: Map<string, ExistingDocMeta>,
  dirtyFiles: Set<string>,
  dirtyDirs: Set<string>,
  extraExcluded: readonly string[]
): MountDiffPlan {
  const plan: MountDiffPlan = { toUpsert: [], toDelete: [], mtimeOnly: [], dirs: new Map(), replaceAllDirs: false };
  const candidates = new Set<string>(dirtyFiles);
  const hasAdapter = Boolean(mount.schema_adapter);

  for (const dirRel of dirtyDirs) {
    const absDir = dirRel ? path.join(mount.root_path, dirRel) : mount.root_path;
    if (!fs.existsSync(absDir)) {
      const prefix = dirRel ? `${dirRel}/` : '';
      for (const [rel, meta] of existingDocs.entries()) {
        if (!prefix || rel.startsWith(prefix)) plan.toDelete.push(meta);
      }
      continue;
    }
    plan.dirs.set(dirRel, Math.trunc(fs.statSync(absDir).mtimeMs));
    for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
      const rel = dirRel ? `${dirRel}/${ent.name}` : ent.name;
      if (isExcludedPath(rel, hasAdapter, extraExcluded)) continue;
      if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) candidates.add(rel);
      else if (ent.isDirectory()) {
        const sub = walkMount(path.join(absDir, ent.name), hasAdapter, extraExcluded);
        for (const f of sub.files.keys()) candidates.add(`${rel}/${f}`);
        for (const [sd, mt] of sub.dirs.entries()) plan.dirs.set(sd ? `${rel}/${sd}` : rel, mt);
      }
    }
  }

  for (const relPath of candidates) {
    if (isExcludedPath(relPath, hasAdapter, extraExcluded)) continue;
    const absPath = path.join(mount.root_path, relPath);
    if (!fs.existsSync(absPath)) {
      const prev = existingDocs.get(relPath);
      if (prev) plan.toDelete.push(prev);
      continue;
    }
    const st = fs.statSync(absPath);
    if (st.isFile()) classifySingleFile(absPath, relPath, st, existingDocs.get(relPath), plan);
  }
  return plan;
}

async function checkColdMountsBatch(
  db: PalaceDb,
  coldMounts: readonly ResolvedMount[],
  extraExcluded: readonly string[]
): Promise<{ mount: ResolvedMount; plan: MountDiffPlan | null }[]> {
  const byMount = new Map<string, ResolvedMount>(coldMounts.map((m) => [m.id, m]));
  const placeholders = coldMounts.map(() => '?').join(',');
  const dirRows = db.sqlite
    .prepare(`SELECT mount_id, rel_dir, mtime_ms FROM mount_dirs WHERE mount_id IN (${placeholders})`)
    .all(...coldMounts.map((m) => m.id)) as { mount_id: string; rel_dir: string; mtime_ms: number }[];

  const dirChecks = await Promise.all(
    dirRows.map(async (row) => {
      const mount = byMount.get(row.mount_id)!;
      const absDir = row.rel_dir ? path.join(mount.root_path, row.rel_dir) : mount.root_path;
      try {
        const st = await fsp.stat(absDir);
        return { mount_id: row.mount_id, rel_dir: row.rel_dir, changed: Math.trunc(st.mtimeMs) !== row.mtime_ms };
      } catch {
        return { mount_id: row.mount_id, rel_dir: row.rel_dir, changed: true };
      }
    })
  );

  const dirtyDirsByMount = new Map<string, Set<string>>();
  for (const item of dirChecks) {
    if (!item.changed) continue;
    let set = dirtyDirsByMount.get(item.mount_id);
    if (!set) {
      set = new Set();
      dirtyDirsByMount.set(item.mount_id, set);
    }
    set.add(item.rel_dir);
  }

  return Promise.all(
    coldMounts.map(async (mount) => {
      const dirtyDirs = dirtyDirsByMount.get(mount.id) ?? new Set<string>();
      const dirtyFiles = new Set<string>();
      const hasMoreThan25 = Boolean(
        db.sqlite.prepare('SELECT 1 FROM documents WHERE mount_id = ? LIMIT 1 OFFSET 25').get(mount.id)
      );
      let existingDocs: Map<string, ExistingDocMeta> | null = null;
      if (!hasMoreThan25) {
        existingDocs = loadExistingDocs(db, mount.id);
        const docStats = await Promise.all(
          [...existingDocs.values()].map(async (meta) => {
            try {
              const st = await fsp.stat(path.join(mount.root_path, meta.rel_path));
              return {
                relPath: meta.rel_path,
                changed: Math.trunc(st.mtimeMs) !== meta.mtime_ms || st.size !== meta.size_bytes,
              };
            } catch {
              return { relPath: meta.rel_path, changed: true };
            }
          })
        );
        for (const d of docStats) {
          if (d.changed) dirtyFiles.add(d.relPath);
        }
      }
      if (dirtyFiles.size === 0 && dirtyDirs.size === 0) return { mount, plan: null };
      const existing = existingDocs ?? loadExistingDocsForDirs(db, mount.id, dirtyFiles, dirtyDirs);
      return { mount, plan: buildDirtyDiffPlan(mount, existing, dirtyFiles, dirtyDirs, extraExcluded) };
    })
  );
}

function loadExistingDocs(db: PalaceDb, mountId: string): Map<string, ExistingDocMeta> {
  const rows = db.sqlite
    .prepare('SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256 FROM documents WHERE mount_id = ?')
    .all(mountId) as unknown as ExistingDocMeta[];
  return new Map(rows.map((r) => [r.rel_path, r]));
}

function loadExistingDocsForPaths(
  db: PalaceDb,
  mountId: string,
  relPaths: readonly string[]
): Map<string, ExistingDocMeta> {
  if (relPaths.length === 0) return new Map();
  const placeholders = relPaths.map(() => '?').join(',');
  const rows = db.sqlite
    .prepare(
      `SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256
       FROM documents WHERE mount_id = ? AND rel_path IN (${placeholders})`
    )
    .all(mountId, ...relPaths) as unknown as ExistingDocMeta[];
  return new Map(rows.map((r) => [r.rel_path, r]));
}

function loadExistingDocsForDirs(
  db: PalaceDb,
  mountId: string,
  dirtyFiles: Set<string>,
  dirtyDirs: Set<string>
): Map<string, ExistingDocMeta> {
  if (dirtyDirs.size === 0 && dirtyFiles.size <= 200) {
    return loadExistingDocsForPaths(db, mountId, [...dirtyFiles]);
  }
  if (!dirtyDirs.has('') && dirtyDirs.size <= 20) {
    const clauses: string[] = [];
    const params: string[] = [mountId];
    for (const dir of dirtyDirs) {
      const clean = dir.replace(/\/+$/, '');
      if (!clean) return loadExistingDocs(db, mountId);
      clauses.push('rel_path LIKE ?');
      params.push(`${clean}/%`);
    }
    if (dirtyFiles.size > 0 && dirtyFiles.size <= 200) {
      const ph = [...dirtyFiles].map(() => '?').join(',');
      clauses.push(`rel_path IN (${ph})`);
      params.push(...dirtyFiles);
    }
    const rows = db.sqlite
      .prepare(
        `SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256
         FROM documents WHERE mount_id = ? AND (${clauses.join(' OR ')})`
      )
      .all(...params) as unknown as ExistingDocMeta[];
    return new Map(rows.map((r) => [r.rel_path, r]));
  }
  return loadExistingDocs(db, mountId);
}

/**
 * Execute `<5ms` lazy incremental sync across all active mounts.
 */
export async function runLazySync(
  db: PalaceDb,
  palace: PalaceFs,
  watchers: Map<string, MountWatchState>,
  enableWatcher: boolean,
  options: LazySyncOptions = {}
): Promise<LazySyncResult> {
  const t0 = performance.now();
  const mounts = palace.config.registry.list();
  const extraExcluded = options.excludedPrefixes ?? [];
  const strictConfidentiality = options.strictConfidentiality !== false;
  const skipped: SyncSkippedError[] = [];

  let totalUpserted = 0;
  let totalDeleted = purgeRemovedMounts(db, new Set(mounts.map((m) => m.id)));
  let totalHashNoop = 0;
  let hasWatchers = false;
  for (const m of mounts) {
    if (watchers.get(m.id)?.watcher) hasWatchers = true;
  }
  if (hasWatchers) await new Promise<void>((resolve) => setImmediate(resolve));

  const coldMounts: ResolvedMount[] = [];
  for (const mount of mounts) {
    const state = watchers.get(mount.id);
    const mountRow = db.sqlite.prepare('SELECT last_scan_ms FROM mounts WHERE mount_id = ?').get(mount.id) as
      | { last_scan_ms: number }
      | undefined;
    const isInitial = !mountRow || mountRow.last_scan_ms === 0 || Boolean(options.fullScan) || Boolean(state?.overflow);
    if (!isInitial && state?.watcher && state.dirtyFiles.size === 0 && state.dirtyDirs.size === 0) continue;

    let plan: MountDiffPlan | null = null;
    if (isInitial) {
      if (state) {
        state.dirtyFiles.clear();
        state.dirtyDirs.clear();
        state.overflow = false;
      }
      plan = buildFullDiffPlan(mount, loadExistingDocs(db, mount.id), extraExcluded);
    } else if (state?.watcher) {
      const files = new Set(state.dirtyFiles);
      const dirs = new Set(state.dirtyDirs);
      state.dirtyFiles.clear();
      state.dirtyDirs.clear();
      plan = buildDirtyDiffPlan(mount, loadExistingDocsForDirs(db, mount.id, files, dirs), files, dirs, extraExcluded);
    } else {
      coldMounts.push(mount);
      continue;
    }

    if (plan && (plan.toUpsert.length > 0 || plan.toDelete.length > 0 || plan.mtimeOnly.length > 0 || isInitial)) {
      const stats = commitMountPlan(db, palace, mount, plan, strictConfidentiality, skipped);
      totalUpserted += stats.upserted;
      totalDeleted += stats.deleted;
      totalHashNoop += stats.hashNoop;
    }
    if (enableWatcher && !watchers.has(mount.id)) {
      watchers.set(mount.id, attachMountWatcher(mount, extraExcluded));
    }
  }

  if (coldMounts.length > 0) {
    for (const { mount, plan } of await checkColdMountsBatch(db, coldMounts, extraExcluded)) {
      if (plan && (plan.toUpsert.length > 0 || plan.toDelete.length > 0 || plan.mtimeOnly.length > 0)) {
        const stats = commitMountPlan(db, palace, mount, plan, strictConfidentiality, skipped);
        totalUpserted += stats.upserted;
        totalDeleted += stats.deleted;
        totalHashNoop += stats.hashNoop;
      }
      if (enableWatcher && !watchers.has(mount.id)) {
        watchers.set(mount.id, attachMountWatcher(mount, extraExcluded));
      }
    }
  }

  const elapsed = Number((performance.now() - t0).toFixed(3));
  const updated = totalUpserted > 0 || totalDeleted > 0 || totalHashNoop > 0;
  return {
    lazy_sync_ms: elapsed,
    state: updated ? 'UPDATED' : 'CLEAN',
    upserted: totalUpserted,
    deleted: totalDeleted,
    hash_noop: totalHashNoop,
    mounts_synced: mounts.length,
    skipped_errors: skipped,
  };
}
