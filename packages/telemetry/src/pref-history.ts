import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type QualifiedId, type Sha256 } from '@pcos/contracts';
import type { TelemetryDb } from './db.js';
import { captureWriteSnapshot, getWriteSnapshot, rollbackFromSnapshot } from './snapshots.js';

export interface PrefHistoryRecord {
  readonly undo_id: string;
  readonly prev_undo_id: string | null;
  readonly ts: string;
  readonly pref_key: string;
  readonly target_path: string;
  readonly prev_sha256: Sha256 | null;
  readonly snapshot_id: string;
  readonly reverted: boolean;
}

export interface RecordPrefChangeInput {
  readonly undo_id?: string;
  readonly ts?: string;
  readonly pref_key: string;
  readonly target_path: string;
  readonly doc_key?: QualifiedId;
  readonly snapshot_id?: string;
}

export interface UndoPrefResult {
  readonly undone: PrefHistoryRecord;
  readonly next_undo_id: string | null;
  readonly restored_sha256: Sha256 | null;
}

function mapPrefRow(row: Record<string, unknown>): PrefHistoryRecord {
  return {
    undo_id: String(row['undo_id']),
    prev_undo_id: row['prev_undo_id'] === null ? null : String(row['prev_undo_id']),
    ts: String(row['ts']),
    pref_key: String(row['pref_key']),
    target_path: String(row['target_path']),
    prev_sha256: row['prev_sha256'] === null ? null : String(row['prev_sha256']),
    snapshot_id: String(row['snapshot_id']),
    reverted: Number(row['reverted']) === 1,
  };
}

/**
 * Append a preference mutation to the `pref_history` undo linked list (1-second undo).
 */
export function recordPreferenceChange(db: TelemetryDb, input: RecordPrefChangeInput): PrefHistoryRecord {
  const undoId = input.undo_id ?? randomUUID();
  const ts = input.ts ?? new Date().toISOString();
  const absTarget = path.resolve(input.target_path);

  return db.inTransaction(() => {
    const prevHead = db.sqlite
      .prepare(
        'SELECT undo_id FROM pref_history WHERE pref_key = ? AND reverted = 0 ORDER BY rowid DESC LIMIT 1'
      )
      .get(input.pref_key);
    const prevUndoId = prevHead?.['undo_id'] ? String(prevHead['undo_id']) : null;

    let snapshotId = input.snapshot_id;
    let prevSha256: Sha256 | null = null;
    if (snapshotId) {
      const existing = getWriteSnapshot(db, snapshotId);
      if (!existing) throw new PcosError('PCOS_ERR_NOT_FOUND', `Missing snapshot "${snapshotId}"`);
      prevSha256 = existing.prev_sha256;
    } else {
      const snap = captureWriteSnapshot(db, {
        ts,
        doc_key: input.doc_key ?? `ring0:${input.pref_key}`,
        abs_path: absTarget,
        op_type: 'pref',
      });
      snapshotId = snap.snapshot_id;
      prevSha256 = snap.prev_sha256;
    }

    db.sqlite
      .prepare(
        'INSERT INTO pref_history (undo_id, prev_undo_id, ts, pref_key, target_path, prev_sha256, snapshot_id, reverted) VALUES (?, ?, ?, ?, ?, ?, ?, 0)'
      )
      .run(undoId, prevUndoId, ts, input.pref_key, absTarget, prevSha256, snapshotId);

    return {
      undo_id: undoId,
      prev_undo_id: prevUndoId,
      ts,
      pref_key: input.pref_key,
      target_path: absTarget,
      prev_sha256: prevSha256,
      snapshot_id: snapshotId,
      reverted: false,
    };
  });
}

export function getPreferenceChain(db: TelemetryDb, prefKey: string): PrefHistoryRecord[] {
  const rows = db.sqlite
    .prepare(
      'SELECT undo_id, prev_undo_id, ts, pref_key, target_path, prev_sha256, snapshot_id, reverted FROM pref_history WHERE pref_key = ? ORDER BY rowid DESC'
    )
    .all(prefKey);
  return rows.map((row) => mapPrefRow(row));
}

/**
 * Undo a preference mutation by `undo_id`, `pref_key`, or latest active change, walking `prev_undo_id`.
 */
export async function undoPreferenceChange(
  db: TelemetryDb,
  options?: { undo_id?: string; pref_key?: string; expected_current_sha256?: Sha256 }
): Promise<UndoPrefResult> {
  const row = options?.undo_id
    ? db.sqlite
        .prepare(
          'SELECT undo_id, prev_undo_id, ts, pref_key, target_path, prev_sha256, snapshot_id, reverted FROM pref_history WHERE undo_id = ? AND reverted = 0'
        )
        .get(options.undo_id)
    : options?.pref_key
      ? db.sqlite
          .prepare(
            'SELECT undo_id, prev_undo_id, ts, pref_key, target_path, prev_sha256, snapshot_id, reverted FROM pref_history WHERE pref_key = ? AND reverted = 0 ORDER BY rowid DESC LIMIT 1'
          )
          .get(options.pref_key)
      : db.sqlite
          .prepare(
            'SELECT undo_id, prev_undo_id, ts, pref_key, target_path, prev_sha256, snapshot_id, reverted FROM pref_history WHERE reverted = 0 ORDER BY rowid DESC LIMIT 1'
          )
          .get();

  if (!row) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', 'No active preference change found to undo');
  }
  const entry = mapPrefRow(row);

  if (options?.expected_current_sha256 !== undefined) {
    const actualSha = fs.existsSync(entry.target_path)
      ? createHash('sha256').update(fs.readFileSync(entry.target_path)).digest('hex')
      : null;
    if (actualSha !== options.expected_current_sha256) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', 'Preference file changed on disk since last write', {
        expected_sha256: options.expected_current_sha256,
        actual_sha256: actualSha,
      });
    }
  }

  const rollback = await rollbackFromSnapshot(db, entry.snapshot_id);
  db.sqlite.prepare('UPDATE pref_history SET reverted = 1 WHERE undo_id = ?').run(entry.undo_id);
  return {
    undone: { ...entry, reverted: true },
    next_undo_id: entry.prev_undo_id,
    restored_sha256: rollback.restored_sha256,
  };
}
