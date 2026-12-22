import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { PcosError } from '@pcos/contracts';

const PALACE_DDL = `
PRAGMA journal_mode = WAL;
PRAGMA synchronous = NORMAL;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
PRAGMA cache_size = -64000;
PRAGMA mmap_size = 268435456;

CREATE TABLE IF NOT EXISTS meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mounts (
  mount_id TEXT PRIMARY KEY,
  ring TEXT NOT NULL CHECK(ring IN ('ring-0','ring-1','ring-2','ring-3')),
  mode TEXT NOT NULL CHECK(mode IN ('ro','gated-rw')),
  visibility TEXT NOT NULL CHECK(visibility IN ('personal','employer','public')),
  root_path TEXT NOT NULL,
  last_scan_ms INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS mount_dirs (
  mount_id TEXT NOT NULL REFERENCES mounts(mount_id) ON DELETE CASCADE,
  rel_dir TEXT NOT NULL,
  mtime_ms INTEGER NOT NULL,
  PRIMARY KEY (mount_id, rel_dir)
);

CREATE TABLE IF NOT EXISTS documents (
  doc_key TEXT PRIMARY KEY,
  mount_id TEXT NOT NULL REFERENCES mounts(mount_id) ON DELETE CASCADE,
  doc_id TEXT NOT NULL,
  rel_path TEXT NOT NULL,
  zone TEXT NOT NULL,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('inbox','draft','active','superseded','archived')),
  visibility TEXT NOT NULL CHECK(visibility IN ('personal','employer','public')),
  editable TEXT NOT NULL CHECK(editable IN ('human-owned','agent-managed','generated')),
  policy_level TEXT NOT NULL CHECK(policy_level IN ('hard-invariant','default-preference')),
  summary TEXT NOT NULL,
  tags_json TEXT NOT NULL DEFAULT '[]',
  asset_refs_json TEXT NOT NULL DEFAULT '[]',
  ext_json TEXT NOT NULL DEFAULT '{}',
  has_code_anchors INTEGER NOT NULL DEFAULT 0,
  code_anchors_json TEXT NOT NULL DEFAULT '[]',
  mtime_ms INTEGER NOT NULL,
  size_bytes INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  hydrated INTEGER NOT NULL DEFAULT 0,
  effective_ring TEXT NOT NULL DEFAULT 'ring-2' CHECK(effective_ring IN ('ring-0','ring-1','ring-2','ring-3')),
  UNIQUE(mount_id, rel_path)
);

CREATE TABLE IF NOT EXISTS sections (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_key TEXT NOT NULL REFERENCES documents(doc_key) ON DELETE CASCADE,
  heading TEXT NOT NULL,
  level INTEGER NOT NULL,
  line_start INTEGER NOT NULL,
  line_end INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS edges (
  src_doc_key TEXT NOT NULL REFERENCES documents(doc_key) ON DELETE CASCADE,
  edge_type TEXT NOT NULL CHECK(edge_type IN ('links','caused_by','supersedes')),
  target_ref TEXT NOT NULL,
  target_key TEXT NOT NULL DEFAULT '',
  resolved_doc_key TEXT,
  PRIMARY KEY (src_doc_key, edge_type, target_ref)
);

CREATE TABLE IF NOT EXISTS doc_aliases (
  alias_key TEXT NOT NULL,
  doc_key TEXT NOT NULL REFERENCES documents(doc_key) ON DELETE CASCADE,
  PRIMARY KEY (alias_key, doc_key)
) WITHOUT ROWID;

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts_u61 USING fts5(
  doc_key UNINDEXED,
  title,
  summary,
  tags_text,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE VIRTUAL TABLE IF NOT EXISTS docs_fts_tri USING fts5(
  doc_key UNINDEXED,
  title,
  summary,
  body,
  tokenize = 'trigram'
);

CREATE INDEX IF NOT EXISTS idx_docs_zone_status ON documents(zone, status);
CREATE INDEX IF NOT EXISTS idx_docs_mount_mtime ON documents(mount_id, mtime_ms);
CREATE INDEX IF NOT EXISTS idx_docs_updated_at ON documents(updated_at DESC);
CREATE INDEX IF NOT EXISTS idx_sections_doc ON sections(doc_key);
CREATE INDEX IF NOT EXISTS idx_edges_target ON edges(edge_type, target_ref);
`;

export function resolvePalaceDbPath(palaceRoot: string): string {
  return path.join(path.resolve(palaceRoot), '.pcos', 'palace.db');
}

/**
 * Isolated `.pcos/palace.db` handle (physically separated from `.pcos/telemetry.db`).
 */
export class PalaceDb {
  readonly dbPath: string;
  readonly sqlite: DatabaseSync;
  private closed = false;

  private constructor(dbPath: string, sqlite: DatabaseSync) {
    this.dbPath = dbPath;
    this.sqlite = sqlite;
  }

  static open(palaceRoot: string, customDbPath?: string): PalaceDb {
    const dbPath = customDbPath ? path.resolve(customDbPath) : resolvePalaceDbPath(palaceRoot);
    if (path.basename(dbPath).toLowerCase() === 'telemetry.db') {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        'Physical DB isolation violation: index-engine must never open telemetry.db'
      );
    }
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    const sqlite = new DatabaseSync(dbPath, {
      enableForeignKeyConstraints: true,
      timeout: 5000,
    });
    sqlite.exec(PALACE_DDL);
    const docCols = sqlite.prepare('PRAGMA table_info(documents)').all() as { name: string }[];
    if (!docCols.some((c) => c.name === 'effective_ring')) {
      sqlite.exec("ALTER TABLE documents ADD COLUMN effective_ring TEXT NOT NULL DEFAULT 'ring-2'");
    }
    const edgeCols = sqlite.prepare('PRAGMA table_info(edges)').all() as { name: string }[];
    if (!edgeCols.some((c) => c.name === 'resolved_doc_key')) {
      sqlite.exec('ALTER TABLE edges ADD COLUMN resolved_doc_key TEXT');
    }
    if (!edgeCols.some((c) => c.name === 'target_key')) {
      sqlite.exec("ALTER TABLE edges ADD COLUMN target_key TEXT NOT NULL DEFAULT ''");
    }
    sqlite.exec('CREATE INDEX IF NOT EXISTS idx_docs_eff_ring ON documents(effective_ring, status)');
    sqlite.exec('CREATE INDEX IF NOT EXISTS idx_edges_resolved ON edges(resolved_doc_key)');
    sqlite.exec('CREATE INDEX IF NOT EXISTS idx_edges_target_key ON edges(target_key)');
    sqlite.exec('CREATE INDEX IF NOT EXISTS idx_doc_aliases_doc ON doc_aliases(doc_key)');
    const docCount = (sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
    if (docCount === 0) {
      sqlite
        .prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        .run('alias_index_ready', '1');
    }
    sqlite
      .prepare('INSERT INTO meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run('schema_version', '3');
    return new PalaceDb(dbPath, sqlite);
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

  clearAllIndexedData(): void {
    this.inTransaction(() => {
      this.sqlite.exec(`
        DELETE FROM docs_fts_u61;
        DELETE FROM docs_fts_tri;
        DELETE FROM sections;
        DELETE FROM edges;
        DELETE FROM doc_aliases;
        DELETE FROM documents;
        DELETE FROM mount_dirs;
        DELETE FROM mounts;
        INSERT INTO meta(key, value) VALUES ('alias_index_ready', '1')
          ON CONFLICT(key) DO UPDATE SET value = '1';
      `);
    });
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
