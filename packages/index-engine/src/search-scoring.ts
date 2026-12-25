import type { DocStatus, Ring, Visibility } from '@pcos/contracts';
import type { PalaceDb } from './db.js';
import {
  computeCjkRunCharCoverage,
  extractQueryCoverageUnits,
} from './cjk-tokenizer.js';
import { getDirectTermSynonyms, splitCompoundIdentifier, type CompiledLexicon } from './lexicon.js';
import { hasStrictCoverageToken, type ScoringSegment } from './search-cutoff.js';
import type { SearchOptions } from './search.js';

export interface CandidateDoc {
  readonly rowid: number;
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly zone: string;
  readonly type: string;
  readonly title: string;
  readonly status: DocStatus;
  readonly visibility: Visibility;
  readonly summary: string;
  readonly tags_json: string;
  readonly ext_json: string;
  readonly code_anchors_json?: string;
  readonly updated_at: string;
  readonly ring: Ring;
  readonly effective_ring: Ring;
  readonly tags_text: string;
  readonly body: string;
}

export const STATUS_WEIGHT: Readonly<Record<DocStatus, number>> = {
  active: 1.0,
  draft: 0.75,
  inbox: 0.4,
  superseded: 0.2,
  archived: 0.15,
};

export const EFFECTIVE_RING_WEIGHT: Readonly<Record<Ring, number>> = {
  'ring-3': 0.72,
  'ring-2': 1.15,
  'ring-1': 1.05,
  'ring-0': 1.0,
};

const LEDGER_BASENAME_RE = /(?:^|\/)(?:defects|readme|home)\.md$/i;
const MIN_BASE_RELEVANCE = 0.15;

export function getEffectiveExtFilter(opts: SearchOptions): Readonly<Record<string, string>> | undefined {
  return opts.ext_filter ?? opts.extFilter;
}

export function getEffectiveStatuses(opts: SearchOptions): readonly DocStatus[] | undefined {
  return opts.statuses && opts.statuses.length > 0 ? opts.statuses : undefined;
}

export function isRuntimeLedgerExcluded(doc: { rel_path: string; type: string }, opts: SearchOptions): boolean {
  if (opts.level !== 'L1') return false;
  if (opts.types && opts.types.length > 0) return false;
  if (doc.type === 'project-state') return true;
  return LEDGER_BASENAME_RE.test(doc.rel_path.replace(/\\/g, '/'));
}

export function docBelongsToRepo(doc: CandidateDoc, repoId: string): boolean {
  const needle = repoId.trim().toLowerCase();
  if (!needle) return false;
  const rel = doc.rel_path.replace(/\\/g, '/').toLowerCase();
  if (rel.startsWith(`projects/${needle}/`) || rel.startsWith(`70-projects/${needle}/`)) return true;
  if (rel.includes(`/${needle}/`)) return true;
  if (doc.code_anchors_json && doc.code_anchors_json.toLowerCase().includes(`"repo_id":"${needle}"`)) return true;
  if (doc.ext_json && doc.ext_json.toLowerCase().includes(`"${needle}"`)) return true;
  return false;
}

const HYPHENATED_DIGIT_RE = /^(?=.*\d)[a-z0-9]+(?:-[a-z0-9]+)+$/i;

export function matchesAsciiSegment(haystack: string, token: string): boolean {
  if (HYPHENATED_DIGIT_RE.test(token)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystack);
  }
  return haystack.includes(token);
}

function matchesCompoundSubword(haystack: string, token: string): boolean {
  if (/^[a-z0-9]+$/i.test(token)) {
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![a-z0-9])${escaped}(?![a-z0-9])`, 'i').test(haystack);
  }
  return matchesAsciiSegment(haystack, token);
}

function scoreCompoundPartsCredit(
  haystack: string,
  parts: readonly string[],
  lexicon?: CompiledLexicon
): number {
  let matchedParts = 0;
  for (const part of parts) {
    if (matchesCompoundSubword(haystack, part)) matchedParts += 1;
    else if (lexicon && getDirectTermSynonyms(part, lexicon).some((s) => matchesCompoundSubword(haystack, s))) {
      matchedParts += 1;
    }
  }
  const requiredParts = Math.max(2, Math.ceil(parts.length * 0.5));
  return matchedParts >= requiredParts ? 0.8 * (matchedParts / parts.length) : 0;
}

function scoreSegmentCredit(haystack: string, seg: ScoringSegment, lexicon?: CompiledLexicon): number {
  if (seg.kind === 'cjk') {
    const cov = computeCjkRunCharCoverage(haystack, seg.value);
    if (cov < 1.0 && lexicon && getDirectTermSynonyms(seg.value, lexicon).some((s) => matchesAsciiSegment(haystack, s))) {
      return Math.max(cov, 0.8);
    }
    return cov;
  }
  if (matchesAsciiSegment(haystack, seg.value)) return 1.0;
  if (lexicon && getDirectTermSynonyms(seg.value, lexicon).some((s) => matchesAsciiSegment(haystack, s))) return 0.8;
  const parts =
    seg.compoundParts ?? (!HYPHENATED_DIGIT_RE.test(seg.value) ? splitCompoundIdentifier(seg.value) : []);
  return parts.length >= 2 ? scoreCompoundPartsCredit(haystack, parts, lexicon) : 0;
}

export function computeQueryCoverage(
  doc: CandidateDoc,
  unitsOrSegments: readonly (string | ScoringSegment)[],
  lexicon?: CompiledLexicon
): number {
  if (unitsOrSegments.length === 0) return 1;
  const haystack = `${doc.title}\n${doc.doc_id}\n${doc.summary}\n${doc.rel_path}\n${doc.tags_text}\n${doc.body}`.toLowerCase();
  let matched = 0;
  for (const item of unitsOrSegments) {
    matched += typeof item === 'string' ? (matchesAsciiSegment(haystack, item) ? 1 : 0) : scoreSegmentCredit(haystack, item, lexicon);
  }
  return matched / unitsOrSegments.length;
}

export function passesCoverageAndFloor(
  doc: CandidateDoc,
  baseScore: number,
  unitsOrSegments: readonly (string | ScoringSegment)[],
  lexicon?: CompiledLexicon,
  rawUnitCount = unitsOrSegments.length
): boolean {
  if (baseScore < MIN_BASE_RELEVANCE) return false;
  if (unitsOrSegments.length >= 2 || rawUnitCount >= 2 || hasStrictCoverageToken(unitsOrSegments)) {
    return computeQueryCoverage(doc, unitsOrSegments, lexicon) >= 0.5;
  }
  return true;
}

export function getScopedEffectiveWeight(doc: CandidateDoc, opts: SearchOptions, activeMountSet: ReadonlySet<string> | null): number {
  if (activeMountSet && !activeMountSet.has(doc.mount_id) && !doc.mount_id.startsWith('kit-')) return 0;
  if (doc.effective_ring === 'ring-3') {
    if (opts.repo_id && docBelongsToRepo(doc, opts.repo_id)) return 1.25;
    if (!opts.repo_id && opts.preferredRepoId && docBelongsToRepo(doc, opts.preferredRepoId)) return 0.95;
  }
  const baseWeight = EFFECTIVE_RING_WEIGHT[doc.effective_ring] ?? 1.0;
  const packAffinity = doc.ring === 'ring-2' ? 1.05 : 1.0;
  return baseWeight * packAffinity;
}

export function matchesVisibility(docVis: Visibility, filterVis?: Visibility): boolean {
  if (!filterVis) return true;
  if (filterVis === 'personal') return docVis !== 'employer';
  return docVis === filterVis;
}

export function passesFilters(doc: CandidateDoc, opts: SearchOptions, activeMountSet: ReadonlySet<string> | null): boolean {
  if (activeMountSet && !activeMountSet.has(doc.mount_id) && !doc.mount_id.startsWith('kit-')) return false;
  if (!matchesVisibility(doc.visibility, opts.visibility)) return false;
  if (opts.rings && opts.rings.length > 0 && !opts.rings.includes(doc.effective_ring)) return false;
  if (opts.mounts && opts.mounts.length > 0 && !opts.mounts.includes(doc.mount_id)) return false;
  const statuses = getEffectiveStatuses(opts);
  if (statuses && !statuses.includes(doc.status)) return false;
  if (isRuntimeLedgerExcluded(doc, opts)) return false;
  if (opts.repo_id && doc.effective_ring === 'ring-3' && !docBelongsToRepo(doc, opts.repo_id)) return false;
  if (opts.types && opts.types.length > 0) {
    const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown>>;
    const rawTypes = Object.values(ext).map((b) => String(b['raw_type'] ?? ''));
    const hit = opts.types.includes(doc.type) || rawTypes.some((rt) => opts.types!.includes(rt));
    if (!hit) return false;
  }
  const extFilter = getEffectiveExtFilter(opts);
  if (extFilter) {
    const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown>>;
    const buckets = Object.values(ext);
    for (const [field, expected] of Object.entries(extFilter)) {
      const needle = expected.trim().toLowerCase();
      const hit = buckets.some((b) => {
        const v = b[field];
        return Array.isArray(v)
          ? v.some((x) => String(x).toLowerCase().includes(needle))
          : String(v ?? '').toLowerCase().includes(needle);
      });
      if (!hit) return false;
    }
  }
  return true;
}

function appendMountAndVisibilitySql(opts: SearchOptions, where: string[], params: (string | number)[]): boolean {
  if (opts.activeMountIds !== undefined) {
    if (opts.activeMountIds.length === 0) return false;
    where.push(`(d.mount_id IN (${opts.activeMountIds.map(() => '?').join(',')}) OR d.mount_id LIKE 'kit-%')`);
    params.push(...opts.activeMountIds);
  }
  if (opts.mounts && opts.mounts.length > 0) {
    where.push(`d.mount_id IN (${opts.mounts.map(() => '?').join(',')})`);
    params.push(...opts.mounts);
  }
  if (opts.visibility === 'personal') {
    where.push("d.visibility != 'employer'");
  } else if (opts.visibility === 'public' || opts.visibility === 'employer') {
    where.push('d.visibility = ?');
    params.push(opts.visibility);
  }
  return true;
}

export function appendScopeSql(opts: SearchOptions, where: string[], params: (string | number)[]): boolean {
  if (!appendMountAndVisibilitySql(opts, where, params)) return false;
  if (opts.rings && opts.rings.length > 0) {
    where.push(`d.effective_ring IN (${opts.rings.map(() => '?').join(',')})`);
    params.push(...opts.rings);
  }
  const statuses = getEffectiveStatuses(opts);
  if (statuses) {
    where.push(`d.status IN (${statuses.map(() => '?').join(',')})`);
    params.push(...statuses);
  }
  if (opts.level === 'L1' && (!opts.types || opts.types.length === 0)) {
    where.push("d.type != 'project-state'");
  }
  return true;
}

export function loadL0GuaranteedEntries(db: PalaceDb, opts: SearchOptions, limit: number): CandidateDoc[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!appendScopeSql(opts, where, params)) return [];
  where.push("lower(d.rel_path) != 'readme.md' AND lower(d.rel_path) NOT LIKE '%/readme.md'");
  const baseSql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.code_anchors_json,
           d.updated_at, m.ring, d.effective_ring, '' AS tags_text, '' AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    WHERE ${where.join(' AND ')}
    ORDER BY CASE WHEN d.type IN ('atlas','moc','tool') THEN 0 ELSE 1 END, d.updated_at DESC, d.doc_key ASC
  `;
  const all = db.sqlite.prepare(baseSql).all(...params) as unknown as CandidateDoc[];
  const picked: CandidateDoc[] = [];
  const seenKeys = new Set<string>();
  const seenMounts = new Set<string>();
  for (const row of all) {
    if (seenMounts.has(row.mount_id)) continue;
    if (row.type === 'atlas' || row.type === 'moc' || row.type === 'tool') {
      seenMounts.add(row.mount_id);
      seenKeys.add(row.doc_key);
      picked.push(row);
    }
  }
  for (const row of all) {
    if (picked.length >= limit) break;
    if (seenKeys.has(row.doc_key)) continue;
    seenKeys.add(row.doc_key);
    picked.push(row);
  }
  return picked.slice(0, limit);
}

export function buildCoverageUnits(query: string): string[] {
  return extractQueryCoverageUnits(query);
}

export interface FoldedRing3Result<T extends { doc: CandidateDoc; score: number } = { doc: CandidateDoc; score: number }> {
  readonly candidates: T[];
  readonly casesByPrinciple: ReadonlyMap<string, readonly string[]>;
}

function queryEdgeCasesByPrinciple(
  db: PalaceDb,
  principleKeys: readonly string[],
  opts: SearchOptions
): Map<string, Set<string>> {
  const grouped = new Map<string, Set<string>>();
  const statuses = getEffectiveStatuses(opts) ?? ['active'];
  const scopeWhere = [`d.status IN (${statuses.map(() => '?').join(',')})`, "d.effective_ring = 'ring-3'"];
  const scopeParams: (string | number)[] = [...statuses];
  if (!appendMountAndVisibilitySql(opts, scopeWhere, scopeParams)) return grouped;
  const inMarks = principleKeys.map(() => '?').join(',');
  const scopeSql = scopeWhere.join(' AND ');
  const sql = `
    SELECT e.src_doc_key AS principle_key, d.doc_key AS case_key, d.rel_path, d.type
    FROM edges e
    JOIN documents d ON d.doc_key = e.resolved_doc_key
    WHERE e.src_doc_key IN (${inMarks}) AND e.resolved_doc_key IS NOT NULL AND ${scopeSql}
    UNION
    SELECT e.resolved_doc_key AS principle_key, d.doc_key AS case_key, d.rel_path, d.type
    FROM edges e
    JOIN documents d ON d.doc_key = e.src_doc_key
    WHERE e.resolved_doc_key IN (${inMarks}) AND ${scopeSql}
  `;
  const rows = db.sqlite
    .prepare(sql)
    .all(...principleKeys, ...scopeParams, ...principleKeys, ...scopeParams) as {
      principle_key: string;
      case_key: string;
      rel_path: string;
      type: string;
    }[];
  for (const r of rows) {
    if (r.type === 'project-state' || LEDGER_BASENAME_RE.test(r.rel_path.replace(/\\/g, '/'))) continue;
    let set = grouped.get(r.principle_key);
    if (!set) {
      set = new Set<string>();
      grouped.set(r.principle_key, set);
    }
    set.add(r.case_key);
  }
  return grouped;
}

/**
 * Fold global L1 Ring-3 case hits into linked Ring-1/2 principles as `peers.cases` (ADR-0002 D3).
 */
export function foldGlobalRing3Cases<T extends { doc: CandidateDoc; score: number }>(
  db: PalaceDb,
  candidates: T[],
  opts: SearchOptions,
  limit: number = 10
): FoldedRing3Result<T> {
  if (opts.level !== 'L1' || opts.repo_id || opts.rings?.includes('ring-3') || opts.types?.includes('memory')) {
    return { candidates, casesByPrinciple: new Map() };
  }
  const principleKeys = [
    ...new Set(candidates.filter((c) => c.doc.effective_ring === 'ring-1' || c.doc.effective_ring === 'ring-2').map((c) => c.doc.doc_key)),
  ];
  if (principleKeys.length === 0) return { candidates, casesByPrinciple: new Map() };
  const grouped = queryEdgeCasesByPrinciple(db, principleKeys, opts);
  if (grouped.size === 0) return { candidates, casesByPrinciple: new Map() };
  const hitScores = new Map<string, number>();
  for (const c of candidates) {
    if (c.doc.effective_ring === 'ring-3') hitScores.set(c.doc.doc_key, c.score);
  }
  const casesByPrinciple = new Map<string, readonly string[]>();
  const principlesByCase = new Map<string, string[]>();
  for (const [pKey, caseSet] of grouped.entries()) {
    const sorted = [...caseSet]
      .sort((a, b) => {
        const sa = hitScores.get(a);
        const sb = hitScores.get(b);
        if (sa !== undefined && sb !== undefined) return sb - sa || a.localeCompare(b);
        if (sa !== undefined) return -1;
        if (sb !== undefined) return 1;
        return a.localeCompare(b);
      })
      .slice(0, 6);
    if (sorted.length > 0) {
      casesByPrinciple.set(pKey, sorted);
      for (const ck of sorted) {
        let list = principlesByCase.get(ck);
        if (!list) { list = []; principlesByCase.set(ck, list); }
        list.push(pKey);
      }
    }
  }
  const visiblePrinciples = new Set(
    candidates.slice(0, limit)
      .filter((c) => c.doc.effective_ring === 'ring-1' || c.doc.effective_ring === 'ring-2')
      .map((c) => c.doc.doc_key)
  );
  const kept: T[] = [];
  for (const item of candidates) {
    if (kept.length >= limit) break;
    if (item.doc.effective_ring === 'ring-3') {
      const owners = principlesByCase.get(item.doc.doc_key) ?? [];
      if (owners.some((pk) => visiblePrinciples.has(pk))) continue;
    }
    kept.push(item);
  }
  return { candidates: kept, casesByPrinciple };
}
