import fs from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import type { PalaceFs, ResolvedMount } from '@pcos/palace-fs';
import {
  buildDirtyDiffPlan,
  buildFullDiffPlan,
  buildVerifiedColdDiffPlan,
  checkColdMountsBatch,
  getMountExcludedPrefixes,
  isExcludedPath,
  walkMount,
} from './cold-sync.js';
import type { PalaceDb } from './db.js';
import {
  commitMountPlan,
  groupDirtyHints,
  hasMountPlanChanges,
  loadExistingDirs,
  loadExistingDocs,
  loadExistingDocsForDirs,
  purgeRemovedMounts,
  type DirtyPathHint,
  type MountDiffPlan,
  type SyncSkippedError,
} from './sync-store.js';

export type { DirtyPathHint, SyncSkippedError } from './sync-store.js';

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
  readonly dirtyHints?: readonly DirtyPathHint[];
  readonly coldVerifiedMounts?: Set<string>;
}

export interface MountWatchState {
  readonly mountId: string;
  readonly rootPath: string;
  watcher: fs.FSWatcher | null;
  readonly dirtyFiles: Set<string>;
  readonly dirtyDirs: Set<string>;
  overflow: boolean;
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
        try {
          if (fs.statSync(path.join(mount.root_path, rel)).isDirectory()) state.dirtyDirs.add(rel);
        } catch {
          state.dirtyDirs.add(rel);
        }
      }
    });
    watcher.unref();
    state.watcher = watcher;
  } catch {
    state.watcher = null;
  }
  return state;
}

function canonicalJson(val: unknown): string {
  if (val === null || typeof val !== 'object') return JSON.stringify(val);
  if (Array.isArray(val)) return `[${val.map(canonicalJson).join(',')}]`;
  const entries = Object.entries(val as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(',')}}`;
}

export function computeMountMetaFingerprint(mount: ResolvedMount, mountExcluded: readonly string[]): string {
  const adapterJson = canonicalJson(mount.schema_adapter ?? null);
  const exclusionsJson = JSON.stringify(mountExcluded);
  return `${mount.ring}|${mount.mode}|${mount.visibility}|${mount.root_path}|${adapterJson}|${exclusionsJson}`;
}

export function probeDarwinCoalescedMarkdownFiles(
  db: PalaceDb,
  mount: ResolvedMount,
  extraExcluded: readonly string[]
): { files: Set<string>; dirs: Set<string> } {
  const files = new Set<string>();
  const dirs = new Set<string>();
  const overCap = db.sqlite
    .prepare('SELECT 1 FROM documents WHERE mount_id = ? LIMIT 1 OFFSET 64')
    .get(mount.id);
  if (overCap) return { files, dirs };
  const existing = loadExistingDocs(db, mount.id);
  for (const [relPath, meta] of existing.entries()) {
    try {
      const st = fs.statSync(path.join(mount.root_path, relPath));
      if (Math.trunc(st.mtimeMs) !== meta.mtime_ms || st.size !== meta.size_bytes) {
        files.add(relPath);
      }
    } catch {
      files.add(relPath);
      const parent = path.posix.dirname(relPath);
      dirs.add(parent === '.' ? '' : parent);
    }
  }
  const hasAdapter = Boolean(mount.schema_adapter);
  const mountExcluded = getMountExcludedPrefixes(mount, extraExcluded);
  const dirRows = db.sqlite
    .prepare('SELECT rel_dir, mtime_ms FROM mount_dirs WHERE mount_id = ?')
    .all(mount.id) as { rel_dir: string; mtime_ms: number }[];
  const knownDirs = new Set(dirRows.map((r) => r.rel_dir));
  for (const row of dirRows) {
    const absDir = row.rel_dir ? path.join(mount.root_path, row.rel_dir) : mount.root_path;
    try {
      const dst = fs.statSync(absDir);
      if (!dst.isDirectory() || Math.trunc(dst.mtimeMs) === row.mtime_ms) continue;
      let foundNewMd = false;
      for (const ent of fs.readdirSync(absDir, { withFileTypes: true })) {
        const rel = row.rel_dir ? `${row.rel_dir}/${ent.name}` : ent.name;
        if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
          if (!existing.has(rel) && !isExcludedPath(rel, hasAdapter, mountExcluded)) {
            files.add(rel);
            foundNewMd = true;
          }
        } else if (ent.isDirectory() && !knownDirs.has(rel) && !isExcludedPath(rel, hasAdapter, mountExcluded)) {
          for (const subRel of walkMount(mount.root_path, hasAdapter, mountExcluded, true, rel).files.keys()) {
            if (!existing.has(subRel)) {
              files.add(subRel);
              foundNewMd = true;
            }
          }
        }
      }
      if (foundNewMd) dirs.add(row.rel_dir);
    } catch {
      // Directory removal is handled when tracked documents inside it fail statSync above.
    }
  }
  return { files, dirs };
}

function ensureWatcherAttached(
  mount: ResolvedMount,
  watchers: Map<string, MountWatchState>,
  enableWatcher: boolean,
  extraExcluded: readonly string[]
): MountWatchState | undefined {
  if (enableWatcher && !watchers.has(mount.id)) {
    watchers.set(mount.id, attachMountWatcher(mount, extraExcluded));
  }
  return watchers.get(mount.id);
}

/**
 * Execute `<5ms` lazy incremental sync across all active mounts,
 * with first-scan per-process stat verification for cold mounts.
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
  const activeMountIds = new Set(mounts.map((m) => m.id));

  for (const [id, st] of watchers.entries()) {
    if (!activeMountIds.has(id)) {
      st.watcher?.close();
      watchers.delete(id);
    }
  }
  if (options.coldVerifiedMounts) {
    for (const id of options.coldVerifiedMounts) {
      if (!activeMountIds.has(id)) options.coldVerifiedMounts.delete(id);
    }
  }

  const mountRows = db.sqlite
    .prepare('SELECT mount_id, ring, mode, visibility, root_path, last_scan_ms FROM mounts')
    .all() as { mount_id: string; ring: string; mode: string; visibility: string; root_path: string; last_scan_ms: number }[];
  const mountRowMap = new Map(mountRows.map((r) => [r.mount_id, r]));
  let hasRemovedMount = false;
  for (const id of mountRowMap.keys()) {
    if (!activeMountIds.has(id) && !id.startsWith('kit-')) {
      hasRemovedMount = true;
      break;
    }
  }
  let totalUpserted = 0;
  let totalDeleted = hasRemovedMount ? purgeRemovedMounts(db, activeMountIds) : 0;
  let totalHashNoop = 0;
  let hasWatchers = false;
  for (const m of mounts) {
    if (watchers.get(m.id)?.watcher) hasWatchers = true;
  }
  if (hasWatchers) await new Promise<void>((resolve) => setImmediate(resolve));

  const hintsByMount = groupDirtyHints(options.dirtyHints);
  const coldMounts: ResolvedMount[] = [];
  for (const mount of mounts) {
    let state = watchers.get(mount.id);
    const hint = hintsByMount.get(mount.id);
    const mountRow = mountRowMap.get(mount.id);
    const rowDrifted =
      Boolean(mountRow) &&
      (mountRow!.ring !== mount.ring ||
        mountRow!.mode !== mount.mode ||
        mountRow!.visibility !== mount.visibility ||
        mountRow!.root_path !== mount.root_path);
    const needsColdVerify = Boolean(options.coldVerifiedMounts && !options.coldVerifiedMounts.has(mount.id));
    const checkMetaDrift = Boolean(mountRow) && (needsColdVerify || !options.coldVerifiedMounts || rowDrifted);
    const mountExcluded =
      checkMetaDrift || !mountRow || mountRow.last_scan_ms === 0 || Boolean(options.fullScan) || Boolean(state?.overflow) || Boolean(hint) || Boolean(state?.dirtyFiles.size || state?.dirtyDirs.size)
        ? getMountExcludedPrefixes(mount, extraExcluded)
        : extraExcluded;
    let metaDrifted = false;
    let fingerprint: string | undefined;
    if (checkMetaDrift) {
      fingerprint = computeMountMetaFingerprint(mount, mountExcluded);
      const prevMeta = (
        db.sqlite.prepare('SELECT value FROM meta WHERE key = ?').get(`mount_meta:${mount.id}`) as
          | { value: string }
          | undefined
      )?.value;
      metaDrifted = prevMeta !== fingerprint;
    }
    const hasDrift = rowDrifted || metaDrifted;
    const isInitial = !mountRow || mountRow.last_scan_ms === 0 || Boolean(options.fullScan) || Boolean(state?.overflow);

    if (hasDrift && state) {
      state.watcher?.close();
      watchers.delete(mount.id);
      state = undefined;
    }

    let plan: MountDiffPlan | null = null;
    let processedFiles: Set<string> | null = null;
    let processedDirs: Set<string> | null = null;
    const shouldClearOverflow = Boolean(state?.overflow) && (isInitial || hasDrift);
    if (isInitial || hasDrift) {
      state = ensureWatcherAttached(mount, watchers, enableWatcher, mountExcluded);
      if (state) {
        processedFiles = new Set(state.dirtyFiles);
        processedDirs = new Set(state.dirtyDirs);
      }
      plan = buildFullDiffPlan(mount, loadExistingDocs(db, mount.id), mountExcluded, hasDrift);
      options.coldVerifiedMounts?.add(mount.id);
    } else if (needsColdVerify) {
      if (hint) {
        processedFiles = new Set<string>(state?.dirtyFiles ?? []);
        processedDirs = new Set<string>(state?.dirtyDirs ?? []);
        const files = new Set<string>([...processedFiles, ...hint.files]);
        const dirs = new Set<string>([...processedDirs, ...hint.dirs]);
        const existingDirs = dirs.size > 0 ? loadExistingDirs(db, mount.id) : undefined;
        plan = buildDirtyDiffPlan(
          mount,
          loadExistingDocsForDirs(db, mount.id, files, dirs),
          files,
          dirs,
          mountExcluded,
          hint.files,
          existingDirs
        );
      } else {
        state = ensureWatcherAttached(mount, watchers, enableWatcher, mountExcluded);
        if (state) {
          processedFiles = new Set(state.dirtyFiles);
          processedDirs = new Set(state.dirtyDirs);
        }
        plan = buildVerifiedColdDiffPlan(db, mount, mountExcluded);
        options.coldVerifiedMounts?.add(mount.id);
      }
    } else if (state?.watcher) {
      const darwinProbed =
        process.platform === 'darwin'
          ? probeDarwinCoalescedMarkdownFiles(db, mount, extraExcluded)
          : null;
      const hasDarwinHits = Boolean(darwinProbed && (darwinProbed.files.size > 0 || darwinProbed.dirs.size > 0));
      if (state.dirtyFiles.size === 0 && state.dirtyDirs.size === 0 && !hasDarwinHits && !hint) continue;
      const effectiveExcluded = hasDarwinHits ? getMountExcludedPrefixes(mount, extraExcluded) : mountExcluded;
      processedFiles = new Set<string>(state.dirtyFiles);
      processedDirs = new Set<string>(state.dirtyDirs);
      const files = new Set<string>([...processedFiles, ...(darwinProbed?.files ?? []), ...(hint?.files ?? [])]);
      const dirs = new Set<string>([...processedDirs, ...(darwinProbed?.dirs ?? []), ...(hint?.dirs ?? [])]);
      const existingDirs = dirs.size > 0 ? loadExistingDirs(db, mount.id) : undefined;
      plan = buildDirtyDiffPlan(
        mount,
        loadExistingDocsForDirs(db, mount.id, files, dirs),
        files,
        dirs,
        effectiveExcluded,
        hint?.files,
        existingDirs
      );
      if (hasDarwinHits && hasMountPlanChanges(plan, false)) {
        fingerprint = fingerprint ?? computeMountMetaFingerprint(mount, effectiveExcluded);
      }
    } else {
      coldMounts.push(mount);
      continue;
    }

    if (hasMountPlanChanges(plan, isInitial || hasDrift)) {
      const fp = fingerprint ?? computeMountMetaFingerprint(mount, mountExcluded);
      const stats = await commitMountPlan(db, palace, mount, plan!, strictConfidentiality, skipped, fp);
      totalUpserted += stats.upserted;
      totalDeleted += stats.deleted;
      totalHashNoop += stats.hashNoop;
    }
    if (state && shouldClearOverflow) state.overflow = false;
    if (state && processedFiles) for (const f of processedFiles) state.dirtyFiles.delete(f);
    if (state && processedDirs) for (const d of processedDirs) state.dirtyDirs.delete(d);
    ensureWatcherAttached(mount, watchers, enableWatcher, mountExcluded);
  }

  if (coldMounts.length > 0) {
    for (const { mount, plan } of await checkColdMountsBatch(db, coldMounts, extraExcluded, hintsByMount)) {
      const changed = hasMountPlanChanges(plan, false);
      const mountExcluded = changed || enableWatcher ? getMountExcludedPrefixes(mount, extraExcluded) : extraExcluded;
      if (changed) {
        const fingerprint = computeMountMetaFingerprint(mount, mountExcluded);
        const stats = await commitMountPlan(db, palace, mount, plan!, strictConfidentiality, skipped, fingerprint);
        totalUpserted += stats.upserted;
        totalDeleted += stats.deleted;
        totalHashNoop += stats.hashNoop;
      }
      if (enableWatcher) ensureWatcherAttached(mount, watchers, enableWatcher, mountExcluded);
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
