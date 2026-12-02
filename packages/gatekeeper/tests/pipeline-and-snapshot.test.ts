import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import type { CoreFrontmatter } from '@pcos/contracts';
import {
  DEFAULT_GATE_NAMES,
  GatePipeline,
  captureWorkspaceSnapshot,
  prepareEphemeralStageWorkspace,
  restoreWorkspaceSnapshot,
  rollbackDocumentSnapshot,
  type GateExecutionContext,
} from '@pcos/gatekeeper';
import { computeSha256 } from '@pcos/palace-fs';
import { TelemetryDb, listGateEvents, listWriteSnapshots } from '@pcos/telemetry';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/gatekeeper pipeline short-circuit, evidence lock, and snapshot rollback', () => {
  it('executes 8 canonical gates in order and short-circuits before snapshot-guard on block', async () => {
    const root = makeTempDir('pcos-gk-pipe-');
    const db = TelemetryDb.open(path.join(root, '.pcos', 'telemetry.db'));
    try {
      const pipeline = GatePipeline.createDefault({ telemetryDb: db });
      assert.deepEqual(pipeline.listGates(), [...DEFAULT_GATE_NAMES]);

      const targetFile = path.join(root, '90-Capabilities', 'rules', 'bad.md');
      const blocked = await pipeline.run({
        doc_key: 'ring0:bad-rule',
        mount_id: 'ring0',
        ring: 'ring-0',
        rel_path: '90-Capabilities/rules/bad.md',
        target_zone: '90-Capabilities',
        visibility: 'personal',
        abs_path: targetFile,
        frontmatter: {
          id: 'bad-rule',
          type: 'rule',
          title: 'Bad Rule',
          status: 'active',
          updated: '2026-12-02',
          summary: 'x'.repeat(130),
        },
        body: 'Invalid summary triggers schema-gate.',
      });

      assert.equal(blocked.verdict.passed, false);
      assert.equal(blocked.steps.length, 1);
      assert.equal(listWriteSnapshots(db).length, 0);
      const events = listGateEvents(db, { verdict: 'block' });
      assert.equal(events.length, 1);
      assert.equal(events[0]?.gate_name, 'schema-gate');
    } finally {
      db.close();
    }
  });

  it('enforces expected_sha256 optimistic lock and code memory empirical evidence', async () => {
    const root = makeTempDir('pcos-gk-ev-');
    const db = TelemetryDb.open(path.join(root, '.pcos', 'telemetry.db'));
    try {
      const pipeline = GatePipeline.createDefault({ telemetryDb: db });
      const targetFile = path.join(root, '70-Projects', 'demo', 'memories', 'fix.md');
      fs.mkdirSync(path.dirname(targetFile), { recursive: true });
      fs.writeFileSync(targetFile, 'old content', 'utf8');
      const sha = computeSha256(Buffer.from('old content', 'utf8'));

      const staleLock = await pipeline.run({
        doc_key: 'ring0:mem-fix',
        mount_id: 'ring0',
        ring: 'ring-3',
        rel_path: '70-Projects/demo/memories/fix.md',
        target_zone: '70-Projects',
        visibility: 'personal',
        action: 'update',
        abs_path: targetFile,
        expected_sha256: '0'.repeat(64),
        existing_doc: { sha256: sha, editable: 'agent-managed' },
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'mem-fix',
          type: 'memory',
          title: 'Memory Fix',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Validates optimistic lock and empirical evidence.',
          editable: 'agent-managed',
          code_anchors: [{ repo_id: 'demo', file: 'src/app.ts', symbol: 'runApp' }],
        },
        body: 'Before: crashed on null config; After: returns fallback and tests pass.',
      });
      assert.equal(staleLock.reason_code, 'PCOS_ERR_CONFLICT_SHA256');

      const missingAnchor = await pipeline.run({
        doc_key: 'ring0:mem-fix',
        mount_id: 'ring0',
        ring: 'ring-3',
        rel_path: '70-Projects/demo/memories/fix.md',
        target_zone: '70-Projects',
        visibility: 'personal',
        action: 'update',
        abs_path: targetFile,
        expected_sha256: sha,
        existing_doc: { sha256: sha, editable: 'agent-managed' },
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'mem-fix',
          type: 'memory',
          title: 'Memory Fix',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Missing code_anchors must fail.',
          editable: 'agent-managed',
        },
        body: 'Before: crashed; After: fixed and passed.',
      });
      assert.equal(missingAnchor.reason_code, 'PCOS_ERR_SCHEMA_INVALID');

      const passed = await pipeline.run({
        doc_key: 'ring0:mem-fix',
        mount_id: 'ring0',
        ring: 'ring-3',
        rel_path: '70-Projects/demo/memories/fix.md',
        target_zone: '70-Projects',
        visibility: 'personal',
        action: 'update',
        abs_path: targetFile,
        expected_sha256: sha,
        existing_doc: { sha256: sha, editable: 'agent-managed' },
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'mem-fix',
          type: 'memory',
          title: 'Memory Fix',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Valid grounded memory card.',
          editable: 'agent-managed',
          code_anchors: [{ repo_id: 'demo', file: 'src/app.ts', symbol: 'runApp' }],
        },
        body: 'Before: null config threw TypeError; After: fallback path exits with code 0.',
      });
      assert.equal(passed.verdict.passed, true);
      assert.ok(passed.snapshot_id);
    } finally {
      db.close();
    }
  });

  it('captures pre-write document snapshots and rolls back both created and modified files', async () => {
    const root = makeTempDir('pcos-gk-snap-');
    const db = TelemetryDb.open(path.join(root, '.pcos', 'telemetry.db'));
    try {
      const pipeline = GatePipeline.createDefault({ telemetryDb: db });
      const createdPath = path.join(root, '90-Capabilities', 'rules', 'new-rule.md');
      const fm: CoreFrontmatter = {
        id: 'new-rule',
        type: 'rule',
        title: 'New Rule',
        status: 'active',
        updated: '2026-12-02',
        summary: 'Clean portable rule.',
        editable: 'agent-managed',
      };
      const ctx: GateExecutionContext = {
        doc_key: 'ring0:new-rule',
        mount_id: 'ring0',
        ring: 'ring-0',
        rel_path: '90-Capabilities/rules/new-rule.md',
        target_zone: '90-Capabilities',
        visibility: 'personal',
        action: 'create',
        abs_path: createdPath,
        frontmatter: fm,
        body: 'Keep interfaces orthogonal and small.',
      };

      const res1 = await pipeline.run(ctx);
      assert.equal(res1.verdict.passed, true);
      assert.ok(res1.snapshot_id);

      fs.mkdirSync(path.dirname(createdPath), { recursive: true });
      fs.writeFileSync(createdPath, 'created v1', 'utf8');
      await rollbackDocumentSnapshot(db, res1.snapshot_id!);
      assert.equal(fs.existsSync(createdPath), false);

      fs.writeFileSync(createdPath, 'baseline v1', 'utf8');
      const sha1 = computeSha256(Buffer.from('baseline v1', 'utf8'));
      const res2 = await pipeline.run({
        ...ctx,
        action: 'update',
        expected_sha256: sha1,
        existing_doc: { sha256: sha1, editable: 'agent-managed' },
      });
      assert.equal(res2.verdict.passed, true);
      fs.writeFileSync(createdPath, 'corrupted v2', 'utf8');
      await rollbackDocumentSnapshot(db, res2.snapshot_id!);
      assert.equal(fs.readFileSync(createdPath, 'utf8'), 'baseline v1');
    } finally {
      db.close();
    }
  });

  it('restores workspace snapshot (modified/deleted/created files) and isolates ephemeral stage copy', () => {
    const ws = makeTempDir('pcos-gk-ws-');
    const keepFile = path.join(ws, 'keep.txt');
    const delFile = path.join(ws, 'sub', 'remove-me.txt');
    fs.mkdirSync(path.dirname(delFile), { recursive: true });
    fs.writeFileSync(keepFile, 'original keep', 'utf8');
    fs.writeFileSync(delFile, 'original sub', 'utf8');

    const { stageDir, preSnapshot } = prepareEphemeralStageWorkspace(ws);
    tempDirs.push(stageDir);

    fs.writeFileSync(path.join(stageDir, 'keep.txt'), 'mutated', 'utf8');
    fs.unlinkSync(path.join(stageDir, 'sub', 'remove-me.txt'));
    const extraFile = path.join(stageDir, 'nested', 'extra', 'tmp.txt');
    fs.mkdirSync(path.dirname(extraFile), { recursive: true });
    fs.writeFileSync(extraFile, 'junk', 'utf8');

    const restored = restoreWorkspaceSnapshot(stageDir, preSnapshot);
    assert.equal(restored.mutatedFiles.length, 3);
    assert.equal(fs.readFileSync(path.join(stageDir, 'keep.txt'), 'utf8'), 'original keep');
    assert.equal(fs.readFileSync(path.join(stageDir, 'sub', 'remove-me.txt'), 'utf8'), 'original sub');
    assert.equal(fs.existsSync(extraFile), false);
    assert.equal(fs.existsSync(path.join(stageDir, 'nested')), false);

    const directSnap = captureWorkspaceSnapshot(ws);
    assert.equal(directSnap.sig.size, 2);
  });
});
