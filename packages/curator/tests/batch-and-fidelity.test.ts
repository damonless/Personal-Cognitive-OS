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

test('propose-batch enforces cross-mount confidentiality, hard-invariant protection, ai_distilled preview, duplicate preflight & full rollback (DEF-017)', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-batch-sec-'));
  const empDir = path.join(root, 'ext-emp');
  const hostFile = path.join(root, 'host-agents.md');
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  for (const dir of [
    path.join(palaceDir, '05-Inbox'),
    path.join(palaceDir, '10-Self'),
    path.join(palaceDir, '80-Domains'),
    path.join(palaceDir, '.pcos'),
    path.join(empDir, '30-Field-Cases'),
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(
    path.join(palaceDir, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: batch-sec-test',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes: [local]',
      '  personal_allowed_schemes: [local]',
      '  max_git_file_bytes: 2097152',
      'mounts:',
      '  - id: ext-emp',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    enabled: true',
      '    local_binding_key: ext_emp_dir',
      '    visibility: employer',
      '    write_whitelist: ["30-Field-Cases/**"]',
      '    write_schema_validator: core-frontmatter',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    `schema_version: 1\nmachine_id: test-box\nbindings:\n  ext_emp_dir: ${JSON.stringify(empDir)}\n`,
    'utf8'
  );

  const curator = CuratorEngine.open(palaceDir, {
    enableWatcher: false,
    hostTargets: [{ host_id: 'codex', target_path: hostFile }],
  });
  try {
    const emp = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true, target_mount: 'ext-emp',
      frontmatter: { id: 'emp-item', type: 'domain', title: 'Emp Item', summary: 'Confidential.', visibility: 'employer', ext: { routing: { rel_path: '30-Field-Cases/emp-item.md' } } },
      body: 'Confidential employer note.\n',
    });
    const inv = await curator.propose({
      op: 'create', source_channel: 'explicit_preference',
      frontmatter: { id: 'core-inv', type: 'principle', title: 'Core Inv', summary: 'Hard invariant.', policy_level: 'hard-invariant' },
      body: 'Never weaken core invariants.\n',
    });
    const formal = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      frontmatter: { id: 'formal-domain', type: 'domain', title: 'Formal', summary: 'Formal card.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Original formal text.\n',
    });

    // 1. Cross-mount employer -> ring0 supersede blocked
    const leak = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      operations: [{
        op: 'supersede', target_mount: 'ring0', supersedes_id: 'ext-emp:emp-item', expected_sha256: emp.new_sha256!,
        frontmatter: { id: 'leak-batch', type: 'domain', title: 'Leak', summary: 'Blocked.', visibility: 'personal', ext: { routing: { zone: '80-Domains' } } },
        body: 'Should block.\n',
      }],
    });
    assert.equal(leak.status, 'rejected');
    assert.equal(leak.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    // 2. Batch supersede protects ring0 hard-invariant without owner_override
    const invBlock = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      operations: [{
        op: 'supersede', target_mount: 'ring0', supersedes_id: 'ring0:core-inv', expected_sha256: inv.new_sha256!,
        frontmatter: { id: 'core-inv-v2', type: 'principle', title: 'Core Inv V2', summary: 'Override attempt.', ext: { routing: { zone: '10-Self' } } },
        body: 'Attempt to supersede invariant.\n',
      }],
    });
    assert.equal(invBlock.status, 'rejected');
    assert.equal(invBlock.error?.code, 'PCOS_ERR_INVARIANT_OVERRIDE');

    // 3. Batch ai_distilled requires explicit auto_confirm: true (preview) & blocks non-inbox target
    const aiPreview = await curator.propose({
      op: 'create', source_channel: 'ai_distilled',
      operations: [{ op: 'create', frontmatter: { id: 'ai-batch-draft', type: 'inbox', title: 'AI Draft', summary: 'Preview.' }, body: 'Draft.\n' }],
    });
    assert.equal(aiPreview.status, 'pending_confirmation');
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'ai-batch-draft.md')), false);

    const aiNonInbox = await curator.propose({
      op: 'create', source_channel: 'ai_distilled', auto_confirm: true,
      operations: [{ op: 'update', target_id: 'ring0:formal-domain', expected_sha256: formal.new_sha256!, body: 'Blocked.\n' }],
    });
    assert.equal(aiNonInbox.status, 'rejected');
    assert.equal(aiNonInbox.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

    // 4. Intra-batch duplicate docKey preflight collision
    const dupKey = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      operations: [
        { op: 'create', target_rel_path: '80-Domains/dup-a.md', frontmatter: { id: 'same-key', type: 'domain', title: 'A', summary: 'First.' }, body: 'A.\n' },
        { op: 'create', target_rel_path: '80-Domains/dup-b.md', frontmatter: { id: 'same-key', type: 'domain', title: 'B', summary: 'Second.' }, body: 'B.\n' },
      ],
    });
    assert.equal(dupKey.status, 'rejected');
    assert.equal(dupKey.error?.code, 'PCOS_ERR_CONFLICT_SHA256');

    // 5. Post-sync failure rolls back disk, removes newly created empty dirs, and cleans palace.db
    const origHas = curator.context.hostRegistry.has.bind(curator.context.hostRegistry);
    curator.context.hostRegistry.has = () => { throw new Error('Simulated post-sync host failure'); };
    await assert.rejects(
      () => curator.propose({
        op: 'create', source_channel: 'human_fed', auto_confirm: true,
        operations: [
          { op: 'update', target_id: 'ring0:formal-domain', expected_sha256: formal.new_sha256!, body: 'Mutated before throw.\n' },
          { op: 'create', target_rel_path: '80-Domains/new-sub/deep/ghost-card.md', frontmatter: { id: 'ghost-card', type: 'domain', title: 'Ghost', summary: 'Should vanish.' }, body: 'Ghost.\n' },
          { op: 'create', target_rel_path: '10-Self/pref-rollback.md', frontmatter: { id: 'pref-rollback', type: 'preference', title: 'Pref', summary: 'Triggers host sync.' }, body: 'Pref.\n' },
        ],
      }),
      /Simulated post-sync host failure/
    );
    curator.context.hostRegistry.has = origHas;
    assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains', 'new-sub', 'deep', 'ghost-card.md')), false);
    assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains', 'new-sub')), false);
    assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '10-Self', 'pref-rollback.md')), false);
    assert.equal(curator.context.index.getDocument('ring0:ghost-card'), null);
    assert.equal(curator.context.index.getDocument('ring0:pref-rollback'), null);
    assert.equal(curator.context.index.getDocument('ring0:formal-domain')?.sha256, formal.new_sha256);
    assert.equal(curator.context.index.palace.readDocument('ring0', '80-Domains/formal-domain.md').sha256, formal.new_sha256);
  } finally {
    curator.close();
  }
});

test('fidelity-gate enforces anti-orphan without fact_ledger, peer verification, token bounds & comparator checks (DEF-018)', async (t) => {
  const palaceDir = makeBatchPalace(t);
  const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
  try {
    await curator.context.index.sync({ fullScan: true });

    // 1. Without fact_ledger, orphan domain synthesis is still blocked
    const noLedgerOrphan = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      frontmatter: { id: 'no-ledger-orphan', type: 'domain', title: 'No Ledger Orphan', status: 'active', summary: 'Zero links.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Standalone synthesis with no peer links.\n',
    });
    assert.equal(noLedgerOrphan.status, 'rejected');
    assert.ok(noLedgerOrphan.gate_verdict.blocked_by.includes('fidelity-gate'));

    // 2. Forged nonexistent links are rejected
    const fakeLinks = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      frontmatter: { id: 'fake-links', type: 'domain', title: 'Fake Links', status: 'active', summary: 'Fake refs.', ext: { routing: { zone: '80-Domains' } } },
      body: 'See [[nonexistent-1]] and [[nonexistent-2]].\n',
    });
    assert.equal(fakeLinks.status, 'rejected');
    assert.match(fakeLinks.error?.message ?? '', /found 0/);

    // 3. Self-link + duplicate path/stem count as 1 total peer link -> blocked
    const dupAndSelf = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      frontmatter: { id: 'self-dup-card', type: 'domain', title: 'Self Dup', status: 'active', summary: 'Dup ref.', links: ['80-domains/peer-1.md'], ext: { routing: { zone: '80-Domains' } } },
      body: 'Self [[self-dup-card]] and dup [[peer-1]].\n',
    });
    assert.equal(dupAndSelf.status, 'rejected');
    assert.match(dupAndSelf.error?.message ?? '', /found 1/);

    // 4. Same-batch mutual links (A <-> B) plus 1 existing peer pass
    const mutual = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      operations: [
        { op: 'create', target_rel_path: '80-Domains/mutual-a.md', frontmatter: { id: 'mutual-a', type: 'domain', title: 'Mutual A', status: 'active', summary: 'Links B & peer-1.' }, body: 'Links [[mutual-b]] and [[peer-1]].\n' },
        { op: 'create', target_rel_path: '80-Domains/mutual-b.md', frontmatter: { id: 'mutual-b', type: 'domain', title: 'Mutual B', status: 'active', summary: 'Links A & peer-1.' }, body: 'Links [[mutual-a]] and [[peer-1]].\n' },
      ],
    });
    assert.equal(mutual.status, 'applied');

    // 5. Comparator <=48V changed to >=48V is blocked
    const vLedger = { asset_id: 'ast-v', items: [{ token: 'Bus', comparator: '<=' as const, value: '48', unit: 'V', required: true }] };
    const flipped = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true, fact_ledger: vLedger,
      frontmatter: { id: 'cmp-flip', type: 'domain', title: 'Flip', status: 'active', summary: 'Flipped cmp.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Bus >= 48V. Links [[peer-1]] [[peer-2]].\n',
    });
    assert.equal(flipped.status, 'rejected');
    assert.match(flipped.error?.message ?? '', /comparator mismatch/i);

    // 6. Deleting 48V leaving only 0x1048 is blocked as missing
    const hexOnly = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true, fact_ledger: vLedger,
      frontmatter: { id: 'hex-only', type: 'domain', title: 'Hex Only', status: 'active', summary: 'No 48V.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Register 0x1048 only. Links [[peer-1]] [[peer-2]].\n',
    });
    assert.equal(hexOnly.status, 'rejected');
    assert.match(hexOnly.error?.message ?? '', /missing required facts/i);

    // 7. 18VA is not misjudged as 18V comparator inversion
    const vaPass = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      fact_ledger: { asset_id: 'ast-va', items: [{ token: 'Rail', comparator: '<=' as const, value: '18', unit: 'V', required: true }] },
      frontmatter: { id: 'va-safe', type: 'domain', title: 'VA Safe', status: 'active', summary: '18V vs 18VA.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Rail <= 18V and transformer < 18VA. Links [[peer-1]] [[peer-2]].\n',
    });
    assert.equal(vaPass.status, 'applied');

    // 8. ctx.body miswriting <60W is not masked by another batch card containing <=60W
    const masked = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true,
      fact_ledger: { asset_id: 'ast-w', items: [{ token: 'Power', comparator: '<=' as const, value: '60', unit: 'W', required: true }] },
      operations: [
        { op: 'create', target_rel_path: '80-Domains/w-good.md', frontmatter: { id: 'w-good', type: 'domain', title: 'W Good', status: 'active', summary: 'Good.' }, body: 'Power <= 60W. [[peer-1]] [[peer-2]].\n' },
        { op: 'create', target_rel_path: '80-Domains/w-bad.md', frontmatter: { id: 'w-bad', type: 'domain', title: 'W Bad', status: 'active', summary: 'Bad.' }, body: 'Power < 60W. [[peer-1]] [[peer-2]].\n' },
      ],
    });
    assert.equal(masked.status, 'rejected');
    assert.match(masked.error?.message ?? '', /comparator mismatch/i);

    // 9. Decimal truncation 1.48V does not satisfy required 48V
    const decTrunc = await curator.propose({
      op: 'create', source_channel: 'human_fed', auto_confirm: true, fact_ledger: vLedger,
      frontmatter: { id: 'dec-trunc', type: 'domain', title: 'Dec Trunc', status: 'active', summary: 'Decimal boundary.', ext: { routing: { zone: '80-Domains' } } },
      body: 'Sensor reads <= 1.48V only. Links [[peer-1]] [[peer-2]].\n',
    });
    assert.equal(decTrunc.status, 'rejected');
    assert.match(decTrunc.error?.message ?? '', /missing required facts/i);
  } finally {
    curator.close();
  }
});
