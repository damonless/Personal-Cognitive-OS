import fs from 'node:fs';
import { performance } from 'node:perf_hooks';
import type { PalaceFs, ResolvedMount } from '@pcos/palace-fs';
import {
  buildDirtyDiffPlan,
  buildFullDiffPlan,
  buildVerifiedColdDiffPlan,
  checkColdMountsBatch,
  isExcludedPath,
} from './cold-sync.js';
import type { PalaceDb } from './db.js';
import {
  commitMountPlan,
  groupDirtyHints,
  hasMountPlanChanges,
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

  let totalUpserted = 0;
  let totalDeleted = purgeRemovedMounts(db, new Set(mounts.map((m) => m.id)));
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
    const mountRow = db.sqlite.prepare('SELECT last_scan_ms FROM mounts WHERE mount_id = ?').get(mount.id) as
      | { last_scan_ms: number }
      | undefined;
    const isInitial = !mountRow || mountRow.last_scan_ms === 0 || Boolean(options.fullScan) || Boolean(state?.overflow);
    const needsColdVerify = Boolean(options.coldVerifiedMounts && !options.coldVerifiedMounts.has(mount.id));

    let plan: MountDiffPlan | null = null;
    if (isInitial) {
      state = ensureWatcherAttached(mount, watchers, enableWatcher, extraExcluded);
      if (state) {
        state.dirtyFiles.clear();
        state.dirtyDirs.clear();
        state.overflow = false;
      }
      plan = buildFullDiffPlan(mount, loadExistingDocs(db, mount.id), extraExcluded);
      options.coldVerifiedMounts?.add(mount.id);
    } else if (needsColdVerify) {
      if (hint) {
        plan = buildDirtyDiffPlan(
          mount,
          loadExistingDocsForDirs(db, mount.id, hint.files, hint.dirs),
          hint.files,
          hint.dirs,
          extraExcluded,
          hint.files
        );
      } else {
        state = ensureWatcherAttached(mount, watchers, enableWatcher, extraExcluded);
        if (state) {
          state.dirtyFiles.clear();
          state.dirtyDirs.clear();
        }
        plan = buildVerifiedColdDiffPlan(db, mount, extraExcluded);
        options.coldVerifiedMounts?.add(mount.id);
      }
    } else if (state?.watcher) {
      if (state.dirtyFiles.size === 0 && state.dirtyDirs.size === 0 && !hint) continue;
      const files = new Set<string>([...state.dirtyFiles, ...(hint?.files ?? [])]);
      const dirs = new Set<string>([...state.dirtyDirs, ...(hint?.dirs ?? [])]);
      state.dirtyFiles.clear();
      state.dirtyDirs.clear();
      plan = buildDirtyDiffPlan(mount, loadExistingDocsForDirs(db, mount.id, files, dirs), files, dirs, extraExcluded, hint?.files);
    } else {
      coldMounts.push(mount);
      continue;
    }

    if (hasMountPlanChanges(plan, isInitial)) {
      const stats = await commitMountPlan(db, palace, mount, plan!, strictConfidentiality, skipped);
      totalUpserted += stats.upserted;
      totalDeleted += stats.deleted;
      totalHashNoop += stats.hashNoop;
    }
    ensureWatcherAttached(mount, watchers, enableWatcher, extraExcluded);
  }

  if (coldMounts.length > 0) {
    for (const { mount, plan } of await checkColdMountsBatch(db, coldMounts, extraExcluded, hintsByMount)) {
      if (hasMountPlanChanges(plan, false)) {
        const stats = await commitMountPlan(db, palace, mount, plan!, strictConfidentiality, skipped);
        totalUpserted += stats.upserted;
        totalDeleted += stats.deleted;
        totalHashNoop += stats.hashNoop;
      }
      ensureWatcherAttached(mount, watchers, enableWatcher, extraExcluded);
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
