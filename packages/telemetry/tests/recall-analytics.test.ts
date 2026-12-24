import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  TelemetryDb,
  aggregateRecallBlindspots,
  captureWriteSnapshot,
  getBatchDocRecallStats,
  getDocRecallStats,
  recordGateEvent,
  recordRecallEvent,
  summarizeGateEvents,
} from '@pcos/telemetry';

function createTempDb(t: { after: (fn: () => void) => void }): { dir: string; db: TelemetryDb } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-telemetry-analytics-'));
  const db = TelemetryDb.open(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test('analytics return clean empty structures on empty database', (t) => {
  const { db } = createTempDb(t);
  assert.equal(getBatchDocRecallStats(db).size, 0);
  assert.equal(getBatchDocRecallStats(db, []).size, 0);
  assert.deepEqual(getBatchDocRecallStats(db, ['m1:missing']).get('m1:missing'), {
    doc_key: 'm1:missing',
    hit_count: 0,
    search_hit_count: 0,
    inspect_hit_count: 0,
    last_recalled_at: null,
    first_snapshot_at: null,
  });
  assert.deepEqual(aggregateRecallBlindspots(db), {
    zero_hit_event_count: 0,
    zero_hit_query_count: 0,
    zero_hit_queries: [],
    high_exposure_zero_inspect_docs: [],
    high_exposure_zero_inspect_queries: [],
  });
  assert.deepEqual(summarizeGateEvents(db), {
    total_events: 0,
    pass_count: 0,
    warn_count: 0,
    block_count: 0,
    top_findings: [],
  });
});

test('getBatchDocRecallStats matches getDocRecallStats and handles >250 keys and earliest snapshot', (t) => {
  const { dir, db } = createTempDb(t);
  const filePath = path.join(dir, 'doc.md');
  captureWriteSnapshot(db, { doc_key: 'm1:d1', abs_path: filePath, op_type: 'update', ts: '2026-01-05T00:00:00Z' });
  captureWriteSnapshot(db, { doc_key: 'm1:d1', abs_path: filePath, op_type: 'create', ts: '2026-01-01T00:00:00Z' });
  captureWriteSnapshot(db, { doc_key: 'm1:snap-only', abs_path: filePath, op_type: 'create', ts: '2026-01-02T00:00:00Z' });

  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'alpha',
    token_cost: 100,
    latency_ms: 2,
    ts: '2026-01-10T00:00:00Z',
    hits: [{ doc_key: 'm1:d1', rank: 1 }, { doc_key: 'm1:d2', rank: 2 }],
  });
  recordRecallEvent(db, {
    tool_name: 'pcos_inspect',
    query_text: 'm1:d1',
    token_cost: 200,
    latency_ms: 3,
    ts: '2026-01-12T00:00:00Z',
    hits: [{ doc_key: 'm1:d1', rank: 1 }],
  });
  recordRecallEvent(db, {
    tool_name: 'custom_tool',
    query_text: 'misc',
    token_cost: 10,
    latency_ms: 1,
    ts: '2026-01-13T00:00:00Z',
    hits: [{ doc_key: 'm1:d1', rank: 1 }],
  });

  const small = getBatchDocRecallStats(db, ['m1:d1', 'm1:d1', 'm1:d2', 'm1:miss']);
  assert.equal(small.size, 3);
  const d1 = small.get('m1:d1');
  const legacyD1 = getDocRecallStats(db, 'm1:d1');
  assert.deepEqual(d1, {
    doc_key: 'm1:d1',
    hit_count: legacyD1.hit_count,
    search_hit_count: 1,
    inspect_hit_count: 1,
    last_recalled_at: legacyD1.last_recalled_at,
    first_snapshot_at: '2026-01-01T00:00:00Z',
  });
  assert.equal(d1?.hit_count, 3);
  assert.equal(small.get('m1:d2')?.first_snapshot_at, null);
  assert.deepEqual(small.get('m1:miss'), {
    doc_key: 'm1:miss',
    hit_count: 0,
    search_hit_count: 0,
    inspect_hit_count: 0,
    last_recalled_at: null,
    first_snapshot_at: null,
  });

  const full = getBatchDocRecallStats(db);
  assert.equal(full.size, 3);
  assert.equal(full.get('m1:snap-only')?.hit_count, 0);
  assert.equal(full.get('m1:snap-only')?.first_snapshot_at, '2026-01-02T00:00:00Z');

  // >250 keys path exercises full GROUP BY + Set filtering
  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'outside',
    token_cost: 50,
    latency_ms: 1,
    ts: '2026-01-14T00:00:00Z',
    hits: [{ doc_key: 'm2:outside', rank: 1 }],
  });
  const manyKeys = Array.from({ length: 280 }, (_, i) => (i === 0 ? 'm1:d1' : `bulk:doc-${i}`));
  const large = getBatchDocRecallStats(db, manyKeys);
  assert.equal(large.size, 280);
  assert.equal(large.get('m1:d1')?.hit_count, 3);
  assert.equal(large.get('bulk:doc-279')?.hit_count, 0);
  assert.equal(large.has('m2:outside'), false);
});

test('aggregateRecallBlindspots filters [L0]/empty, normalizes zero-hits, and removes inspected docs and queries', (t) => {
  const { db } = createTempDb(t);
  // Excluded L0 and empty/whitespace queries
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: '[L0]', token_cost: 10, latency_ms: 1, ts: '2026-02-01T00:00:00Z' });
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: '   ', token_cost: 10, latency_ms: 1, ts: '2026-02-01T00:00:00Z' });
  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: '[L0]',
    token_cost: 10,
    latency_ms: 1,
    ts: '2026-02-01T01:00:00Z',
    hits: [{ doc_key: 'm1:l0-doc', rank: 1 }],
  });

  // Zero-hit queries (case & whitespace normalization)
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: '  Missing Key ', token_cost: 5, latency_ms: 1, ts: '2026-02-02T00:00:00Z' });
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: 'missing key', token_cost: 5, latency_ms: 1, ts: '2026-02-03T00:00:00Z' });
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: 'beta gap', token_cost: 5, latency_ms: 1, ts: '2026-02-04T00:00:00Z' });
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: 'alpha gap', token_cost: 5, latency_ms: 1, ts: '2026-02-04T00:00:00Z' });

  // High-exposure uninspected doc & query (3 events, one with 2 hits)
  for (let i = 0; i < 3; i += 1) {
    recordRecallEvent(db, {
      tool_name: 'pcos_search',
      query_text: i === 2 ? 'Uninspected Q' : 'uninspected q',
      token_cost: 20,
      latency_ms: 1,
      ts: `2026-02-0${5 + i}T00:00:00Z`,
      hits: i === 0
        ? [{ doc_key: 'm1:hot-a', rank: 2 }, { doc_key: 'm1:hot-b', rank: 1 }]
        : [{ doc_key: 'm1:hot-a', rank: i === 1 ? 1 : 3 }],
    });
  }
  // Zero-hit event of same query must not inflate hit-bearing query count (2 hits + 1 zero-hit < 3)
  recordRecallEvent(db, { tool_name: 'pcos_search', query_text: 'two-hit-q', token_cost: 5, latency_ms: 1, ts: '2026-02-01T00:00:00Z' });
  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'two-hit-q',
    token_cost: 10,
    latency_ms: 1,
    ts: '2026-02-05T00:00:00Z',
    hits: [{ doc_key: 'm1:two-doc', rank: 1 }],
  });
  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'two-hit-q',
    token_cost: 10,
    latency_ms: 1,
    ts: '2026-02-06T00:00:00Z',
    hits: [{ doc_key: 'm1:two-doc', rank: 1 }],
  });

  // Inspected doc & query should be dropped once inspected
  for (let i = 0; i < 3; i += 1) {
    recordRecallEvent(db, {
      tool_name: 'pcos_search',
      query_text: 'inspected q',
      token_cost: 20,
      latency_ms: 1,
      ts: `2026-02-0${5 + i}T00:00:00Z`,
      hits: [{ doc_key: 'm1:seen', rank: 1 }, { doc_key: 'm1:cold-partner', rank: 2 }],
    });
  }
  recordRecallEvent(db, {
    tool_name: 'pcos_inspect',
    query_text: 'm1:seen',
    token_cost: 30,
    latency_ms: 1,
    ts: '2026-02-09T00:00:00Z',
    hits: [{ doc_key: 'm1:seen', rank: 1 }],
  });

  const summary = aggregateRecallBlindspots(db, { limit: 10, min_exposure: 3 });
  assert.equal(summary.zero_hit_event_count, 5);
  assert.equal(summary.zero_hit_query_count, 4);
  assert.deepEqual(summary.zero_hit_queries, [
    { query_text: 'missing key', search_count: 2, last_searched_at: '2026-02-03T00:00:00Z' },
    { query_text: 'alpha gap', search_count: 1, last_searched_at: '2026-02-04T00:00:00Z' },
    { query_text: 'beta gap', search_count: 1, last_searched_at: '2026-02-04T00:00:00Z' },
    { query_text: 'two-hit-q', search_count: 1, last_searched_at: '2026-02-01T00:00:00Z' },
  ]);
  assert.deepEqual(summary.high_exposure_zero_inspect_docs, [
    { doc_key: 'm1:hot-a', search_hit_count: 3, best_rank: 1, last_searched_at: '2026-02-07T00:00:00Z' },
    { doc_key: 'm1:cold-partner', search_hit_count: 3, best_rank: 2, last_searched_at: '2026-02-07T00:00:00Z' },
  ]);
  assert.deepEqual(summary.high_exposure_zero_inspect_queries, [
    { query_text: 'Uninspected Q', search_count: 3, distinct_hit_docs: 2, last_searched_at: '2026-02-07T00:00:00Z' },
  ]);

  const sinceFiltered = aggregateRecallBlindspots(db, { since_ts: '2026-02-04T00:00:00Z', min_exposure: 3 });
  assert.equal(sinceFiltered.zero_hit_event_count, 2);
  assert.equal(sinceFiltered.high_exposure_zero_inspect_queries.length, 1);

  // Inspecting hot-a removes both hot-a doc and Uninspected Q
  recordRecallEvent(db, {
    tool_name: 'pcos_inspect',
    query_text: 'm1:hot-a',
    token_cost: 30,
    latency_ms: 1,
    ts: '2026-02-10T00:00:00Z',
    hits: [{ doc_key: 'm1:hot-a', rank: 1 }],
  });
  const afterInspect = aggregateRecallBlindspots(db, { min_exposure: 3 });
  assert.deepEqual(afterInspect.high_exposure_zero_inspect_docs.map((d) => d.doc_key), ['m1:cold-partner']);
  assert.deepEqual(afterInspect.high_exposure_zero_inspect_queries, []);
});

test('aggregateRecallBlindspots mount_ids strictly blocks cross-mount query leakage and sibling prefixes', (t) => {
  const { db } = createTempDb(t);
  for (let i = 0; i < 3; i += 1) {
    recordRecallEvent(db, {
      tool_name: 'pcos_search',
      query_text: 'pure pack query',
      token_cost: 10,
      latency_ms: 1,
      ts: `2026-03-0${i + 1}T00:00:00Z`,
      hits: [{ doc_key: 'pack:doc-a', rank: 1 }],
    });
    recordRecallEvent(db, {
      tool_name: 'pcos_search',
      query_text: 'cross mount secret',
      token_cost: 10,
      latency_ms: 1,
      ts: `2026-03-0${i + 1}T00:00:00Z`,
      hits: i === 2
        ? [{ doc_key: 'pack:doc-b', rank: 1 }, { doc_key: 'pack2:secret', rank: 2 }]
        : [{ doc_key: 'pack:doc-b', rank: 1 }],
    });
    recordRecallEvent(db, {
      tool_name: 'pcos_search',
      query_text: 'sibling only',
      token_cost: 10,
      latency_ms: 1,
      ts: `2026-03-0${i + 1}T00:00:00Z`,
      hits: [{ doc_key: 'pack2:doc-x', rank: 1 }],
    });
  }

  const scoped = aggregateRecallBlindspots(db, { mount_ids: ['pack'], min_exposure: 3 });
  assert.deepEqual(scoped.high_exposure_zero_inspect_docs.map((d) => d.doc_key), ['pack:doc-a', 'pack:doc-b']);
  assert.deepEqual(scoped.high_exposure_zero_inspect_queries.map((q) => q.query_text), ['pure pack query']);

  const emptyScope = aggregateRecallBlindspots(db, { mount_ids: [], min_exposure: 1 });
  assert.deepEqual(emptyScope.high_exposure_zero_inspect_docs, []);
  assert.deepEqual(emptyScope.high_exposure_zero_inspect_queries, []);

  // mount_ids suppresses unattributed zero_hit_queries text while preserving counts
  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'secret-unmatched-query',
    token_cost: 5,
    latency_ms: 1,
    ts: '2026-03-05T00:00:00Z',
    hits: [],
  });
  const scopedWithZeroHit = aggregateRecallBlindspots(db, { mount_ids: ['pack'], min_exposure: 3 });
  assert.equal(scopedWithZeroHit.zero_hit_event_count, 1);
  assert.equal(scopedWithZeroHit.zero_hit_query_count, 1);
  assert.deepEqual(scopedWithZeroHit.zero_hit_queries, []);

  // since_ts scopes pcos_inspect so an older inspection outside window does not mask post-since_ts blindspots
  recordRecallEvent(db, {
    tool_name: 'pcos_inspect',
    query_text: 'pack:doc-a',
    token_cost: 20,
    latency_ms: 1,
    ts: '2026-01-01T00:00:00Z',
    hits: [{ doc_key: 'pack:doc-a', rank: 1 }],
  });
  const windowed = aggregateRecallBlindspots(db, { mount_ids: ['pack'], since_ts: '2026-03-01T00:00:00Z', min_exposure: 3 });
  assert.ok(windowed.high_exposure_zero_inspect_docs.some((d) => d.doc_key === 'pack:doc-a'));

  // Non-create first snapshot extracts earlier pre-edit updated timestamp from prev_content
  const legacyPath = path.join(os.tmpdir(), `pcos-legacy-snap-${Date.now()}.md`);
  fs.writeFileSync(legacyPath, '---\nid: git-legacy\nupdated: 2024-02-15\n---\n# Legacy\n', 'utf8');
  try {
    captureWriteSnapshot(db, { doc_key: 'pack:git-legacy', abs_path: legacyPath, op_type: 'update', ts: '2026-03-10T00:00:00Z' });
    const legacyStats = getBatchDocRecallStats(db, ['pack:git-legacy']);
    assert.equal(legacyStats.get('pack:git-legacy')?.first_snapshot_at, '2024-02-15');
  } finally {
    fs.rmSync(legacyPath, { force: true });
  }
});

test('summarizeGateEvents aggregates global and mount-scoped verdicts and top findings', (t) => {
  const { db } = createTempDb(t);
  recordGateEvent(db, { doc_key: null, action: 'system', verdict: 'pass', gate_name: 'g-sys', reason_code: 'OK', ts: '2026-04-01T00:00:00Z' });
  recordGateEvent(db, { doc_key: 'pack:d1', action: 'propose', verdict: 'pass', gate_name: 'schema', reason_code: 'OK', ts: '2026-04-02T00:00:00Z' });
  recordGateEvent(db, { doc_key: 'pack:d1', action: 'propose', verdict: 'block', gate_name: 'gate-a', reason_code: 'R1', ts: '2026-04-03T00:00:00Z' });
  recordGateEvent(db, { doc_key: 'pack:d2', action: 'propose', verdict: 'block', gate_name: 'gate-a', reason_code: 'R1', ts: '2026-04-04T00:00:00Z' });
  recordGateEvent(db, { doc_key: 'pack:d2', action: 'propose', verdict: 'warn', gate_name: 'gate-b', reason_code: 'W1', ts: '2026-04-05T00:00:00Z' });
  recordGateEvent(db, { doc_key: 'pack2:d3', action: 'propose', verdict: 'block', gate_name: 'gate-c', reason_code: 'R2', ts: '2026-04-06T00:00:00Z' });

  const global = summarizeGateEvents(db, { limit: 2 });
  assert.equal(global.total_events, 6);
  assert.equal(global.pass_count, 2);
  assert.equal(global.warn_count, 1);
  assert.equal(global.block_count, 3);
  assert.deepEqual(global.top_findings, [
    { gate_name: 'gate-a', verdict: 'block', reason_code: 'R1', count: 2, last_seen_at: '2026-04-04T00:00:00Z' },
    { gate_name: 'gate-c', verdict: 'block', reason_code: 'R2', count: 1, last_seen_at: '2026-04-06T00:00:00Z' },
  ]);

  const scoped = summarizeGateEvents(db, { mount_ids: ['pack'] });
  assert.equal(scoped.total_events, 4);
  assert.equal(scoped.pass_count, 1);
  assert.equal(scoped.warn_count, 1);
  assert.equal(scoped.block_count, 2);
  assert.equal(scoped.top_findings.length, 2);

  const sinceScoped = summarizeGateEvents(db, { mount_ids: ['pack'], since_ts: '2026-04-04T00:00:00Z' });
  assert.equal(sinceScoped.total_events, 2);
  assert.equal(sinceScoped.pass_count, 0);
  assert.equal(sinceScoped.warn_count, 1);
  assert.equal(sinceScoped.block_count, 1);

  assert.equal(summarizeGateEvents(db, { mount_ids: [] }).total_events, 0);
});
