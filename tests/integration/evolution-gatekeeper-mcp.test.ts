import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { extractSymbolFingerprint, toCodeAnchor } from '@pcos/anchor-ast';
import { runCli } from '@pcos/cli';
import { PcosMcpServer } from '@pcos/mcp-server';
import { listTrashEntries } from '@pcos/palace-fs';

function initQuiet(palaceDir: string, root: string): Promise<number> {
  return runCli(['init', palaceDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: root });
}

function initGitRepoWithSampleFile(repoDir: string): void {
  fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
  fs.writeFileSync(
    path.join(repoDir, 'src', 'sample.ts'),
    'export function computeMargin(a: number, b: number): number {\n  return a + b;\n}\n',
    'utf8'
  );
  execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@pcos.local'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'PCOS Test'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['add', '.'], { cwd: repoDir, stdio: 'ignore' });
  execFileSync('git', ['commit', '-m', 'init'], { cwd: repoDir, stdio: 'ignore' });
}

test('Meta-MCP 5-tool boundary, L0+L1 <= 2500t and L2 <= 1500t budgets', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-int-mcp-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  await initQuiet(palaceDir, root);

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    const listRes = await server.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
    const tools = (listRes?.result as { tools: { name: string }[] }).tools;
    assert.equal(tools.length, 5);
    assert.deepEqual(
      tools.map((x) => x.name),
      ['pcos_search', 'pcos_inspect', 'pcos_run', 'pcos_propose', 'pcos_curate']
    );

    const badToolRes = await server.handleJsonRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: { name: 'pcos_sixth_tool', arguments: {} },
    });
    assert.equal(badToolRes?.error?.code, -32602);

    const longBody = Array.from({ length: 240 }, (_, i) => `Line ${i + 1}: deterministic token budget padding.`).join('\n');
    const created = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'budget-card',
        type: 'research',
        title: 'Token Budget Card',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Card verifying L0+L1 and L2 token caps',
        tags: ['budget'],
      },
      body: `# Token Budget Card\n\n${longBody}\n`,
    });
    assert.equal(created.status, 'applied');

    const l0 = await server.callTool('pcos_search', { level: 'L0' });
    const l1 = await server.callTool('pcos_search', { level: 'L1', query: 'budget', limit: 10 });
    assert.ok(l0.token_estimate <= 500);
    assert.ok(l1.token_estimate <= 2000);
    assert.ok(l0.token_estimate + l1.token_estimate <= 2500);

    const l2 = await server.callTool('pcos_inspect', { id: 'ring0:budget-card' });
    assert.ok(l2.token_estimate <= 1500);
    assert.equal(l2.anchor_freshness, undefined);
  } finally {
    server.close();
  }
});

test('Librarian dual-brain routing, 5-state evolution, link repair, invariant override, decay, and pref conflict', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-int-evo-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  await initQuiet(palaceDir, root);

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    // 1. human_fed preview vs auto_confirm, and ai_distilled quarantine
    const preview = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: false,
      frontmatter: {
        id: 'arch-decision',
        type: 'architecture',
        title: 'Modular Gate Design',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Keep pipeline stages isolated',
        tags: ['architecture'],
      },
      body: '# Modular Gate Design\n\nInitial body.\n',
    });
    assert.equal(preview.status, 'pending_confirmation');
    assert.ok(preview.catalog_card?.target_rel_path.startsWith('40-Architecture/'));

    const applied = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'arch-decision',
        type: 'architecture',
        title: 'Modular Gate Design',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Keep pipeline stages isolated',
        tags: ['architecture'],
      },
      body: '# Modular Gate Design\n\nInitial body.\n',
    });
    assert.equal(applied.status, 'applied');

    const aiCard = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'ai_distilled',
      frontmatter: {
        id: 'ai-draft-note',
        type: 'note',
        title: 'AI Draft Note',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Must land in 05-Inbox',
        tags: ['draft'],
      },
      body: '# AI Draft\n',
    });
    assert.equal(aiCard.status, 'quarantined_inbox');
    const aiRow = server.context.curator.context.index.getDocument('ring0:ai-draft-note');
    assert.ok(aiRow?.rel_path.startsWith('05-Inbox/'));

    // 2. Stale sha256 conflict & valid update
    const staleUpdate = await server.callTool('pcos_propose', {
      op: 'update',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_id: 'ring0:arch-decision',
      expected_sha256: '0'.repeat(64),
      frontmatter: {
        id: 'arch-decision',
        type: 'architecture',
        title: 'Modular Gate Design',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Updated summary',
      },
      body: '# Updated\n',
    });
    assert.equal(staleUpdate.status, 'rejected');
    assert.equal(staleUpdate.error?.code, 'PCOS_ERR_CONFLICT_SHA256');

    const updated = await server.callTool('pcos_propose', {
      op: 'update',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_id: 'ring0:arch-decision',
      expected_sha256: applied.new_sha256!,
      frontmatter: {
        id: 'arch-decision',
        type: 'architecture',
        title: 'Modular Gate Design',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Updated summary',
      },
      body: '# Updated\n',
    });
    assert.equal(updated.status, 'applied');

    // 3. Inbound link repair during move
    const refCard = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'ref-card',
        type: 'research',
        title: 'Referencing Card',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Links to arch-decision',
        links: ['ring0:arch-decision'],
      },
      body: 'See [[40-Architecture/arch-decision.md]] for details.\n',
    });
    assert.equal(refCard.status, 'applied');

    const moved = await server.callTool('pcos_curate', {
      action: 'move',
      target_id: 'ring0:arch-decision',
      expected_sha256: updated.new_sha256!,
      destination_zone: '70-Projects',
      dry_run: false,
    });
    assert.ok(moved.affected_keys?.includes('ring0:arch-decision'));
    const repairedRef = server.context.curator.context.index.palace.readDocument('ring0', '50-Research/ref-card.md');
    assert.ok(repairedRef.body.includes('70-Projects/arch-decision.md'));

    // 4. Supersede, retire (trash) & restore
    const movedDoc = server.context.curator.context.index.palace.readDocument('ring0', '70-Projects/arch-decision.md');
    const sup = await server.callTool('pcos_propose', {
      op: 'supersede',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_id: 'ring0:arch-decision',
      supersedes_id: 'ring0:arch-decision',
      expected_sha256: movedDoc.sha256,
      frontmatter: {
        id: 'arch-decision-v2',
        type: 'architecture',
        title: 'Modular Gate Design v2',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Supersedes v1',
      },
      body: '# V2\n',
    });
    assert.equal(sup.status, 'applied');

    const retired = await server.callTool('pcos_curate', {
      action: 'retire',
      target_id: 'ring0:arch-decision-v2',
      expected_sha256: sup.new_sha256!,
      retire_mode: 'trash',
      dry_run: false,
    });
    assert.ok(retired.affected_keys?.includes('ring0:arch-decision-v2'));
    const trashId = listTrashEntries(palaceDir)[0]?.trash_id;
    assert.ok(trashId);
    const restored = await server.callTool('pcos_curate', {
      action: 'restore',
      trash_id: trashId!,
      dry_run: false,
    });
    assert.ok(restored.affected_keys?.includes('ring0:arch-decision-v2'));

    // 5. hard-invariant override + 180d decay + pref conflict 3-choice
    const invCreate = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      owner_override: true,
      frontmatter: {
        id: 'core-invariant',
        type: 'principle',
        title: 'Core Invariant',
        status: 'active',
        updated: '2025-01-01',
        summary: 'Hard invariant spared from decay',
        policy_level: 'hard-invariant',
      },
      body: '# Core Invariant\n',
    });
    assert.equal(invCreate.status, 'applied');
    const invBlocked = await server.callTool('pcos_propose', {
      op: 'update',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_id: 'ring0:core-invariant',
      expected_sha256: invCreate.new_sha256!,
      frontmatter: {
        id: 'core-invariant',
        type: 'principle',
        title: 'Core Invariant',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Cannot edit without override',
        policy_level: 'hard-invariant',
      },
      body: '# Blocked\n',
    });
    assert.equal(invBlocked.error?.code, 'PCOS_ERR_INVARIANT_OVERRIDE');

    await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'stale-note',
        type: 'note',
        title: 'Old Note',
        status: 'active',
        updated: '2025-01-01',
        summary: 'Over 180 days without recall',
      },
      body: '# Old\n',
    });
    const decay = await server.callTool('pcos_curate', { action: 'decay_audit', dry_run: true });
    assert.ok(decay.affected_keys?.includes('ring0:stale-note'));
    assert.equal(decay.affected_keys?.includes('ring0:core-invariant'), false);

    await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'explicit_preference',
      frontmatter: {
        id: 'pref-indent',
        type: 'preference',
        title: 'Prefer 2 spaces',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Formatting preference',
        tags: ['formatting'],
      },
      body: 'Use 2 spaces for TypeScript.\n',
    });
    const conflict = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'explicit_preference',
      frontmatter: {
        id: 'pref-indent-alt',
        type: 'preference',
        title: 'Prefer 4 spaces',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Conflicting formatting preference',
        tags: ['formatting'],
      },
      body: 'Do not use 2 spaces; use 4 spaces.\n',
    });
    assert.equal(conflict.status, 'conflict_prompt');
  } finally {
    server.close();
  }
});

test('Gatekeeper 8-stage blocks create 0 snapshots and AST freshness tracks fresh->moved->stale', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-int-gate-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const codeRepo = path.join(root, 'code-repo');
  initGitRepoWithSampleFile(codeRepo);
  await initQuiet(palaceDir, root);

  const server = PcosMcpServer.open({
    palaceRoot: palaceDir,
    curatorOptions: { enableWatcher: false, defaultRepoRoot: codeRepo },
  });
  try {
    const snapCountBefore = (
      server.context.curator.context.telemetry.sqlite.prepare('SELECT COUNT(*) AS c FROM write_snapshots').get() as { c: number }
    ).c;

    // Gate 1.5 block (concrete model in generic rule)
    const g15 = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'bad-generic-rule',
        type: 'rule',
        title: 'Generic Rule',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Leaks concrete product',
      },
      body: 'Always configure MCU_G4_SAMPLE_A timer first.\n',
    });
    assert.equal(g15.status, 'rejected');
    assert.equal(g15.error?.code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    // Security secret leak block (constructed dynamically)
    const fakeSecret = `${'gho'}_${'a'.repeat(24)}`;
    const sec = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'secret-leak-card',
        type: 'memory',
        title: 'Secret Leak',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Should be blocked by security gate',
      },
      body: `Token: ${fakeSecret}\n`,
    });
    assert.equal(sec.status, 'rejected');
    assert.equal(sec.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    // ReDoS block
    const redos = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      frontmatter: {
        id: 'redos-card',
        type: 'rule',
        title: 'ReDoS Card',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Unsafe nested quantifier',
      },
      body: '```ts\nconst re = /(a+)+$/;\n```\n',
    });
    assert.equal(redos.status, 'rejected');
    assert.equal(redos.error?.code, 'PCOS_ERR_REDOS_REJECTED');

    const snapCountAfter = (
      server.context.curator.context.telemetry.sqlite.prepare('SELECT COUNT(*) AS c FROM write_snapshots').get() as { c: number }
    ).c;
    assert.equal(snapCountAfter, snapCountBefore);

    // AST freshness: fresh -> moved -> stale
    const fp = extractSymbolFingerprint(codeRepo, 'src/sample.ts#computeMargin');
    assert.ok(fp);
    const codeAnchor = toCodeAnchor('default', fp);
    const anchored = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'verified_code_memory',
      auto_confirm: true,
      frontmatter: {
        id: 'ast-card',
        type: 'memory',
        title: 'AST Anchored Card',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Tracks computeMargin',
        code_anchors: [codeAnchor],
      },
      body: '# AST Anchored\n\nRoot cause verified in src/sample.ts#computeMargin: before fix returned wrong sum vs after fix passed regression.\n',
    });
    assert.equal(anchored.status, 'applied');

    const freshInspect = await server.callTool('pcos_inspect', { id: 'ring0:ast-card' });
    assert.equal(freshInspect.anchor_freshness?.[0]?.status, 'fresh');

    fs.writeFileSync(
      path.join(codeRepo, 'src', 'sample.ts'),
      '// shifted\n// shifted\nexport function computeMargin(a: number, b: number): number {\n  return a + b;\n}\n',
      'utf8'
    );
    const movedInspect = await server.callTool('pcos_inspect', { id: 'ring0:ast-card' });
    assert.equal(movedInspect.anchor_freshness?.[0]?.status, 'moved');

    fs.writeFileSync(
      path.join(codeRepo, 'src', 'sample.ts'),
      'export function computeMargin(a: number, b: number, c: number): number {\n  return a + b + c;\n}\n',
      'utf8'
    );
    const staleInspect = await server.callTool('pcos_inspect', { id: 'ring0:ast-card' });
    assert.equal(staleInspect.anchor_freshness?.[0]?.status, 'stale');
  } finally {
    server.close();
  }
});
