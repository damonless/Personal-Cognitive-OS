import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import {
  DEFAULT_LEXICON,
  normalizeQuery,
  splitCompoundIdentifier,
  stemEnglishToken,
} from '../../packages/index-engine/dist/index.js';
import { createMcpRuntimeContext, handlePcosSearch } from '../../packages/mcp-server/dist/index.js';
import {
  DUAL_PATH_SCENARIOS,
  IN_LEXICON_QUERIES,
  OOV_HOLDOUT_QUERIES,
  RECALL_CORPUS_VERSION,
  UNANSWERABLE_QUERIES,
  generateRecallAccuracyPalace,
} from './recall-accuracy-corpus.mjs';

const L1_TOKEN_BUDGET = 2000;
const CJK_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const ASCII_TOKEN_RE = /[a-zA-Z0-9_]+(?:-[a-zA-Z0-9_]+)*/g;
const EMPTY_LEXICON = Object.freeze({
  synonyms: Object.freeze({}),
  patternExpansions: Object.freeze([]),
  canonicalMap: new Map(),
});

export const RECALL_THRESHOLDS = Object.freeze({
  in_lexicon: Object.freeze({ hit_at_1: 0.85, hit_at_5: 1.0, mrr_at_5: 0.9, ndcg_at_5: 0.9, hit_at_budget: 1.0 }),
  oov_holdout: Object.freeze({ hit_at_1: 0.85, hit_at_5: 1.0, mrr_at_5: 0.9, ndcg_at_5: 0.9, hit_at_budget: 1.0 }),
  unanswerable: Object.freeze({ max_false_positive_rate: 0 }),
  dual_path_superseded: Object.freeze({ min_pass_rate: 1.0 }),
});

function addForbiddenToken(set, raw) {
  const lower = String(raw || '').trim().toLowerCase();
  if (!lower) return;
  set.add(lower);
  if (/^[a-z]+$/.test(lower)) set.add(stemEnglishToken(lower));
}

function buildForbiddenLexiconSet(lexicon) {
  const forbidden = new Set();
  for (const [k, list] of Object.entries(lexicon.synonyms ?? {})) {
    addForbiddenToken(forbidden, k);
    for (const v of list ?? []) addForbiddenToken(forbidden, v);
  }
  const canonicalEntries =
    lexicon.canonicalMap instanceof Map
      ? lexicon.canonicalMap.entries()
      : Object.entries(lexicon.canonicalMap ?? {});
  for (const [k, v] of canonicalEntries) {
    addForbiddenToken(forbidden, k);
    addForbiddenToken(forbidden, v);
  }
  for (const pe of lexicon.patternExpansions ?? []) {
    for (const tok of pe.tokens ?? []) addForbiddenToken(forbidden, tok);
  }
  return forbidden;
}

function checkAsciiOverlap(queryId, query, forbidden) {
  ASCII_TOKEN_RE.lastIndex = 0;
  for (const match of query.matchAll(ASCII_TOKEN_RE)) {
    const rawTok = match[0];
    const candidates = new Set([
      rawTok.toLowerCase(),
      stemEnglishToken(rawTok),
      ...splitCompoundIdentifier(rawTok),
    ]);
    for (const part of splitCompoundIdentifier(rawTok)) {
      candidates.add(stemEnglishToken(part));
    }
    for (const cand of candidates) {
      if (cand && forbidden.has(cand)) {
        throw new Error(`OOV anti-cheat violation (${queryId}): ASCII token "${cand}" from "${query}" overlaps lexicon`);
      }
    }
  }
}

function checkCjkOverlap(queryId, query, forbidden) {
  CJK_RUN_RE.lastIndex = 0;
  for (const match of query.matchAll(CJK_RUN_RE)) {
    const run = match[0];
    if (forbidden.has(run)) {
      throw new Error(`OOV anti-cheat violation (${queryId}): CJK run "${run}" from "${query}" overlaps lexicon`);
    }
    for (let len = 1; len <= run.length; len += 1) {
      for (let i = 0; i + len <= run.length; i += 1) {
        const sub = run.slice(i, i + len);
        if (forbidden.has(sub)) {
          throw new Error(`OOV anti-cheat violation (${queryId}): CJK substring "${sub}" from "${query}" overlaps lexicon`);
        }
      }
    }
  }
}

function checkPatternOverlap(queryId, query, lexicon) {
  const trimmed = query.trim();
  const terms = trimmed ? trimmed.split(/\s+/).filter(Boolean) : [];
  for (const pe of lexicon.patternExpansions ?? []) {
    pe.regex.lastIndex = 0;
    const hitFull = pe.regex.test(trimmed);
    const hitTerm = !hitFull && terms.some((term) => {
      pe.regex.lastIndex = 0;
      return pe.regex.test(term);
    });
    if (hitFull || hitTerm) {
      throw new Error(`OOV anti-cheat violation (${queryId}): pattern expansion ${pe.regex} matched "${query}"`);
    }
  }
}

/**
 * Enforce zero overlap between OOV holdout queries and the active lexicon.
 */
export function assertZeroLexiconOverlap(oovQueries, lexicon = DEFAULT_LEXICON) {
  const forbidden = buildForbiddenLexiconSet(lexicon);
  for (const item of oovQueries) {
    const queryId = typeof item === 'string' ? item : (item.id ?? item.query);
    const query = typeof item === 'string' ? item : item.query;
    checkPatternOverlap(queryId, query, lexicon);
    const baseline = new Set(normalizeQuery(query, EMPTY_LEXICON).lexiconExpansions);
    const lexiconDriven = normalizeQuery(query, lexicon).lexiconExpansions.filter((t) => !baseline.has(t));
    if (lexiconDriven.length > 0) {
      throw new Error(
        `OOV anti-cheat violation (${queryId}): normalizeQuery produced lexicon expansions [${lexiconDriven.join(', ')}]`
      );
    }
    checkAsciiOverlap(queryId, query, forbidden);
    checkCjkOverlap(queryId, query, forbidden);
  }
}

function round4(val) {
  return Number(val.toFixed(4));
}

function computeDcgAtK(gains, k) {
  let dcg = 0;
  const limit = Math.min(k, gains.length);
  for (let i = 0; i < limit; i += 1) {
    const rel = gains[i];
    if (rel > 0) dcg += (2 ** rel - 1) / Math.log2(i + 2);
  }
  return dcg;
}

function scoreRankingQuery(results, relevance, tokenEstimate) {
  const topKeys = results.map((r) => String(r.doc_key));
  const goldKeys = Object.entries(relevance).filter(([, rel]) => rel >= 2).map(([k]) => k);
  const allRelevant = new Set(Object.entries(relevance).filter(([, rel]) => rel > 0).map(([k]) => k));
  const allKeysInBudget = new Set(topKeys);
  for (const r of results) {
    const cases = r.peers?.cases;
    if (Array.isArray(cases)) {
      for (const ck of cases) allKeysInBudget.add(String(ck));
    }
  }

  const hit1 = goldKeys.includes(topKeys[0]) ? 1 : 0;
  const hit5 = goldKeys.some((g) => topKeys.slice(0, 5).includes(g)) ? 1 : 0;
  const firstGoldIdx = topKeys.slice(0, 5).findIndex((k) => goldKeys.includes(k));
  const rr5 = firstGoldIdx === -1 ? 0 : 1 / (firstGoldIdx + 1);
  const actualGains = topKeys.slice(0, 5).map((k) => relevance[k] ?? 0);
  const idealGains = Object.values(relevance).sort((a, b) => b - a);
  const idcg5 = computeDcgAtK(idealGains, 5);
  const ndcg5 = idcg5 > 0 ? computeDcgAtK(actualGains, 5) / idcg5 : 0;
  const hitBudget =
    goldKeys.length > 0 && tokenEstimate <= L1_TOKEN_BUDGET && goldKeys.every((g) => allKeysInBudget.has(g)) ? 1 : 0;

  return { hit1, hit5, rr5, ndcg5, hitBudget, topKey: topKeys[0] ?? null };
}

function isBudgetSaturatedAndTrimmed(x) {
  return x.resultCount >= 4 && x.resultCount < 15 && x.tokenEstimate >= 1200 && x.tokenEstimate <= L1_TOKEN_BUDGET;
}

function aggregateRankingBucket(name, items, thresholds) {
  const n = items.length;
  const mean = (fn) => (n === 0 ? 0 : round4(items.reduce((s, x) => s + fn(x), 0) / n));
  const metrics = {
    count: n,
    hit_at_1: mean((x) => x.hit1),
    hit_at_5: mean((x) => x.hit5),
    mrr_at_5: mean((x) => x.rr5),
    ndcg_at_5: mean((x) => x.ndcg5),
    hit_at_budget: mean((x) => x.hitBudget),
    budget_pressure_trimmed: items.filter((x) => x.budgetPressure && isBudgetSaturatedAndTrimmed(x)).length,
    budget_pressure_total: items.filter((x) => x.budgetPressure).length,
    max_token_estimate: Math.max(0, ...items.map((x) => x.tokenEstimate)),
  };
  const pass =
    metrics.hit_at_1 >= thresholds.hit_at_1 &&
    metrics.hit_at_5 >= thresholds.hit_at_5 &&
    metrics.mrr_at_5 >= thresholds.mrr_at_5 &&
    metrics.ndcg_at_5 >= thresholds.ndcg_at_5 &&
    metrics.hit_at_budget >= thresholds.hit_at_budget &&
    metrics.budget_pressure_trimmed === metrics.budget_pressure_total;
  const failures = items
    .filter((x) => x.hit5 === 0 || x.hitBudget === 0 || (x.budgetPressure && !isBudgetSaturatedAndTrimmed(x)))
    .map((x) => ({ id: x.id, query: x.query, topKey: x.topKey, resultCount: x.resultCount, tokenEstimate: x.tokenEstimate }));
  return { name, pass, thresholds, metrics, failures };
}

async function evalRankingBucket(ctx, name, queries, thresholds) {
  const rows = [];
  for (const q of queries) {
    const out = await handlePcosSearch(ctx, { level: 'L1', query: q.query, limit: 20 });
    assert.equal(out.error, undefined, `Search error on ${q.id}: ${JSON.stringify(out.error)}`);
    const scored = scoreRankingQuery(out.results, q.relevance, out.token_estimate);
    rows.push({
      id: q.id,
      query: q.query,
      budgetPressure: Boolean(q.budgetPressure),
      resultCount: out.results.length,
      tokenEstimate: out.token_estimate,
      ...scored,
    });
  }
  return aggregateRankingBucket(name, rows, thresholds);
}

async function evalUnanswerableBucket(ctx, queries, thresholds) {
  const falsePositives = [];
  for (const q of queries) {
    const out = await handlePcosSearch(ctx, { level: 'L1', query: q.query, limit: 10 });
    assert.equal(out.error, undefined, `Search error on ${q.id}: ${JSON.stringify(out.error)}`);
    if (out.results.length > 0) {
      falsePositives.push({
        id: q.id,
        kind: q.kind,
        query: q.query,
        count: out.results.length,
        top_keys: out.results.slice(0, 3).map((r) => String(r.doc_key)),
      });
    }
  }
  const fpr = queries.length === 0 ? 0 : round4(falsePositives.length / queries.length);
  return {
    name: 'unanswerable',
    pass: fpr <= thresholds.max_false_positive_rate,
    thresholds,
    metrics: { count: queries.length, false_positives: falsePositives.length, false_positive_rate: fpr },
    failures: falsePositives,
  };
}

async function checkSingleDualPath(ctx, scenario) {
  const reasons = [];
  const pathA = await handlePcosSearch(ctx, { level: 'L1', query: scenario.query, limit: 10 });
  const aKeys = pathA.results.map((r) => String(r.doc_key));
  if (pathA.token_estimate > L1_TOKEN_BUDGET) reasons.push(`PathA tokens ${pathA.token_estimate} > ${L1_TOKEN_BUDGET}`);
  if (pathA.results.some((r) => r.status === 'superseded')) reasons.push('PathA leaked superseded card');
  if (aKeys[0] !== scenario.v2) reasons.push(`PathA rank1=${aKeys[0] ?? 'none'} expected=${scenario.v2}`);

  if (scenario.foldedCaseKey) {
    const folded = pathA.results[0]?.peers?.cases ?? [];
    if (!Array.isArray(folded) || !folded.includes(scenario.foldedCaseKey)) {
      reasons.push(`PathA missing folded peers.cases entry ${scenario.foldedCaseKey}`);
    }
    if (aKeys.includes(scenario.foldedCaseKey)) {
      reasons.push(`PathA did not fold ${scenario.foldedCaseKey} out of top-level results`);
    }
  }

  const indexEngine = ctx.curator.context.index;
  const pathBAll = await indexEngine.search({ level: 'L1', query: scenario.query, limit: 10 });
  const v2Hit = pathBAll.results.find((r) => r.doc_key === scenario.v2);
  const v1Hit = pathBAll.results.find((r) => r.doc_key === scenario.v1);
  if (!v2Hit || !v1Hit) {
    reasons.push(`PathB missing pair (v2=${Boolean(v2Hit)}, v1=${Boolean(v1Hit)})`);
  } else if (!(Number(v2Hit.score) > Number(v1Hit.score))) {
    reasons.push(`PathB score order invalid (v2=${v2Hit.score} <= v1=${v1Hit.score})`);
  }

  const pathBSup = await indexEngine.search({ level: 'L1', query: scenario.query, statuses: ['superseded'], limit: 10 });
  if (!pathBSup.results.some((r) => r.doc_key === scenario.v1)) {
    reasons.push(`PathB explicit statuses:[superseded] missed ${scenario.v1}`);
  }
  return { id: scenario.id, query: scenario.query, pass: reasons.length === 0, reasons };
}

async function evalDualPathBucket(ctx, scenarios, thresholds) {
  const details = [];
  for (const scenario of scenarios) details.push(await checkSingleDualPath(ctx, scenario));
  const passed = details.filter((d) => d.pass).length;
  const passRate = scenarios.length === 0 ? 0 : round4(passed / scenarios.length);
  return {
    name: 'dual_path_superseded',
    pass: passRate >= thresholds.min_pass_rate,
    thresholds,
    metrics: { count: scenarios.length, passed, pass_rate: passRate },
    failures: details.filter((d) => !d.pass),
  };
}

/**
 * Run the deterministic, zero-LLM bilingual recall accuracy benchmark suite (`EXT-003`).
 */
export async function runRecallAccuracyBenchmark() {
  assertZeroLexiconOverlap(OOV_HOLDOUT_QUERIES, DEFAULT_LEXICON);
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-recall-bench-'));
  const started = performance.now();
  try {
    const info = generateRecallAccuracyPalace(tmpRoot);
    const ctx = createMcpRuntimeContext({
      palaceRoot: info.palaceRoot,
      loadPalaceTools: false,
      curatorOptions: { enableWatcher: false },
    });
    try {
      const syncRes = await ctx.curator.context.index.sync();
      const docCount = ctx.curator.context.index.stats().documents;
      assert.equal(docCount, info.expectedDocs, `Expected ${info.expectedDocs} indexed docs, got ${docCount}`);

      const inLexicon = await evalRankingBucket(ctx, 'in_lexicon', IN_LEXICON_QUERIES, RECALL_THRESHOLDS.in_lexicon);
      const oovHoldout = await evalRankingBucket(ctx, 'oov_holdout', OOV_HOLDOUT_QUERIES, RECALL_THRESHOLDS.oov_holdout);
      const unanswerable = await evalUnanswerableBucket(ctx, UNANSWERABLE_QUERIES, RECALL_THRESHOLDS.unanswerable);
      const dualPath = await evalDualPathBucket(ctx, DUAL_PATH_SCENARIOS, RECALL_THRESHOLDS.dual_path_superseded);
      const buckets = { in_lexicon: inLexicon, oov_holdout: oovHoldout, unanswerable, dual_path_superseded: dualPath };
      const elapsedMs = Number((performance.now() - started).toFixed(1));
      return {
        corpus_version: RECALL_CORPUS_VERSION,
        documents: docCount,
        sync_upserted: syncRes.upserted,
        elapsed_ms: elapsedMs,
        anti_cheat_oov_checked: OOV_HOLDOUT_QUERIES.length,
        pass: Object.values(buckets).every((b) => b.pass),
        buckets,
      };
    } finally {
      ctx.close();
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
