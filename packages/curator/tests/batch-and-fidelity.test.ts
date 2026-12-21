import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CuratorEngine } from '@pcos/curator';

function makeBatchPalace(t: { after: (fn: () => void) => void }): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-batch-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const domains = path.join(root, '80-Domains');
  fs.mkdirSync(domains, { recursive: true });
  fs.mkdirSync(path.join(root, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: batch-test',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes: [local]',
      '  personal_allowed_schemes: [local]',
      '  max_git_file_bytes: 2097152',
      'mounts: []',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  for (let i = 1; i <= 3; i += 1) {
    fs.writeFileSync(
      path.join(domains, `peer-${i}.md`),
      `---\nid: peer-${i}\ntype: domain\ntitle: Peer ${i}\nstatus: active\nupdated: 2026-12-20\nsummary: Existing domain peer ${i}.\n---\nPeer body ${i}.\n`,
      'utf8'
    );
  }
  return root;
}

test('fidelity-gate blocks inverted comparators and orphan domain dumps; propose-batch previews and commits atomically', async (t) => {
  const palaceDir = makeBatchPalace(t);
  const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
  try {
    await curator.context.index.sync({ fullScan: true });
    const ledger = {
      asset_id: 'ast-bench',
      items: [
        { token: 'Bus limit', comparator: '<=' as const, value: '48', unit: 'V', required: true },
        { token: 'Reg addr', value: '0x104A', required: true },
      ],
    };

    // 1. Comparator inversion (< instead of <=) must block
    const inverted = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      fact_ledger: ledger,
      operations: [{
        op: 'create',
        target_rel_path: '80-Domains/matrix-bad.md',
        frontmatter: { id: 'matrix-bad', type: 'domain', title: 'Matrix Bad', status: 'active', summary: 'Inverted comparator.' },
        body: 'Bus limit < 48V and reg 0x104A. Links [[peer-1]] and [[peer-2]].',
      }],
    });
    assert.equal(inverted.status, 'rejected');
    assert.ok(inverted.gate_verdict.blocked_by.includes('fidelity-gate'));
    assert.match(inverted.error?.message ?? '', /comparator mismatch/i);

    // 2. Orphan active Ring 2 synthesis (< 2 non-hub peer links) must block
    const orphan = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      fact_ledger: ledger,
      operations: [{
        op: 'create',
        target_rel_path: '80-Domains/matrix-orphan.md',
        frontmatter: { id: 'matrix-orphan', type: 'domain', title: 'Matrix Orphan', status: 'active', summary: 'Only hub link.' },
        body: 'Bus limit <= 48V and reg 0x104A. Link [[Home]] and [[peer-1]].',
      }],
    });
    assert.equal(orphan.status, 'rejected');
    assert.match(orphan.error?.message ?? '', />= 2 non-hub peer links/i);

    // 3. Valid batch preview writes 0 files when auto_confirm is omitted
    const peer1Doc = curator.context.index.palace.readDocument('ring0', '80-Domains/peer-1.md');
    const ops = [
      {
        op: 'create' as const,
        target_rel_path: '80-Domains/matrix-ok.md',
        frontmatter: { id: 'matrix-ok', type: 'domain', title: 'Matrix OK', status: 'active', summary: 'Exact thresholds.', links: ['peer-1', 'peer-2'] },
        body: 'Bus limit <= 48V and reg 0x104A. Woven with [[peer-1]] and [[peer-2]].',
      },
      {
        op: 'update' as const,
        target_id: 'ring0:peer-1',
        expected_sha256: peer1Doc.sha256,
        frontmatter: { links: ['matrix-ok'] },
        body: 'Peer body 1. Linked with [[matrix-ok]].',
      },
    ];
    const preview = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      fact_ledger: ledger,
      operations: ops,
    });
    assert.equal(preview.status, 'pending_confirmation');
    assert.equal(preview.affected_keys?.length, 2);
    assert.equal(preview.batch_preview?.length, 2);
    assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains', 'matrix-ok.md')), false);

    // 4. auto_confirm: true writes both files atomically and syncs index
    const applied = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      fact_ledger: ledger,
      auto_confirm: true,
      operations: ops,
    });
    assert.equal(applied.status, 'applied');
    assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains', 'matrix-ok.md')), true);
    assert.ok(curator.context.index.getDocument('ring0:matrix-ok'));
    const updatedPeer = fs.readFileSync(path.join(palaceDir, '80-Domains', 'peer-1.md'), 'utf8');
    assert.ok(updatedPeer.includes('[[matrix-ok]]'));

    // 5. Mid-batch conflict (duplicate createOnly path on op 2) returns rejected and rolls back op 1 cleanly
    const peer2Doc = curator.context.index.palace.readDocument('ring0', '80-Domains/peer-2.md');
    const rollbackRes = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      operations: [
        {
          op: 'update',
          target_id: 'ring0:peer-2',
          expected_sha256: peer2Doc.sha256,
          body: 'Should roll back on second op failure.',
        },
        {
          op: 'create',
          target_rel_path: '80-Domains/matrix-ok.md',
          frontmatter: { id: 'matrix-dup', type: 'domain', title: 'Dup', status: 'active', summary: 'Collides on disk.' },
          body: 'Collision.',
        },
      ],
    });
    assert.equal(rollbackRes.status, 'rejected');
    const afterRollback = fs.readFileSync(path.join(palaceDir, '80-Domains', 'peer-2.md'), 'utf8');
    assert.equal(afterRollback.includes('Should roll back'), false);
  } finally {
    curator.close();
  }
});
