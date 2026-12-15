import type { DocStatus, Ring, SearchInput, SearchOutput, Visibility } from '@pcos/contracts';
import type { PalaceDb } from './db.js';
import type { FederatedSearchProvider } from './federated.js';
import { DEFAULT_LEXICON, normalizeQuery, type CompiledLexicon, type NormalizedQuery } from './lexicon.js';

export interface SearchOptions extends SearchInput {
  readonly extFilter?: Readonly<Record<string, string>>;
  readonly lexicon?: CompiledLexicon;
  readonly lazySyncMs?: number;
  readonly visibility?: Visibility;
  readonly activeMountIds?: readonly string[];
  readonly federatedProvider?: FederatedSearchProvider;
}

interface CandidateDoc {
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
  readonly updated_at: string;
  readonly ring: Ring;
  readonly tags_text: string;
  readonly body: string;
}

const STATUS_WEIGHT: Readonly<Record<DocStatus, number>> = { active: 1.0, draft: 0.75, inbox: 0.4, superseded: 0.2, archived: 0.15 };
const RING_WEIGHT: Readonly<Record<Ring, number>> = { 'ring-3': 1.15, 'ring-2': 1.05, 'ring-1': 1.0, 'ring-0': 1.0 };

const L0_TOKEN_BUDGET = 500;
const L1_TOKEN_BUDGET = 2000;

export function estimateTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

function buildFtsMatchExpr(tokens: readonly string[], mode: 'AND' | 'OR'): string {
  const escaped = tokens.map((t) => `"${t.replace(/"/g, '""')}"`).filter((t) => t.length > 2);
  if (escaped.length === 0) return '';
  return mode === 'AND' ? escaped.join(' ') : escaped.join(' OR ');
}

function normalizeBm25Map(raw: Map<string, number>): Map<string, number> {
  let maxVal = 0;
  for (const v of raw.values()) {
    if (v > maxVal) maxVal = v;
  }
  const out = new Map<string, number>();
  if (maxVal <= 0) return out;
  for (const [k, v] of raw.entries()) out.set(k, v / maxVal);
  return out;
}

function appendScopeSql(opts: SearchOptions, where: string[], params: (string | number)[]): boolean {
  if (opts.activeMountIds !== undefined) {
    if (opts.activeMountIds.length === 0) return false;
    where.push(`d.mount_id IN (${opts.activeMountIds.map(() => '?').join(',')})`);
    params.push(...opts.activeMountIds);
  }
  if (opts.rings && opts.rings.length > 0) {
    where.push(`m.ring IN (${opts.rings.map(() => '?').join(',')})`);
    params.push(...opts.rings);
  }
  if (opts.mounts && opts.mounts.length > 0) {
    where.push(`d.mount_id IN (${opts.mounts.map(() => '?').join(',')})`);
    params.push(...opts.mounts);
  }
  if (opts.statuses && opts.statuses.length > 0) {
    where.push(`d.status IN (${opts.statuses.map(() => '?').join(',')})`);
    params.push(...opts.statuses);
  }
  if (opts.visibility === 'personal') {
    where.push("d.visibility != 'employer'");
  } else if (opts.visibility === 'public' || opts.visibility === 'employer') {
    where.push('d.visibility = ?');
    params.push(opts.visibility);
  }
  return true;
}

function hasSqlScopeFilter(opts: SearchOptions): boolean {
  return Boolean(
    opts.activeMountIds !== undefined ||
      (opts.rings && opts.rings.length > 0) ||
      (opts.mounts && opts.mounts.length > 0) ||
      (opts.statuses && opts.statuses.length > 0) ||
      opts.visibility
  );
}

function queryFtsTable(
  db: PalaceDb,
  table: 'docs_fts_u61' | 'docs_fts_tri',
  expr: string,
  bm25Args: string,
  opts: SearchOptions
): Map<string, number> {
  const scores = new Map<string, number>();
  if (!expr) return scores;
  try {
    let sql = `SELECT doc_key, bm25(${table}, ${bm25Args}) AS r FROM ${table} WHERE ${table} MATCH ? ORDER BY r LIMIT 120`;
    let params: (string | number)[] = [expr];
    if (hasSqlScopeFilter(opts)) {
      const where = [`${table} MATCH ?`];
      params = [expr];
      if (!appendScopeSql(opts, where, params)) return scores;
      // CROSS JOIN forces SQLite to drive from the FTS5 MATCH index instead of scanning documents.mount_id.
      sql = `SELECT ${table}.doc_key, bm25(${table}, ${bm25Args}) AS r FROM ${table} CROSS JOIN documents d ON d.rowid = ${table}.rowid CROSS JOIN mounts m ON m.mount_id = d.mount_id WHERE ${where.join(' AND ')} ORDER BY r LIMIT 120`;
    }
    for (const row of db.sqlite.prepare(sql).all(...params) as { doc_key: string; r: number }[]) {
      const mag = Math.max(0.0001, -Number(row.r));
      scores.set(row.doc_key, Math.max(scores.get(row.doc_key) ?? 0, mag));
    }
  } catch {
    // ignore malformed FTS query tokens safely
  }
  return scores;
}

function computeShortCjkScore(doc: CandidateDoc, terms: readonly string[]): number {
  if (terms.length === 0) return 0;
  const titleL = doc.title.toLowerCase();
  const idL = doc.doc_id.toLowerCase();
  const summaryL = doc.summary.toLowerCase();
  const tagsL = `${doc.tags_text} ${doc.rel_path}`.toLowerCase();
  const bodyL = doc.body.toLowerCase();

  let total = 0;
  let matchedTerms = 0;
  for (const t of terms) {
    const tl = t.toLowerCase();
    let best = 0;
    if (titleL.includes(tl) || idL.includes(tl)) best = 1.0;
    else if (tagsL.includes(tl)) best = 0.85;
    else if (summaryL.includes(tl)) best = 0.7;
    else if (bodyL.includes(tl)) best = 0.4;
    if (best > 0) matchedTerms += 1;
    total += best;
  }
  if (matchedTerms === 0) return 0;
  const coverage = matchedTerms / terms.length;
  return (total / terms.length) * (0.5 + 0.5 * coverage);
}

function matchesVisibility(docVis: Visibility, filterVis?: Visibility): boolean {
  if (!filterVis) return true;
  if (filterVis === 'personal') return docVis !== 'employer';
  return docVis === filterVis;
}

function getScopedRingWeight(doc: CandidateDoc, activeMountSet: ReadonlySet<string> | null): number {
  if (activeMountSet && !activeMountSet.has(doc.mount_id)) return 0;
  return RING_WEIGHT[doc.ring];
}

function passesFilters(doc: CandidateDoc, opts: SearchOptions, activeMountSet: ReadonlySet<string> | null): boolean {
  if (activeMountSet && !activeMountSet.has(doc.mount_id)) return false;
  if (!matchesVisibility(doc.visibility, opts.visibility)) return false;
  if (opts.rings && opts.rings.length > 0 && !opts.rings.includes(doc.ring)) return false;
  if (opts.mounts && opts.mounts.length > 0 && !opts.mounts.includes(doc.mount_id)) return false;
  if (opts.statuses && opts.statuses.length > 0 && !opts.statuses.includes(doc.status)) return false;
  if (opts.types && opts.types.length > 0) {
    const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown>>;
    const rawTypes = Object.values(ext).map((b) => String(b['raw_type'] ?? ''));
    const hit = opts.types.includes(doc.type) || rawTypes.some((rt) => opts.types!.includes(rt));
    if (!hit) return false;
  }
  if (opts.extFilter) {
    const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown>>;
    const buckets = Object.values(ext);
    for (const [field, expected] of Object.entries(opts.extFilter)) {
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

function makeSnippet(body: string, summary: string, terms: readonly string[], maxLen = 180): string {
  const clean = body.replace(/\s+/g, ' ').trim() || summary;
  if (!clean) return '';
  const lower = clean.toLowerCase();
  let pos = -1;
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (pos === -1 || idx < pos)) pos = idx;
  }
  if (pos === -1) return clean.length > maxLen ? `${clean.slice(0, maxLen)}...` : clean;
  const start = Math.max(0, pos - 40);
  const end = Math.min(clean.length, start + maxLen);
  return `${start > 0 ? '...' : ''}${clean.slice(start, end)}${end < clean.length ? '...' : ''}`;
}

function loadCandidateDocs(db: PalaceDb, docKeys?: readonly string[]): Map<string, CandidateDoc> {
  const baseSql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.updated_at, m.ring,
           COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid
  `;
  const rows =
    docKeys && docKeys.length > 0
      ? (db.sqlite
          .prepare(`${baseSql} WHERE d.doc_key IN (${docKeys.map(() => '?').join(',')})`)
          .all(...docKeys) as unknown as CandidateDoc[])
      : (db.sqlite.prepare(baseSql).all() as unknown as CandidateDoc[]);
  return new Map(rows.map((r) => [r.doc_key, r]));
}

function loadSubstringCandidateDocs(db: PalaceDb, terms: readonly string[], opts: SearchOptions): Map<string, CandidateDoc> {
  const normalized = [...new Set(terms.map((t) => t.trim().toLowerCase()).filter(Boolean))];
  if (normalized.length === 0) return new Map();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!appendScopeSql(opts, where, params)) return new Map();
  const termConds: string[] = [];
  for (const term of normalized) {
    termConds.push(
      `(instr(lower(d.title), ?) > 0 OR instr(lower(d.doc_id), ?) > 0 OR instr(lower(d.summary), ?) > 0 OR instr(lower(d.rel_path), ?) > 0 OR instr(lower(COALESCE(u.tags_text, '')), ?) > 0 OR instr(lower(COALESCE(u.body, '')), ?) > 0)`
    );
    params.push(term, term, term, term, term, term);
  }
  where.push(`(${termConds.join(' OR ')})`);
  const sql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.updated_at, m.ring,
           COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid
    WHERE ${where.join(' AND ')}
  `;
  const rows = db.sqlite.prepare(sql).all(...params) as unknown as CandidateDoc[];
  return new Map(rows.map((r) => [r.doc_key, r]));
}

function loadRecentDocs(db: PalaceDb, opts: SearchOptions, limit: number): CandidateDoc[] {
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!appendScopeSql(opts, where, params)) return [];
  if (opts.level === 'L0') {
    where.push("lower(d.rel_path) != 'readme.md' AND lower(d.rel_path) NOT LIKE '%/readme.md'");
  }
  const needBody = opts.level === 'L1';
  const hasSecondaryFilter = Boolean((opts.types && opts.types.length > 0) || opts.extFilter);
  const limitSql = hasSecondaryFilter ? '' : ' LIMIT ?';
  if (!hasSecondaryFilter) params.push(limit);

  const sql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.updated_at, m.ring,
           ${needBody ? "COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body" : "'' AS tags_text, '' AS body"}
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    ${needBody ? 'LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid' : ''}
    ${where.length > 0 ? `WHERE ${where.join(' AND ')}` : ''}
    ORDER BY d.updated_at DESC, d.doc_key ASC${limitSql}
  `;
  return db.sqlite.prepare(sql).all(...params) as unknown as CandidateDoc[];
}

function scoreCandidates(
  db: PalaceDb,
  nq: NormalizedQuery,
  limit: number,
  opts: SearchOptions,
  activeMountSet: ReadonlySet<string> | null
): { ranked: { doc: CandidateDoc; score: number }[] } {
  let u61Raw = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(nq.u61Tokens, 'AND'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
  if (u61Raw.size < limit && nq.u61Tokens.length > 1) {
    u61Raw = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(nq.u61Tokens, 'OR'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
  }
  const triRaw = queryFtsTable(db, 'docs_fts_tri', buildFtsMatchExpr(nq.trigramTokens, 'AND'), '0.0, 10.0, 5.0, 1.0', opts);
  const lexU61 = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(nq.lexiconExpansions, 'OR'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
  const triExp = nq.lexiconExpansions.filter((t) => t.length >= 3);
  const lexTri = queryFtsTable(db, 'docs_fts_tri', buildFtsMatchExpr(triExp, 'OR'), '0.0, 10.0, 5.0, 1.0', opts);

  const lexMerged = new Map<string, number>(lexU61);
  for (const [k, v] of lexTri.entries()) lexMerged.set(k, Math.max(lexMerged.get(k) ?? 0, v));

  const u61Norm = normalizeBm25Map(u61Raw);
  const triNorm = normalizeBm25Map(triRaw);
  const lexNorm = normalizeBm25Map(lexMerged);

  const candidateKeys = new Set<string>([...u61Norm.keys(), ...triNorm.keys(), ...lexNorm.keys()]);
  const needScan = nq.needsShortCjkFallback || candidateKeys.size < limit;
  const cjkTerms = nq.shortCjkTerms.length > 0 ? nq.shortCjkTerms : nq.rawTerms;
  const docs = candidateKeys.size > 0 ? loadCandidateDocs(db, [...candidateKeys]) : new Map<string, CandidateDoc>();
  if (needScan) {
    for (const [k, v] of loadSubstringCandidateDocs(db, cjkTerms, opts)) {
      if (!docs.has(k)) docs.set(k, v);
    }
  }

  const scored: { doc: CandidateDoc; score: number }[] = [];
  for (const doc of docs.values()) {
    const sU61 = u61Norm.get(doc.doc_key) ?? 0;
    const sTri = triNorm.get(doc.doc_key) ?? 0;
    const sLex = lexNorm.get(doc.doc_key) ?? 0;
    const sCjk = needScan ? computeShortCjkScore(doc, cjkTerms) : computeShortCjkScore(doc, nq.rawTerms) * 0.25;
    if (sU61 === 0 && sTri === 0 && sLex === 0 && sCjk === 0) continue;
    const base = 0.5 * sU61 + 0.3 * sTri + 0.2 * sCjk + 0.1 * sLex;
    const finalScore = base * STATUS_WEIGHT[doc.status] * getScopedRingWeight(doc, activeMountSet);
    scored.push({ doc, score: Number(finalScore.toFixed(6)) });
  }
  scored.sort((a, b) => b.score - a.score || a.doc.doc_key.localeCompare(b.doc.doc_key));
  return { ranked: scored };
}

function applyTokenBudget(
  level: 'L0' | 'L1',
  items: Record<string, unknown>[],
  lazySyncMs: number
): SearchOutput {
  const budget = level === 'L0' ? L0_TOKEN_BUDGET : L1_TOKEN_BUDGET;
  const kept = [...items];
  const measure = (arr: Record<string, unknown>[]) =>
    estimateTokens(JSON.stringify({ level, token_estimate: 0, lazy_sync_ms: lazySyncMs, results: arr }));

  while (kept.length > 1 && measure(kept) > budget) kept.pop();
  if (kept.length === 1 && measure(kept) > budget) {
    const item = kept[0]!;
    if (Array.isArray(item['tags'])) item['tags'] = (item['tags'] as unknown[]).slice(0, 3);
    if (typeof item['snippet'] === 'string' && measure(kept) > budget) item['snippet'] = item['snippet'].slice(0, 80);
    if (typeof item['summary'] === 'string' && measure(kept) > budget) item['summary'] = item['summary'].slice(0, 60);
    if (measure(kept) > budget) kept.pop();
  }
  const tokenEstimate = Math.min(budget, measure(kept));
  return { level, token_estimate: tokenEstimate, lazy_sync_ms: lazySyncMs, results: kept };
}

/**
 * Execute dual-FTS5 + `<3` CJK weighted + bilingual lexicon search with L0/L1 budget enforcement.
 */
export function executeSearch(db: PalaceDb, opts: SearchOptions): SearchOutput {
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
  const lazySyncMs = opts.lazySyncMs ?? 0;
  const query = (opts.query ?? '').trim();
  const activeMountSet = opts.activeMountIds ? new Set(opts.activeMountIds) : null;

  let ranked: { doc: CandidateDoc; score: number }[] = [];
  let nq: NormalizedQuery | null = null;

  if (activeMountSet && activeMountSet.size === 0) {
    ranked = [];
  } else if (!query) {
    ranked = loadRecentDocs(db, opts, limit).map((doc) => ({
      doc,
      score: STATUS_WEIGHT[doc.status] * getScopedRingWeight(doc, activeMountSet),
    }));
  } else {
    nq = normalizeQuery(query, opts.lexicon ?? DEFAULT_LEXICON);
    ranked = scoreCandidates(db, nq, limit, opts, activeMountSet).ranked;
  }

  const filtered = ranked.filter((item) => passesFilters(item.doc, opts, activeMountSet)).slice(0, limit);
  const terms = nq ? [...nq.rawTerms, ...nq.lexiconExpansions] : [];
  const projected = filtered.map(({ doc, score }) => ({
    doc_key: doc.doc_key,
    ring: doc.ring,
    type: doc.type,
    status: doc.status,
    title: doc.title,
    score,
    ...(opts.level === 'L1'
      ? { rel_path: doc.rel_path, summary: doc.summary, tags: JSON.parse(doc.tags_json), snippet: makeSnippet(doc.body, doc.summary, terms) }
      : {}),
  }));

  return applyTokenBudget(opts.level, projected, lazySyncMs);
}
