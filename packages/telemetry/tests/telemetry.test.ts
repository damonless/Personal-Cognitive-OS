import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import {
  TelemetryDb,
  captureWriteSnapshot,
  getDocRecallStats,
  getPreferenceChain,
  listGateEvents,
  listRecallEvents,
  recordGateEvent,
  recordPreferenceChange,
  recordRecallEvent,
  rollbackFromSnapshot,
  undoPreferenceChange,
} from '@pcos/telemetry';

function createTempDb(t: { after: (fn: () => void) => void }): { dir: string; db: TelemetryDb } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-telemetry-test-'));
  const db = TelemetryDb.open(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test('TelemetryDb enforces physical DB isolation and WAL mode', (t) => {
  const { dir, db } = createTempDb(t);
  assert.ok(db.dbPath.endsWith(path.join('.pcos', 'telemetry.db')));
  const modeRow = db.sqlite.prepare('PRAGMA journal_mode').get();
  assert.equal(String(modeRow?.['journal_mode']).toLowerCase(), 'wal');

  assert.throws(
    () => TelemetryDb.open(dir, path.join(dir, '.pcos', 'palace.db')),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
});

test('recall_events, recall_hits, and gate_events record and query metrics', (t) => {
  const { db } = createTempDb(t);
  const eventId = recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'OCP protection',
    token_cost: 320,
    latency_ms: 4,
    hits: [
      { doc_key: 'ring0:ocp-1', rank: 1 },
      { doc_key: 'ring2:ocp-2', rank: 2 },
    ],
  });
  assert.ok(eventId.length > 0);
  assert.equal(listRecallEvents(db).length, 1);
  const stats = getDocRecallStats(db, 'ring0:ocp-1');
  assert.equal(stats.hit_count, 1);

  recordGateEvent(db, {
    doc_key: 'ring0:bad-rule',
    action: 'propose',
    verdict: 'block',
    gate_name: 'abstraction-gate',
    reason_code: 'PCOS_ERR_GATE_1_5_ABSTRACTION',
    detail: { matched: 'INV-X100' },
  });
  const blocked = listGateEvents(db, { verdict: 'block' });
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0]?.detail['matched'], 'INV-X100');
});

test('write_snapshots captures pre-write bytes and rolls back create and update', async (t) => {
  const { dir, db } = createTempDb(t);
  const filePath = path.join(dir, '70-Projects', 'card.md');
  fs.mkdirSync(path.dirname(filePath), { recursive: true });

  const createSnap = captureWriteSnapshot(db, {
    doc_key: 'ring0:card-1',
    abs_path: filePath,
    op_type: 'create',
  });
  assert.equal(createSnap.prev_content, null);
  fs.writeFileSync(filePath, 'created-v1', 'utf8');

  const updateSnap = captureWriteSnapshot(db, {
    doc_key: 'ring0:card-1',
    abs_path: filePath,
    op_type: 'update',
  });
  fs.writeFileSync(filePath, 'updated-v2', 'utf8');

  await rollbackFromSnapshot(db, updateSnap.snapshot_id);
  assert.equal(fs.readFileSync(filePath, 'utf8'), 'created-v1');

  await rollbackFromSnapshot(db, createSnap.snapshot_id);
  assert.equal(fs.existsSync(filePath), false);
});

test('pref_history supports multi-step linked-list 1-second undo and sha256 conflict guard', async (t) => {
  const { dir, db } = createTempDb(t);
  const prefPath = path.join(dir, '10-Self', 'pref-style.md');
  fs.mkdirSync(path.dirname(prefPath), { recursive: true });

  const u1 = recordPreferenceChange(db, { pref_key: 'pref-style', target_path: prefPath });
  fs.writeFileSync(prefPath, 'style: v1', 'utf8');

  const u2 = recordPreferenceChange(db, { pref_key: 'pref-style', target_path: prefPath });
  fs.writeFileSync(prefPath, 'style: v2', 'utf8');

  const u3 = recordPreferenceChange(db, { pref_key: 'pref-style', target_path: prefPath });
  fs.writeFileSync(prefPath, 'style: v3', 'utf8');

  assert.equal(u3.prev_undo_id, u2.undo_id);
  assert.equal(u2.prev_undo_id, u1.undo_id);
  assert.equal(getPreferenceChain(db, 'pref-style').length, 3);

  await assert.rejects(
    () =>
      undoPreferenceChange(db, {
        pref_key: 'pref-style',
        expected_current_sha256: '0'.repeat(64),
      }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFLICT_SHA256'
  );

  const v3Sha = createHash('sha256').update('style: v3').digest('hex');
  const r3 = await undoPreferenceChange(db, {
    pref_key: 'pref-style',
    expected_current_sha256: v3Sha,
  });
  assert.equal(r3.next_undo_id, u2.undo_id);
  assert.equal(fs.readFileSync(prefPath, 'utf8'), 'style: v2');

  const r2 = await undoPreferenceChange(db, { pref_key: 'pref-style' });
  assert.equal(r2.next_undo_id, u1.undo_id);
  assert.equal(fs.readFileSync(prefPath, 'utf8'), 'style: v1');

  const r1 = await undoPreferenceChange(db, { pref_key: 'pref-style' });
  assert.equal(r1.next_undo_id, null);
  assert.equal(fs.existsSync(prefPath), false);
});
