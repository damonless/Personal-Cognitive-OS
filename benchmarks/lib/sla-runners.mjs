import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';
import { runUndoPrefCommand } from '../../packages/cli/dist/index.js';
import { CuratorEngine } from '../../packages/curator/dist/index.js';
import { composeHookInjection, loadL0PalaceOverview, probePalaceLazy } from '../../packages/host-sync/dist/index.js';
import { IndexEngine } from '../../packages/index-engine/dist/index.js';
import { generateSyntheticGitRepo, generateSyntheticPalace } from './corpus-generator.mjs';
import { runRecallAccuracyBenchmark } from './recall-accuracy.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GIT_CONTEXT_SCRIPT = path.join(REPO_ROOT, 'scripts', 'git-context.mjs');

export function percentile(values, p) {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(3));
}

function summarizeSamples(samples) {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: samples.length,
    p50: percentile(sorted, 50),
    p95: percentile(sorted, 95),
    max: Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
  };
}

async function measureColdRebuild(palaceInfo, docCount) {
  const dbPath = path.join(palaceInfo.palaceRoot, '.pcos', 'palace.db');
  for (const suffix of ['', '-wal', '-shm']) {
    const p = `${dbPath}${suffix}`;
    if (fs.existsSync(p)) fs.rmSync(p, { force: true });
  }
  const engine = IndexEngine.open(palaceInfo.palaceRoot, { enableWatcher: false });
  try {
    const t0 = performance.now();
    const res = await engine.sync();
    const elapsedMs = Number((performance.now() - t0).toFixed(3));
    const stats = engine.stats();
    const hydratedRow = engine.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents WHERE hydrated = 1').get();
    assert.equal(stats.documents, palaceInfo.expectedDocs);
    if (docCount >= 10000) assert.ok(stats.edges >= 30000, `Expected >=30000 edges, got ${stats.edges}`);
    assert.ok(Number(hydratedRow.c) >= palaceInfo.expectedHydratedMin);
    return {
      id: 'SLA-1',
      name: 'Cold full rebuild (.pcos/palace.db)',
      threshold: '< 15,000 ms',
      measured_ms: elapsedMs,
      documents: stats.documents,
      edges: stats.edges,
      hydrated: Number(hydratedRow.c),
      upserted: res.upserted,
      pass: elapsedMs < 15000,
    };
  } finally {
    engine.close();
  }
}

async function measureLazyUnchanged(palaceRoot, warmup, iterations) {
  const watchedSamples = [];
  const watched = IndexEngine.open(palaceRoot, { enableWatcher: true });
  try {
    await watched.sync();
    for (let i = 0; i < warmup + iterations; i += 1) {
      const r = await watched.sync();
      assert.equal(r.state, 'CLEAN');
      if (i >= warmup) watchedSamples.push(r.lazy_sync_ms);
    }
  } finally {
    watched.close();
  }

  const coldSamples = [];
  const cold = IndexEngine.open(palaceRoot, { enableWatcher: false });
  try {
    await cold.sync();
    for (let i = 0; i < warmup + iterations; i += 1) {
      const r = await cold.sync();
      assert.equal(r.state, 'CLEAN');
      if (i >= warmup) coldSamples.push(r.lazy_sync_ms);
    }
  } finally {
    cold.close();
  }

  const hookSamples = [];
  for (let i = 0; i < warmup + iterations; i += 1) {
    const probe = await probePalaceLazy(palaceRoot);
    assert.equal(probe.indexState, 'clean');
    if (i >= warmup) hookSamples.push(Number(probe.elapsedMs.toFixed(3)));
  }

  const wStat = summarizeSamples(watchedSamples);
  const cStat = summarizeSamples(coldSamples);
  const hStat = summarizeSamples(hookSamples);
  return {
    id: 'SLA-2',
    name: 'Zero-daemon lazy unchanged check',
    threshold: '< 5 ms (P95)',
    watched: wStat,
    cold: cStat,
    hook_pre_invocation: hStat,
    p95_ms: Math.max(wStat.p95, cStat.p95, hStat.p95),
    pass: wStat.p95 < 5 && cStat.p95 < 5 && hStat.p95 < 5,
  };
}

async function measureIncrementalUpsert(palaceInfo, warmup, iterations) {
  const targetAbs = path.join(palaceInfo.palaceRoot, palaceInfo.targetEditRelPath);
  const samples = [];
  const engine = IndexEngine.open(palaceInfo.palaceRoot, { enableWatcher: true });
  try {
    await engine.sync();
    for (let i = 0; i < warmup + iterations; i += 1) {
      const body = [
        '# Incremental Benchmark Update',
        '',
        `Deterministic incremental edit iteration ${i} token_inc_${i}.`,
        '',
      ].join('\n');
      fs.writeFileSync(targetAbs, body, 'utf8');
      let res = null;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        await new Promise((r) => setTimeout(r, 30));
        const t0 = performance.now();
        const syncRes = await engine.sync();
        const elapsed = Number((performance.now() - t0).toFixed(3));
        if (syncRes.upserted === 1) {
          res = { syncRes, elapsed };
          break;
        }
      }
      assert.ok(res, `Expected watched incremental sync to upsert 1 file at iteration ${i}`);
      if (i >= warmup) samples.push(res.elapsed);
    }
  } finally {
    engine.close();
  }
  const stats = summarizeSamples(samples);
  return {
    id: 'SLA-3',
    name: 'Single-file incremental upsert (P95)',
    threshold: '<= 50 ms (P95)',
    ...stats,
    pass: stats.p95 <= 50,
  };
}

async function measureSearchAndTokens(palaceRoot, warmup, iterations) {
  const queries = [
    { label: 'short_cjk', input: { level: 'L1', query: '电芯', limit: 5 } },
    { label: 'short_cjk', input: { level: 'L1', query: '风扇', limit: 5 } },
    { label: 'long_cjk', input: { level: 'L1', query: '辅源激活', limit: 5 } },
    { label: 'long_cjk', input: { level: 'L1', query: '母线电容', limit: 5 } },
    { label: 'code_symbol', input: { level: 'L1', query: 'busSoftFaultFlag', limit: 5 } },
    { label: 'code_symbol', input: { level: 'L1', query: 'ERR-70', limit: 5 } },
    { label: 'bilingual_lex', input: { level: 'L1', query: 'timeout 防漂移', limit: 5 } },
    { label: 'bilingual_lex', input: { level: 'L1', query: 'cache 缓存', limit: 5 } },
    { label: 'filtered', input: { level: 'L1', query: '辅源激活', statuses: ['active'], limit: 5 } },
  ];
  const allSamples = [];
  const byClass = new Map();
  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  try {
    await engine.sync();
    for (let i = 0; i < warmup + iterations; i += 1) {
      const q = queries[i % queries.length];
      const t0 = performance.now();
      const out = await engine.search(q.input);
      const elapsed = Number((performance.now() - t0).toFixed(3));
      assert.ok(out.results.length > 0, `Expected >0 hits for query "${q.input.query}"`);
      if (i >= warmup) {
        allSamples.push(elapsed);
        const list = byClass.get(q.label) ?? [];
        list.push(elapsed);
        byClass.set(q.label, list);
      }
    }

    const l0 = await engine.search({ level: 'L0', limit: 20 });
    const l1 = await engine.search({ level: 'L1', query: 'busSoftFaultFlag', limit: 10 });
    const l0Overview = loadL0PalaceOverview(palaceRoot);
    const probe = await probePalaceLazy(palaceRoot);
    const hookInj = composeHookInjection({
      l0Overview,
      probe,
      signals: {
        shouldInject: false,
        signalKind: null,
        matchedText: null,
        reason: 'none',
        stepCount: 0,
        cooldownRemaining: 0,
      },
    });
    const totalSearchTokens = l0.token_estimate + l1.token_estimate;
    const searchStats = summarizeSamples(allSamples);
    const perClass = {};
    for (const [k, v] of byClass.entries()) perClass[k] = summarizeSamples(v).p95;

    return {
      search: {
        id: 'SLA-4',
        name: 'Dual FTS5 + <3 CJK + bilingual search (P95)',
        threshold: '<= 100 ms (P95)',
        ...searchStats,
        per_class_p95_ms: perClass,
        pass: searchStats.p95 <= 100,
      },
      tokens: {
        id: 'SLA-5',
        name: 'Zero-context-tax L0 + L1 budget',
        threshold: '<= 2,500 tokens',
        l0_tokens: l0.token_estimate,
        l1_tokens: l1.token_estimate,
        total_tokens: totalSearchTokens,
        hook_tokens: hookInj.totalTokens,
        pass: l0.token_estimate <= 500 && l1.token_estimate <= 2000 && totalSearchTokens <= 2500 && hookInj.totalTokens <= 2500,
      },
    };
  } finally {
    engine.close();
  }
}

function measureGitContextBrief(gitRepoDir, warmup, iterations) {
  execFileSync('node', [GIT_CONTEXT_SCRIPT, '--lint-history', '--cwd', gitRepoDir], { encoding: 'utf8' });
  const samples = [];
  let maxChars = 0;
  for (let i = 0; i < warmup + iterations; i += 1) {
    const t0 = performance.now();
    const out = execFileSync('node', [GIT_CONTEXT_SCRIPT, '--brief', '--cwd', gitRepoDir], { encoding: 'utf8' });
    const elapsed = Number((performance.now() - t0).toFixed(3));
    if (out.length > maxChars) maxChars = out.length;
    if (i >= warmup) samples.push(elapsed);
  }
  const stats = summarizeSamples(samples);
  return {
    id: 'SLA-6',
    name: 'git-context.mjs --brief (305 commits, 12 tags)',
    threshold: '<= 1,000 ms & <= 8,000 chars',
    ...stats,
    max_chars: maxChars,
    pass: stats.p95 <= 1000 && maxChars <= 8000,
  };
}

async function measureUndoPref(palaceInfo, warmup, iterations) {
  const samples = [];
  const curator = CuratorEngine.open(palaceInfo.palaceRoot, {
    enableWatcher: false,
    hostTargets: [{ host_id: 'antigravity', target_path: palaceInfo.hostGeminiPath }],
  });
  try {
    for (let i = 0; i < warmup + iterations; i += 1) {
      const writeRes = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: `bench-pref-${i}`,
          type: 'preference',
          title: `Bench Pref ${i}`,
          summary: `Temporary preference ${i} for undo-pref SLA verification.`,
          tags: ['preference', 'bench'],
        },
        body: `Temporary preference rule ${i}.\n`,
      });
      assert.equal(writeRes.status, 'applied');
      assert.ok(writeRes.undo_id);

      const t0 = performance.now();
      const undoRes = await curator.undoPreference(writeRes.undo_id);
      const elapsed = Number((performance.now() - t0).toFixed(3));
      assert.equal(undoRes.undo_id, writeRes.undo_id);
      if (i >= warmup) samples.push(elapsed);
    }

    const cliWrite = await curator.propose({
      op: 'create',
      source_channel: 'explicit_preference',
      frontmatter: {
        id: 'bench-pref-cli-check',
        type: 'preference',
        title: 'Bench Pref CLI Check',
        summary: 'Verify pcos undo-pref CLI execution path.',
        tags: ['preference', 'bench'],
      },
      body: 'Verify pcos undo-pref CLI execution path.\n',
    });
    assert.ok(cliWrite.undo_id);
  } finally {
    curator.close();
  }

  const cliT0 = performance.now();
  const cliRes = await runUndoPrefCommand({ positionals: [], flags: { palace: palaceInfo.palaceRoot } }, palaceInfo.palaceRoot);
  const cliMs = Number((performance.now() - cliT0).toFixed(3));
  assert.equal(cliRes.ok, true);

  const stats = summarizeSamples(samples);
  return {
    id: 'SLA-7',
    name: 'Preference undo + host sync (pcos undo-pref)',
    threshold: '<= 1,000 ms (P95)',
    ...stats,
    cli_e2e_ms: cliMs,
    pass: stats.p95 <= 1000 && cliMs <= 1000,
  };
}

export async function runAllSlaBenchmarks(opts = {}) {
  const docCount = opts.docs ?? 10000;
  const seed = opts.seed ?? 20261202;
  const warmup = opts.warmup ?? 3;
  const iterations = opts.iterations ?? 50;

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-bench-'));
  try {
    const tGen = performance.now();
    const palaceInfo = generateSyntheticPalace(tmpRoot, { docCount, seed });
    const gitRepoDir = path.join(tmpRoot, 'synthetic-git-repo');
    const gitInfo = generateSyntheticGitRepo(gitRepoDir, { commits: 305, tags: 12 });
    const genMs = Number((performance.now() - tGen).toFixed(1));

    const sla1 = await measureColdRebuild(palaceInfo, docCount);
    const sla2 = await measureLazyUnchanged(palaceInfo.palaceRoot, warmup, iterations);
    const sla3 = await measureIncrementalUpsert(palaceInfo, warmup, iterations);
    const { search: sla4, tokens: sla5 } = await measureSearchAndTokens(palaceInfo.palaceRoot, warmup, iterations);
    const sla6 = measureGitContextBrief(gitRepoDir, warmup, Math.min(iterations, 25));
    const sla7 = await measureUndoPref(palaceInfo, warmup, iterations);
    const accuracy = await runRecallAccuracyBenchmark();

    const results = [sla1, sla2, sla3, sla4, sla5, sla6, sla7];
    return {
      ok: results.every((r) => r.pass) && accuracy.pass,
      config: { docCount, seed, warmup, iterations, gitCommits: gitInfo.commits, gitTags: gitInfo.tags, generation_ms: genMs },
      results,
      accuracy,
    };
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
}
