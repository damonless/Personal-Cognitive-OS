import { splitQueryCjkSubruns, type QuerySegment } from './cjk-tokenizer.js';
import { splitCompoundIdentifier, type NormalizedQuery } from './lexicon.js';

export type ScoringSegment = QuerySegment & {
  readonly compoundParts?: readonly string[];
  readonly strictExact?: boolean;
};

export interface ScoredRankItem<T> {
  readonly doc: T;
  readonly score: number;
  readonly base: number;
  readonly lexScore: number;
}

/**
 * Minimum status/ring-independent Top-1 `base` relevance required before pruning weak tail cards.
 */
export const TAIL_CUTOFF_MIN_TOP_BASE = 0.7;

/**
 * Minimum `candidate.base / top1.base` retained after a high-confidence Top-1 hit.
 */
export const TAIL_CUTOFF_BASE_RATIO = 0.45;

/**
 * High-confidence bilingual lexicon hit floor (`0.35 * sLex` with `sLex >= 0.85`) preserved even when Top-1 hits 1.05.
 */
export const TAIL_CUTOFF_STRONG_LEX_MIN_SCORE = 0.85;
export const TAIL_CUTOFF_STRONG_LEX_MIN_BASE = Number((0.35 * TAIL_CUTOFF_STRONG_LEX_MIN_SCORE).toFixed(4));

const SCORING_SEGMENT_RE =
  /([a-zA-Z0-9]+(?:[_-][a-zA-Z0-9]+)*)|([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)/g;
const HYPHENATED_DIGIT_RE = /^(?=.*\d)[a-z0-9]+(?:-[a-z0-9]+)+$/i;

/**
 * Extract case-aware ASCII/CJK scoring segments preserving `snake_case` and `camelCase`
 * compound identifiers so single-subword false positives (`DEF-039`) cannot bypass coverage.
 */
export function extractScoringSegments(query: string): ScoringSegment[] {
  const out: ScoringSegment[] = [];
  const seen = new Set<string>();
  for (const match of query.matchAll(SCORING_SEGMENT_RE)) {
    const rawAscii = match[1];
    const cjk = match[2];
    if (rawAscii) {
      const value = rawAscii.toLowerCase();
      if (value.length < 2 && !/\d/.test(value)) continue;
      const key = `a:${value}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const parts = HYPHENATED_DIGIT_RE.test(rawAscii) ? [] : splitCompoundIdentifier(rawAscii);
      if (parts.length >= 2) {
        out.push({ kind: 'ascii', value, compoundParts: parts });
      } else if (parts.length === 1 && parts[0] !== value) {
        out.push({ kind: 'ascii', value, strictExact: true });
      } else {
        out.push({ kind: 'ascii', value });
      }
    } else if (cjk) {
      for (const sub of splitQueryCjkSubruns(cjk)) {
        const key = `c:${sub}`;
        if (seen.has(key)) continue;
        seen.add(key);
        out.push({ kind: 'cjk', value: sub });
      }
    }
  }
  return out;
}

/**
 * Return true when any segment requires strict coverage verification (hyphenated-digit IDs or multi-part compounds).
 */
export function hasStrictCoverageToken(unitsOrSegments: readonly (string | ScoringSegment)[]): boolean {
  return unitsOrSegments.some((u) => {
    if (typeof u === 'string') return HYPHENATED_DIGIT_RE.test(u);
    if (u.kind !== 'ascii') return false;
    if (HYPHENATED_DIGIT_RE.test(u.value)) return true;
    return (u.compoundParts?.length ?? 0) >= 2 || u.strictExact === true;
  });
}

/**
 * Decide whether the full-table `instr(...)` fallback scan is still required after FTS5 retrieval.
 * 2-char CJK terms are indexed as exact bigrams in `docs_fts_u61` and 3+ char ASCII/CJK terms are covered
 * by `docs_fts_tri`, so skip full-table scans on regular 2-char CJK hits and long unanswerable queries.
 */
export function resolveSubstringScanTerms(
  nq: NormalizedQuery,
  coverageUnits: readonly string[],
  ftsCandidateCount: number,
  limit: number
): readonly string[] | null {
  if (nq.raw.length === 0) return null;
  const fallbackTerms = coverageUnits.length > 0 ? coverageUnits : nq.rawTerms;
  if (fallbackTerms.length === 0) return null;

  const singleCharCjk = nq.shortCjkTerms.filter((t) => t.length === 1);
  if (singleCharCjk.length > 0) return fallbackTerms;
  if (nq.raw.length < 3 && nq.shortCjkTerms.length === 0) return fallbackTerms;
  if (ftsCandidateCount === 0 && (nq.shortCjkTerms.length > 0 || nq.trigramTokens.length === 0)) {
    return fallbackTerms;
  }
  return null;
}

/**
 * Prune low-relevance tail cards on high-confidence queries using status/ring-independent `base` scores.
 * Preserves superseded/archived version pairs, Ring-3 case cards, and strong cross-lingual lexicon matches.
 */
export function pruneHighConfidenceTail<T>(ranked: readonly ScoredRankItem<T>[]): ScoredRankItem<T>[] {
  if (ranked.length <= 1) return [...ranked];
  const topBase = ranked[0]!.base;
  if (topBase < TAIL_CUTOFF_MIN_TOP_BASE) return [...ranked];
  const minBase = topBase * TAIL_CUTOFF_BASE_RATIO;
  return ranked.filter(
    (item, idx) =>
      idx === 0 ||
      item.base >= minBase ||
      (item.lexScore >= TAIL_CUTOFF_STRONG_LEX_MIN_SCORE && item.base >= TAIL_CUTOFF_STRONG_LEX_MIN_BASE)
  );
}
