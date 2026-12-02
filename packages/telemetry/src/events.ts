import { randomUUID } from 'node:crypto';
import type { GateDecision, QualifiedId } from '@pcos/contracts';
import type { TelemetryDb } from './db.js';

export interface RecallHitInput {
  readonly doc_key: QualifiedId;
  readonly rank: number;
}

export interface RecordRecallEventInput {
  readonly event_id?: string;
  readonly ts?: string;
  readonly tool_name: string;
  readonly query_text: string;
  readonly token_cost: number;
  readonly latency_ms: number;
  readonly hits?: readonly RecallHitInput[];
}

export interface RecallEventRecord {
  readonly event_id: string;
  readonly ts: string;
  readonly tool_name: string;
  readonly query_text: string;
  readonly token_cost: number;
  readonly latency_ms: number;
}

export interface DocRecallStats {
  readonly doc_key: QualifiedId;
  readonly hit_count: number;
  readonly last_recalled_at: string | null;
}

export interface RecordGateEventInput {
  readonly event_id?: string;
  readonly ts?: string;
  readonly doc_key?: QualifiedId | null;
  readonly action: string;
  readonly verdict: GateDecision;
  readonly gate_name: string;
  readonly reason_code: string;
  readonly detail?: Record<string, unknown>;
}

export interface GateEventRecord {
  readonly event_id: string;
  readonly ts: string;
  readonly doc_key: string | null;
  readonly action: string;
  readonly verdict: GateDecision;
  readonly gate_name: string;
  readonly reason_code: string;
  readonly detail: Record<string, unknown>;
}

/**
 * Record a search/inspect recall event and its hit ranks atomically.
 */
export function recordRecallEvent(db: TelemetryDb, input: RecordRecallEventInput): string {
  const eventId = input.event_id ?? randomUUID();
  const ts = input.ts ?? new Date().toISOString();
  db.inTransaction(() => {
    db.sqlite
      .prepare(
        'INSERT INTO recall_events (event_id, ts, tool_name, query_text, token_cost, latency_ms) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(eventId, ts, input.tool_name, input.query_text, input.token_cost, input.latency_ms);
    const insertHit = db.sqlite.prepare(
      'INSERT INTO recall_hits (event_id, doc_key, rank, ts) VALUES (?, ?, ?, ?)'
    );
    for (const hit of input.hits ?? []) {
      insertHit.run(eventId, hit.doc_key, hit.rank, ts);
    }
  });
  return eventId;
}

export function listRecallEvents(db: TelemetryDb, limit = 50): RecallEventRecord[] {
  const rows = db.sqlite
    .prepare(
      'SELECT event_id, ts, tool_name, query_text, token_cost, latency_ms FROM recall_events ORDER BY ts DESC LIMIT ?'
    )
    .all(limit);
  return rows.map((row) => ({
    event_id: String(row['event_id']),
    ts: String(row['ts']),
    tool_name: String(row['tool_name']),
    query_text: String(row['query_text']),
    token_cost: Number(row['token_cost']),
    latency_ms: Number(row['latency_ms']),
  }));
}

export function getDocRecallStats(db: TelemetryDb, docKey: QualifiedId): DocRecallStats {
  const row = db.sqlite
    .prepare('SELECT COUNT(*) AS hit_count, MAX(ts) AS last_ts FROM recall_hits WHERE doc_key = ?')
    .get(docKey);
  return {
    doc_key: docKey,
    hit_count: Number(row?.['hit_count'] ?? 0),
    last_recalled_at: row?.['last_ts'] ? String(row['last_ts']) : null,
  };
}

/**
 * Record a Gatekeeper middleware verdict into `gate_events`.
 */
export function recordGateEvent(db: TelemetryDb, input: RecordGateEventInput): string {
  const eventId = input.event_id ?? randomUUID();
  const ts = input.ts ?? new Date().toISOString();
  const detailJson = JSON.stringify(input.detail ?? {});
  db.sqlite
    .prepare(
      'INSERT INTO gate_events (event_id, ts, doc_key, action, verdict, gate_name, reason_code, detail_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    )
    .run(
      eventId,
      ts,
      input.doc_key ?? null,
      input.action,
      input.verdict,
      input.gate_name,
      input.reason_code,
      detailJson
    );
  return eventId;
}

export function listGateEvents(
  db: TelemetryDb,
  filter?: { verdict?: GateDecision; doc_key?: QualifiedId; limit?: number }
): GateEventRecord[] {
  const clauses: string[] = [];
  const params: (string | number)[] = [];
  if (filter?.verdict) {
    clauses.push('verdict = ?');
    params.push(filter.verdict);
  }
  if (filter?.doc_key) {
    clauses.push('doc_key = ?');
    params.push(filter.doc_key);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  params.push(filter?.limit ?? 50);
  const rows = db.sqlite
    .prepare(
      `SELECT event_id, ts, doc_key, action, verdict, gate_name, reason_code, detail_json FROM gate_events ${where} ORDER BY ts DESC LIMIT ?`
    )
    .all(...params);
  return rows.map((row) => ({
    event_id: String(row['event_id']),
    ts: String(row['ts']),
    doc_key: row['doc_key'] === null ? null : String(row['doc_key']),
    action: String(row['action']),
    verdict: String(row['verdict']) as GateDecision,
    gate_name: String(row['gate_name']),
    reason_code: String(row['reason_code']),
    detail: JSON.parse(String(row['detail_json'] ?? '{}')) as Record<string, unknown>,
  }));
}
