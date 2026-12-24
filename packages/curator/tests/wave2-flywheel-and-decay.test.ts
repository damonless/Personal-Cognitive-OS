import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { extractSymbolFingerprint, toCodeAnchor } from '@pcos/anchor-ast';
import { validateMcpToolOutput } from '@pcos/contracts';
import { CuratorEngine, type ReflectBriefReport } from '@pcos/curator';
import { estimateTokens } from '@pcos/index-engine';
import { captureWriteSnapshot, recordGateEvent, recordRecallEvent } from '@pcos/telemetry';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    const d = tempDirs.pop();
    if (d && fs.existsSync(d)) fs.rmSync(d, { recursive: true, force: true });
  }
});

function writeCard(filePath: string, fmLines: readonly string[], body: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, ['---', ...fmLines, '---', body, ''].join('\n'), 'utf8');
}

function createMultiMountFixture(): { root: string; repoDir: string; ring0Root: string; empRoot: string; pubRoot: string; roRoot: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-w2-curator-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const ring0Root = path.join(root, '00-Personal');
  const empRoot = path.join(root, '20-Employer');
  const pubRoot = path.join(root, '30-Public');
  const roRoot = path.join(root, '40-ReadOnly');
  const repoDir = path.join(dir, 'sample-repo');

  for (const p of [
    path.join(ring0Root, '05-Inbox'),
    path.join(ring0Root, '10-Self'),
    path.join(ring0Root, '70-Projects', 'alpha-repo', 'memories'),
    path.join(ring0Root, '80-Domains'),
    path.join(empRoot, 'inbox'),
    path.join(empRoot, 'domains'),
    path.join(empRoot, 'projects', 'emp-repo', 'memories'),
    path.join(pubRoot, 'inbox'),
    path.join(pubRoot, 'domains'),
    path.join(pubRoot, 'projects', 'pub-repo', 'memories'),
    path.join(roRoot, 'domains'),
    path.join(root, '.pcos'),
    path.join(repoDir, 'src'),
  ]) {
    fs.mkdirSync(p, { recursive: true });
  }

  fs.writeFileSync(
    path.join(repoDir, 'src', 'cache.ts'),
    'export function flushCacheLine(addr: number): number {\n  return addr;\n}\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: wave2-flywheel-test',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'asset_policy:',
      '  employer_allowed_schemes: [local]',
      '  personal_allowed_schemes: [local]',
      '  public_allowed_schemes: [local]',
      '  max_git_file_bytes: 2097152',
      'mounts:',
      '  - id: emp-pack',
      '    enabled: true',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    visibility: employer',
      '    rel_path: 20-Employer',
      '    inbox_dir: inbox',
      '    projects_dir: projects',
      '    repo_ids: [emp-repo]',
      '    write_whitelist: [inbox/**, domains/**, projects/**]',
      '    write_schema_validator: core-frontmatter',
      '  - id: pub-pack',
      '    enabled: true',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    visibility: public',
      '    rel_path: 30-Public',
      '    inbox_dir: inbox',
      '    projects_dir: projects',
      '    repo_ids: [pub-repo]',
      '    write_whitelist: [inbox/**, domains/**, projects/**]',
      '    write_schema_validator: core-frontmatter',
      '  - id: ro-ref',
      '    enabled: true',
      '    ring: ring-2',
      '    mode: ro',
      '    visibility: public',
      '    rel_path: 40-ReadOnly',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '  decay_audit_days: 180',
      '',
    ].join('\n'),
    'utf8'
  );

  return { root, repoDir, ring0Root, empRoot, pubRoot, roRoot };
}

describe('W2-3 decay_audit batch telemetry, recall_only mode, and 14-day grace period', () => {
  it('preserves bit-exact default activity mode compatibility including freshly proposed old-updated cards', async () => {
    const { root, roRoot } = createMultiMountFixture();
    writeCard(
      path.join(roRoot, 'domains', 'ro-old.md'),
      ['id: ro-old', 'type: domain', 'title: RO Old Doc', 'status: active', 'updated: 2024-01-01', 'visibility: public', 'summary: Old readonly reference doc.'],
      '# RO Old\n'
    );
    let now = new Date('2026-12-20T12:00:00Z');
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => now });
    try {
      const oldProposed = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'legacy-imported',
          type: 'note',
          title: 'Legacy Imported Note',
          status: 'active',
          updated: '2025-01-01',
          summary: 'Old updated date proposed today must still trigger activity decay.',
        },
        body: '# Legacy\n',
      });
      assert.equal(oldProposed.status, 'applied');

      await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'fresh-note',
          type: 'note',
          title: 'Fresh Note',
          status: 'active',
          updated: '2026-12-10',
          summary: 'Recently updated note spared by activity mode.',
        },
        body: '# Fresh\n',
      });

      const findings = await curator.runDecayAudit();
      assert.deepEqual(findings.map((f) => f.doc_key), ['ring0:legacy-imported']);
      assert.deepEqual(
        Object.keys(findings[0]!).sort(),
        ['days_idle', 'doc_key', 'hit_count', 'last_recalled_at', 'policy_level', 'recommended_actions', 'rel_path', 'status', 'title', 'updated_at']
      );

      // Explicit target_mount scans ro-ref even without include_ro
      const roFindings = await curator.runDecayAudit({ target_mount: 'ro-ref' });
      assert.deepEqual(roFindings.map((f) => f.doc_key), ['ro-ref:ro-old']);

      const badMount = await curator.curate({ action: 'decay_audit', target_mount: 'missing-mount' });
      assert.equal(badMount.error?.code, 'PCOS_ERR_NOT_FOUND');
    } finally {
      curator.close();
    }
  });

  it('detects batch-edited sleeping cards in recall_only mode while honoring 14-day new-card grace period', async () => {
    const { root, ring0Root } = createMultiMountFixture();
    const dayMs = 86_400_000;
    const baseMs = Date.now();
    const recentDate = new Date(baseMs + 2 * dayMs).toISOString().slice(0, 10);
    // 1. Card recalled 250 days ago, but batch-edited recently
    writeCard(
      path.join(ring0Root, '80-Domains', 'recalled-long-ago.md'),
      ['id: recalled-long-ago', 'type: domain', 'title: Recalled Long Ago', 'status: active', `updated: ${recentDate}`, 'summary: Batch formatted recently but unused for >250d.'],
      '# Recalled Long Ago\n'
    );
    // 2. Card never recalled, originally snapshotted 45 days ago, batch-edited recently
    writeCard(
      path.join(ring0Root, '80-Domains', 'zero-hit-veteran.md'),
      ['id: zero-hit-veteran', 'type: domain', 'title: Zero Hit Veteran', 'status: active', `updated: ${recentDate}`, 'summary: Snapshotted 45d ago with zero recalls.'],
      '# Zero Hit Veteran\n'
    );
    // 3. Card recalled 5 days ago with old updated date
    writeCard(
      path.join(ring0Root, '80-Domains', 'actively-recalled.md'),
      ['id: actively-recalled', 'type: domain', 'title: Actively Recalled', 'status: active', 'updated: 2025-01-01', 'summary: Old text but recalled recently.'],
      '# Actively Recalled\n'
    );

    let now = new Date(baseMs);
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => now });
    try {
      await curator.context.index.sync();
      recordRecallEvent(curator.context.telemetry, {
        tool_name: 'pcos_inspect',
        query_text: 'ring0:recalled-long-ago',
        token_cost: 50,
        latency_ms: 2,
        ts: new Date(baseMs - 260 * dayMs).toISOString(),
        hits: [{ doc_key: 'ring0:recalled-long-ago', rank: 1 }],
      });
      recordRecallEvent(curator.context.telemetry, {
        tool_name: 'pcos_inspect',
        query_text: 'ring0:actively-recalled',
        token_cost: 50,
        latency_ms: 2,
        ts: new Date(baseMs - 5 * dayMs).toISOString(),
        hits: [{ doc_key: 'ring0:actively-recalled', rank: 1 }],
      });
      captureWriteSnapshot(curator.context.telemetry, {
        doc_key: 'ring0:zero-hit-veteran',
        abs_path: path.join(ring0Root, '80-Domains', 'zero-hit-veteran.md'),
        op_type: 'create',
        ts: new Date(baseMs - 42 * dayMs).toISOString(),
      });

      // 4. Brand-new zero-recall card created at baseMs; audit evaluated at baseMs + 3d (inside 14d grace period)
      const createdNew = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'brand-new-card',
          type: 'note',
          title: 'Brand New Card',
          status: 'active',
          updated: new Date(baseMs).toISOString().slice(0, 10),
          summary: 'Created 3 days ago relative to audit, inside 14-day grace period.',
        },
        body: '# Brand New\n',
      });
      assert.equal(createdNew.status, 'applied');

      now = new Date(baseMs + 3 * dayMs + 60_000);
      // Activity mode is completely blinded by recent updated dates
      const activityFindings = await curator.runDecayAudit({ decay_mode: 'activity' });
      assert.deepEqual(activityFindings.map((f) => f.doc_key), []);

      // recall_only mode catches both batch-edited sleeping cards while sparing brand-new-card and actively-recalled
      const recallFindings = await curator.runDecayAudit({ decay_mode: 'recall_only', grace_days: 14 });
      assert.deepEqual(
        recallFindings.map((f) => f.doc_key),
        ['ring0:recalled-long-ago', 'ring0:zero-hit-veteran']
      );
      assert.equal(recallFindings[0]?.days_idle, 263);
      assert.equal(recallFindings[1]?.days_idle, 45);

      // With grace_days: 0, even the 3-day-old zero-recall card is detected immediately
      const zeroGrace = await curator.runDecayAudit({ decay_mode: 'recall_only', grace_days: 0 });
      assert.ok(zeroGrace.some((f) => f.doc_key === 'ring0:brand-new-card' && f.days_idle === 3));

      // Once clock advances beyond 14 days (baseMs + 16d), brand-new-card is detected under default grace_days: 14
      now = new Date(baseMs + 16 * dayMs);
      const afterGrace = await curator.runDecayAudit({ decay_mode: 'recall_only', grace_days: 14 });
      assert.ok(afterGrace.some((f) => f.doc_key === 'ring0:brand-new-card'));
    } finally {
      curator.close();
    }
  });
});

describe('W2-5 reflect_brief 4-section synthesis, cross-confidentiality isolation, and <1500t budget', () => {
  it('synthesizes all 4 sections read-only and enforces sub-mount zero-hit redaction & mount isolation', async () => {
    const { root, repoDir, ring0Root, empRoot, pubRoot } = createMultiMountFixture();
    const fp = extractSymbolFingerprint(repoDir, 'src/cache.ts#flushCacheLine');
    assert.ok(fp);
    const anchor = toCodeAnchor('alpha-repo', fp);

    // Mutate source signature AFTER capturing anchor so anchor_audit flags drift!
    fs.writeFileSync(
      path.join(repoDir, 'src', 'cache.ts'),
      'export function flushCacheLine(addr: number, len: number): number {\n  return addr + len;\n}\n',
      'utf8'
    );

    // Ring 2 personal cards:
    // 1) grounded via case link + code anchor (drifted)
    writeCard(
      path.join(ring0Root, '80-Domains', 'dma-coherency.md'),
      [
        'id: dma-coherency',
        'type: domain',
        'title: DMA Cache Coherency Rules',
        'status: active',
        'updated: 2026-10-01',
        'visibility: personal',
        'tags: [dma, cache]',
        'summary: Flush DMA cache lines before peripheral transfer.',
      ],
      '# DMA Cache Coherency\n'
    );
    // 2) grounded via asset_refs + code_anchors
    writeCard(
      path.join(ring0Root, '80-Domains', 'spi-timing.md'),
      [
        'id: spi-timing',
        'type: domain',
        'title: SPI Timing Spec',
        'status: active',
        'updated: 2026-12-15',
        'visibility: personal',
        'asset_refs:',
        '  - "local://${COLD_ASSETS}/specs/spi.pdf"',
        'summary: SPI clock polarity and setup time.',
        `code_anchors:\n  - repo_id: ${anchor.repo_id}\n    file: ${anchor.file}\n    symbol: ${anchor.symbol}\n    signature_hash: ${anchor.signature_hash ?? ''}`,
      ],
      '# SPI Timing\n'
    );
    // 3) ungrounded pure theory card + exact duplicate title card
    writeCard(
      path.join(ring0Root, '80-Domains', 'pure-theory.md'),
      ['id: pure-theory', 'type: domain', 'title: Abstract Queue Theory', 'status: active', 'updated: 2026-12-15', 'visibility: personal', 'summary: Pure theoretical note without cases, assets, or anchors.'],
      '# Abstract Queue Theory\n\nAlpha body.\n'
    );
    writeCard(
      path.join(ring0Root, '80-Domains', 'pure-theory-dup.md'),
      ['id: pure-theory-dup', 'type: domain', 'title: Abstract Queue Theory', 'status: active', 'updated: 2026-12-15', 'visibility: personal', 'summary: Duplicate title theoretical note.'],
      '# Abstract Queue Theory\n\nBeta body.\n'
    );

    // Ring 3 personal memories: 1 woven to ring0:dma-coherency, 2 unwoven sharing tag 'dma'
    writeCard(
      path.join(ring0Root, '70-Projects', 'alpha-repo', 'memories', 'woven-case.md'),
      ['id: woven-case', 'type: memory', 'title: Woven DMA Case', 'status: active', 'updated: 2026-12-15', 'tags: [dma]', 'links: [ring0:dma-coherency]', 'summary: Linked to ring-2 DMA principle.'],
      '# Woven Case\n'
    );
    writeCard(
      path.join(ring0Root, '70-Projects', 'alpha-repo', 'memories', 'unwoven-dma-1.md'),
      ['id: unwoven-dma-1', 'type: memory', 'title: Unwoven DMA Flush Bug', 'status: active', 'updated: 2026-12-15', 'tags: [dma, cache]', 'summary: DMA cache flush missing before RX descriptor ring.', `code_anchors:\n  - repo_id: ${anchor.repo_id}\n    file: ${anchor.file}\n    symbol: ${anchor.symbol}\n    signature_hash: ${anchor.signature_hash ?? ''}`],
      '# Unwoven DMA 1\n'
    );
    writeCard(
      path.join(ring0Root, '70-Projects', 'alpha-repo', 'memories', 'unwoven-dma-2.md'),
      ['id: unwoven-dma-2', 'type: memory', 'title: Unwoven DMA Descriptor Stall', 'status: active', 'updated: 2026-12-15', 'tags: [dma]', 'summary: DMA cache coherency stall on descriptor wrap.'],
      '# Unwoven DMA 2\n'
    );

    // Employer mount cards (also sharing title 'Abstract Queue Theory' & tag 'dma' to test cross-confidentiality isolation!)
    writeCard(
      path.join(empRoot, 'domains', 'emp-dma-rule.md'),
      ['id: emp-dma-rule', 'type: domain', 'title: Employer DMA Cache Rule', 'status: active', 'updated: 2026-12-15', 'visibility: employer', 'tags: [dma, cache]', 'summary: Internal employer DMA cache flush standard.'],
      '# Employer DMA Rule\n'
    );
    writeCard(
      path.join(empRoot, 'domains', 'emp-theory.md'),
      ['id: emp-theory', 'type: domain', 'title: Abstract Queue Theory', 'status: active', 'updated: 2026-12-15', 'visibility: employer', 'summary: Queueing markov latency equation specification.'],
      '# Queue Theory\n'
    );
    writeCard(
      path.join(empRoot, 'projects', 'emp-repo', 'memories', 'emp-unwoven.md'),
      ['id: emp-unwoven', 'type: memory', 'title: Employer DMA Incident', 'status: active', 'updated: 2026-12-15', 'visibility: employer', 'tags: [dma, cache]', 'summary: Employer unwoven DMA cache incident.'],
      '# Employer DMA Incident\n'
    );

    // Public mount cards
    writeCard(
      path.join(pubRoot, 'domains', 'pub-dma-primer.md'),
      ['id: pub-dma-primer', 'type: domain', 'title: Public DMA Primer', 'status: active', 'updated: 2026-12-15', 'visibility: public', 'tags: [dma]', 'summary: Public DMA cache primer.'],
      '# Public DMA Primer\n'
    );
    writeCard(
      path.join(pubRoot, 'projects', 'pub-repo', 'memories', 'pub-unwoven.md'),
      ['id: pub-unwoven', 'type: memory', 'title: Public DMA Example', 'status: active', 'updated: 2026-12-15', 'visibility: public', 'tags: [dma, cache]', 'summary: Public unwoven DMA cache example.'],
      '# Public DMA Example\n'
    );

    const now = new Date('2026-12-20T12:00:00Z');
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      nowProvider: () => now,
      repoRoots: { 'alpha-repo': repoDir },
    });
    try {
      await curator.context.index.sync();
      // Telemetry: secret personal zero-hit query, high-exposure personal doc & employer doc, gate events
      recordRecallEvent(curator.context.telemetry, {
        tool_name: 'pcos_search',
        query_text: 'secret-personal-medical-query',
        token_cost: 20,
        latency_ms: 1,
        ts: '2026-12-19T10:00:00.000Z',
        hits: [],
      });
      for (let i = 0; i < 3; i += 1) {
        recordRecallEvent(curator.context.telemetry, {
          tool_name: 'pcos_search',
          query_text: 'personal spi lookup',
          token_cost: 30,
          latency_ms: 1,
          ts: `2026-12-19T11:0${i}:00.000Z`,
          hits: [{ doc_key: 'ring0:spi-timing', rank: 1 }],
        });
        recordRecallEvent(curator.context.telemetry, {
          tool_name: 'pcos_search',
          query_text: 'employer dma lookup',
          token_cost: 30,
          latency_ms: 1,
          ts: `2026-12-19T12:0${i}:00.000Z`,
          hits: [{ doc_key: 'emp-pack:emp-dma-rule', rank: 1 }],
        });
      }
      recordGateEvent(curator.context.telemetry, {
        doc_key: 'ring0:pure-theory',
        action: 'create',
        gate_name: 'abstraction-gate',
        verdict: 'warn',
        reason_code: 'GATE_1_5_WARN',
        ts: '2026-12-19T13:00:00.000Z',
      });
      recordGateEvent(curator.context.telemetry, {
        doc_key: 'emp-pack:emp-theory',
        action: 'create',
        gate_name: 'confidentiality-gate',
        verdict: 'block',
        reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
        ts: '2026-12-19T14:00:00.000Z',
      });

      const snapBefore = (curator.context.telemetry.sqlite.prepare('SELECT COUNT(*) AS c FROM write_snapshots').get() as { c: number }).c;

      // 1) Sub-mount view: target_mount = 'emp-pack'
      const empOut = await curator.curate({ action: 'reflect_brief', target_mount: 'emp-pack' });
      assert.equal(validateMcpToolOutput('pcos_curate', empOut).ok, true);
      assert.equal(empOut.dry_run, true);
      const empReport = empOut.findings?.[0] as unknown as ReflectBriefReport;
      assert.equal(empReport.sub_mount_view, true);
      assert.deepEqual(empReport.scoped_mount_ids, ['emp-pack']);
      // Zero-hit raw queries MUST be redacted in multi-mount sub-mount view!
      assert.equal(empReport.telemetry_blindspots.zero_hit_queries_redacted, true);
      assert.deepEqual(empReport.telemetry_blindspots.zero_hit_queries, []);
      assert.equal(empReport.telemetry_blindspots.zero_hit_event_count, 1);
      assert.equal(empReport.telemetry_blindspots.zero_hit_query_count, 1);
      const serializedEmp = JSON.stringify(empOut);
      assert.equal(serializedEmp.includes('secret-personal-medical-query'), false);
      assert.equal(serializedEmp.includes('ring0:'), false);
      assert.equal(serializedEmp.includes('pub-pack:'), false);
      assert.deepEqual(
        empReport.telemetry_blindspots.high_exposure_zero_inspect_docs.map((d) => d.doc_key),
        ['emp-pack:emp-dma-rule']
      );
      assert.deepEqual(
        empReport.telemetry_blindspots.high_exposure_zero_inspect_queries.map((q) => q.query_text),
        ['employer dma lookup']
      );
      assert.equal(empReport.telemetry_blindspots.gate_summary.warn_count, 0);
      assert.equal(empReport.telemetry_blindspots.gate_summary.block_count, 1);
      assert.equal(empReport.drift_and_supersede_candidates.total_supersede_pairs, 0);
      assert.deepEqual(empReport.unwoven_ring3_clusters.clusters[0]?.suggested_ring2_keys, ['emp-pack:emp-dma-rule']);

      // 2) Sub-mount view: target_mount = 'pub-pack' (must never recommend personal or employer ring-2!)
      const pubOut = await curator.curate({ action: 'reflect_brief', target_mount: 'pub-pack' });
      const pubReport = pubOut.findings?.[0] as unknown as ReflectBriefReport;
      assert.equal(pubReport.telemetry_blindspots.zero_hit_queries_redacted, true);
      assert.deepEqual(pubReport.unwoven_ring3_clusters.clusters[0]?.suggested_ring2_keys, ['pub-pack:pub-dma-primer']);
      assert.equal(JSON.stringify(pubOut).includes('ring0:'), false);
      assert.equal(JSON.stringify(pubOut).includes('emp-pack:'), false);

      // 3) Full-palace owner view: unredacted zero-hit queries & all 4 sections accurate, still zero cross-confidentiality mix
      const ownerOut = await curator.runReflectBrief();
      assert.equal(validateMcpToolOutput('pcos_curate', ownerOut).ok, true);
      assert.ok(estimateTokens(JSON.stringify(ownerOut)) < 1500);
      const ownerReport = ownerOut.findings?.[0] as unknown as ReflectBriefReport;
      assert.equal(ownerReport.sub_mount_view, false);
      assert.equal(ownerReport.telemetry_blindspots.zero_hit_queries_redacted, false);
      assert.deepEqual(
        ownerReport.telemetry_blindspots.zero_hit_queries.map((q) => q.query_text),
        ['secret-personal-medical-query']
      );

      // Section 1: 4 unwoven ring-3 docs total (2 personal, 1 employer, 1 public); woven-case excluded!
      assert.equal(ownerReport.unwoven_ring3_clusters.total_unwoven_ring3_docs, 4);
      const personalCluster = ownerReport.unwoven_ring3_clusters.clusters.find((c) => c.cluster_key === 'personal:dma');
      assert.ok(personalCluster);
      assert.equal(personalCluster.doc_count, 2);
      assert.deepEqual(personalCluster.doc_keys, ['ring0:unwoven-dma-1', 'ring0:unwoven-dma-2']);
      assert.equal(personalCluster.suggested_ring2_keys.some((k) => k.startsWith('emp-pack:')), false);
      const empCluster = ownerReport.unwoven_ring3_clusters.clusters.find((c) => c.cluster_key === 'employer:dma');
      assert.ok(empCluster);
      assert.equal(empCluster.suggested_ring2_keys.some((k) => k.startsWith('ring0:')), false);

      // Section 2: ring2_grounding_coverage (4 ring0 + 2 emp-pack + 1 pub-pack = 7 active non-hub ring-2 docs)
      assert.equal(ownerReport.ring2_grounding_coverage.total_ring2_docs, 7);
      assert.equal(ownerReport.ring2_grounding_coverage.with_cases, 1); // ring0:dma-coherency
      assert.equal(ownerReport.ring2_grounding_coverage.with_asset_refs, 1); // ring0:spi-timing
      assert.equal(ownerReport.ring2_grounding_coverage.with_code_anchors, 1); // ring0:spi-timing
      assert.equal(ownerReport.ring2_grounding_coverage.ungrounded, 5);
      assert.equal(ownerReport.ring2_grounding_coverage.grounded_ratio, Number((2 / 7).toFixed(4)));

      // Section 3: drifted anchors (ring0:spi-timing & ring0:unwoven-dma-1) & supersede_pairs (only personal pair, NEVER cross-confidentiality emp-theory!)
      assert.equal(ownerReport.drift_and_supersede_candidates.total_drifted_anchors, 2);
      assert.deepEqual(
        ownerReport.drift_and_supersede_candidates.drifted_anchors.map((d) => d.doc_key).sort(),
        ['ring0:spi-timing', 'ring0:unwoven-dma-1']
      );
      assert.equal(ownerReport.drift_and_supersede_candidates.total_supersede_pairs, 1);
      assert.deepEqual(
        [
          ownerReport.drift_and_supersede_candidates.supersede_pairs[0]?.primary_key,
          ownerReport.drift_and_supersede_candidates.supersede_pairs[0]?.duplicate_key,
        ].sort(),
        ['ring0:pure-theory', 'ring0:pure-theory-dup']
      );

      // Section 4: dormant recall_only count (ring0:dma-coherency has updated 2026-10-01 > 14d ago & 0 hits)
      assert.equal(ownerReport.telemetry_blindspots.dormant_recall_only_count, 1);
      assert.deepEqual(ownerReport.telemetry_blindspots.dormant_doc_keys, ['ring0:dma-coherency']);

      // 4) Workspace active sub-mount view (activeIds subset without target_mount) vs owner_override: true
      const registry = curator.context.index.palace.config.registry;
      const origGetActive = registry.getActiveMountIds.bind(registry);
      (registry as { getActiveMountIds: () => readonly string[] }).getActiveMountIds = () => ['emp-pack'];
      try {
        const wsSubOut = await curator.curate({ action: 'reflect_brief' });
        const wsSubReport = wsSubOut.findings?.[0] as unknown as ReflectBriefReport;
        assert.equal(wsSubReport.sub_mount_view, true);
        assert.deepEqual(wsSubReport.scoped_mount_ids, ['emp-pack']);
        assert.equal(wsSubReport.telemetry_blindspots.zero_hit_queries_redacted, true);
        assert.deepEqual(wsSubReport.telemetry_blindspots.zero_hit_queries, []);

        const overrideOut = await curator.curate({ action: 'reflect_brief', owner_override: true });
        const overrideReport = overrideOut.findings?.[0] as unknown as ReflectBriefReport;
        assert.equal(overrideReport.sub_mount_view, false);
        assert.equal(overrideReport.telemetry_blindspots.zero_hit_queries_redacted, false);
        assert.equal(overrideReport.telemetry_blindspots.zero_hit_queries.length, 1);
      } finally {
        (registry as { getActiveMountIds: () => readonly string[] }).getActiveMountIds = origGetActive;
      }

      const snapAfter = (curator.context.telemetry.sqlite.prepare('SELECT COUNT(*) AS c FROM write_snapshots').get() as { c: number }).c;
      assert.equal(snapAfter, snapBefore);
    } finally {
      curator.close();
    }
  });

  it('enforces hard < 1500 tokens serialized CurateOutput cap under large multi-card & query pressure', async () => {
    const { root, ring0Root } = createMultiMountFixture();
    // Generate 45 unwoven ring-3 memories across 15 themes, 30 ungrounded old ring-2 docs (also dormant + duplicates)
    for (let i = 0; i < 45; i += 1) {
      const theme = `subsystem-topic-${i % 15}`;
      writeCard(
        path.join(ring0Root, '70-Projects', 'alpha-repo', 'memories', `stress-mem-${i}.md`),
        [
          `id: stress-memory-entry-number-${i}`,
          'type: memory',
          `title: Stress Memory Entry Number ${i} For ${theme}`,
          'status: active',
          'updated: 2026-06-01',
          `tags: [${theme}]`,
          `summary: Detailed empirical root cause summary for ${theme} stress item ${i}.`,
        ],
        `# Stress Memory ${i}\n\nUnique body ${i}.\n`
      );
    }
    for (let i = 0; i < 30; i += 1) {
      const dupGroup = Math.floor(i / 2);
      writeCard(
        path.join(ring0Root, '80-Domains', `stress-domain-${i}.md`),
        [
          `id: stress-domain-principle-card-${i}`,
          'type: domain',
          `title: Shared Stress Domain Principle Title ${dupGroup}`,
          'status: active',
          'updated: 2026-05-01',
          `tags: [subsystem-topic-${i % 15}]`,
          `summary: Ungrounded and dormant domain card ${i} for token budget stress testing.`,
        ],
        `# Stress Domain ${i}\n\nDistinct body text ${i} so match_kind is title_match.\n`
      );
    }

    const now = new Date('2026-12-20T12:00:00Z');
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => now });
    try {
      await curator.context.index.sync();
      for (let q = 0; q < 25; q += 1) {
        recordRecallEvent(curator.context.telemetry, {
          tool_name: 'pcos_search',
          query_text: `very-long-unmatched-blindspot-search-phrase-number-${q}-${'x'.repeat(60)}`,
          token_cost: 20,
          latency_ms: 1,
          ts: '2026-12-19T10:00:00.000Z',
          hits: [],
        });
      }
      for (let d = 0; d < 12; d += 1) {
        for (let r = 0; r < 3; r += 1) {
          recordRecallEvent(curator.context.telemetry, {
            tool_name: 'pcos_search',
            query_text: `repeated-high-exposure-query-topic-${d}-${'y'.repeat(40)}`,
            token_cost: 30,
            latency_ms: 1,
            ts: `2026-12-19T11:0${r}:00.000Z`,
            hits: [{ doc_key: `ring0:stress-domain-principle-card-${d}`, rank: 1 }],
          });
        }
        recordGateEvent(curator.context.telemetry, {
          doc_key: `ring0:stress-domain-principle-card-${d}`,
          action: 'create',
          gate_name: `gate-check-${d}`,
          verdict: d % 2 === 0 ? 'warn' : 'block',
          reason_code: `STRESS_REASON_CODE_${d}`,
          ts: '2026-12-19T12:00:00.000Z',
        });
      }

      const out = await curator.curate({ action: 'reflect_brief' });
      const validated = validateMcpToolOutput('pcos_curate', out);
      assert.equal(validated.ok, true);

      const serialized = JSON.stringify(out);
      const actualTokens = estimateTokens(serialized);
      assert.ok(actualTokens < 1500, `Expected < 1500 tokens, got ${actualTokens}`);
      assert.ok(actualTokens <= 1420, `Expected <= 1420 target budget, got ${actualTokens}`);

      const report = out.findings?.[0] as unknown as ReflectBriefReport;
      assert.equal(report.truncated, true);
      assert.equal(report.token_estimate, actualTokens);
      // True totals MUST remain intact despite progressive sample array trimming!
      assert.equal(report.unwoven_ring3_clusters.total_unwoven_ring3_docs, 45);
      assert.equal(report.unwoven_ring3_clusters.total_clusters, 15);
      assert.equal(report.ring2_grounding_coverage.total_ring2_docs, 30);
      assert.equal(report.ring2_grounding_coverage.ungrounded, 30);
      assert.ok(report.drift_and_supersede_candidates.total_supersede_pairs >= 15);
      assert.equal(report.telemetry_blindspots.zero_hit_query_count, 25);
    } finally {
      curator.close();
    }
  });

  it('prevents first-update blinding on pre-existing Git cards and blocks cross-visibility grounding/ro-blindspot leaks', async () => {
    const { root, ring0Root, empRoot, pubRoot, roRoot } = createMultiMountFixture();
    // 1. Pre-existing Git card (updated 2024-01-01, no create snapshot) edited today via propose(update)
    writeCard(
      path.join(ring0Root, '80-Domains', 'git-preexisting.md'),
      ['id: git-preexisting', 'type: domain', 'title: Git Preexisting Card', 'status: active', 'updated: 2024-01-01', 'summary: Preexisting card before batch update.'],
      '# Preexisting\n'
    );
    // 2. Public ungrounded ring-2 card referenced by an employer secret ring-3 case
    writeCard(
      path.join(pubRoot, 'domains', 'pub-ungrounded-api.md'),
      ['id: pub-ungrounded-api', 'type: domain', 'title: Public API Spec', 'status: active', 'updated: 2026-12-18', 'visibility: public', 'summary: Public API principle with zero public cases.'],
      '# Public API\n'
    );
    writeCard(
      path.join(empRoot, 'projects', 'emp-repo', 'memories', 'emp-secret-case.md'),
      ['id: emp-secret-case', 'type: memory', 'title: Employer Secret Case', 'status: active', 'updated: 2026-12-18', 'visibility: employer', 'links: [pub-pack:pub-ungrounded-api]', 'summary: Private employer case linking public doc.'],
      '# Employer Case\n'
    );
    // 3. Read-only mount doc with high search exposure
    writeCard(
      path.join(roRoot, 'domains', 'ro-hot.md'),
      ['id: ro-hot', 'type: domain', 'title: RO Hot Doc', 'status: active', 'updated: 2026-12-18', 'visibility: public', 'summary: Read-only hot reference doc.'],
      '# RO Hot\n'
    );

    const now = new Date('2026-12-20T12:00:00Z');
    const curator = CuratorEngine.open(root, { enableWatcher: false, nowProvider: () => now });
    try {
      await curator.context.index.sync();
      const preRow = curator.context.index.db.sqlite
        .prepare("SELECT sha256 FROM documents WHERE doc_key = 'ring0:git-preexisting'")
        .get() as { sha256: string };
      const upd = await curator.propose({
        op: 'update',
        source_channel: 'human_fed',
        target_id: 'ring0:git-preexisting',
        expected_sha256: preRow.sha256,
        auto_confirm: true,
        frontmatter: { summary: 'Batch reformatted summary today.' },
        body: '# Preexisting\n\nReformatted today.\n',
      });
      assert.equal(upd.status, 'applied');

      // recall_only must NOT be blinded by today's first update snapshot!
      const recallDecay = await curator.runDecayAudit({ decay_mode: 'recall_only', grace_days: 14 });
      assert.ok(recallDecay.some((f) => f.doc_key === 'ring0:git-preexisting' && f.days_idle > 700));
      const healthRecall = await curator.runHealthScore({ decay_mode: 'recall_only', grace_days: 14 });
      assert.equal(healthRecall.mount_stats?.['ring0']?.decay_candidates, 1);

      // High exposure on ro-ref:ro-hot must not leak into owner view (since ro mounts are excluded from scoped_mount_ids)
      for (let i = 0; i < 4; i += 1) {
        recordRecallEvent(curator.context.telemetry, {
          tool_name: 'pcos_search',
          query_text: 'ro hot query',
          token_cost: 20,
          latency_ms: 1,
          ts: `2026-12-19T0${i}:00:00Z`,
          hits: [{ doc_key: 'ro-ref:ro-hot', rank: 1 }],
        });
      }

      // Public sub-mount reflect_brief must NOT count employer secret case as public grounding
      const pubOut = await curator.curate({ action: 'reflect_brief', target_mount: 'pub-pack' });
      const pubReport = pubOut.findings?.[0] as unknown as ReflectBriefReport;
      assert.equal(pubReport.ring2_grounding_coverage.with_cases, 0);
      assert.equal(pubReport.ring2_grounding_coverage.ungrounded, 1);
      assert.deepEqual(pubReport.ring2_grounding_coverage.ungrounded_doc_keys, ['pub-pack:pub-ungrounded-api']);

      // Owner reflect_brief also keeps pub-ungrounded-api ungrounded and excludes ro-ref:ro-hot from high_exposure & affected_keys
      const ownerOut = await curator.curate({ action: 'reflect_brief' });
      const ownerReport = ownerOut.findings?.[0] as unknown as ReflectBriefReport;
      assert.ok(ownerReport.ring2_grounding_coverage.ungrounded_doc_keys.includes('pub-pack:pub-ungrounded-api'));
      assert.equal(ownerReport.telemetry_blindspots.high_exposure_zero_inspect_docs.some((d) => d.doc_key.startsWith('ro-ref:')), false);
      assert.equal(ownerOut.affected_keys?.some((k) => k.startsWith('ro-ref:')), false);
    } finally {
      curator.close();
    }
  });
});
