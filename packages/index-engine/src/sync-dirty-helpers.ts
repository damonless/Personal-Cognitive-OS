import path from 'node:path';
import type { PalaceDb } from './db.js';
import type { ExistingDocMeta, MountDiffPlan } from './sync-store.js';

export interface DirtyPathHint {
  readonly mountId: string;
  readonly relPath: string;
}

export function loadExistingDirs(db: PalaceDb, mountId: string): Set<string> {
  const rows = db.sqlite.prepare('SELECT rel_dir FROM mount_dirs WHERE mount_id = ?').all(mountId) as { rel_dir: string }[];
  return new Set(rows.map((r) => r.rel_dir));
}

export function loadExistingDocs(db: PalaceDb, mountId: string): Map<string, ExistingDocMeta> {
  const rows = db.sqlite
    .prepare('SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256 FROM documents WHERE mount_id = ?')
    .all(mountId) as unknown as ExistingDocMeta[];
  return new Map(rows.map((r) => [r.rel_path, r]));
}

export function loadExistingDocsForPaths(
  db: PalaceDb,
  mountId: string,
  relPaths: readonly string[]
): Map<string, ExistingDocMeta> {
  if (relPaths.length === 0) return new Map();
  const ph = relPaths.map(() => '?').join(',');
  const rows = db.sqlite
    .prepare(`SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256 FROM documents WHERE mount_id = ? AND rel_path IN (${ph})`)
    .all(mountId, ...relPaths) as unknown as ExistingDocMeta[];
  return new Map(rows.map((r) => [r.rel_path, r]));
}

export function groupDirtyHints(
  hints: readonly DirtyPathHint[] | undefined
): Map<string, { files: Set<string>; dirs: Set<string> }> {
  const grouped = new Map<string, { files: Set<string>; dirs: Set<string> }>();
  if (!hints) return grouped;
  for (const h of hints) {
    const rel = h.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!h.mountId || !rel) continue;
    let bucket = grouped.get(h.mountId);
    if (!bucket) {
      bucket = { files: new Set(), dirs: new Set() };
      grouped.set(h.mountId, bucket);
    }
    bucket.files.add(rel);
    const parent = path.posix.dirname(rel);
    bucket.dirs.add(parent === '.' ? '' : parent);
  }
  return grouped;
}

export function hasMountPlanChanges(plan: MountDiffPlan | null, forceInitial = false): boolean {
  if (!plan) return false;
  return (
    forceInitial ||
    plan.toUpsert.length > 0 ||
    plan.toDelete.length > 0 ||
    plan.mtimeOnly.length > 0 ||
    plan.dirs.size > 0 ||
    (plan.deletedDirs?.length ?? 0) > 0
  );
}

export function collectDeletedCandidatesForDir(
  dirRel: string,
  seenFiles: ReadonlySet<string>,
  existingDocs: ReadonlyMap<string, ExistingDocMeta>,
  candidates: Set<string>
): void {
  const dirPrefix = dirRel ? `${dirRel}/` : '';
  for (const existingRel of existingDocs.keys()) {
    if (seenFiles.has(existingRel)) continue;
    if (!dirPrefix || existingRel.startsWith(dirPrefix)) candidates.add(existingRel);
  }
}

export function loadExistingDocsForDirs(
  db: PalaceDb,
  mountId: string,
  dirtyFiles: Set<string>,
  dirtyDirs: Set<string>
): Map<string, ExistingDocMeta> {
  if (dirtyDirs.size === 0 && dirtyFiles.size <= 200) return loadExistingDocsForPaths(db, mountId, [...dirtyFiles]);
  if (dirtyDirs.size > 0 && !dirtyDirs.has('') && dirtyDirs.size <= 20 && dirtyFiles.size <= 200) {
    const clauses: string[] = [];
    const params: string[] = [mountId];
    for (const dir of dirtyDirs) {
      const clean = dir.replace(/\/+$/, '');
      if (!clean) return loadExistingDocs(db, mountId);
      const escaped = clean.replace(/[\\%_]/g, '\\$&');
      clauses.push("rel_path LIKE ? ESCAPE '\\'");
      params.push(`${escaped}/%`);
    }
    if (dirtyFiles.size > 0) {
      clauses.push(`rel_path IN (${[...dirtyFiles].map(() => '?').join(',')})`);
      params.push(...dirtyFiles);
    }
    if (clauses.length === 0) return loadExistingDocs(db, mountId);
    const rows = db.sqlite
      .prepare(`SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256 FROM documents WHERE mount_id = ? AND (${clauses.join(' OR ')})`)
      .all(...params) as unknown as ExistingDocMeta[];
    return new Map(rows.map((r) => [r.rel_path, r]));
  }
  return loadExistingDocs(db, mountId);
}
