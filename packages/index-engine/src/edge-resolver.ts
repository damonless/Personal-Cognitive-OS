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

function normalizeTargetRef(rawRef: string): string {
  let clean = rawRef.trim();
  if (clean.startsWith('[[') && clean.endsWith(']]')) {
    clean = clean.slice(2, -2).trim();
  }
  return (clean.split('|')[0] ?? '').split('#')[0]?.trim().toLowerCase() ?? '';
}

function addAlias(map: Map<string, string[]>, raw: string, docKey: string): void {
  const key = raw.trim().toLowerCase();
  if (!key) return;
  const list = map.get(key);
  if (!list) map.set(key, [docKey]);
  else if (!list.includes(docKey)) list.push(docKey);
}

function buildAliasMap(docs: readonly AliasDocRow[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const d of docs) {
    const posix = d.rel_path.replace(/\\/g, '/');
    const noExt = posix.replace(/\.md$/i, '');
    const stem = path.posix.basename(noExt);
    addAlias(map, d.doc_key, d.doc_key);
    addAlias(map, `${d.mount_id}:${d.doc_id}`, d.doc_key);
    addAlias(map, d.doc_id, d.doc_key);
    addAlias(map, posix, d.doc_key);
    addAlias(map, noExt, d.doc_key);
    addAlias(map, stem, d.doc_key);
    addAlias(map, d.title, d.doc_key);
  }
  return map;
}

/**
 * Resolve wikilink stems, paths, and bare IDs stored in `edges.target_ref` into
 * canonical `edges.resolved_doc_key` values matching `@pcos/curator` alias rules.
 */
export function resolveAllEdges(db: PalaceDb): number {
  const docs = (
    db.sqlite
      .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title, type, status, effective_ring FROM documents')
      .all() as unknown as AliasDocRow[]
  ).sort((a, b) => compareDocPreference(a, b));
  const byKey = new Map(docs.map((d) => [d.doc_key, d]));
  const aliases = buildAliasMap(docs);

  const edgeRows = db.sqlite
    .prepare('SELECT src_doc_key, edge_type, target_ref FROM edges')
    .all() as { src_doc_key: string; edge_type: string; target_ref: string }[];

  let resolvedCount = 0;
  const update = db.sqlite.prepare(
    'UPDATE edges SET resolved_doc_key = ? WHERE src_doc_key = ? AND edge_type = ? AND target_ref = ?'
  );
  db.inTransaction(() => {
    for (const edge of edgeRows) {
      const candidates = aliases.get(normalizeTargetRef(edge.target_ref));
      let picked: string | null = null;
      if (candidates && candidates.length === 1) {
        picked = candidates[0]!;
      } else if (candidates && candidates.length > 1) {
        const srcMount = byKey.get(edge.src_doc_key)?.mount_id;
        const ranked = candidates
          .map((ck) => byKey.get(ck))
          .filter((d): d is AliasDocRow => Boolean(d))
          .sort((a, b) => compareDocPreference(a, b, srcMount));
        picked = ranked[0]?.doc_key ?? null;
      }
      if (picked && picked !== edge.src_doc_key) {
        update.run(picked, edge.src_doc_key, edge.edge_type, edge.target_ref);
        resolvedCount += 1;
      } else {
        update.run(null, edge.src_doc_key, edge.edge_type, edge.target_ref);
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
