import { isPcosError, type HydratedDocument } from '@pcos/contracts';
import type { PalaceFs, ResolvedMount } from '@pcos/palace-fs';
import type { PalaceDb } from './db.js';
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
  readonly replaceAllDirs: boolean;
}

function upsertHydratedDocument(db: PalaceDb, doc: HydratedDocument): void {
  const prevAtPath = db.sqlite
    .prepare('SELECT rowid, doc_key FROM documents WHERE mount_id = ? AND rel_path = ?')
    .get(doc.mount_id, doc.rel_path) as { rowid: number; doc_key: string } | undefined;
  if (prevAtPath && prevAtPath.doc_key !== doc.doc_key) {
    db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?').run(prevAtPath.rowid);
    db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?').run(prevAtPath.rowid);
    db.sqlite.prepare('DELETE FROM documents WHERE rowid = ?').run(prevAtPath.rowid);
  }

  const row = db.sqlite
    .prepare(
      `INSERT INTO documents (
        doc_key, mount_id, doc_id, rel_path, zone, type, title, status,
        visibility, editable, policy_level, summary, tags_json, asset_refs_json,
        ext_json, has_code_anchors, code_anchors_json, mtime_ms, size_bytes,
        sha256, updated_at, hydrated
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(doc_key) DO UPDATE SET
        mount_id = excluded.mount_id, doc_id = excluded.doc_id, rel_path = excluded.rel_path,
        zone = excluded.zone, type = excluded.type, title = excluded.title,
        status = excluded.status, visibility = excluded.visibility, editable = excluded.editable,
        policy_level = excluded.policy_level, summary = excluded.summary,
        tags_json = excluded.tags_json, asset_refs_json = excluded.asset_refs_json,
        ext_json = excluded.ext_json, has_code_anchors = excluded.has_code_anchors,
        code_anchors_json = excluded.code_anchors_json, mtime_ms = excluded.mtime_ms,
        size_bytes = excluded.size_bytes, sha256 = excluded.sha256,
        updated_at = excluded.updated_at, hydrated = excluded.hydrated
      RETURNING rowid`
    )
    .get(
      doc.doc_key,
      doc.mount_id,
      doc.frontmatter.id,
      doc.rel_path,
      doc.zone,
      doc.frontmatter.type,
      doc.frontmatter.title,
      doc.frontmatter.status,
      doc.frontmatter.visibility ?? 'personal',
      doc.frontmatter.editable ?? 'human-owned',
      doc.frontmatter.policy_level ?? 'default-preference',
      doc.frontmatter.summary,
      JSON.stringify(doc.frontmatter.tags ?? []),
      JSON.stringify(doc.frontmatter.asset_refs ?? []),
      JSON.stringify(doc.frontmatter.ext ?? {}),
      doc.frontmatter.code_anchors && doc.frontmatter.code_anchors.length > 0 ? 1 : 0,
      JSON.stringify(doc.frontmatter.code_anchors ?? []),
      Math.trunc(doc.mtime_ms),
      doc.size_bytes,
      doc.sha256,
      doc.frontmatter.updated,
      doc.hydrated ? 1 : 0
    ) as { rowid: number };

  const rowid = row.rowid;
  db.sqlite.prepare('DELETE FROM sections WHERE doc_key = ?').run(doc.doc_key);
  const insertSec = db.sqlite.prepare(
    'INSERT INTO sections (doc_key, heading, level, line_start, line_end) VALUES (?, ?, ?, ?, ?)'
  );
  for (const s of extractMarkdownSections(doc.body)) {
    insertSec.run(doc.doc_key, s.heading, s.level, s.line_start, s.line_end);
  }

  db.sqlite.prepare('DELETE FROM edges WHERE src_doc_key = ?').run(doc.doc_key);
  const insertEdge = db.sqlite.prepare(
    'INSERT OR IGNORE INTO edges (src_doc_key, edge_type, target_ref) VALUES (?, ?, ?)'
  );
  for (const e of extractDocumentEdges(doc)) {
    insertEdge.run(doc.doc_key, e.edge_type, e.target_ref);
  }

  const tagsText = buildSearchableTagsText(doc);
  db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?').run(rowid);
  db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?').run(rowid);
  db.sqlite
    .prepare('INSERT INTO docs_fts_u61 (rowid, doc_key, title, summary, tags_text, body) VALUES (?, ?, ?, ?, ?, ?)')
    .run(rowid, doc.doc_key, doc.frontmatter.title, doc.frontmatter.summary, tagsText, doc.body);
  db.sqlite
    .prepare('INSERT INTO docs_fts_tri (rowid, doc_key, title, summary, body) VALUES (?, ?, ?, ?, ?)')
    .run(rowid, doc.doc_key, doc.frontmatter.title, doc.frontmatter.summary, `${tagsText}\n${doc.body}`);
}

export function commitMountPlan(
  db: PalaceDb,
  palace: PalaceFs,
  mount: ResolvedMount,
  plan: MountDiffPlan,
  strictConfidentiality: boolean,
  skipped: SyncSkippedError[]
): { upserted: number; deleted: number; hashNoop: number } {
  const hydratedDocs: HydratedDocument[] = [];
  for (const relPath of plan.toUpsert) {
    try {
      hydratedDocs.push(palace.readDocument(mount.id, relPath));
    } catch (err) {
      if (strictConfidentiality && isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK') throw err;
      skipped.push({
        mount_id: mount.id,
        rel_path: relPath,
        code: isPcosError(err) ? err.code : 'PCOS_ERR_SCHEMA_INVALID',
        message: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const nowMs = Date.now();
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

    for (const del of plan.toDelete) {
      db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?').run(del.rowid);
      db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?').run(del.rowid);
      db.sqlite.prepare('DELETE FROM documents WHERE rowid = ?').run(del.rowid);
    }
    for (const m of plan.mtimeOnly) {
      db.sqlite
        .prepare('UPDATE documents SET mtime_ms = ?, size_bytes = ? WHERE doc_key = ?')
        .run(m.mtime_ms, m.size_bytes, m.doc_key);
    }
    for (const doc of hydratedDocs) upsertHydratedDocument(db, doc);

    if (plan.replaceAllDirs) db.sqlite.prepare('DELETE FROM mount_dirs WHERE mount_id = ?').run(mount.id);
    const upsertDir = db.sqlite.prepare(
      'INSERT INTO mount_dirs (mount_id, rel_dir, mtime_ms) VALUES (?, ?, ?) ON CONFLICT(mount_id, rel_dir) DO UPDATE SET mtime_ms = excluded.mtime_ms'
    );
    for (const [relDir, mtimeMs] of plan.dirs.entries()) upsertDir.run(mount.id, relDir, mtimeMs);
  });

  return { upserted: hydratedDocs.length, deleted: plan.toDelete.length, hashNoop: plan.mtimeOnly.length };
}

export function purgeRemovedMounts(db: PalaceDb, activeMountIds: Set<string>): number {
  const rows = db.sqlite.prepare('SELECT mount_id FROM mounts').all() as { mount_id: string }[];
  let deleted = 0;
  for (const row of rows) {
    if (activeMountIds.has(row.mount_id)) continue;
    db.inTransaction(() => {
      const docs = db.sqlite
        .prepare('SELECT rowid FROM documents WHERE mount_id = ?')
        .all(row.mount_id) as { rowid: number }[];
      for (const d of docs) {
        db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?').run(d.rowid);
        db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?').run(d.rowid);
      }
      db.sqlite.prepare('DELETE FROM mounts WHERE mount_id = ?').run(row.mount_id);
      deleted += docs.length;
    });
  }
  return deleted;
}
