import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { extractSymbolFingerprint, toCodeAnchor } from '@pcos/anchor-ast';
import { validateMcpToolInput, validateMcpToolOutput } from '@pcos/contracts';
import type { ReflectBriefReport } from '@pcos/curator';
import { estimateTokens } from '@pcos/index-engine';
import { PcosMcpServer } from '@pcos/mcp-server';
import { captureWriteSnapshot } from '@pcos/telemetry';

function setupMultiMountPalaceAndRepo(baseDir: string): { palaceDir: string; codeRepo: string } {
  const palaceDir = path.join(baseDir, 'palace');
  const ring0Dir = path.join(palaceDir, '00-Personal');
  const empDir = path.join(palaceDir, '20-Employer');
  const codeRepo = path.join(baseDir, 'alpha-repo');

  for (const d of [
    path.join(ring0Dir, '05-Inbox'),
    path.join(ring0Dir, '10-Self'),
    path.join(ring0Dir, '70-Projects', 'alpha-repo', 'memories'),
    path.join(ring0Dir, '80-Domains'),
    path.join(empDir, 'inbox'),
    path.join(empDir, 'domains'),
    path.join(empDir, 'projects', 'emp-repo', 'memories'),
    path.join(palaceDir, '.pcos'),
    path.join(codeRepo, 'src'),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  fs.writeFileSync(
    path.join(codeRepo, 'src', 'dma.ts'),
    'export function syncDmaDescriptor(count: number): number {\n  return count;\n}\n',
    'utf8'
  );
  execFileSync('git', ['init'], { cwd: codeRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@pcos.local'], { cwd: codeRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'PCOS Test'], { cwd: codeRepo, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: codeRepo, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: codeRepo, stdio: 'ignore' });

  fs.writeFileSync(
    path.join(palaceDir, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: wave2-mcp-e2e',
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
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '  decay_audit_days: 180',
      '',
    ].join('\n'),
    'utf8'
  );

  return { palaceDir, codeRepo };
}

test('Wave 2 MCP E2E: propose ring2_weave_hint -> search blindspots -> recall_only decay_audit -> reflect_brief', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-w2-mcp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const { palaceDir, codeRepo } = setupMultiMountPalaceAndRepo(root);

  const dayMs = 86_400_000;
  const baseMs = Date.now();
  const todayStr = new Date(baseMs).toISOString().slice(0, 10);
  let currentNow = new Date(baseMs + 2 * dayMs);
  const server = PcosMcpServer.open({
    palaceRoot: palaceDir,
    curatorOptions: {
      enableWatcher: false,
      nowProvider: () => currentNow,
      defaultRepoRoot: codeRepo,
      repoRoots: { 'alpha-repo': codeRepo },
    },
  });

  try {
    // 1. Seed a Ring 2 principle in ring0 and an employer Ring 2 principle in emp-pack
    const r2Personal = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'dma-descriptor-rules',
        type: 'domain',
        title: 'DMA Descriptor Coherency Rules',
        status: 'active',
        updated: todayStr,
        summary: 'Always synchronize DMA descriptor ring buffers before starting transfer.',
        tags: ['dma', 'descriptor', 'coherency'],
      },
      body: '# DMA Descriptor Coherency Rules\n\nSynchronize descriptor ring cache lines.\n',
    });
    assert.equal(r2Personal.status, 'applied');
    assert.equal(validateMcpToolOutput('pcos_propose', r2Personal).ok, true);

    const r2Emp = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_mount: 'emp-pack',
      target_rel_path: 'domains/emp-bus-guide.md',
      frontmatter: {
        id: 'emp-bus-guide',
        type: 'domain',
        title: 'Employer Bus Arbitration Guide',
        status: 'active',
        updated: todayStr,
        visibility: 'employer',
        summary: 'Employer bus arbitration protocol rules.',
        tags: ['arbitration', 'bus'],
      },
      body: '# Employer Bus Arbitration Guide\n\nInternal bus arbitration spec.\n',
    });
    assert.equal(r2Emp.status, 'applied');

    // Seed a dormant card whose original write_snapshot was 40 days ago, then batch-updated today!
    fs.writeFileSync(
      path.join(palaceDir, '00-Personal', '80-Domains', 'batch-touched-dormant.md'),
      [
        '---',
        'id: batch-touched-dormant',
        'type: domain',
        'title: Batch Touched Dormant Card',
        'status: active',
        `updated: ${todayStr}`,
        'summary: Batch reformatted today on disk but zero recalls since 40 days ago.',
        '---',
        '# Batch Touched Dormant Card\n',
      ].join('\n'),
      'utf8'
    );
    captureWriteSnapshot(server.context.curator.context.telemetry, {
      doc_key: 'ring0:batch-touched-dormant',
      abs_path: path.join(palaceDir, '00-Personal', '80-Domains', 'batch-touched-dormant.md'),
      op_type: 'create',
      ts: new Date(baseMs - 40 * dayMs).toISOString(),
    });

    // 2. Propose verified_code_memory without Ring 2 links -> must emit non-blocking ring2_weave_hint!
    const fp = extractSymbolFingerprint(codeRepo, 'src/dma.ts#syncDmaDescriptor');
    assert.ok(fp);
    const codeAnchor = toCodeAnchor('alpha-repo', fp);
    const memPropose = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'verified_code_memory',
      auto_confirm: true,
      repo_id: 'alpha-repo',
      frontmatter: {
        id: 'dma-sync-fix',
        type: 'memory',
        title: 'Fix DMA Descriptor Ring Sync',
        status: 'active',
        updated: todayStr,
        summary: 'Fixed missing DMA descriptor coherency barrier before transfer.',
        tags: ['dma', 'descriptor'],
        code_anchors: [codeAnchor],
      },
      body: '# Fix DMA Descriptor Ring Sync\n\nRoot cause verified in src/dma.ts#syncDmaDescriptor: before fix descriptor ring read stale cache vs after fix coherent transfer.\n',
    });
    assert.equal(memPropose.status, 'applied');
    assert.equal(validateMcpToolOutput('pcos_propose', memPropose).ok, true);
    assert.ok(
      memPropose.gate_verdict.warnings.some((w) => w.startsWith('ring2_weave_hint:') && w.includes('ring0:dma-descriptor-rules')),
      `Expected ring2_weave_hint for ring0:dma-descriptor-rules, got: ${JSON.stringify(memPropose.gate_verdict.warnings)}`
    );

    // 3. pcos_search: trigger zero-hit searches and >= 3 high-exposure searches without pcos_inspect
    const zeroSearch = await server.callTool('pcos_search', {
      level: 'L1',
      query: 'unindexed_private_topic_xyz987',
    });
    assert.equal(zeroSearch.results.length, 0);
    assert.equal(validateMcpToolOutput('pcos_search', zeroSearch).ok, true);

    for (let i = 0; i < 3; i += 1) {
      const hitSearch = await server.callTool('pcos_search', {
        level: 'L1',
        query: 'Employer Bus Arbitration',
      });
      assert.ok(hitSearch.results.length >= 1);
    }

    // 4. pcos_curate(decay_audit, decay_mode: 'recall_only', grace_days: 14)
    const decayInput = {
      action: 'decay_audit' as const,
      decay_mode: 'recall_only' as const,
      grace_days: 14,
      dry_run: true,
    };
    assert.equal(validateMcpToolInput('pcos_curate', decayInput).ok, true);
    const decayOut = await server.callTool('pcos_curate', decayInput);
    assert.equal(validateMcpToolOutput('pcos_curate', decayOut).ok, true);
    // Catches batch-touched-dormant (40d since first_snapshot_at, 0 hits) while sparing cards created <= 2d ago!
    assert.ok(decayOut.affected_keys?.includes('ring0:batch-touched-dormant'));
    assert.equal(decayOut.affected_keys?.includes('ring0:dma-descriptor-rules'), false);
    assert.equal(decayOut.affected_keys?.includes('ring0:dma-sync-fix'), false);

    // 5. pcos_curate(reflect_brief) in owner view vs sub-mount view
    const ownerBriefInput = { action: 'reflect_brief' as const };
    assert.equal(validateMcpToolInput('pcos_curate', ownerBriefInput).ok, true);
    const ownerBrief = await server.callTool('pcos_curate', ownerBriefInput);
    assert.equal(validateMcpToolOutput('pcos_curate', ownerBrief).ok, true);
    assert.ok(estimateTokens(JSON.stringify(ownerBrief)) < 1500);

    const ownerReport = ownerBrief.findings?.[0] as unknown as ReflectBriefReport;
    assert.equal(ownerReport.sub_mount_view, false);
    assert.equal(ownerReport.unwoven_ring3_clusters.total_unwoven_ring3_docs, 1);
    assert.deepEqual(
      ownerReport.unwoven_ring3_clusters.clusters[0]?.suggested_ring2_keys,
      ['ring0:dma-descriptor-rules']
    );
    assert.equal(ownerReport.telemetry_blindspots.zero_hit_queries_redacted, false);
    assert.ok(
      ownerReport.telemetry_blindspots.zero_hit_queries.some((q) => q.query_text === 'unindexed_private_topic_xyz987')
    );
    assert.ok(
      ownerReport.telemetry_blindspots.high_exposure_zero_inspect_docs.some((d) => d.doc_key === 'emp-pack:emp-bus-guide')
    );
    assert.ok(ownerReport.telemetry_blindspots.dormant_doc_keys.includes('ring0:batch-touched-dormant'));

    // Sub-mount view on emp-pack: redacts zero_hit_queries & hides ring0 entries completely
    const subBriefInput = { action: 'reflect_brief' as const, target_mount: 'emp-pack' };
    assert.equal(validateMcpToolInput('pcos_curate', subBriefInput).ok, true);
    const subBrief = await server.callTool('pcos_curate', subBriefInput);
    assert.equal(validateMcpToolOutput('pcos_curate', subBrief).ok, true);
    assert.ok(estimateTokens(JSON.stringify(subBrief)) < 1500);

    const subReport = subBrief.findings?.[0] as unknown as ReflectBriefReport;
    assert.equal(subReport.sub_mount_view, true);
    assert.equal(subReport.telemetry_blindspots.zero_hit_queries_redacted, true);
    assert.deepEqual(subReport.telemetry_blindspots.zero_hit_queries, []);
    assert.equal(JSON.stringify(subBrief).includes('unindexed_private_topic_xyz987'), false);
    assert.equal(JSON.stringify(subBrief).includes('ring0:'), false);
    assert.deepEqual(
      subReport.telemetry_blindspots.high_exposure_zero_inspect_docs.map((d) => d.doc_key),
      ['emp-pack:emp-bus-guide']
    );
  } finally {
    server.close();
  }
});
