import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { computeSha256, type ResolvedMount } from '@pcos/palace-fs';
import type { PalaceDb } from './db.js';
import {
  collectDeletedCandidatesForDir,
  loadExistingDocs,
  loadExistingDocsForDirs,
  type ExistingDocMeta,
  type MountDiffPlan,
} from './sync-store.js';

export function getMountExcludedPrefixes(mount: ResolvedMount, globalExcluded: readonly string[] = []): string[] {
  return [...globalExcluded, ...(mount.exclude_paths ?? []), ...(mount.child_exclusions ?? [])];
}

function normalizeExcludedPrefix(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
}

function matchesPrefix(target: string, prefix: string, caseInsensitive: boolean): boolean {
  if (!prefix) return false;
  const t = caseInsensitive ? target.toLowerCase() : target;
  const p = caseInsensitive ? prefix.toLowerCase() : prefix;
  return t === p || t.startsWith(`${p}/`);
}

export function isExcludedPath(relPosix: string, hasAdapter: boolean, extra: readonly string[]): boolean {
  const norm = relPosix.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!norm) return false;
  const parts = norm.split('/');
  if (parts.some((p) => p.startsWith('.') || p === 'node_modules' || p === '_tools' || p === '_config')) return true;
  if (parts[parts.length - 1]?.includes('.pcos-tmp-')) return true;
  const isWin = process.platform === 'win32';
  if (matchesPrefix(norm, '05-Inbox/incoming', isWin)) return true;
  if (matchesPrefix(norm, '95-Templates', isWin)) return true;
  if (parts.some((p) => (isWin ? p.toLowerCase() === 'templates' : p === 'templates'))) return true;
  if (hasAdapter && matchesPrefix(norm, '90-Templates', isWin)) return true;
  return extra.some((rawPrefix) => matchesPrefix(norm, normalizeExcludedPrefix(rawPrefix), isWin));
}

export function walkMount(
  rootPath: string,
  hasAdapter: boolean,
  extraExcluded: readonly string[],
  skipFileStat = false,
  baseRelDir = ''
): { files: Map<string, { mtimeMs: number; size: number }>; dirs: Map<string, number> } {
  const files = new Map<string, { mtimeMs: number; size: number }>();
  const dirs = new Map<string, number>();
  const cleanBase = normalizeExcludedPrefix(baseRelDir);
  if (cleanBase && isExcludedPath(cleanBase, hasAdapter, extraExcluded)) return { files, dirs };
  const startAbs = cleanBase ? path.join(rootPath, cleanBase) : rootPath;
  const visit = (absDir: string, relDir: string): void => {
    let dirStat: fs.Stats;
    try {
      dirStat = fs.statSync(absDir);
    } catch {
      return;
    }
    if (!dirStat.isDirectory()) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOTDIR' || code === 'ENOENT') return;
      throw err;
    }
    dirs.set(relDir, Math.trunc(dirStat.mtimeMs));
    for (const ent of entries) {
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
  if (fs.existsSync(startAbs)) visit(startAbs, cleanBase);
  return { files, dirs };
}

function classifySingleFile(
  absPath: string,
  relPath: string,
  stat: { mtimeMs: number; size: number },
  existing: ExistingDocMeta | undefined,
  plan: MountDiffPlan,
  forceHashCheck = false
): void {
  const mtimeMs = Math.trunc(stat.mtimeMs);
  if (!existing) {
    plan.toUpsert.push(relPath);
    return;
  }
  if (!forceHashCheck && existing.mtime_ms === mtimeMs && existing.size_bytes === stat.size) return;
  const sha = computeSha256(fs.readFileSync(absPath));
  if (sha === existing.sha256) {
    if (existing.mtime_ms !== mtimeMs || existing.size_bytes !== stat.size) {
      plan.mtimeOnly.push({ doc_key: existing.doc_key, mtime_ms: mtimeMs, size_bytes: stat.size });
    }
  } else {
    plan.toUpsert.push(relPath);
  }
}

export function buildFullDiffPlan(
  mount: ResolvedMount,
  existingDocs: Map<string, ExistingDocMeta>,
  extraExcluded: readonly string[],
  forceRehydrate = false
): MountDiffPlan {
  const isFresh = existingDocs.size === 0;
  const { files, dirs } = walkMount(mount.root_path, Boolean(mount.schema_adapter), extraExcluded, isFresh);
  const plan: MountDiffPlan = { toUpsert: [], toDelete: [], mtimeOnly: [], dirs, replaceAllDirs: true, isFreshMount: isFresh };
  for (const [relPath, st] of files.entries()) {
    if (forceRehydrate) plan.toUpsert.push(relPath);
    else classifySingleFile(path.join(mount.root_path, relPath), relPath, st, existingDocs.get(relPath), plan);
  }
  for (const [relPath, meta] of existingDocs.entries()) {
    if (!files.has(relPath)) plan.toDelete.push(meta);
  }
  return plan;
}

/**
 * First-scan cold-start verification: stat all markdown files once per process,
 * hashing only files whose `(mtime_ms, size_bytes)` changed, and returning `null`
 * when both files and `mount_dirs` are clean to avoid unnecessary SQLite writes.
 */
export function buildVerifiedColdDiffPlan(
  db: PalaceDb,
  mount: ResolvedMount,
  extraExcluded: readonly string[]
): MountDiffPlan | null {
  const prevDirRows = db.sqlite
    .prepare('SELECT rel_dir, mtime_ms FROM mount_dirs WHERE mount_id = ?')
    .all(mount.id) as { rel_dir: string; mtime_ms: number }[];
  const prevDirs = new Map(prevDirRows.map((r) => [r.rel_dir, r.mtime_ms]));
  const existingDocs = loadExistingDocs(db, mount.id);
  const { files, dirs } = walkMount(mount.root_path, Boolean(mount.schema_adapter), extraExcluded, false);
  const plan: MountDiffPlan = { toUpsert: [], toDelete: [], mtimeOnly: [], dirs, replaceAllDirs: true, isFreshMount: false };

  for (const [relPath, st] of files.entries()) {
    classifySingleFile(path.join(mount.root_path, relPath), relPath, st, existingDocs.get(relPath), plan);
  }
  for (const [relPath, meta] of existingDocs.entries()) {
    if (!files.has(relPath)) plan.toDelete.push(meta);
  }

  const dirsChanged =
    dirs.size !== prevDirs.size || [...dirs.entries()].some(([k, v]) => prevDirs.get(k) !== v);
  if (plan.toUpsert.length === 0 && plan.toDelete.length === 0 && plan.mtimeOnly.length === 0 && !dirsChanged) {
    return null;
  }
  return plan;
}

function isTrackedDir(dirRel: string, existingDirs?: ReadonlySet<string>): boolean {
  if (!dirRel) return false;
  if (!existingDirs || existingDirs.has(dirRel)) return true;
  const prefix = `${dirRel}/`;
  for (const prev of existingDirs) {
    if (prev.startsWith(prefix)) return true;
  }
  return false;
}

export function buildDirtyDiffPlan(
  mount: ResolvedMount,
  existingDocs: Map<string, ExistingDocMeta>,
  dirtyFiles: Set<string>,
  dirtyDirs: Set<string>,
  extraExcluded: readonly string[],
  hintedFiles?: ReadonlySet<string>,
  existingDirs?: ReadonlySet<string>
): MountDiffPlan {
  const deletedDirs: string[] = [];
  const deletedDirSet = new Set<string>();
  const plan: MountDiffPlan = { toUpsert: [], toDelete: [], mtimeOnly: [], dirs: new Map(), deletedDirs, replaceAllDirs: false };
  const candidates = new Set<string>(dirtyFiles);
  const walkedFileStats = new Map<string, { mtimeMs: number; size: number }>();
  const deletedKeys = new Set<string>();
  const pushDelete = (meta: ExistingDocMeta): void => {
    if (!deletedKeys.has(meta.doc_key)) {
      deletedKeys.add(meta.doc_key);
      plan.toDelete.push(meta);
    }
  };
  const hasAdapter = Boolean(mount.schema_adapter);
  const markMissingDir = (dirRel: string): void => {
    if (isTrackedDir(dirRel, existingDirs)) deletedDirSet.add(dirRel);
    const prefix = dirRel ? `${dirRel}/` : '';
    for (const [rel, meta] of existingDocs.entries()) {
      if (!prefix || rel.startsWith(prefix)) pushDelete(meta);
    }
  };

  for (const dirRel of dirtyDirs) {
    if (dirRel && isExcludedPath(dirRel, hasAdapter, extraExcluded)) continue;
    const absDir = dirRel ? path.join(mount.root_path, dirRel) : mount.root_path;
    let dirStat: fs.Stats | null = null;
    try {
      dirStat = fs.statSync(absDir);
    } catch {
      dirStat = null;
    }
    if (!dirStat || !dirStat.isDirectory()) {
      markMissingDir(dirRel);
      continue;
    }
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ENOTDIR' || code === 'ENOENT') {
        markMissingDir(dirRel);
        continue;
      }
      throw err;
    }
    plan.dirs.set(dirRel, Math.trunc(dirStat.mtimeMs));
    const seenFilesInDir = new Set<string>();
    const seenDirsInDir = new Set<string>([dirRel]);
    for (const ent of entries) {
      const rel = dirRel ? `${dirRel}/${ent.name}` : ent.name;
      if (isExcludedPath(rel, hasAdapter, extraExcluded)) continue;
      if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        candidates.add(rel);
        seenFilesInDir.add(rel);
      } else if (ent.isDirectory()) {
        const sub = walkMount(mount.root_path, hasAdapter, extraExcluded, false, rel);
        for (const [f, st] of sub.files.entries()) {
          candidates.add(f);
          seenFilesInDir.add(f);
          walkedFileStats.set(f, st);
        }
        for (const [sd, mt] of sub.dirs.entries()) {
          plan.dirs.set(sd, mt);
          seenDirsInDir.add(sd);
        }
      }
    }
    if (existingDirs) {
      const dirPrefix = dirRel ? `${dirRel}/` : '';
      for (const prevDir of existingDirs) {
        if (!prevDir) continue;
        if (dirRel !== '' && !prevDir.startsWith(dirPrefix)) continue;
        if (!seenDirsInDir.has(prevDir) && !isExcludedPath(prevDir, hasAdapter, extraExcluded)) {
          deletedDirSet.add(prevDir);
          const subPrefix = `${prevDir}/`;
          for (const [rel, meta] of existingDocs.entries()) {
            if (rel.startsWith(subPrefix)) pushDelete(meta);
          }
        }
      }
    }
    collectDeletedCandidatesForDir(dirRel, seenFilesInDir, existingDocs, candidates);
  }
  deletedDirs.push(...deletedDirSet);

  for (const relPath of candidates) {
    if (isExcludedPath(relPath, hasAdapter, extraExcluded)) continue;
    const absPath = path.join(mount.root_path, relPath);
    const walkedStat = walkedFileStats.get(relPath);
    if (walkedStat) {
      classifySingleFile(absPath, relPath, walkedStat, existingDocs.get(relPath), plan, Boolean(hintedFiles?.has(relPath)));
      continue;
    }
    if (!fs.existsSync(absPath)) {
      const prev = existingDocs.get(relPath);
      if (prev) pushDelete(prev);
      continue;
    }
    const st = fs.statSync(absPath);
    if (st.isFile()) {
      classifySingleFile(absPath, relPath, st, existingDocs.get(relPath), plan, Boolean(hintedFiles?.has(relPath)));
    }
  }
  return plan;
}

export async function checkColdMountsBatch(
  db: PalaceDb,
  coldMounts: readonly ResolvedMount[],
  extraExcluded: readonly string[],
  hintsByMount: ReadonlyMap<string, { files: Set<string>; dirs: Set<string> }>
): Promise<{ mount: ResolvedMount; plan: MountDiffPlan | null }[]> {
  const byMount = new Map<string, ResolvedMount>(coldMounts.map((m) => [m.id, m]));
  const placeholders = coldMounts.map(() => '?').join(',');
  const dirRows = db.sqlite
    .prepare(`SELECT mount_id, rel_dir, mtime_ms FROM mount_dirs WHERE mount_id IN (${placeholders})`)
    .all(...coldMounts.map((m) => m.id)) as { mount_id: string; rel_dir: string; mtime_ms: number }[];

  const dirChecks =
    dirRows.length <= 64
      ? dirRows.map((row) => {
          const mount = byMount.get(row.mount_id)!;
          const absDir = row.rel_dir ? path.join(mount.root_path, row.rel_dir) : mount.root_path;
          try {
            const st = fs.statSync(absDir);
            return { mount_id: row.mount_id, rel_dir: row.rel_dir, changed: Math.trunc(st.mtimeMs) !== row.mtime_ms };
          } catch {
            return { mount_id: row.mount_id, rel_dir: row.rel_dir, changed: true };
          }
        })
      : await Promise.all(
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

  let existingDirsByMount: Map<string, Set<string>> | null = null;
  const getExistingDirs = (mountId: string): Set<string> | undefined => {
    if (!existingDirsByMount) {
      existingDirsByMount = new Map<string, Set<string>>();
      for (const row of dirRows) {
        let dirSet = existingDirsByMount.get(row.mount_id);
        if (!dirSet) {
          dirSet = new Set();
          existingDirsByMount.set(row.mount_id, dirSet);
        }
        dirSet.add(row.rel_dir);
      }
    }
    return existingDirsByMount.get(mountId);
  };

  return Promise.all(
    coldMounts.map(async (mount) => {
      const hint = hintsByMount.get(mount.id);
      const dirtyDirs = new Set<string>([...(dirtyDirsByMount.get(mount.id) ?? []), ...(hint?.dirs ?? [])]);
      const dirtyFiles = new Set<string>(hint?.files ?? []);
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
      const mountExcluded = getMountExcludedPrefixes(mount, extraExcluded);
      const plan = buildDirtyDiffPlan(
        mount,
        existing,
        dirtyFiles,
        dirtyDirs,
        mountExcluded,
        hint?.files,
        getExistingDirs(mount.id)
      );
      return { mount, plan };
    })
  );
}
