import type { PalaceDb } from './db.js';

export interface IndexedDocumentRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly zone: string;
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly visibility: string;
  readonly editable: string;
  readonly policy_level: string;
  readonly summary: string;
  readonly tags_json: string;
  readonly asset_refs_json: string;
  readonly ext_json: string;
  readonly has_code_anchors: number;
  readonly code_anchors_json: string;
  readonly mtime_ms: number;
  readonly size_bytes: number;
  readonly sha256: string;
  readonly updated_at: string;
  readonly hydrated: number;
  readonly effective_ring?: string;
}

export interface IndexedSectionRow {
  readonly id: number;
  readonly doc_key: string;
  readonly heading: string;
  readonly level: number;
  readonly line_start: number;
  readonly line_end: number;
}

export interface IndexedEdgeRow {
  readonly src_doc_key: string;
  readonly edge_type: 'links' | 'caused_by' | 'supersedes';
  readonly target_ref: string;
  readonly resolved_doc_key?: string | null;
}

export interface IndexStats {
  readonly documents: number;
  readonly mounts: number;
  readonly sections: number;
  readonly edges: number;
  readonly db_path: string;
}

export function getDocument(db: PalaceDb, docKeyOrId: string): IndexedDocumentRow | null {
  const exact = db.sqlite
    .prepare('SELECT * FROM documents WHERE doc_key = ? LIMIT 1')
    .get(docKeyOrId) as IndexedDocumentRow | undefined;
  if (exact) return exact;
  if (!docKeyOrId.includes(':')) {
    const ring0Key = `ring0:${docKeyOrId}`;
    const qualified = db.sqlite
      .prepare(
        `SELECT * FROM documents
         WHERE doc_key = ? OR doc_id = ?
         ORDER BY CASE WHEN doc_key = ? THEN 0 ELSE 1 END, CASE WHEN mount_id = 'ring0' THEN 0 ELSE 1 END, doc_key ASC
         LIMIT 1`
      )
      .get(ring0Key, docKeyOrId, ring0Key) as IndexedDocumentRow | undefined;
    return qualified ?? null;
  }
  return null;
}

export function getSections(db: PalaceDb, docKey: string): IndexedSectionRow[] {
  return db.sqlite
    .prepare('SELECT id, doc_key, heading, level, line_start, line_end FROM sections WHERE doc_key = ? ORDER BY line_start ASC, id ASC')
    .all(docKey) as unknown as IndexedSectionRow[];
}

export function getOutboundEdges(db: PalaceDb, docKey: string): IndexedEdgeRow[] {
  return db.sqlite
    .prepare('SELECT src_doc_key, edge_type, target_ref, resolved_doc_key FROM edges WHERE src_doc_key = ? ORDER BY edge_type ASC, target_ref ASC')
    .all(docKey) as unknown as IndexedEdgeRow[];
}

export function getInboundEdges(db: PalaceDb, docKeyOrId: string): IndexedEdgeRow[] {
  const bare = docKeyOrId.includes(':') ? docKeyOrId.slice(docKeyOrId.indexOf(':') + 1) : docKeyOrId;
  return db.sqlite
    .prepare(
      'SELECT src_doc_key, edge_type, target_ref, resolved_doc_key FROM edges WHERE resolved_doc_key = ? OR target_ref = ? OR target_ref = ? ORDER BY src_doc_key ASC, edge_type ASC, target_ref ASC'
    )
    .all(docKeyOrId, docKeyOrId, bare) as unknown as IndexedEdgeRow[];
}

export function getIndexStats(db: PalaceDb): IndexStats {
  const docCount = (db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
  const mountCount = (db.sqlite.prepare('SELECT COUNT(*) AS c FROM mounts').get() as { c: number }).c;
  const secCount = (db.sqlite.prepare('SELECT COUNT(*) AS c FROM sections').get() as { c: number }).c;
  const edgeCount = (db.sqlite.prepare('SELECT COUNT(*) AS c FROM edges').get() as { c: number }).c;
  return {
    documents: docCount,
    mounts: mountCount,
    sections: secCount,
    edges: edgeCount,
    db_path: db.dbPath,
  };
}
