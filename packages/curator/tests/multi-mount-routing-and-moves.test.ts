import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  CuratorEngine,
  findCrossRingDependencies,
  listEffectivePreferenceDocs,
  resolveTargetDocument,
} from '@pcos/curator';

const tempDirs: string[] = [];

function createMultiMountPalace(): { root: string; geminiMd: string; repoRoot: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-curator-mm-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const ring0Root = path.join(root, '00-Personal');
  const empRoot = path.join(root, '20-Employer');
  const wsRoot = path.join(root, '30-Workspace');
  const geminiDir = path.join(dir, 'home', '.gemini');
  const geminiMd = path.join(geminiDir, 'GEMINI.md');
  const repoRoot = path.join(dir, 'demo-repo');

  for (const d of [
    path.join(ring0Root, '05-Inbox'),
    path.join(ring0Root, '10-Self'),
    path.join(ring0Root, '70-Projects', 'demo'),
    path.join(ring0Root, '80-Domains'),
    path.join(empRoot, 'inbox'),
    path.join(empRoot, 'projects', 'demo-repo', 'memories'),
    path.join(empRoot, 'capabilities', 'preferences'),
    path.join(empRoot, 'notes'),
    path.join(wsRoot, 'notes'),
    path.join(root, '.pcos'),
    path.join(root, 'assets'),
    geminiDir,
    path.join(repoRoot, 'src'),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }
  fs.writeFileSync(geminiMd, '# Global User Profile\n', 'utf8');
  fs.writeFileSync(path.join(root, 'assets', 'diagram.png'), 'png', 'utf8');
  fs.writeFileSync(
    path.join(repoRoot, 'src', 'crc.ts'),
    'export function calcCrc(buf: number[]): number {\n  return buf.length;\n}\n',
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: mm-palace',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '    - feishu',
      '  personal_allowed_schemes:',
      '    - local',
      '    - feishu',
      '    - gdrive',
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
      '    repo_ids:',
      '      - demo-repo',
      '    write_whitelist:',
      '      - inbox/**',
      '      - projects/**',
      '      - capabilities/**',
      '      - notes/**',
      '    write_schema_validator: core-frontmatter',
      '  - id: ws-pack',
      '    enabled: true',
      '    ring: ring-3',
      '    mode: gated-rw',
      '    visibility: employer',
      '    rel_path: 30-Workspace',
      '    write_whitelist:',
      '      - notes/**',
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

  return { root, geminiMd, repoRoot };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator multi-mount routing, pack preferences, cross-mount move & audits', () => {
  it('routes propose by repo_id, isolates pack preferences from GEMINI.md, and resolves effective policies', async () => {
    const { root, geminiMd, repoRoot } = createMultiMountPalace();
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      repoRoots: { 'demo-repo': repoRoot },
      defaultRepoRoot: repoRoot,
      hostTargets: [{ host_id: 'antigravity', target_path: geminiMd }],
    });
    try {
      // 1. repo_id auto-routes verified_code_memory to emp-pack projects/<slug>/memories/
      const mem = await curator.propose({
        op: 'create',
        source_channel: 'verified_code_memory',
        repo_id: 'demo-repo',
        frontmatter: {
          id: 'crc-fix',
          type: 'memory',
          title: 'CRC Fix',
          summary: 'Verified CRC calculation fix in demo-repo.',
          code_anchors: [{ repo_id: 'demo-repo', file: 'src/crc.ts', symbol: 'calcCrc' }],
          ext: { memory: { evidence: 'Before: failed checksum; After: src/crc.ts calcCrc passes.' } },
        },
        body: 'Before: failed checksum; After: src/crc.ts calcCrc passes.\n',
      });
      assert.equal(mem.status, 'applied');
      assert.equal(mem.doc_key, 'emp-pack:crc-fix');
      assert.ok(fs.existsSync(path.join(root, '20-Employer', 'projects', 'demo-repo', 'memories', 'crc-fix.md')));

      // 2. ai_distilled routes to emp-pack configured inbox/
      const aiInbox = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        target_mount: 'emp-pack',
        frontmatter: {
          id: 'ai-draft',
          type: 'inbox',
          title: 'AI Draft',
          summary: 'Draft routed to pack inbox.',
        },
        body: 'Draft content.\n',
      });
      assert.equal(aiInbox.status, 'quarantined_inbox');
      assert.equal(aiInbox.doc_key, 'emp-pack:ai-draft');

      // 3. supersede defaults to oldTarget.mount.id
      const sup = await curator.propose({
        op: 'supersede',
        source_channel: 'human_fed',
        target_id: 'emp-pack:promoted-note',
        target_zone: 'notes',
        supersedes_id: 'emp-pack:ai-draft',
        expected_sha256: aiInbox.new_sha256!,
        frontmatter: {
          id: 'promoted-note',
          type: 'note',
          title: 'Promoted Note',
          summary: 'Promoted within emp-pack.',
        },
        body: 'Promoted content.\n',
      });
      assert.equal(sup.status, 'applied', JSON.stringify(sup.error));
      assert.equal(sup.doc_key, 'emp-pack:promoted-note');

      // 4. Ring 0 preference syncs to GEMINI.md; pack preference stays out of GEMINI.md
      const r0Pref = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'global-style',
          type: 'preference',
          title: 'Global Style',
          summary: 'Ring 0 personal preference.',
          policy_level: 'default-preference',
        },
        body: 'Use concise sentences.\n',
      });
      assert.equal(r0Pref.status, 'applied');

      const packPref = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        target_mount: 'emp-pack',
        frontmatter: {
          id: 'pack-style',
          type: 'preference',
          title: 'Pack Style',
          summary: 'Employer pack preference.',
          policy_level: 'default-preference',
        },
        body: 'Pack-only rule.\n',
      });
      assert.equal(packPref.status, 'applied');
      assert.equal(packPref.doc_key, 'emp-pack:pack-style');

      const geminiContent = fs.readFileSync(geminiMd, 'utf8');
      assert.ok(geminiContent.includes('global-style'));
      assert.ok(!geminiContent.includes('pack-style'));

      const effAll = listEffectivePreferenceDocs(curator.context);
      assert.ok(effAll.some((d) => d.doc_key === 'ring0:global-style'));
      assert.ok(effAll.some((d) => d.doc_key === 'emp-pack:pack-style'));

      const effRing0Only = listEffectivePreferenceDocs(curator.context, ['ring0']);
      assert.ok(effRing0Only.some((d) => d.doc_key === 'ring0:global-style'));
      assert.ok(!effRing0Only.some((d) => d.doc_key === 'emp-pack:pack-style'));
    } finally {
      curator.close();
    }
  });

  it('supports cross-mount move, blocks employer->ring0 move, and reports cross-ring deps & mount_stats', async () => {
    const { root } = createMultiMountPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const empNote = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        target_mount: 'emp-pack',
        target_zone: 'notes',
        auto_confirm: true,
        frontmatter: {
          id: 'emp-note',
          type: 'note',
          title: 'Employer Note',
          summary: 'Note in emp-pack.',
        },
        body: 'Employer note body.\n',
      });
      assert.equal(empNote.status, 'applied');

      // Block employer -> ring0 personal move
      const blockedMove = await curator.curate({
        action: 'move',
        target_id: 'emp-pack:emp-note',
        expected_sha256: empNote.new_sha256!,
        destination_mount: 'ring0',
        destination_zone: '80-Domains',
        dry_run: false,
      });
      assert.equal(blockedMove.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

      // Allow emp-pack -> ws-pack move
      const okMove = await curator.curate({
        action: 'move',
        target_id: 'emp-pack:emp-note',
        expected_sha256: empNote.new_sha256!,
        destination_mount: 'ws-pack',
        destination_zone: 'notes',
        dry_run: false,
      });
      assert.equal(okMove.error, undefined);
      assert.ok(fs.existsSync(path.join(root, '30-Workspace', 'notes', 'emp-note.md')));
      assert.ok(!fs.existsSync(path.join(root, '20-Employer', 'notes', 'emp-note.md')));

      // Ring 0 doc linking to Ring 3 doc + palace-root asset ref
      const r0Doc = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        target_mount: 'ring0',
        target_zone: '80-Domains',
        auto_confirm: true,
        frontmatter: {
          id: 'r0-linker',
          type: 'domain',
          title: 'Ring 0 Linker',
          summary: 'Links to workspace doc and palace-root attachment.',
        },
        body: 'See [[ws-pack:emp-note]] and ![diag](assets/diagram.png).\n',
      });
      assert.equal(r0Doc.status, 'applied');

      const crossDeps = findCrossRingDependencies(curator.context);
      assert.ok(crossDeps.some((d) => d.src_doc_key === 'ring0:r0-linker' && d.target_mount_id === 'ws-pack'));

      const health = await curator.curate({ action: 'health_score', dry_run: true });
      const report = health.findings?.[0] as {
        mount_stats?: Record<string, unknown>;
        cross_ring_dependencies?: unknown[];
        broken_links?: number;
      };
      assert.ok(report.mount_stats?.['ring0']);
      assert.ok(report.mount_stats?.['emp-pack']);
      assert.ok(report.mount_stats?.['ws-pack']);
      assert.ok((report.cross_ring_dependencies?.length ?? 0) >= 1);
      assert.equal(report.broken_links, 0);

      // resolveTargetDocument on flat/excluded paths works cleanly
      const resolved = await resolveTargetDocument(curator.context, 'ws-pack:emp-note');
      assert.equal(resolved.mount.id, 'ws-pack');
    } finally {
      curator.close();
    }
  });
});
