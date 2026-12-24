import type { QualifiedId } from '@pcos/contracts';
import type { TelemetryDb } from './db.js';

const IN_PARAM_THRESHOLD = 200;
const PREV_UPDATED_RE = /^---\r?\n(?:[\s\S]*?\r?\n)?updated:\s*['"]?(\d{4}-\d{2}-\d{2}(?:[T ][^\r\n'"]+)?)['"]?/m;

export interface BatchDocRecallStats {
  readonly doc_key: QualifiedId; readonly hit_count: number; readonly search_hit_count: number;
  readonly inspect_hit_count: number; readonly last_recalled_at: string | null; readonly first_snapshot_at: string | null;
}
export interface RecallBlindspotOptions { readonly limit?: number; readonly min_exposure?: number; readonly since_ts?: string; readonly mount_ids?: readonly string[]; }
export interface ZeroHitQueryStat { readonly query_text: string; readonly search_count: number; readonly last_searched_at: string; }
export interface HighExposureDocStat { readonly doc_key: QualifiedId; readonly search_hit_count: number; readonly best_rank: number; readonly last_searched_at: string; }
export interface HighExposureQueryStat { readonly query_text: string; readonly search_count: number; readonly distinct_hit_docs: number; readonly last_searched_at: string; }
export interface RecallBlindspotSummary {
  readonly zero_hit_event_count: number; readonly zero_hit_query_count: number; readonly zero_hit_queries: readonly ZeroHitQueryStat[];
  readonly high_exposure_zero_inspect_docs: readonly HighExposureDocStat[]; readonly high_exposure_zero_inspect_queries: readonly HighExposureQueryStat[];
}
export interface GateEventSummaryOptions { readonly limit?: number; readonly since_ts?: string; readonly mount_ids?: readonly string[]; }
export interface GateFindingAggregate { readonly gate_name: string; readonly verdict: 'warn' | 'block'; readonly reason_code: string; readonly count: number; readonly last_seen_at: string; }
export interface GateEventSummary { readonly total_events: number; readonly pass_count: number; readonly warn_count: number; readonly block_count: number; readonly top_findings: readonly GateFindingAggregate[]; }
interface ZeroHitAcc { query_text: string; count: number; last_ts: string; }
interface HitDocAcc { count: number; best_rank: number; last_ts: string; }
interface HitQueryAcc { query_text: string; event_ids: Set<string>; doc_keys: Set<QualifiedId>; last_ts: string; }
interface SearchSignals { zero_event_count: number; zero_hits: Map<string, ZeroHitAcc>; hit_docs: Map<string, HitDocAcc>; hit_queries: Map<string, HitQueryAcc>; }
const cmpStr = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const clampLimit = (limit?: number): number => Math.max(0, Math.floor(limit ?? 10));
const makePlaceholders = (n: number): string => Array.from({ length: n }, () => '?').join(', ');
const emptyStats = (docKey: QualifiedId): BatchDocRecallStats => ({ doc_key: docKey, hit_count: 0, search_hit_count: 0, inspect_hit_count: 0, last_recalled_at: null, first_snapshot_at: null });

function matchesMount(docKey: string | null, mountSet: ReadonlySet<string> | null): boolean {
  if (mountSet === null) return true;
  if (docKey === null) return false;
  const sep = docKey.indexOf(':');
  return sep > 0 && mountSet.has(docKey.slice(0, sep));
}

function runAll(db: TelemetryDb, sql: string, params: readonly string[]) {
  return params.length > 0 ? db.sqlite.prepare(sql).all(...params) : db.sqlite.prepare(sql).all();
}

function earliestSnapshotOrigin(ts: string, opType: unknown, prevContent: unknown): string {
  if (opType === 'create' || !(prevContent instanceof Uint8Array)) return ts;
  const m = Buffer.from(prevContent.subarray(0, 1024)).toString('utf8').match(PREV_UPDATED_RE);
  const prevMs = m?.[1] ? Date.parse(m[1].trim()) : NaN;
  const snapMs = Date.parse(ts);
  return Number.isFinite(prevMs) && (!Number.isFinite(snapMs) || prevMs < snapMs) ? m![1]!.trim() : ts;
}

/** Batch-aggregate recall hit counts and earliest snapshot timestamp without N+1 queries. */
export function getBatchDocRecallStats(
  db: TelemetryDb,
  docKeys?: readonly QualifiedId[]
): Map<QualifiedId, BatchDocRecallStats> {
  const result = new Map<QualifiedId, BatchDocRecallStats>();
  if (docKeys !== undefined && docKeys.length === 0) return result;
  const targetSet = docKeys !== undefined ? new Set(docKeys) : null;
  if (targetSet !== null) {
    for (const key of targetSet) result.set(key, emptyStats(key));
  }
  const uniqueKeys = targetSet !== null ? [...targetSet] : null;
  const inParams = uniqueKeys !== null && uniqueKeys.length <= IN_PARAM_THRESHOLD ? uniqueKeys : [];
  const inClause = (col: string): string => (inParams.length > 0 ? `WHERE ${col} IN (${makePlaceholders(inParams.length)})` : '');
  const hitSql = `SELECT h.doc_key, COUNT(*) AS hit_count,
    SUM(CASE WHEN e.tool_name = 'pcos_search' THEN 1 ELSE 0 END) AS search_hit_count,
    SUM(CASE WHEN e.tool_name = 'pcos_inspect' THEN 1 ELSE 0 END) AS inspect_hit_count, MAX(h.ts) AS last_ts
    FROM recall_hits h LEFT JOIN recall_events e ON e.event_id = h.event_id ${inClause('h.doc_key')} GROUP BY h.doc_key`;
  for (const row of runAll(db, hitSql, inParams)) {
    const docKey = String(row['doc_key']);
    if (targetSet !== null && !targetSet.has(docKey)) continue;
    result.set(docKey, {
      doc_key: docKey,
      hit_count: Number(row['hit_count'] ?? 0),
      search_hit_count: Number(row['search_hit_count'] ?? 0),
      inspect_hit_count: Number(row['inspect_hit_count'] ?? 0),
      last_recalled_at: row['last_ts'] ? String(row['last_ts']) : null,
      first_snapshot_at: null,
    });
  }
  const snapSql = `SELECT doc_key, ts, op_type, prev_content FROM write_snapshots ${inClause('doc_key')} ORDER BY ts ASC, rowid ASC`;
  const seenSnap = new Set<string>();
  for (const row of runAll(db, snapSql, inParams)) {
    const docKey = String(row['doc_key']);
    if (seenSnap.has(docKey) || (targetSet !== null && !targetSet.has(docKey))) continue;
    seenSnap.add(docKey);
    const prev = result.get(docKey) ?? emptyStats(docKey);
    result.set(docKey, { ...prev, first_snapshot_at: row['ts'] ? earliestSnapshotOrigin(String(row['ts']), row['op_type'], row['prev_content']) : null });
  }
  return result;
}

function loadInspectedDocKeys(db: TelemetryDb, sinceTs?: string): Set<QualifiedId> {
  const sql = `SELECT DISTINCT h.doc_key FROM recall_hits h INNER JOIN recall_events e ON e.event_id = h.event_id WHERE e.tool_name = 'pcos_inspect' ${sinceTs !== undefined ? 'AND e.ts >= ?' : ''}`;
  return new Set(runAll(db, sql, sinceTs !== undefined ? [sinceTs] : []).map((row) => String(row['doc_key'])));
}

function collectSearchSignals(db: TelemetryDb, sinceTs?: string): SearchSignals {
  const sql = `SELECT e.event_id, e.ts, e.query_text, h.doc_key, h.rank
    FROM recall_events e LEFT JOIN recall_hits h ON h.event_id = e.event_id
    WHERE e.tool_name = 'pcos_search' AND TRIM(e.query_text) <> '' AND TRIM(e.query_text) <> '[L0]'
    ${sinceTs !== undefined ? 'AND e.ts >= ?' : ''} ORDER BY e.ts ASC, e.event_id ASC`;
  const signals: SearchSignals = { zero_event_count: 0, zero_hits: new Map(), hit_docs: new Map(), hit_queries: new Map() };
  for (const row of runAll(db, sql, sinceTs !== undefined ? [sinceTs] : [])) {
    const trimmed = String(row['query_text']).trim();
    if (trimmed.length === 0 || trimmed === '[L0]') continue;
    const norm = trimmed.toLowerCase();
    const ts = String(row['ts']);
    const rawDoc = row['doc_key'];
    if (rawDoc === null || rawDoc === undefined) {
      signals.zero_event_count += 1;
      const cur = signals.zero_hits.get(norm) ?? { query_text: trimmed, count: 0, last_ts: ts };
      cur.count += 1;
      if (ts >= cur.last_ts) { cur.last_ts = ts; cur.query_text = trimmed; }
      signals.zero_hits.set(norm, cur);
      continue;
    }
    const docKey = String(rawDoc);
    const rank = Number(row['rank']);
    const docAcc = signals.hit_docs.get(docKey) ?? { count: 0, best_rank: rank, last_ts: ts };
    docAcc.count += 1;
    docAcc.best_rank = Math.min(docAcc.best_rank, rank);
    if (ts >= docAcc.last_ts) docAcc.last_ts = ts;
    signals.hit_docs.set(docKey, docAcc);
    const qAcc = signals.hit_queries.get(norm) ?? { query_text: trimmed, event_ids: new Set(), doc_keys: new Set(), last_ts: ts };
    qAcc.event_ids.add(String(row['event_id']));
    qAcc.doc_keys.add(docKey);
    if (ts >= qAcc.last_ts) { qAcc.last_ts = ts; qAcc.query_text = trimmed; }
    signals.hit_queries.set(norm, qAcc);
  }
  return signals;
}

/** Aggregate zero-hit searches and high-exposure, zero-inspect docs and queries. */
export function aggregateRecallBlindspots(
  db: TelemetryDb,
  options?: RecallBlindspotOptions
): RecallBlindspotSummary {
  const limit = clampLimit(options?.limit);
  const minExposure = options?.min_exposure ?? 3;
  const mountSet = options?.mount_ids !== undefined ? new Set(options.mount_ids) : null;
  const signals = collectSearchSignals(db, options?.since_ts);
  const inspected = loadInspectedDocKeys(db, options?.since_ts);
  const zeroHitQueries: ZeroHitQueryStat[] = mountSet !== null ? [] : [...signals.zero_hits.values()]
    .map((z) => ({ query_text: z.query_text, search_count: z.count, last_searched_at: z.last_ts }))
    .sort((a, b) => b.search_count - a.search_count || cmpStr(b.last_searched_at, a.last_searched_at) || cmpStr(a.query_text, b.query_text))
    .slice(0, limit);
  const zeroInspectDocs: HighExposureDocStat[] = [...signals.hit_docs.entries()]
    .filter(([docKey, d]) => d.count >= minExposure && !inspected.has(docKey) && matchesMount(docKey, mountSet))
    .map(([docKey, d]) => ({ doc_key: docKey, search_hit_count: d.count, best_rank: d.best_rank, last_searched_at: d.last_ts }))
    .sort((a, b) => b.search_hit_count - a.search_hit_count || a.best_rank - b.best_rank || cmpStr(a.doc_key, b.doc_key))
    .slice(0, limit);
  const zeroInspectQueries: HighExposureQueryStat[] = [...signals.hit_queries.values()]
    .filter((q) => q.doc_keys.size > 0 && q.event_ids.size >= minExposure && [...q.doc_keys].every((k) => !inspected.has(k) && matchesMount(k, mountSet)))
    .map((q) => ({ query_text: q.query_text, search_count: q.event_ids.size, distinct_hit_docs: q.doc_keys.size, last_searched_at: q.last_ts }))
    .sort((a, b) => b.search_count - a.search_count || cmpStr(b.last_searched_at, a.last_searched_at) || cmpStr(a.query_text, b.query_text))
    .slice(0, limit);
  return {
    zero_hit_event_count: signals.zero_event_count,
    zero_hit_query_count: signals.zero_hits.size,
    zero_hit_queries: zeroHitQueries,
    high_exposure_zero_inspect_docs: zeroInspectDocs,
    high_exposure_zero_inspect_queries: zeroInspectQueries,
  };
}

/** Summarize `gate_events` verdict counts and top warn/block findings with optional mount scoping. */
export function summarizeGateEvents(db: TelemetryDb, options?: GateEventSummaryOptions): GateEventSummary {
  const limit = clampLimit(options?.limit);
  const sinceTs = options?.since_ts;
  const mountSet = options?.mount_ids !== undefined ? new Set(options.mount_ids) : null;
  const sql = `SELECT ts, doc_key, verdict, gate_name, reason_code FROM gate_events ${sinceTs !== undefined ? 'WHERE ts >= ?' : ''}`;
  let total = 0, pass = 0, warn = 0, block = 0;
  const findings = new Map<string, { gate_name: string; verdict: 'warn' | 'block'; reason_code: string; count: number; last_seen_at: string }>();
  for (const row of runAll(db, sql, sinceTs !== undefined ? [sinceTs] : [])) {
    const docKey = row['doc_key'] === null || row['doc_key'] === undefined ? null : String(row['doc_key']);
    if (!matchesMount(docKey, mountSet)) continue;
    total += 1;
    const verdict = String(row['verdict']);
    if (verdict === 'pass') { pass += 1; continue; }
    if (verdict === 'warn') warn += 1;
    else if (verdict === 'block') block += 1;
    else continue;
    const gateName = String(row['gate_name']);
    const reasonCode = String(row['reason_code']);
    const ts = String(row['ts']);
    const key = JSON.stringify([gateName, verdict, reasonCode]);
    const cur = findings.get(key) ?? { gate_name: gateName, verdict, reason_code: reasonCode, count: 0, last_seen_at: ts };
    cur.count += 1;
    if (ts >= cur.last_seen_at) cur.last_seen_at = ts;
    findings.set(key, cur);
  }
  const topFindings = [...findings.values()]
    .sort((a, b) => b.count - a.count || cmpStr(b.last_seen_at, a.last_seen_at) || cmpStr(a.gate_name, b.gate_name) || cmpStr(a.verdict, b.verdict) || cmpStr(a.reason_code, b.reason_code))
    .slice(0, limit);
  return { total_events: total, pass_count: pass, warn_count: warn, block_count: block, top_findings: topFindings };
}
