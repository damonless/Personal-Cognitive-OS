import { createHash, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type QualifiedId, type Sha256 } from '@pcos/contracts';
import type { TelemetryDb } from './db.js';

export type SnapshotOpType = 'create' | 'update' | 'supersede' | 'move' | 'retire' | 'pref';

export interface WriteSnapshotRecord {
  readonly snapshot_id: string;
  readonly ts: string;
  readonly doc_key: QualifiedId;
  readonly abs_path: string;
  readonly prev_sha256: Sha256 | null;
  readonly prev_content: Uint8Array | null;
  readonly op_type: SnapshotOpType;
}

export interface CaptureSnapshotInput {
  readonly snapshot_id?: string;
  readonly ts?: string;
  readonly doc_key: QualifiedId;
  readonly abs_path: string;
  readonly op_type: SnapshotOpType;
}

const RETRIABLE_LOCK_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);
const BACKOFF_MS = [10, 20, 40, 80, 160] as const;

function sha256Hex(buf: Uint8Array): Sha256 {
  return createHash('sha256').update(buf).digest('hex');
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function atomicRestoreFile(absPath: string, content: Uint8Array): Promise<void> {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  const tmpPath = `${absPath}.pcos-tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  try {
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, content);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    for (let attempt = 0; attempt <= BACKOFF_MS.length; attempt += 1) {
      try {
        fs.renameSync(tmpPath, absPath);
        return;
      } catch (err) {
        const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
        const delay = BACKOFF_MS[attempt];
        if (!RETRIABLE_LOCK_CODES.has(code) || delay === undefined) {
          if (RETRIABLE_LOCK_CODES.has(code)) {
            throw new PcosError('PCOS_ERR_IO_LOCKED', `Target locked during snapshot rollback: ${absPath}`);
          }
          throw err;
        }
        await sleepMs(delay);
      }
    }
  } finally {
    if (fs.existsSync(tmpPath)) fs.rmSync(tmpPath, { force: true });
  }
}

/**
 * Capture pre-write file bytes & SHA-256 into `write_snapshots` before mutating disk.
 */
export function captureWriteSnapshot(db: TelemetryDb, input: CaptureSnapshotInput): WriteSnapshotRecord {
  const snapshotId = input.snapshot_id ?? randomUUID();
  const ts = input.ts ?? new Date().toISOString();
  const absPath = path.resolve(input.abs_path);
  const exists = fs.existsSync(absPath);
  const prevContent = exists ? fs.readFileSync(absPath) : null;
  const prevSha256 = prevContent ? sha256Hex(prevContent) : null;

  db.sqlite
    .prepare(
      'INSERT INTO write_snapshots (snapshot_id, ts, doc_key, abs_path, prev_sha256, prev_content, op_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
    )
    .run(snapshotId, ts, input.doc_key, absPath, prevSha256, prevContent, input.op_type);

  return {
    snapshot_id: snapshotId,
    ts,
    doc_key: input.doc_key,
    abs_path: absPath,
    prev_sha256: prevSha256,
    prev_content: prevContent,
    op_type: input.op_type,
  };
}

export function getWriteSnapshot(db: TelemetryDb, snapshotId: string): WriteSnapshotRecord | null {
  const row = db.sqlite
    .prepare(
      'SELECT snapshot_id, ts, doc_key, abs_path, prev_sha256, prev_content, op_type FROM write_snapshots WHERE snapshot_id = ?'
    )
    .get(snapshotId);
  if (!row) return null;
  return {
    snapshot_id: String(row['snapshot_id']),
    ts: String(row['ts']),
    doc_key: String(row['doc_key']),
    abs_path: String(row['abs_path']),
    prev_sha256: row['prev_sha256'] === null ? null : String(row['prev_sha256']),
    prev_content: row['prev_content'] === null ? null : (row['prev_content'] as Uint8Array),
    op_type: String(row['op_type']) as SnapshotOpType,
  };
}

export function listWriteSnapshots(
  db: TelemetryDb,
  docKey?: QualifiedId,
  limit = 50
): WriteSnapshotRecord[] {
  const sql = docKey
    ? 'SELECT snapshot_id, ts, doc_key, abs_path, prev_sha256, prev_content, op_type FROM write_snapshots WHERE doc_key = ? ORDER BY ts DESC LIMIT ?'
    : 'SELECT snapshot_id, ts, doc_key, abs_path, prev_sha256, prev_content, op_type FROM write_snapshots ORDER BY ts DESC LIMIT ?';
  const rows = docKey ? db.sqlite.prepare(sql).all(docKey, limit) : db.sqlite.prepare(sql).all(limit);
  return rows.map((row) => ({
    snapshot_id: String(row['snapshot_id']),
    ts: String(row['ts']),
    doc_key: String(row['doc_key']),
    abs_path: String(row['abs_path']),
    prev_sha256: row['prev_sha256'] === null ? null : String(row['prev_sha256']),
    prev_content: row['prev_content'] === null ? null : (row['prev_content'] as Uint8Array),
    op_type: String(row['op_type']) as SnapshotOpType,
  }));
}

/**
 * Restore disk state from a `write_snapshots` entry (`prev_content === null` removes the created file).
 */
export async function rollbackFromSnapshot(
  db: TelemetryDb,
  snapshotId: string
): Promise<{ snapshot_id: string; abs_path: string; restored_sha256: Sha256 | null }> {
  const snap = getWriteSnapshot(db, snapshotId);
  if (!snap) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Snapshot "${snapshotId}" not found`);
  }
  if (snap.prev_content === null) {
    if (fs.existsSync(snap.abs_path)) {
      fs.rmSync(snap.abs_path, { force: true });
    }
    return { snapshot_id: snap.snapshot_id, abs_path: snap.abs_path, restored_sha256: null };
  }
  await atomicRestoreFile(snap.abs_path, snap.prev_content);
  const restoredSha = sha256Hex(snap.prev_content);
  if (snap.prev_sha256 && restoredSha !== snap.prev_sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Snapshot "${snapshotId}" integrity check failed`);
  }
  return { snapshot_id: snap.snapshot_id, abs_path: snap.abs_path, restored_sha256: restoredSha };
}
