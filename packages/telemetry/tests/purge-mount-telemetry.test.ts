import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import {
  TelemetryDb,
  captureWriteSnapshot,
  getWriteSnapshot,
  listGateEvents,
  listRecallEvents,
  listWriteSnapshots,
  purgeMountTelemetry,
  recordGateEvent,
  recordPreferenceChange,
  recordRecallEvent,
} from '@pcos/telemetry';

function createTempDb(t: { after: (fn: () => void) => void }): { dir: string; db: TelemetryDb } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-telemetry-purge-'));
  const db = TelemetryDb.open(dir);
  t.after(() => {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { dir, db };
}

test('purgeMountTelemetry deletes pref_history before write_snapshots and clears dangling prev_undo_id', (t) => {
  const { dir, db } = createTempDb(t);
  const mountRoot = path.join(dir, '20-Packs', 'pack-alpha');
  const otherRoot = path.join(dir, '10-Self');
  const mountPrefPath = path.join(mountRoot, 'pref-1.md');
  const otherPrefPath = path.join(otherRoot, 'pref-shared.md');
  const mountExtraPath = path.join(mountRoot, 'extra.md');

  const s1 = captureWriteSnapshot(db, {
    doc_key: 'pack-alpha:pref-1',
    abs_path: mountPrefPath,
    op_type: 'pref',
  });
  const u1 = recordPreferenceChange(db, {
    pref_key: 'shared-pref',
    target_path: mountPrefPath,
    snapshot_id: s1.snapshot_id,
  });

  const s2 = captureWriteSnapshot(db, {
    doc_key: 'ring0:shared-pref',
    abs_path: otherPrefPath,
    op_type: 'pref',
  });
  const u2 = recordPreferenceChange(db, {
    pref_key: 'shared-pref',
    target_path: otherPrefPath,
    snapshot_id: s2.snapshot_id,
  });
  assert.equal(u2.prev_undo_id, u1.undo_id);

  // Target path inside mountRoot referencing a snapshot outside mountRoot
  const s3 = captureWriteSnapshot(db, {
    doc_key: 'ring0:unrelated',
    abs_path: path.join(otherRoot, 'unrelated.md'),
    op_type: 'pref',
  });
  const u3 = recordPreferenceChange(db, {
    pref_key: 'mount-only-pref',
    target_path: mountExtraPath,
    snapshot_id: s3.snapshot_id,
  });

  const result = purgeMountTelemetry(db, {
    mountId: 'pack-alpha',
    mountRootPath: mountRoot,
  });

  assert.deepEqual(result, {
    pref_history_deleted: 2,
    write_snapshots_deleted: 1,
    gate_events_deleted: 0,
    recall_hits_deleted: 0,
  });
  assert.equal(getWriteSnapshot(db, s1.snapshot_id), null);
  assert.ok(getWriteSnapshot(db, s2.snapshot_id));
  assert.ok(getWriteSnapshot(db, s3.snapshot_id));

  const remainingU2 = db.sqlite
    .prepare('SELECT undo_id, prev_undo_id FROM pref_history WHERE undo_id = ?')
    .get(u2.undo_id);
  assert.equal(remainingU2?.['undo_id'], u2.undo_id);
  assert.equal(remainingU2?.['prev_undo_id'], null);

  const deletedU3 = db.sqlite
    .prepare('SELECT undo_id FROM pref_history WHERE undo_id = ?')
    .get(u3.undo_id);
  assert.equal(deletedU3, undefined);
});

test('purgeMountTelemetry enforces path-boundary safety so pack never deletes pack2', (t) => {
  const { dir, db } = createTempDb(t);
  const baseRoot = process.platform === 'win32' ? 'C:\\vault\\20-Packs' : path.join(dir, '20-Packs');
  const packRoot = path.join(baseRoot, 'pack');
  const pack2Root = path.join(baseRoot, 'pack2');

  const snapInPack = captureWriteSnapshot(db, {
    doc_key: 'ring0:alias-in-pack',
    abs_path: path.join(packRoot, 'nested', 'a.md'),
    op_type: 'update',
  });
  const snapInPack2 = captureWriteSnapshot(db, {
    doc_key: 'ring2:pack2-doc',
    abs_path: path.join(pack2Root, 'nested', 'b.md'),
    op_type: 'update',
  });
  const prefInPack2 = recordPreferenceChange(db, {
    pref_key: 'pack2-pref',
    target_path: path.join(pack2Root, 'pref.md'),
    snapshot_id: snapInPack2.snapshot_id,
  });

  if (process.platform === 'win32') {
    // Mixed case and forward slash under C:\vault\20-Packs\pack should match on Windows
    db.sqlite
      .prepare(
        'INSERT INTO write_snapshots (snapshot_id, ts, doc_key, abs_path, prev_sha256, prev_content, op_type) VALUES (?, ?, ?, ?, ?, ?, ?)'
      )
      .run(
        'win-case-snap',
        new Date().toISOString(),
        'ring0:win-case',
        'C:/VAULT/20-PACKS/PACK/sub/case.md',
        null,
        null,
        'create'
      );
  }

  const result = purgeMountTelemetry(db, {
    mountId: 'pack',
    mountRootPath: `${packRoot}${path.sep}`,
  });

  const expectedSnapshots = process.platform === 'win32' ? 2 : 1;
  assert.equal(result.write_snapshots_deleted, expectedSnapshots);
  assert.equal(result.pref_history_deleted, 0);
  assert.equal(getWriteSnapshot(db, snapInPack.snapshot_id), null);
  assert.ok(getWriteSnapshot(db, snapInPack2.snapshot_id));

  const survivingPref = db.sqlite
    .prepare('SELECT undo_id FROM pref_history WHERE undo_id = ?')
    .get(prefInPack2.undo_id);
  assert.equal(survivingPref?.['undo_id'], prefInPack2.undo_id);
});

test('purgeMountTelemetry escapes LIKE wildcards (_, %, \\) in mountId', (t) => {
  const { dir, db } = createTempDb(t);
  const targetMount = 'pack_a%1\\x';

  const targetSnap = captureWriteSnapshot(db, {
    doc_key: `${targetMount}:doc1`,
    abs_path: path.join(dir, 'target.md'),
    op_type: 'create',
  });
  const siblingUnderscore = captureWriteSnapshot(db, {
    doc_key: 'packXa%1\\x:doc1',
    abs_path: path.join(dir, 'sib1.md'),
    op_type: 'create',
  });
  const siblingPercent = captureWriteSnapshot(db, {
    doc_key: 'pack_aXYZ1\\x:doc1',
    abs_path: path.join(dir, 'sib2.md'),
    op_type: 'create',
  });
  const siblingPrefix = captureWriteSnapshot(db, {
    doc_key: `${targetMount}2:doc1`,
    abs_path: path.join(dir, 'sib3.md'),
    op_type: 'create',
  });

  recordGateEvent(db, {
    doc_key: `${targetMount}:doc1`,
    action: 'propose',
    verdict: 'pass',
    gate_name: 'schema-gate',
    reason_code: 'OK',
  });
  recordGateEvent(db, {
    doc_key: 'packXa%1\\x:doc1',
    action: 'propose',
    verdict: 'pass',
    gate_name: 'schema-gate',
    reason_code: 'OK',
  });
  recordGateEvent(db, {
    doc_key: 'pack_aXYZ1\\x:doc1',
    action: 'propose',
    verdict: 'pass',
    gate_name: 'schema-gate',
    reason_code: 'OK',
  });

  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'wildcard',
    token_cost: 10,
    latency_ms: 1,
    hits: [
      { doc_key: `${targetMount}:doc1`, rank: 1 },
      { doc_key: 'packXa%1\\x:doc1', rank: 2 },
      { doc_key: 'pack_aXYZ1\\x:doc1', rank: 3 },
    ],
  });

  const result = purgeMountTelemetry(db, { mountId: targetMount });

  assert.deepEqual(result, {
    pref_history_deleted: 0,
    write_snapshots_deleted: 1,
    gate_events_deleted: 1,
    recall_hits_deleted: 1,
  });
  assert.equal(getWriteSnapshot(db, targetSnap.snapshot_id), null);
  assert.ok(getWriteSnapshot(db, siblingUnderscore.snapshot_id));
  assert.ok(getWriteSnapshot(db, siblingPercent.snapshot_id));
  assert.ok(getWriteSnapshot(db, siblingPrefix.snapshot_id));
  assert.equal(listGateEvents(db, { limit: 10 }).length, 2);
  assert.equal(listWriteSnapshots(db, undefined, 10).length, 3);
});

test('purgeMountTelemetry chunks >500 docKeys across write_snapshots, gate_events, and recall_hits without double counting', (t) => {
  const { dir, db } = createTempDb(t);
  const totalDocKeys = 650;
  const docKeys: string[] = [];

  db.inTransaction(() => {
    for (let i = 0; i < totalDocKeys; i += 1) {
      const key = i < 50 ? `bulk-mount:doc-${i}` : `legacy-alias:doc-${i}`;
      docKeys.push(key);
      captureWriteSnapshot(db, {
        doc_key: key,
        abs_path: path.join(dir, 'docs', `${i}.md`),
        op_type: 'update',
      });
      recordGateEvent(db, {
        doc_key: key,
        action: 'update',
        verdict: 'pass',
        gate_name: 'g1',
        reason_code: 'OK',
      });
    }
  });

  // Add surviving rows, including a gate_event with doc_key = null
  captureWriteSnapshot(db, {
    doc_key: 'ring0:keep-me',
    abs_path: path.join(dir, 'keep.md'),
    op_type: 'create',
  });
  recordGateEvent(db, {
    doc_key: null,
    action: 'system',
    verdict: 'pass',
    gate_name: 'g0',
    reason_code: 'OK',
  });
  recordGateEvent(db, {
    doc_key: 'ring0:keep-me',
    action: 'create',
    verdict: 'pass',
    gate_name: 'g1',
    reason_code: 'OK',
  });

  recordRecallEvent(db, {
    tool_name: 'pcos_search',
    query_text: 'bulk query',
    token_cost: 500,
    latency_ms: 8,
    hits: [
      ...docKeys.map((docKey, index) => ({ doc_key: docKey, rank: index + 1 })),
      { doc_key: 'ring0:keep-me', rank: totalDocKeys + 1 },
    ],
  });

  // Include duplicate docKeys to ensure deduplication & exact counts
  const result = purgeMountTelemetry(db, {
    mountId: 'bulk-mount',
    docKeys: [...docKeys, docKeys[0]!, docKeys[600]!],
  });

  assert.deepEqual(result, {
    pref_history_deleted: 0,
    write_snapshots_deleted: totalDocKeys,
    gate_events_deleted: totalDocKeys,
    recall_hits_deleted: totalDocKeys,
  });

  assert.equal(listWriteSnapshots(db, undefined, 1000).length, 1);
  assert.equal(listGateEvents(db, { limit: 1000 }).length, 2);
  assert.equal(listRecallEvents(db).length, 1);
  const remainingHits = db.sqlite.prepare('SELECT doc_key FROM recall_hits').all();
  assert.equal(remainingHits.length, 1);
  assert.equal(remainingHits[0]?.['doc_key'], 'ring0:keep-me');
});
