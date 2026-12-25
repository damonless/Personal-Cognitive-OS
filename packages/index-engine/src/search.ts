import type { SearchInput, SearchOutput, Visibility } from '@pcos/contracts';
import type { PalaceDb } from './db.js';
import type { FederatedSearchProvider } from './federated.js';
import { DEFAULT_LEXICON, normalizeQuery, type CompiledLexicon, type NormalizedQuery } from './lexicon.js';
import {
  computeCjkRunCharCoverage,
  expandCjkBigramTokens,
  expandQueryCjkTokens,
  extractCjkAndTokens,
} from './cjk-tokenizer.js';
import {
  extractScoringSegments,
  pruneHighConfidenceTail,
  resolveSubstringScanTerms,
  type ScoredRankItem,
  type ScoringSegment,
} from './search-cutoff.js';
import {
  STATUS_WEIGHT,
  appendScopeSql,
  buildCoverageUnits,
  foldGlobalRing3Cases,
  getEffectiveExtFilter,
  getScopedEffectiveWeight,
  loadL0GuaranteedEntries,
  matchesAsciiSegment,
  passesCoverageAndFloor,
  passesFilters,
  type CandidateDoc,
} from './search-scoring.js';
import { recommendToolsForQuery, type ToolRecommendationSource } from './tool-recommender.js';

export interface SearchOptions extends SearchInput {
  readonly extFilter?: Readonly<Record<string, string>>;
  readonly lexicon?: CompiledLexicon;
  readonly lazySyncMs?: number;
  readonly visibility?: Visibility;
  readonly activeMountIds?: readonly string[];
  readonly preferredRepoId?: string;
  readonly federatedProvider?: FederatedSearchProvider;
  readonly toolSources?: readonly ToolRecommendationSource[];
}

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
    const where = [`${table} MATCH ?`];
    const params: (string | number)[] = [expr];
    if (!appendScopeSql(opts, where, params)) return scores;
    const hasSecondaryFilter = Boolean(
      (opts.types && opts.types.length > 0) || opts.repo_id || getEffectiveExtFilter(opts)
    );
    const ftsLimit = hasSecondaryFilter ? 400 : 120;
    const sql = `SELECT ${table}.doc_key, bm25(${table}, ${bm25Args}) AS r FROM ${table} CROSS JOIN documents d ON d.rowid = ${table}.rowid CROSS JOIN mounts m ON m.mount_id = d.mount_id WHERE ${where.join(' AND ')} ORDER BY r LIMIT ${ftsLimit}`;
    for (const row of db.sqlite.prepare(sql).all(...params) as { doc_key: string; r: number }[]) {
      const mag = Math.max(0.0001, -Number(row.r));
      scores.set(row.doc_key, Math.max(scores.get(row.doc_key) ?? 0, mag));
    }
  } catch {
    // ignore malformed FTS query tokens safely
  }
  return scores;
}

function computeUnitScore(doc: CandidateDoc, segments: readonly ScoringSegment[]): number {
  if (segments.length === 0) return 0;
  const titleIdL = `${doc.title}\n${doc.doc_id}`.toLowerCase();
  const summaryL = doc.summary.toLowerCase();
  const tagsL = `${doc.tags_text} ${doc.rel_path}`.toLowerCase();
  const bodyL = doc.body.toLowerCase();
  const allL = `${titleIdL}\n${tagsL}\n${summaryL}\n${bodyL}`;

  let total = 0;
  let matchedUnits = 0;
  for (const seg of segments) {
    if (seg.kind === 'ascii') {
      let best = 0;
      if (matchesAsciiSegment(titleIdL, seg.value)) best = 1.0;
      else if (matchesAsciiSegment(tagsL, seg.value)) best = 0.85;
      else if (matchesAsciiSegment(summaryL, seg.value)) best = 0.7;
      else if (matchesAsciiSegment(bodyL, seg.value)) best = 0.4;
      if (best > 0) matchedUnits += 1;
      total += best;
    } else {
      const covAll = computeCjkRunCharCoverage(allL, seg.value);
      const best = Math.max(
        1.0 * computeCjkRunCharCoverage(titleIdL, seg.value),
        0.85 * computeCjkRunCharCoverage(tagsL, seg.value),
        0.7 * computeCjkRunCharCoverage(summaryL, seg.value),
        0.4 * computeCjkRunCharCoverage(bodyL, seg.value),
        0.4 * covAll
      );
      matchedUnits += covAll;
      total += best;
    }
  }
  if (matchedUnits === 0) return 0;
  const coverage = matchedUnits / segments.length;
  return (total / segments.length) * (0.5 + 0.5 * coverage);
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

function stripBodyAug(rows: CandidateDoc[]): CandidateDoc[] {
  return rows.map((r) => {
    const nul = r.body.indexOf('\0');
    return nul === -1 ? r : { ...r, body: r.body.slice(0, nul) };
  });
}

function loadCandidateDocs(db: PalaceDb, docKeys: readonly string[]): Map<string, CandidateDoc> {
  if (docKeys.length === 0) return new Map();
  const sql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.code_anchors_json,
           d.updated_at, m.ring, d.effective_ring,
           COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid
    WHERE d.doc_key IN (${docKeys.map(() => '?').join(',')})
  `;
  const rows = stripBodyAug(db.sqlite.prepare(sql).all(...docKeys) as unknown as CandidateDoc[]);
  return new Map(rows.map((r) => [r.doc_key, r]));
}

function loadRecentDocs(db: PalaceDb, opts: SearchOptions, limit: number): CandidateDoc[] {
  if (opts.level === 'L0') return loadL0GuaranteedEntries(db, opts, limit);
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!appendScopeSql(opts, where, params)) return [];
  const bypassSqlLimit = Boolean(
    (opts.types && opts.types.length > 0) || getEffectiveExtFilter(opts) || opts.repo_id || opts.level === 'L1'
  );
  const limitSql = bypassSqlLimit ? '' : ' LIMIT ?';
  if (!bypassSqlLimit) params.push(limit);
  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const sql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.code_anchors_json,
           d.updated_at, m.ring, d.effective_ring, COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid
    ${whereSql}
    ORDER BY d.updated_at DESC, d.doc_key ASC${limitSql}
  `;
  return stripBodyAug(db.sqlite.prepare(sql).all(...params) as unknown as CandidateDoc[]);
}

function loadSubstringCandidates(db: PalaceDb, terms: readonly string[], opts: SearchOptions): Map<string, CandidateDoc> {
  const normalized = [...new Set(terms.map((t) => t.trim().toLowerCase()).filter(Boolean))];
  if (normalized.length === 0) return new Map();
  const where: string[] = [];
  const params: (string | number)[] = [];
  if (!appendScopeSql(opts, where, params)) return new Map();
  const conds: string[] = [];
  for (const term of normalized) {
    conds.push('(instr(lower(d.title), ?) > 0 OR instr(lower(d.doc_id), ?) > 0 OR instr(lower(d.summary), ?) > 0 OR instr(lower(COALESCE(u.tags_text, \'\')), ?) > 0 OR instr(lower(COALESCE(u.body, \'\')), ?) > 0)');
    params.push(term, term, term, term, term);
  }
  where.push(`(${conds.join(' OR ')})`);
  const sql = `
    SELECT d.rowid, d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.zone, d.type, d.title,
           d.status, d.visibility, d.summary, d.tags_json, d.ext_json, d.code_anchors_json,
           d.updated_at, m.ring, d.effective_ring, COALESCE(u.tags_text, '') AS tags_text, COALESCE(u.body, '') AS body
    FROM documents d
    JOIN mounts m ON m.mount_id = d.mount_id
    LEFT JOIN docs_fts_u61 u ON u.rowid = d.rowid
    WHERE ${where.join(' AND ')}
  `;
  const rows = stripBodyAug(db.sqlite.prepare(sql).all(...params) as unknown as CandidateDoc[]);
  return new Map(rows.map((r) => [r.doc_key, r]));
}

const CJK_CHAR_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;

function filterCandidateMaps(
  docs: Map<string, CandidateDoc>,
  opts: SearchOptions,
  activeMountSet: ReadonlySet<string> | null,
  maps: readonly Map<string, number>[]
): void {
  for (const [key, doc] of docs.entries()) {
    if (!passesFilters(doc, opts, activeMountSet)) {
      docs.delete(key);
    }
  }
  for (const m of maps) {
    for (const key of m.keys()) {
      if (!docs.has(key)) m.delete(key);
    }
  }
}

function queryAllFtsMaps(db: PalaceDb, nq: NormalizedQuery, query: string, limit: number, opts: SearchOptions) {
  const andTokens = [
    ...new Set([...nq.u61Tokens.filter((t) => !CJK_CHAR_RE.test(t)), ...extractCjkAndTokens(query)]),
  ];
  const orTokens = [...new Set([...nq.u61Tokens, ...expandQueryCjkTokens(query)])];
  const u61Raw = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(andTokens, 'AND'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
  if (u61Raw.size < limit && orTokens.length > 1) {
    const orRaw = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(orTokens, 'OR'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
    for (const [k, v] of orRaw.entries()) u61Raw.set(k, Math.max(u61Raw.get(k) ?? 0, v * 0.75));
  }
  const triRaw = queryFtsTable(db, 'docs_fts_tri', buildFtsMatchExpr(nq.trigramTokens, 'AND'), '0.0, 10.0, 5.0, 1.0', opts);
  const lexU61 = queryFtsTable(db, 'docs_fts_u61', buildFtsMatchExpr(nq.lexiconExpansions, 'OR'), '0.0, 10.0, 5.0, 6.0, 1.0', opts);
  const lexTri = queryFtsTable(db, 'docs_fts_tri', buildFtsMatchExpr(nq.lexiconExpansions.filter((t) => t.length >= 3), 'OR'), '0.0, 10.0, 5.0, 1.0', opts);
  const lexMerged = new Map<string, number>(lexU61);
  for (const [k, v] of lexTri.entries()) lexMerged.set(k, Math.max(lexMerged.get(k) ?? 0, v));
  return { u61Raw, triRaw, lexMerged };
}

function scoreCandidates(
  db: PalaceDb,
  nq: NormalizedQuery,
  query: string,
  limit: number,
  opts: SearchOptions,
  activeMountSet: ReadonlySet<string> | null
): ScoredRankItem<CandidateDoc>[] {
  const { u61Raw, triRaw, lexMerged } = queryAllFtsMaps(db, nq, query, limit, opts);
  const coverageUnits = buildCoverageUnits(query);
  const segments = extractScoringSegments(query);
  const candidateKeys = new Set<string>([...u61Raw.keys(), ...triRaw.keys(), ...lexMerged.keys()]);
  const docs = loadCandidateDocs(db, [...candidateKeys]);
  filterCandidateMaps(docs, opts, activeMountSet, [u61Raw, triRaw, lexMerged]);
  const scanTerms = resolveSubstringScanTerms(nq, coverageUnits, docs.size, limit);
  if (scanTerms) {
    for (const [k, v] of loadSubstringCandidates(db, scanTerms, opts)) {
      if (!docs.has(k) && passesFilters(v, opts, activeMountSet)) docs.set(k, v);
    }
  }

  const u61Norm = normalizeBm25Map(u61Raw);
  const triNorm = normalizeBm25Map(triRaw);
  const lexNorm = normalizeBm25Map(lexMerged);
  const lexicon = opts.lexicon ?? DEFAULT_LEXICON;

  const scored: ScoredRankItem<CandidateDoc>[] = [];
  for (const doc of docs.values()) {
    const sU61 = u61Norm.get(doc.doc_key) ?? 0;
    const sTri = triNorm.get(doc.doc_key) ?? 0;
    const sLex = lexNorm.get(doc.doc_key) ?? 0;
    const sUnit = computeUnitScore(doc, segments);
    if (sU61 === 0 && sTri === 0 && sLex === 0 && sUnit === 0) continue;
    const base = Math.max(0.45 * sU61 + 0.25 * sTri + 0.25 * sUnit + 0.1 * sLex, 0.35 * sLex);
    if (!passesCoverageAndFloor(doc, base, segments, lexicon, coverageUnits.length)) continue;
    const finalScore = Number((base * STATUS_WEIGHT[doc.status] * getScopedEffectiveWeight(doc, opts, activeMountSet)).toFixed(6));
    scored.push({ doc, score: finalScore, base, lexScore: sLex });
  }
  scored.sort((a, b) => b.score - a.score || a.doc.doc_key.localeCompare(b.doc.doc_key));
  return scored;
}

function applyTokenBudget(
  level: 'L0' | 'L1',
  items: Record<string, unknown>[],
  lazySyncMs: number,
  recommendedTools?: SearchOutput['recommended_tools']
): SearchOutput {
  const budget = level === 'L0' ? L0_TOKEN_BUDGET : L1_TOKEN_BUDGET;
  const kept = [...items];
  const toolField = recommendedTools && recommendedTools.length > 0 ? { recommended_tools: recommendedTools } : {};
  const measure = (arr: Record<string, unknown>[]) =>
    estimateTokens(JSON.stringify({ level, token_estimate: 0, lazy_sync_ms: lazySyncMs, results: arr, ...toolField }));

  while (kept.length > 1 && measure(kept) > budget) kept.pop();
  if (kept.length === 1 && measure(kept) > budget) {
    const item = kept[0]!;
    if (Array.isArray(item['tags'])) item['tags'] = (item['tags'] as unknown[]).slice(0, 3);
    if (typeof item['snippet'] === 'string' && measure(kept) > budget) item['snippet'] = item['snippet'].slice(0, 80);
    if (typeof item['summary'] === 'string' && measure(kept) > budget) item['summary'] = item['summary'].slice(0, 60);
    if (measure(kept) > budget) kept.pop();
  }
  return { level, token_estimate: Math.min(budget, measure(kept)), lazy_sync_ms: lazySyncMs, results: kept, ...toolField };
}

/**
 * Execute dual-FTS5 + CJK bigram + ASCII<->CJK boundary search with orthogonal effective_ring,
 * coverage/floor gates (DEF-014), repo_id Ring 3 isolation (D3), and tool recommendations.
 */
export function executeSearch(db: PalaceDb, opts: SearchOptions): SearchOutput {
  const limit = Math.max(1, Math.min(opts.limit ?? 10, 50));
  const lazySyncMs = opts.lazySyncMs ?? 0;
  const query = (opts.query ?? '').trim();
  const activeMountSet = opts.activeMountIds ? new Set(opts.activeMountIds) : null;

  let ranked: ScoredRankItem<CandidateDoc>[] = [];
  let nq: NormalizedQuery | null = null;
  if (activeMountSet && activeMountSet.size === 0) {
    ranked = [];
  } else if (!query) {
    ranked = loadRecentDocs(db, opts, limit).map((doc) => ({
      doc,
      score: Number((STATUS_WEIGHT[doc.status] * getScopedEffectiveWeight(doc, opts, activeMountSet)).toFixed(6)),
      base: 1,
      lexScore: 0,
    }));
  } else {
    nq = normalizeQuery(query, opts.lexicon ?? DEFAULT_LEXICON);
    ranked = scoreCandidates(db, nq, query, limit, opts, activeMountSet);
  }

  const passed = ranked.filter((item) => passesFilters(item.doc, opts, activeMountSet));
  const pruned = query ? pruneHighConfidenceTail(passed) : passed;
  const { candidates: folded, casesByPrinciple } = foldGlobalRing3Cases(db, pruned, opts, limit);
  const filtered = folded.slice(0, limit);
  const terms = nq ? [...nq.rawTerms, ...nq.lexiconExpansions, ...expandCjkBigramTokens(query)] : [];
  const projected = filtered.map(({ doc, score }) => {
    const cases = casesByPrinciple.get(doc.doc_key);
    return {
      doc_key: doc.doc_key,
      ring: doc.effective_ring,
      type: doc.type,
      status: doc.status,
      title: doc.title,
      score,
      ...(opts.level === 'L1'
        ? { rel_path: doc.rel_path, summary: doc.summary, tags: JSON.parse(doc.tags_json), snippet: makeSnippet(doc.body, doc.summary, terms) }
        : {}),
      ...(cases && cases.length > 0 ? { peers: { cases } } : {}),
    };
  });

  const hitHints = filtered.slice(0, 5).map(({ doc }) => `${doc.title} ${doc.doc_id} ${doc.tags_text}`);
  const recommended =
    opts.level === 'L1' && query && opts.toolSources && opts.toolSources.length > 0
      ? recommendToolsForQuery(query, opts.toolSources, hitHints)
      : undefined;

  return applyTokenBudget(opts.level, projected, lazySyncMs, recommended);
}
