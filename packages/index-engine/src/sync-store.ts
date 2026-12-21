import fsp from 'node:fs/promises';
import path from 'node:path';
import { isPcosError, type HydratedDocument } from '@pcos/contracts';
import { deriveEffectiveRing, type PalaceFs, type ResolvedMount } from '@pcos/palace-fs';
import type { PalaceDb } from './db.js';
import { buildCjkIndexAugmentation } from './cjk-tokenizer.js';
import { resolveAllEdges } from './edge-resolver.js';
import { buildSearchableTagsText, extractDocumentEdges, extractMarkdownSections } from './markdown-extract.js';

export interface SyncSkippedError {
  readonly mount_id: string;
  readonly rel_path: string;
  readonly code: string;
  readonly message: string;
}

export interface ExistingDocMeta {
  readonly rowid: number;
  readonly doc_key: string;
  readonly rel_path: string;
  readonly mtime_ms: number;
  readonly size_bytes: number;
  readonly sha256: string;
}

export interface MountDiffPlan {
  readonly toUpsert: string[];
  readonly toDelete: ExistingDocMeta[];
  readonly mtimeOnly: { readonly doc_key: string; readonly mtime_ms: number; readonly size_bytes: number }[];
  readonly dirs: Map<string, number>;
  readonly deletedDirs?: string[];
  readonly replaceAllDirs: boolean;
  readonly isFreshMount?: boolean;
}

function prepareUpsertStatements(db: PalaceDb) {
  return {
    findByDocKey: db.sqlite.prepare('SELECT rowid, mount_id, rel_path FROM documents WHERE doc_key = ?'),
    selectPrevAtPath: db.sqlite.prepare('SELECT rowid, doc_key FROM documents WHERE mount_id = ? AND rel_path = ?'),
    delFtsU61: db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?'),
    delFtsTri: db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?'),
    delDoc: db.sqlite.prepare('DELETE FROM documents WHERE rowid = ?'),
    upsertDoc: db.sqlite.prepare(
      `INSERT INTO documents (
        doc_key, mount_id, doc_id, rel_path, zone, type, title, status,
        visibility, editable, policy_level, summary, tags_json, asset_refs_json,
        ext_json, has_code_anchors, code_anchors_json, mtime_ms, size_bytes,
        sha256, updated_at, hydrated, effective_ring
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(doc_key) DO UPDATE SET
        mount_id = excluded.mount_id, doc_id = excluded.doc_id, rel_path = excluded.rel_path,
        zone = excluded.zone, type = excluded.type, title = excluded.title,
        status = excluded.status, visibility = excluded.visibility, editable = excluded.editable,
        policy_level = excluded.policy_level, summary = excluded.summary,
        tags_json = excluded.tags_json, asset_refs_json = excluded.asset_refs_json,
        ext_json = excluded.ext_json, has_code_anchors = excluded.has_code_anchors,
        code_anchors_json = excluded.code_anchors_json, mtime_ms = excluded.mtime_ms,
        size_bytes = excluded.size_bytes, sha256 = excluded.sha256,
        updated_at = excluded.updated_at, hydrated = excluded.hydrated,
        effective_ring = excluded.effective_ring
      RETURNING rowid`
    ),
    delSections: db.sqlite.prepare('DELETE FROM sections WHERE doc_key = ?'),
    insertSection: db.sqlite.prepare('INSERT INTO sections (doc_key, heading, level, line_start, line_end) VALUES (?, ?, ?, ?, ?)'),
    delEdges: db.sqlite.prepare('DELETE FROM edges WHERE src_doc_key = ?'),
    insertEdge: db.sqlite.prepare('INSERT OR IGNORE INTO edges (src_doc_key, edge_type, target_ref) VALUES (?, ?, ?)'),
    insertFtsU61: db.sqlite.prepare('INSERT INTO docs_fts_u61 (rowid, doc_key, title, summary, tags_text, body) VALUES (?, ?, ?, ?, ?, ?)'),
    insertFtsTri: db.sqlite.prepare('INSERT INTO docs_fts_tri (rowid, doc_key, title, summary, body) VALUES (?, ?, ?, ?, ?)'),
  };
}

type UpsertStatements = ReturnType<typeof prepareUpsertStatements>;

function upsertHydratedDocument(
  stmts: UpsertStatements,
  mount: ResolvedMount,
  doc: HydratedDocument,
  isFreshMount: boolean,
  skipped: SyncSkippedError[]
): boolean {
  const existingByKey = stmts.findByDocKey.get(doc.doc_key) as { rowid: number; mount_id: string; rel_path: string } | undefined;
  if (existingByKey && (existingByKey.mount_id !== doc.mount_id || existingByKey.rel_path !== doc.rel_path)) {
    skipped.push({
      mount_id: doc.mount_id, rel_path: doc.rel_path, code: 'PCOS_ERR_DUPLICATE_DOC_KEY',
      message: `Duplicate doc_key "${doc.doc_key}" collides with ${existingByKey.mount_id}:${existingByKey.rel_path}`,
    });
    return false;
  }

  if (!isFreshMount) {
    const prevAtPath = stmts.selectPrevAtPath.get(doc.mount_id, doc.rel_path) as { rowid: number; doc_key: string } | undefined;
    if (prevAtPath && prevAtPath.doc_key !== doc.doc_key) {
      stmts.delFtsU61.run(prevAtPath.rowid);
      stmts.delFtsTri.run(prevAtPath.rowid);
      stmts.delDoc.run(prevAtPath.rowid);
    }
  }

  const row = stmts.upsertDoc.get(
    doc.doc_key, doc.mount_id, doc.frontmatter.id, doc.rel_path, doc.zone, doc.frontmatter.type,
    doc.frontmatter.title, doc.frontmatter.status, doc.frontmatter.visibility ?? 'personal',
    doc.frontmatter.editable ?? 'human-owned', doc.frontmatter.policy_level ?? 'default-preference',
    doc.frontmatter.summary, JSON.stringify(doc.frontmatter.tags ?? []),
    JSON.stringify(doc.frontmatter.asset_refs ?? []), JSON.stringify(doc.frontmatter.ext ?? {}),
    doc.frontmatter.code_anchors && doc.frontmatter.code_anchors.length > 0 ? 1 : 0,
    JSON.stringify(doc.frontmatter.code_anchors ?? []), Math.trunc(doc.mtime_ms), doc.size_bytes,
    doc.sha256, doc.frontmatter.updated, doc.hydrated ? 1 : 0,
    deriveEffectiveRing({
      mountId: doc.mount_id, mountRing: doc.ring, mountVisibility: mount.visibility,
      relPath: doc.rel_path, docType: doc.frontmatter.type,
      ...(mount.ring_routes ? { ringRoutes: mount.ring_routes } : {}),
      ...(mount.projects_dir ? { projectsDir: mount.projects_dir } : {}),
    })
  ) as { rowid: number };

  const rowid = row.rowid;
  const shouldCleanPrior = !isFreshMount || Boolean(existingByKey);
  if (shouldCleanPrior) stmts.delSections.run(doc.doc_key);
  for (const s of extractMarkdownSections(doc.body)) {
    stmts.insertSection.run(doc.doc_key, s.heading, s.level, s.line_start, s.line_end);
  }

  if (shouldCleanPrior) stmts.delEdges.run(doc.doc_key);
  for (const e of extractDocumentEdges(doc)) {
    stmts.insertEdge.run(doc.doc_key, e.edge_type, e.target_ref);
  }

  const tagsText = buildSearchableTagsText(doc);
  if (shouldCleanPrior) {
    stmts.delFtsU61.run(rowid);
    stmts.delFtsTri.run(rowid);
  }
  const titleAug = buildCjkIndexAugmentation(doc.frontmatter.title);
  const sumAug = buildCjkIndexAugmentation(doc.frontmatter.summary);
  const bodyAug = buildCjkIndexAugmentation(doc.body);
  stmts.insertFtsU61.run(
    rowid, doc.doc_key,
    titleAug ? `${doc.frontmatter.title} ${titleAug}` : doc.frontmatter.title,
    sumAug ? `${doc.frontmatter.summary} ${sumAug}` : doc.frontmatter.summary,
    tagsText,
    bodyAug ? `${doc.body}\0${bodyAug}` : doc.body
  );
  stmts.insertFtsTri.run(rowid, doc.doc_key, doc.frontmatter.title, doc.frontmatter.summary, `${tagsText}\n${doc.body}`);
  return true;
}

function hydrateIntoBatch(
  palace: PalaceFs,
  mountId: string,
  relPath: string,
  strictConfidentiality: boolean,
  hydratedDocs: HydratedDocument[],
  skipped: SyncSkippedError[],
  preloaded?: { rawBuf: Buffer; mtimeMs: number; size: number }
): void {
  try {
    hydratedDocs.push(palace.readDocument(mountId, relPath, preloaded));
  } catch (err) {
    if (strictConfidentiality && isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK') throw err;
    skipped.push({
      mount_id: mountId, rel_path: relPath,
      code: isPcosError(err) ? err.code : 'PCOS_ERR_SCHEMA_INVALID',
      message: err instanceof Error ? err.message : String(err),
    });
  }
}

export async function commitMountPlan(
  db: PalaceDb,
  palace: PalaceFs,
  mount: ResolvedMount,
  plan: MountDiffPlan,
  strictConfidentiality: boolean,
  skipped: SyncSkippedError[],
  mountMetaFingerprint?: string
): Promise<{ upserted: number; deleted: number; hashNoop: number }> {
  const hydratedDocs: HydratedDocument[] = [];
  if (plan.toUpsert.length > 32) {
    for (let i = 0; i < plan.toUpsert.length; i += 32) {
      const loaded = await Promise.all(
        plan.toUpsert.slice(i, i + 32).map(async (relPath) => {
          const absPath = path.join(mount.root_path, relPath);
          try {
            const [rawBuf, st] = await Promise.all([fsp.readFile(absPath), fsp.stat(absPath)]);
            return { relPath, preloaded: { rawBuf, mtimeMs: st.mtimeMs, size: st.size }, err: null };
          } catch (err) {
            return { relPath, preloaded: null, err };
          }
        })
      );
      for (const item of loaded) {
        if (item.err) {
          skipped.push({
            mount_id: mount.id, rel_path: item.relPath,
            code: isPcosError(item.err) ? item.err.code : 'PCOS_ERR_SCHEMA_INVALID',
            message: item.err instanceof Error ? item.err.message : String(item.err),
          });
        } else {
          hydrateIntoBatch(palace, mount.id, item.relPath, strictConfidentiality, hydratedDocs, skipped, item.preloaded!);
        }
      }
    }
  } else {
    for (const relPath of plan.toUpsert) {
      hydrateIntoBatch(palace, mount.id, relPath, strictConfidentiality, hydratedDocs, skipped);
    }
  }

  let upsertedCount = 0;
  const nowMs = Date.now();
  const useFastFreshSync = Boolean(plan.isFreshMount);
  if (useFastFreshSync) db.sqlite.exec('PRAGMA synchronous = OFF');
  try {
    db.inTransaction(() => {
      db.sqlite
        .prepare(
          `INSERT INTO mounts (mount_id, ring, mode, visibility, root_path, last_scan_ms)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(mount_id) DO UPDATE SET
             ring = excluded.ring, mode = excluded.mode, visibility = excluded.visibility,
             root_path = excluded.root_path, last_scan_ms = excluded.last_scan_ms`
        )
        .run(mount.id, mount.ring, mount.mode, mount.visibility, mount.root_path, nowMs);
      if (mountMetaFingerprint !== undefined) {
        db.sqlite
          .prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
          .run(`mount_meta:${mount.id}`, mountMetaFingerprint);
      }

      for (const del of plan.toDelete) {
        db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?').run(del.rowid);
        db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?').run(del.rowid);
        db.sqlite.prepare('DELETE FROM documents WHERE rowid = ?').run(del.rowid);
      }
      if (plan.mtimeOnly.length > 0) {
        const updateMtime = db.sqlite.prepare('UPDATE documents SET mtime_ms = ?, size_bytes = ? WHERE doc_key = ?');
        for (const m of plan.mtimeOnly) updateMtime.run(m.mtime_ms, m.size_bytes, m.doc_key);
      }
      if (hydratedDocs.length > 0) {
        const stmts = prepareUpsertStatements(db);
        const isFresh = Boolean(plan.isFreshMount);
        for (const doc of hydratedDocs) {
          if (upsertHydratedDocument(stmts, mount, doc, isFresh, skipped)) upsertedCount += 1;
        }
      }

      if (plan.replaceAllDirs) db.sqlite.prepare('DELETE FROM mount_dirs WHERE mount_id = ?').run(mount.id);
      if (plan.deletedDirs && plan.deletedDirs.length > 0) {
        const delDir = db.sqlite.prepare(
          "DELETE FROM mount_dirs WHERE mount_id = ? AND (rel_dir = ? OR rel_dir LIKE ? ESCAPE '\\')"
        );
        for (const dd of plan.deletedDirs) {
          if (dd) {
            const escaped = dd.replace(/[\\%_]/g, '\\$&');
            delDir.run(mount.id, dd, `${escaped}/%`);
          }
        }
      }
      const upsertDir = db.sqlite.prepare(
        'INSERT INTO mount_dirs (mount_id, rel_dir, mtime_ms) VALUES (?, ?, ?) ON CONFLICT(mount_id, rel_dir) DO UPDATE SET mtime_ms = excluded.mtime_ms'
      );
      for (const [relDir, mtimeMs] of plan.dirs.entries()) upsertDir.run(mount.id, relDir, mtimeMs);
    });
  } finally {
    if (useFastFreshSync) db.sqlite.exec('PRAGMA synchronous = NORMAL');
  }

  if (upsertedCount > 0 || plan.toDelete.length > 0) resolveAllEdges(db);
  return { upserted: upsertedCount, deleted: plan.toDelete.length, hashNoop: plan.mtimeOnly.length };
}

export function listDocKeysForMount(db: PalaceDb, mountId: string): string[] {
  const rows = db.sqlite.prepare('SELECT doc_key FROM documents WHERE mount_id = ? ORDER BY doc_key ASC').all(mountId) as { doc_key: string }[];
  return rows.map((r) => r.doc_key);
}

export function purgeMount(db: PalaceDb, mountId: string): { deletedDocs: number; deletedDocKeys: string[] } {
  return db.inTransaction(() => {
    const docs = db.sqlite.prepare('SELECT rowid, doc_key FROM documents WHERE mount_id = ? ORDER BY doc_key ASC').all(mountId) as { rowid: number; doc_key: string }[];
    const delU61 = db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?');
    const delTri = db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?');
    for (const d of docs) { delU61.run(d.rowid); delTri.run(d.rowid); }
    db.sqlite.prepare('DELETE FROM mounts WHERE mount_id = ?').run(mountId);
    db.sqlite.prepare('DELETE FROM meta WHERE key = ?').run(`mount_meta:${mountId}`);
    return { deletedDocs: docs.length, deletedDocKeys: docs.map((d) => d.doc_key) };
  });
}

export function purgeRemovedMounts(db: PalaceDb, activeMountIds: Set<string>): number {
  const rows = db.sqlite.prepare('SELECT mount_id FROM mounts').all() as { mount_id: string }[];
  let deleted = 0;
  for (const row of rows) {
    if (!activeMountIds.has(row.mount_id) && !row.mount_id.startsWith('kit-')) {
      deleted += purgeMount(db, row.mount_id).deletedDocs;
    }
  }
  return deleted;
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

function loadExistingDocsForPaths(db: PalaceDb, mountId: string, relPaths: readonly string[]): Map<string, ExistingDocMeta> {
  if (relPaths.length === 0) return new Map();
  const ph = relPaths.map(() => '?').join(',');
  const rows = db.sqlite
    .prepare(`SELECT rowid, doc_key, rel_path, mtime_ms, size_bytes, sha256 FROM documents WHERE mount_id = ? AND rel_path IN (${ph})`)
    .all(mountId, ...relPaths) as unknown as ExistingDocMeta[];
  return new Map(rows.map((r) => [r.rel_path, r]));
}

export interface DirtyPathHint {
  readonly mountId: string;
  readonly relPath: string;
}

export function groupDirtyHints(hints: readonly DirtyPathHint[] | undefined): Map<string, { files: Set<string>; dirs: Set<string> }> {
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
  return forceInitial || plan.toUpsert.length > 0 || plan.toDelete.length > 0 || plan.mtimeOnly.length > 0 || plan.dirs.size > 0 || (plan.deletedDirs?.length ?? 0) > 0;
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

export function loadExistingDocsForDirs(db: PalaceDb, mountId: string, dirtyFiles: Set<string>, dirtyDirs: Set<string>): Map<string, ExistingDocMeta> {
  if (dirtyDirs.size === 0 && dirtyFiles.size <= 200) return loadExistingDocsForPaths(db, mountId, [...dirtyFiles]);
  if (dirtyDirs.size > 0 && !dirtyDirs.has('') && dirtyDirs.size <= 20) {
    const clauses: string[] = [];
    const params: string[] = [mountId];
    for (const dir of dirtyDirs) {
      const clean = dir.replace(/\/+$/, '');
      if (!clean) return loadExistingDocs(db, mountId);
      clauses.push('rel_path LIKE ?');
      params.push(`${clean}/%`);
    }
    if (dirtyFiles.size > 0 && dirtyFiles.size <= 200) {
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
