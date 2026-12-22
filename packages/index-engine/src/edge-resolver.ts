import path from 'node:path';
import type { PeerGraph, QualifiedId } from '@pcos/contracts';
import type { PalaceDb } from './db.js';

interface AliasDocRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly title: string;
  readonly type: string;
  readonly status: string;
  readonly effective_ring: string;
}

interface PeerDocMeta {
  readonly doc_key: string;
  readonly rel_path: string;
  readonly type: string;
  readonly status: string;
  readonly effective_ring: string;
}

const STATUS_PRIORITY: Readonly<Record<string, number>> = {
  active: 0,
  draft: 1,
  inbox: 2,
  superseded: 3,
  archived: 4,
};

const HUB_BASENAME_RE = /^(?:readme|home|index)\.md$/i;

function isHubDoc(row: { rel_path: string; type: string }): boolean {
  const base = path.posix.basename(row.rel_path.replace(/\\/g, '/'));
  return HUB_BASENAME_RE.test(base) || row.type === 'atlas' || row.type === 'moc';
}

function compareDocPreference(a: AliasDocRow, b: AliasDocRow, srcMount?: string): number {
  const statusDiff = (STATUS_PRIORITY[a.status] ?? 5) - (STATUS_PRIORITY[b.status] ?? 5);
  if (statusDiff !== 0) return statusDiff;
  if (srcMount !== undefined) {
    const aSame = a.mount_id === srcMount ? 0 : 1;
    const bSame = b.mount_id === srcMount ? 0 : 1;
    if (aSame !== bSame) return aSame - bSame;
  }
  const aRing0 = a.mount_id === 'ring0' ? 0 : 1;
  const bRing0 = b.mount_id === 'ring0' ? 0 : 1;
  if (aRing0 !== bRing0) return aRing0 - bRing0;
  return a.doc_key.localeCompare(b.doc_key);
}

interface DocAliasInput {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly title: string;
}

interface EdgeCandidateRow {
  readonly src_doc_key: string;
  readonly edge_type: string;
  readonly target_ref: string;
  readonly target_key: string;
  readonly resolved_doc_key: string | null;
}

export function normalizeTargetRef(rawRef: string): string {
  let clean = rawRef.trim();
  if (clean.startsWith('[[') && clean.endsWith(']]')) {
    clean = clean.slice(2, -2).trim();
  }
  return (clean.split('|')[0] ?? '').split('#')[0]?.trim().toLowerCase() ?? '';
}

/**
 * Compute deduplicated lowercase lookup aliases for a document row.
 */
export function computeDocAliases(d: DocAliasInput): string[] {
  const posix = d.rel_path.replace(/\\/g, '/');
  const noExt = posix.replace(/\.md$/i, '');
  const stem = path.posix.basename(noExt);
  const raw = [d.doc_key, `${d.mount_id}:${d.doc_id}`, d.doc_id, posix, noExt, stem, d.title];
  const out = new Set<string>();
  for (const r of raw) {
    const k = r.trim().toLowerCase();
    if (k) out.add(k);
  }
  return [...out];
}

function addAliasDoc(map: Map<string, AliasDocRow[]>, raw: string, doc: AliasDocRow): void {
  const key = raw.trim().toLowerCase();
  if (!key) return;
  const list = map.get(key);
  if (!list) map.set(key, [doc]);
  else if (!list.some((d) => d.doc_key === doc.doc_key)) list.push(doc);
}

function buildAliasDocMap(docs: readonly AliasDocRow[]): Map<string, AliasDocRow[]> {
  const map = new Map<string, AliasDocRow[]>();
  for (const d of docs) {
    for (const key of computeDocAliases(d)) addAliasDoc(map, key, d);
  }
  return map;
}

function pickTargetDocKey(
  candidates: readonly AliasDocRow[] | undefined,
  srcDocKey: string,
  srcMount: string | undefined
): string | null {
  if (!candidates || candidates.length === 0) return null;
  const filtered = candidates.filter((d) => d.doc_key !== srcDocKey);
  if (filtered.length === 0) return null;
  if (filtered.length === 1) return filtered[0]!.doc_key;
  filtered.sort((a, b) => compareDocPreference(a, b, srcMount));
  return filtered[0]!.doc_key;
}

function backfillEdgeTargetKeys(db: PalaceDb, onlyBlank: boolean): void {
  const sql = onlyBlank
    ? "SELECT src_doc_key, edge_type, target_ref FROM edges WHERE target_key = '' AND target_ref != ''"
    : 'SELECT src_doc_key, edge_type, target_ref FROM edges';
  const rows = db.sqlite.prepare(sql).all() as { src_doc_key: string; edge_type: string; target_ref: string }[];
  if (rows.length === 0) return;
  const updKey = db.sqlite.prepare(
    'UPDATE edges SET target_key = ? WHERE src_doc_key = ? AND edge_type = ? AND target_ref = ?'
  );
  for (const r of rows) {
    const tKey = normalizeTargetRef(r.target_ref);
    if (tKey) updKey.run(tKey, r.src_doc_key, r.edge_type, r.target_ref);
  }
}

/**
 * Lazily backfill `doc_aliases` and `edges.target_key` for pre-upgrade `palace.db` files.
 */
export function ensureAliasIndexReady(db: PalaceDb): void {
  const metaRow = db.sqlite.prepare("SELECT value FROM meta WHERE key = 'alias_index_ready'").get() as { value: string } | undefined;
  const ready = metaRow?.value === '1';
  const hasBlankKey = Boolean(
    db.sqlite.prepare("SELECT 1 FROM edges WHERE target_key = '' AND target_ref != '' LIMIT 1").get()
  );
  if (ready && !hasBlankKey) return;
  db.inTransaction(() => {
    if (!ready) {
      db.sqlite.exec('DELETE FROM doc_aliases');
      const docs = db.sqlite
        .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title FROM documents')
        .all() as unknown as DocAliasInput[];
      const insAlias = db.sqlite.prepare('INSERT OR IGNORE INTO doc_aliases (alias_key, doc_key) VALUES (?, ?)');
      for (const d of docs) {
        for (const key of computeDocAliases(d)) insAlias.run(key, d.doc_key);
      }
      backfillEdgeTargetKeys(db, false);
      db.sqlite
        .prepare("INSERT INTO meta (key, value) VALUES ('alias_index_ready', '1') ON CONFLICT(key) DO UPDATE SET value = '1'")
        .run();
    } else if (hasBlankKey) {
      backfillEdgeTargetKeys(db, true);
    }
  });
}

function queryRowsByChunkedIn<T>(values: readonly string[], runChunk: (chunk: readonly string[], ph: string) => T[]): T[] {
  const out: T[] = [];
  for (let i = 0; i < values.length; i += 400) {
    const chunk = values.slice(i, i + 400);
    if (chunk.length === 0) continue;
    out.push(...runChunk(chunk, chunk.map(() => '?').join(',')));
  }
  return out;
}

/**
 * Resolve wikilink stems, paths, and bare IDs stored in `edges.target_ref` into
 * canonical `edges.resolved_doc_key` values matching `@pcos/curator` alias rules.
 */
export function resolveAllEdges(db: PalaceDb): number {
  ensureAliasIndexReady(db);
  const docs = (
    db.sqlite
      .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title, type, status, effective_ring FROM documents')
      .all() as unknown as AliasDocRow[]
  ).sort((a, b) => compareDocPreference(a, b));
  const byKey = new Map(docs.map((d) => [d.doc_key, d]));
  const aliases = buildAliasDocMap(docs);

  const edgeRows = db.sqlite
    .prepare('SELECT src_doc_key, edge_type, target_ref, target_key, resolved_doc_key FROM edges')
    .all() as unknown as EdgeCandidateRow[];

  let resolvedCount = 0;
  const update = db.sqlite.prepare(
    'UPDATE edges SET resolved_doc_key = ? WHERE src_doc_key = ? AND edge_type = ? AND target_ref = ?'
  );
  db.inTransaction(() => {
    for (const edge of edgeRows) {
      const tKey = edge.target_key || normalizeTargetRef(edge.target_ref);
      const picked = pickTargetDocKey(aliases.get(tKey), edge.src_doc_key, byKey.get(edge.src_doc_key)?.mount_id);
      if (picked !== null) resolvedCount += 1;
      if (picked !== (edge.resolved_doc_key ?? null)) {
        update.run(picked, edge.src_doc_key, edge.edge_type, edge.target_ref);
      }
    }
  });
  return resolvedCount;
}

function collectCandidateEdges(
  db: PalaceDb,
  docKeys: readonly string[],
  aliasKeys: readonly string[]
): EdgeCandidateRow[] {
  const branches: string[] = [];
  const params: string[] = [];
  if (docKeys.length > 0) {
    const ph = docKeys.map(() => '?').join(',');
    branches.push(`SELECT src_doc_key, edge_type, target_ref, target_key, resolved_doc_key FROM edges WHERE src_doc_key IN (${ph})`);
    params.push(...docKeys);
    branches.push(`SELECT src_doc_key, edge_type, target_ref, target_key, resolved_doc_key FROM edges WHERE resolved_doc_key IN (${ph})`);
    params.push(...docKeys);
  }
  if (aliasKeys.length > 0) {
    const ph = aliasKeys.map(() => '?').join(',');
    branches.push(`SELECT src_doc_key, edge_type, target_ref, target_key, resolved_doc_key FROM edges WHERE target_key IN (${ph})`);
    params.push(...aliasKeys);
  }
  if (branches.length === 0) return [];
  return db.sqlite.prepare(branches.join(' UNION ')).all(...params) as unknown as EdgeCandidateRow[];
}

/**
 * Incrementally re-resolve outbound and inbound edges affected by a small batch of changed documents.
 */
export function resolveIncrementalEdges(
  db: PalaceDb,
  touchedDocKeys: ReadonlySet<string>,
  affectedAliases: ReadonlySet<string>
): number {
  if (touchedDocKeys.size === 0 && affectedAliases.size === 0) return 0;
  if (touchedDocKeys.size > 64 || affectedAliases.size > 400) return resolveAllEdges(db);
  ensureAliasIndexReady(db);

  const docKeys = [...touchedDocKeys].filter((k) => k.length > 0);
  const aliasKeys = [...affectedAliases].filter((k) => k.length > 0);
  const candEdges = collectCandidateEdges(db, docKeys, aliasKeys);
  if (candEdges.length === 0) return 0;

  const targetKeys = [...new Set(candEdges.map((e) => e.target_key || normalizeTargetRef(e.target_ref)).filter(Boolean))];
  const srcKeys = [...new Set(candEdges.map((e) => e.src_doc_key).filter(Boolean))];
  const aliases = new Map<string, AliasDocRow[]>();
  const aliasRows = queryRowsByChunkedIn(targetKeys, (chunk, ph) =>
    db.sqlite
      .prepare(
        `SELECT a.alias_key, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.title, d.type, d.status, d.effective_ring
         FROM doc_aliases a JOIN documents d ON d.doc_key = a.doc_key WHERE a.alias_key IN (${ph})`
      )
      .all(...chunk) as unknown as (AliasDocRow & { alias_key: string })[]
  );
  for (const row of aliasRows) addAliasDoc(aliases, row.alias_key, row);

  const srcMounts = new Map<string, string>();
  const mountRows = queryRowsByChunkedIn(srcKeys, (chunk, ph) =>
    db.sqlite.prepare(`SELECT doc_key, mount_id FROM documents WHERE doc_key IN (${ph})`).all(...chunk) as {
      doc_key: string; mount_id: string;
    }[]
  );
  for (const r of mountRows) srcMounts.set(r.doc_key, r.mount_id);

  let resolvedCount = 0;
  const update = db.sqlite.prepare(
    'UPDATE edges SET resolved_doc_key = ? WHERE src_doc_key = ? AND edge_type = ? AND target_ref = ?'
  );
  db.inTransaction(() => {
    for (const edge of candEdges) {
      const tKey = edge.target_key || normalizeTargetRef(edge.target_ref);
      const picked = pickTargetDocKey(aliases.get(tKey), edge.src_doc_key, srcMounts.get(edge.src_doc_key));
      if (picked !== null) resolvedCount += 1;
      if (picked !== (edge.resolved_doc_key ?? null)) {
        update.run(picked, edge.src_doc_key, edge.edge_type, edge.target_ref);
      }
    }
  });
  return resolvedCount;
}

function collectNeighbors(
  keys: readonly string[],
  meta: ReadonlyMap<string, PeerDocMeta>,
  selfKey: string,
  target: QualifiedId[],
  cases: QualifiedId[],
  caseSet: Set<string>
): void {
  const sortedKeys = [...keys].sort((a, b) => {
    const sa = STATUS_PRIORITY[meta.get(a)?.status ?? ''] ?? 5;
    const sb = STATUS_PRIORITY[meta.get(b)?.status ?? ''] ?? 5;
    return sa - sb || a.localeCompare(b);
  });
  for (const key of sortedKeys) {
    const info = meta.get(key);
    if (!info || isHubDoc(info) || key === selfKey) continue;
    if (info.status === 'superseded' || info.status === 'archived') continue;
    if (info.effective_ring === 'ring-3' && info.type === 'memory') {
      if (!caseSet.has(info.doc_key)) {
        caseSet.add(info.doc_key);
        cases.push(info.doc_key);
      }
    } else if (target.length < 8) {
      target.push(info.doc_key);
    }
  }
}

/**
 * Compute compact `<80 token` peer graph around `docKey`, excluding hub docs and
 * superseded/archived cards from peer links and routing `ring-3` memory neighbors into `cases`.
 */
export function computePeerGraph(
  db: PalaceDb,
  docKey: string,
  tools: readonly string[] = []
): PeerGraph {
  const docs = db.sqlite
    .prepare('SELECT doc_key, rel_path, type, status, effective_ring FROM documents')
    .all() as unknown as PeerDocMeta[];
  const meta = new Map(docs.map((d) => [d.doc_key, d]));

  const outRows = db.sqlite
    .prepare('SELECT DISTINCT resolved_doc_key FROM edges WHERE src_doc_key = ? AND resolved_doc_key IS NOT NULL ORDER BY resolved_doc_key ASC')
    .all(docKey) as { resolved_doc_key: string }[];
  const inRows = db.sqlite
    .prepare('SELECT DISTINCT src_doc_key FROM edges WHERE resolved_doc_key = ? ORDER BY src_doc_key ASC')
    .all(docKey) as { src_doc_key: string }[];

  const outbound: QualifiedId[] = [];
  const inbound: QualifiedId[] = [];
  const cases: QualifiedId[] = [];
  const caseSet = new Set<string>();

  collectNeighbors(outRows.map((r) => r.resolved_doc_key), meta, docKey, outbound, cases, caseSet);
  collectNeighbors(inRows.map((r) => r.src_doc_key), meta, docKey, inbound, cases, caseSet);
  return {
    outbound,
    inbound,
    cases: cases.slice(0, 6),
    tools: [...tools].slice(0, 3),
  };
}
