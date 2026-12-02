import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PcosError } from '@pcos/contracts';

const TELEMETRY_DDL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = FULL;
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS recall_events (
  event_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  tool_name TEXT NOT NULL,
  query_text TEXT NOT NULL,
  token_cost INTEGER NOT NULL,
  latency_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS recall_hits (
  event_id TEXT NOT NULL REFERENCES recall_events(event_id) ON DELETE CASCADE,
  doc_key TEXT NOT NULL,
  rank INTEGER NOT NULL,
  ts TEXT NOT NULL,
  PRIMARY KEY (event_id, doc_key)
);

CREATE TABLE IF NOT EXISTS gate_events (
  event_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  doc_key TEXT,
  action TEXT NOT NULL,
  verdict TEXT NOT NULL CHECK(verdict IN ('pass','warn','block')),
  gate_name TEXT NOT NULL,
  reason_code TEXT NOT NULL,
  detail_json TEXT NOT NULL DEFAULT '{}'
);

CREATE TABLE IF NOT EXISTS write_snapshots (
  snapshot_id TEXT PRIMARY KEY,
  ts TEXT NOT NULL,
  doc_key TEXT NOT NULL,
  abs_path TEXT NOT NULL,
  prev_sha256 TEXT,
  prev_content BLOB,
  op_type TEXT NOT NULL CHECK(op_type IN ('create','update','supersede','move','retire','pref'))
);

CREATE TABLE IF NOT EXISTS pref_history (
  undo_id TEXT PRIMARY KEY,
  prev_undo_id TEXT,
  ts TEXT NOT NULL,
  pref_key TEXT NOT NULL,
  target_path TEXT NOT NULL,
  prev_sha256 TEXT,
  snapshot_id TEXT NOT NULL REFERENCES write_snapshots(snapshot_id),
  reverted INTEGER NOT NULL DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_recall_hits_doc_ts ON recall_hits(doc_key, ts);
CREATE INDEX IF NOT EXISTS idx_pref_history_ts ON pref_history(ts DESC);
`;

export function resolveTelemetryDbPath(palaceRoot: string): string {
  return path.join(path.resolve(palaceRoot), '.pcos', 'telemetry.db');
}

/**
 * Isolated `.pcos/telemetry.db` handle (physically separated from `.pcos/palace.db`).
 */
export class TelemetryDb {
  readonly dbPath: string;
  readonly sqlite: DatabaseSync;
  private closed = false;

  private constructor(dbPath: string, sqlite: DatabaseSync) {
    this.dbPath = dbPath;
    this.sqlite = sqlite;
  }

  static open(palaceRoot: string, customDbPath?: string): TelemetryDb {
    const dbPath = customDbPath ? path.resolve(customDbPath) : resolveTelemetryDbPath(palaceRoot);
    if (path.basename(dbPath).toLowerCase() === 'palace.db') {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        'Physical DB isolation violation: telemetry must never open palace.db'
      );
    }
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const sqlite = new DatabaseSync(dbPath, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    sqlite.exec(TELEMETRY_DDL);
    return new TelemetryDb(dbPath, sqlite);
  }

  inTransaction<T>(fn: () => T): T {
    this.sqlite.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.sqlite.exec('COMMIT');
      return result;
    } catch (err) {
      try {
        this.sqlite.exec('ROLLBACK');
      } catch {
        // ignore rollback error when original error is thrown
      }
      throw err;
    }
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    this.sqlite.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}
