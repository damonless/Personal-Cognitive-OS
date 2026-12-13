import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { validateMcpToolOutput } from '@pcos/contracts';
import { CuratorEngine, renderCatalogCard4Line, routeAuthority } from '@pcos/curator';

const tempDirs: string[] = [];

function createTempPalace(): { root: string; repoRoot: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-curator-lib-'));
  tempDirs.push(dir);
  const palaceRoot = path.join(dir, 'palace');
  const repoRoot = path.join(dir, 'repo');
  for (const zone of ['05-Inbox', '05-Inbox/incoming', '10-Self', '50-Research', '70-Projects', '80-Domains', '90-Capabilities', '99-Archive']) {
    fs.mkdirSync(path.join(palaceRoot, zone), { recursive: true });
  }
  fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(repoRoot, 'src', 'engine.ts'),
    'export function initEngine(mode: string): boolean {\n  return mode.length > 0;\n}\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceRoot, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: test-palace',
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
  return { root: palaceRoot, repoRoot };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator Dual-Brain Librarian primitives', () => {
  it('routes all 4 authority channels deterministically', () => {
    const humanPending = routeAuthority({
      source_channel: 'human_fed',
      doc_id: 'dma-notes',
      frontmatter: { type: 'research' },
    });
    assert.equal(humanPending.target_zone, '50-Research');
    assert.equal(humanPending.requires_confirmation, true);
    assert.equal(humanPending.quarantined_inbox, false);

    const aiSafe = routeAuthority({
      source_channel: 'ai_distilled',
      doc_id: 'distilled-pattern',
      frontmatter: { type: 'rule' },
    });
    assert.equal(aiSafe.target_rel_path, '05-Inbox/distilled-pattern.md');
    assert.equal(aiSafe.effective_status, 'inbox');
    assert.equal(aiSafe.quarantined_inbox, true);

    const aiBypass = routeAuthority({
      source_channel: 'ai_distilled',
      doc_id: 'bypass-rule',
      requested_zone: '90-Capabilities',
      frontmatter: { type: 'rule' },
    });
    assert.ok(aiBypass.bypass_violation_reason);

    const codeMem = routeAuthority({
      source_channel: 'verified_code_memory',
      doc_id: 'engine-invariant',
      project_slug: 'alpha',
      frontmatter: { type: 'memory' },
    });
    assert.equal(codeMem.target_rel_path, '70-Projects/alpha/memories/engine-invariant.md');

    const pref = routeAuthority({
      source_channel: 'explicit_preference',
      doc_id: 'concise-replies',
      frontmatter: { type: 'preference' },
    });
    assert.equal(pref.target_rel_path, '10-Self/concise-replies.md');
  });

  it('probes SHA-256 duplicates, renders 4-line catalog cards, and enforces human confirmation vs --auto', async () => {
    const { root } = createTempPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const firstProbe = await curator.probeIngest({
        title: 'CAN FD Arbitration Guide',
        summary: 'Timing rules for CAN FD arbitration phase.',
        body: '# CAN FD Arbitration Guide\n\nKeep sample point at 80 percent during arbitration.\n',
        type: 'research',
        tags: ['can-fd', 'bus'],
      });
      assert.equal(firstProbe.recommended_op, 'create');
      assert.equal(firstProbe.duplicate_found, false);
      assert.equal(renderCatalogCard4Line(firstProbe.catalog_card).split('\n').length, 4);

      const pending = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        frontmatter: {
          id: 'can-fd-guide',
          type: 'research',
          title: 'CAN FD Arbitration Guide',
          summary: 'Timing rules for CAN FD arbitration phase.',
          tags: ['can-fd', 'bus'],
        },
        body: '# CAN FD Arbitration Guide\n\nKeep sample point at 80 percent during arbitration.\n',
      });
      assert.equal(validateMcpToolOutput('pcos_propose', pending).ok, true);
      assert.equal(pending.status, 'pending_confirmation');
      assert.ok(pending.catalog_card);
      assert.equal(fs.existsSync(path.join(root, '50-Research', 'can-fd-guide.md')), false);

      const applied = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'can-fd-guide',
          type: 'research',
          title: 'CAN FD Arbitration Guide',
          summary: 'Timing rules for CAN FD arbitration phase.',
          tags: ['can-fd', 'bus'],
        },
        body: '# CAN FD Arbitration Guide\n\nKeep sample point at 80 percent during arbitration.\n',
      });
      assert.equal(validateMcpToolOutput('pcos_propose', applied).ok, true);
      assert.equal(applied.status, 'applied');
      assert.equal(fs.existsSync(path.join(root, '50-Research', 'can-fd-guide.md')), true);

      const dupProbe = await curator.probeIngest({
        title: 'CAN FD Arbitration Guide',
        summary: 'Timing rules for CAN FD arbitration phase.',
        body: '# CAN FD Arbitration Guide\n\nKeep sample point at 80 percent during arbitration.\n',
        type: 'research',
      });
      assert.equal(dupProbe.duplicate_found, true);
      assert.equal(dupProbe.recommended_op, 'update');
      assert.equal(dupProbe.exact_match?.doc_key, 'ring0:can-fd-guide');
    } finally {
      curator.close();
    }
  });

  it('quarantines ai_distilled knowledge in 05-Inbox and blocks direct writes to 80-Domains or 90-Capabilities', async () => {
    const { root } = createTempPalace();
    fs.writeFileSync(path.join(root, '05-Inbox', 'incoming', 'raw-paper.pdf'), 'stub', 'utf8');
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const quarantined = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'retry-backoff-rule',
          type: 'rule',
          title: 'Use Bounded Exponential Backoff',
          summary: 'Bound retry delays with jitter across flaky IO links.',
        },
        body: 'Always bound exponential backoff retries with explicit jitter.\n',
      });
      assert.equal(validateMcpToolOutput('pcos_propose', quarantined).ok, true);
      assert.equal(quarantined.status, 'quarantined_inbox');
      assert.equal(fs.existsSync(path.join(root, '05-Inbox', 'retry-backoff-rule.md')), true);

      const bypass = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'bypass-attempt',
          type: 'rule',
          title: 'Attempt Direct Domain Write',
          summary: 'Should be rejected when bypassing 05-Inbox.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Always enforce deterministic schema validation.\n',
      });
      assert.equal(validateMcpToolOutput('pcos_propose', bypass).ok, true);
      assert.equal(bypass.status, 'rejected');
      assert.equal(bypass.error?.code, 'PCOS_ERR_GATED_RW_DENIED');
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'bypass-attempt.md')), false);

      const triage = await curator.curate({ action: 'inbox_triage', dry_run: true });
      assert.equal(validateMcpToolOutput('pcos_curate', triage).ok, true);
      assert.equal(triage.affected_keys?.includes('ring0:retry-backoff-rule'), true);
      assert.ok(triage.summary.includes('1 incoming file'));
    } finally {
      curator.close();
    }
  });

  it('requires code_anchors and contrastive empirical evidence for verified_code_memory', async () => {
    const { root, repoRoot } = createTempPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false, defaultRepoRoot: repoRoot });
    try {
      const missingEvidence = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'engine-check-bad',
          type: 'memory',
          title: 'Engine Init Memory',
          summary: 'Missing grounded evidence should fail gate.',
          code_anchors: [{ repo_id: 'alpha', file: 'src/engine.ts', symbol: 'initEngine' }],
        },
        body: 'Looks ok maybe.\n',
      });
      assert.equal(missingEvidence.status, 'rejected');
      assert.equal(missingEvidence.error?.code, 'PCOS_ERR_SCHEMA_INVALID');

      const okMemory = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        frontmatter: {
          id: 'engine-check-ok',
          type: 'memory',
          title: 'Engine Init Validation',
          summary: 'initEngine rejects empty mode strings deterministically.',
          code_anchors: [{ repo_id: 'alpha', file: 'src/engine.ts', symbol: 'initEngine' }],
          ext: { routing: { project_slug: 'alpha' } },
        },
        body: 'Verified via unit test (src/engine.ts#initEngine): passing "" returned false vs non-empty mode returned true.\n',
      });
      assert.equal(okMemory.status, 'applied');
      assert.equal(
        fs.existsSync(path.join(root, '70-Projects', 'alpha', 'memories', 'engine-check-ok.md')),
        true
      );

      // Top-level project_slug decouples palace dir from code_anchors[0].repo_id (DEF-003)
      const decoupled = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        project_slug: 'custom-palace-slug',
        frontmatter: {
          id: 'engine-check-decoupled',
          type: 'memory',
          title: 'Decoupled Project Slug Memory',
          summary: 'initEngine handles decoupled project_slug routing.',
          code_anchors: [{ repo_id: 'alpha', file: 'src/engine.ts', symbol: 'initEngine' }],
        },
        body: 'Verified via unit test (src/engine.ts#initEngine): passing "" returned false vs non-empty mode returned true.\n',
      });
      assert.equal(decoupled.status, 'applied');
      assert.equal(
        fs.existsSync(path.join(root, '70-Projects', 'custom-palace-slug', 'memories', 'engine-check-decoupled.md')),
        true
      );

      const superseded = await curator.propose({
        op: 'supersede',
        source_channel: 'verified_code_memory',
        supersedes_id: decoupled.doc_key!,
        target_id: decoupled.doc_key!,
        expected_sha256: decoupled.new_sha256!,
        project_slug: 'custom-palace-slug',
        frontmatter: {
          id: 'engine-check-decoupled-v2',
          type: 'memory',
          title: 'Decoupled Project Slug Memory v2',
          summary: 'Supersede also honors top-level project_slug.',
          code_anchors: [{ repo_id: 'alpha', file: 'src/engine.ts', symbol: 'initEngine' }],
        },
        body: 'Verified via unit test (src/engine.ts#initEngine): passing "" returned false vs non-empty mode returned true (v2).\n',
      });
      assert.equal(superseded.status, 'applied');
      assert.equal(
        fs.existsSync(path.join(root, '70-Projects', 'custom-palace-slug', 'memories', 'engine-check-decoupled-v2.md')),
        true
      );

      const badSlug = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        project_slug: '../escape',
        frontmatter: { id: 'bad-slug-mem', type: 'memory', title: 'Bad', summary: 'Bad slug.' },
        body: 'Verified via unit test: rejected.\n',
      });
      assert.equal(badSlug.status, 'rejected');
      assert.equal(badSlug.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
    } finally {
      curator.close();
    }
  });
});
