import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { extractSymbolFingerprint, toCodeAnchor } from '@pcos/anchor-ast';
import { validateMcpToolOutput } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { recordRecallEvent } from '@pcos/telemetry';

const tempDirs: string[] = [];

function createAuditPalace(nowFixed: Date): { root: string; repoRoot: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-curator-audit-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const repoRoot = path.join(dir, 'repo');
  for (const zone of ['05-Inbox', '10-Self', '80-Domains', '90-Capabilities', '99-Archive', '.pcos']) {
    fs.mkdirSync(path.join(root, zone), { recursive: true });
  }
  fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, 'src', 'crc.ts'),
    'export function computeCrc16(buf: Uint8Array): number {\n  return buf.length;\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: audit-palace',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '    - feishu',
      '  personal_allowed_schemes:',
      '    - local',
      '    - feishu',
      '    - gdrive',
      '  max_git_file_bytes: 2097152',
      'mounts: []',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '  decay_audit_days: 180',
      '',
    ].join('\n'),
    'utf8'
  );
  void nowFixed;
  return { root, repoRoot };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator inbox triage, 180d decay, dedup, anchor audit & health score', () => {
  it('supports batch inbox triage (approve, edit, merge, reject) and blocks non-owner invariant promotion', async () => {
    const fixedNow = new Date('2026-12-03T00:00:00Z');
    const { root } = createAuditPalace(fixedNow);
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => fixedNow });
    try {
      const targetPrimary = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'retry-standard',
          type: 'domain',
          title: 'Standard Retry Policy',
          summary: 'Core domain standard for retries.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Always cap retries at 3 attempts.\n',
      });

      const candApprove = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'cand-approve',
          type: 'domain',
          title: 'Circuit Breaker Guidance',
          summary: 'Open circuit after 5 consecutive timeouts.',
        },
        body: 'Trip circuit breaker after 5 timeouts.\n',
      });
      const candEdit = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'cand-edit',
          type: 'domain',
          title: 'Draft Rule Needs Edit',
          summary: 'Needs clear wording before promotion.',
        },
        body: 'Draft guideline.\n',
      });
      const candMerge = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'cand-merge',
          type: 'domain',
          title: 'Extra Retry Tip',
          summary: 'Add jitter between retry attempts.',
        },
        body: 'Add random jitter between 50ms and 150ms.\n',
      });
      const candReject = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'cand-reject',
          type: 'domain',
          title: 'Obsolete Noise',
          summary: 'No longer applicable.',
        },
        body: 'Discard this candidate.\n',
      });
      const candInv = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'cand-inv',
          type: 'rule',
          title: 'Candidate Invariant',
          summary: 'Attempt to escalate to hard-invariant.',
          policy_level: 'hard-invariant',
        },
        body: 'Always validate input boundaries.\n',
      });

      await assert.rejects(
        () =>
          curator.triageInboxBatch(
            [
              {
                target_id: 'ring0:cand-inv',
                expected_sha256: candInv.new_sha256!,
                decision: 'approve',
                destination_zone: '90-Capabilities',
              },
            ],
            false
          ),
        /hard-invariant/
      );

      const batch = await curator.triageInboxBatch(
        [
          {
            target_id: 'ring0:cand-approve',
            expected_sha256: candApprove.new_sha256!,
            decision: 'approve',
            destination_zone: '80-Domains',
          },
          {
            target_id: 'ring0:cand-edit',
            expected_sha256: candEdit.new_sha256!,
            decision: 'edit',
            destination_zone: '80-Domains',
            edited_frontmatter: { title: 'Edited Circuit Guidance' },
            edited_body: 'Edited and refined guideline.\n',
          },
          {
            target_id: 'ring0:cand-merge',
            expected_sha256: candMerge.new_sha256!,
            decision: 'merge',
            merge_into_id: targetPrimary.doc_key!,
          },
          {
            target_id: 'ring0:cand-reject',
            expected_sha256: candReject.new_sha256!,
            decision: 'reject',
          },
        ],
        false
      );

      assert.equal(batch.dry_run, false);
      assert.equal(batch.applied_keys.length, 4);
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'cand-approve.md')), true);
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'cand-edit.md')), true);
      assert.equal(fs.existsSync(path.join(root, '99-Archive', 'cand-merge.md')), true);
      assert.equal(fs.existsSync(path.join(root, '05-Inbox', 'cand-reject.md')), false);

      const mergedDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/retry-standard.md');
      assert.ok(mergedDoc.body.includes('Add random jitter'));
    } finally {
      curator.close();
    }
  });

  it('detects >180d zero-recall decay while skipping recalled cards and hard-invariants', async () => {
    const fixedNow = new Date('2026-12-03T00:00:00Z');
    const { root } = createAuditPalace(fixedNow);
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => fixedNow });
    try {
      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'stale-200d',
          type: 'domain',
          title: 'Stale Card 200d',
          updated: '2026-05-01',
          summary: 'Old card with zero recall.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'No one read this for 200 days.\n',
      });
      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'recalled-200d',
          type: 'domain',
          title: 'Recalled Old Card',
          updated: '2026-05-01',
          summary: 'Old updated date but recently recalled.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Frequently consulted.\n',
      });
      await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'invariant-300d',
          type: 'principle',
          title: 'Core Invariant',
          updated: '2026-01-01',
          summary: 'Protected invariant never flagged for decay.',
          policy_level: 'hard-invariant',
        },
        body: 'Always uphold core security invariants.\n',
      });
      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'fresh-30d',
          type: 'domain',
          title: 'Fresh Card',
          updated: '2026-11-15',
          summary: 'Recently updated.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Fresh content.\n',
      });

      recordRecallEvent(curator.context.telemetry, {
        ts: '2026-11-25T10:00:00Z',
        tool_name: 'pcos_inspect',
        query_text: 'recalled',
        token_cost: 50,
        latency_ms: 2,
        hits: [{ doc_key: 'ring0:recalled-200d', rank: 1 }],
      });

      const decay = await curator.curate({ action: 'decay_audit' });
      assert.equal(validateMcpToolOutput('pcos_curate', decay).ok, true);
      assert.deepEqual(decay.affected_keys, ['ring0:stale-200d']);
    } finally {
      curator.close();
    }
  });

  it('runs anchor_audit, dedup_scan, and health_score diagnostics accurately', async () => {
    const fixedNow = new Date('2026-12-03T00:00:00Z');
    const { root, repoRoot } = createAuditPalace(fixedNow);
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      defaultRepoRoot: repoRoot,
      nowProvider: () => fixedNow,
    });
    try {
      await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'crc-memory',
          type: 'memory',
          title: 'CRC16 Function Contract',
          summary: 'computeCrc16 computes checksum over input buffer.',
          code_anchors: [
            { repo_id: 'alpha', file: 'src/crc.ts', symbol: 'computeCrc16', signature_hash: 'deadbeef1234' },
          ],
          links: ['ring0:missing-target'],
          ext: { routing: { project_slug: 'alpha' } },
        },
        body: 'Verified via unit test: computeCrc16 handles empty buffer vs 4-byte payload in src/crc.ts.\n',
      });

      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'dup-one',
          type: 'domain',
          title: 'Identical Guideline',
          summary: 'Exact duplicate body test.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Shared identical body text.\n',
      });
      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'dup-two',
          type: 'domain',
          title: 'Identical Guideline Copy',
          summary: 'Exact duplicate body test copy.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Shared identical body text.\n',
      });

      const anchors = await curator.curate({ action: 'anchor_audit' });
      assert.equal(validateMcpToolOutput('pcos_curate', anchors).ok, true);
      assert.deepEqual(anchors.affected_keys, ['ring0:crc-memory']);

      const dedup = await curator.curate({ action: 'dedup_scan' });
      assert.equal(validateMcpToolOutput('pcos_curate', dedup).ok, true);
      assert.equal((dedup.findings?.length ?? 0) >= 1, true);

      const health = await curator.curate({ action: 'health_score' });
      assert.equal(validateMcpToolOutput('pcos_curate', health).ok, true);
      const report = health.findings?.[0] as Record<string, unknown>;
      assert.equal(report['broken_links'], 1);
      assert.equal(report['stale_anchors'], 1);
      assert.equal(report['duplicate_pairs'], 1);
      assert.equal(typeof report['score'], 'number');
      assert.equal((report['score'] as number) < 100, true);
    } finally {
      curator.close();
    }
  });

  it('surfaces branch-mismatched anchors in anchor_audit without penalizing health_score', async () => {
    const fixedNow = new Date('2026-12-09T00:00:00Z');
    const { root, repoRoot } = createAuditPalace(fixedNow);
    const git = (...args: string[]) => execFileSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
    for (const args of [['init', '-b', 'main'], ['config', 'user.email', 'dev@example.com'], ['config', 'user.name', 'Dev User'], ['add', '.'], ['commit', '-m', 'init main'], ['checkout', '-b', 'feature/v2']]) git(...args);
    fs.writeFileSync(path.join(repoRoot, 'src', 'WorkerService.cs'), 'public class WorkerService {\n  public int Run() => 7;\n}\n', 'utf8');
    git('add', '.');
    git('commit', '-m', 'add csharp worker');
    const fp = extractSymbolFingerprint(repoRoot, 'src/WorkerService.cs#WorkerService.Run');
    assert.ok(fp);

    const curator = CuratorEngine.open(root, { enableWatcher: false, defaultRepoRoot: repoRoot, nowProvider: () => fixedNow });
    try {
      const proposed = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        frontmatter: { id: 'worker-branch-mem', type: 'memory', title: 'WorkerService Run Behavior', summary: 'Verified on feature/v2 branch.', code_anchors: [toCodeAnchor('alpha', fp, 'feature/v2')], ext: { routing: { project_slug: 'alpha' } } },
        body: 'Verified via unit test: WorkerService.Run returns 7 on feature/v2 vs default 0 in src/WorkerService.cs.\n',
      });
      assert.equal(proposed.status, 'applied');
      git('checkout', 'main');

      const audit = await curator.curate({ action: 'anchor_audit' });
      assert.equal(validateMcpToolOutput('pcos_curate', audit).ok, true);
      assert.deepEqual(audit.affected_keys, ['ring0:worker-branch-mem']);
      assert.ok(audit.summary.includes('branch-mismatch'));
      assert.equal((audit.findings?.[0] as Record<string, unknown>)['has_drift'], false);

      const health = await curator.curate({ action: 'health_score' });
      assert.equal((health.findings?.[0] as Record<string, unknown>)['stale_anchors'], 0);
    } finally {
      curator.close();
    }
  });

  it('surfaces same-branch line-shifted (moved) anchors in anchor_audit without penalizing health_score (DEF-005)', async () => {
    const fixedNow = new Date('2026-12-13T00:00:00Z');
    const { root, repoRoot } = createAuditPalace(fixedNow);
    const fp = extractSymbolFingerprint(repoRoot, 'src/crc.ts#computeCrc16');
    assert.ok(fp);

    const curator = CuratorEngine.open(root, { enableWatcher: false, defaultRepoRoot: repoRoot, nowProvider: () => fixedNow });
    try {
      const proposed = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        project_slug: 'alpha',
        frontmatter: {
          id: 'crc-moved-mem',
          type: 'memory',
          title: 'CRC16 Line Shift',
          summary: 'Same-branch line shift should not penalize health_score.',
          code_anchors: [toCodeAnchor('alpha', fp)],
        },
        body: 'Verified via unit test: computeCrc16 handles empty buffer (0) vs 4-byte payload (4) in src/crc.ts.\n',
      });
      assert.equal(proposed.status, 'applied');

      // Shift lines downward without changing function signature
      fs.writeFileSync(
        path.join(repoRoot, 'src', 'crc.ts'),
        '// header line 1\n// header line 2\nexport function computeCrc16(buf: Uint8Array): number {\n  return buf.length;\n}\n',
        'utf8'
      );

      const audit = await curator.curate({ action: 'anchor_audit' });
      assert.equal(validateMcpToolOutput('pcos_curate', audit).ok, true);
      assert.deepEqual(audit.affected_keys, ['ring0:crc-moved-mem']);
      assert.ok(audit.summary.includes('line-shift only'), `Unexpected summary: ${audit.summary}`);
      const finding = audit.findings?.[0] as Record<string, unknown>;
      assert.equal(finding['overall_status'], 'moved');
      assert.equal(finding['has_drift'], false);

      const health = await curator.curate({ action: 'health_score' });
      const report = health.findings?.[0] as Record<string, unknown>;
      assert.equal(report['stale_anchors'], 0);
      assert.equal(report['score'], 100);
    } finally {
      curator.close();
    }
  });
});
