import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CuratorEngine } from '@pcos/curator';

const tempDirs: string[] = [];

function createPrefPalace(): { root: string; geminiMd: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-curator-pref-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const geminiDir = path.join(dir, 'home', '.gemini');
  const geminiMd = path.join(geminiDir, 'GEMINI.md');
  for (const zone of ['05-Inbox', '10-Self', '80-Domains', '99-Archive', '.pcos']) {
    fs.mkdirSync(path.join(root, zone), { recursive: true });
  }
  fs.mkdirSync(geminiDir, { recursive: true });
  fs.writeFileSync(geminiMd, '# Global User Profile\n\nExisting custom notes.\n', 'utf8');

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: pref-palace',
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

  return { root, geminiMd };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator preferences, 1s undo, 3-way conflict & Ring 0 hard-invariant owner override', () => {
  it('writes explicit preferences to 10-Self, syncs GEMINI.md, and reverts in <1s via undo_pref', async () => {
    const { root, geminiMd } = createPrefPalace();
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      hostTargets: [{ host_id: 'antigravity', target_path: geminiMd }],
    });
    try {
      const writeRes = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'prefer-bun-no-tabs',
          type: 'preference',
          title: 'Always Use 2 Spaces',
          summary: 'Always indent TypeScript files with 2 spaces.',
          tags: ['formatting', 'indentation'],
        },
        body: 'Always use 2 spaces for TypeScript indentation.\n',
      });
      assert.equal(writeRes.status, 'applied');
      assert.ok(writeRes.undo_id);
      assert.equal(fs.existsSync(path.join(root, '10-Self', 'prefer-bun-no-tabs.md')), true);
      const syncedHost = fs.readFileSync(geminiMd, 'utf8');
      assert.ok(syncedHost.includes('<!-- PCOS-MANAGED-BEGIN -->'));
      assert.ok(syncedHost.includes('Always Use 2 Spaces'));

      const startMs = Date.now();
      const undoOut = await curator.curate({
        action: 'undo_pref',
        undo_id: writeRes.undo_id!,
        dry_run: false,
      });
      const elapsedMs = Date.now() - startMs;
      assert.equal(elapsedMs < 1000, true, `Expected <1s undo, got ${elapsedMs}ms`);
      assert.equal(undoOut.dry_run, false);
      assert.equal(fs.existsSync(path.join(root, '10-Self', 'prefer-bun-no-tabs.md')), false);
      const afterUndoHost = fs.readFileSync(geminiMd, 'utf8');
      assert.equal(afterUndoHost.includes('Always Use 2 Spaces'), false);
      assert.ok(afterUndoHost.includes('Existing custom notes.'));
    } finally {
      curator.close();
    }
  });

  it('prompts 3-way preference conflict and executes keep_old, coexist_scoped, and overwrite', async () => {
    const { root, geminiMd } = createPrefPalace();
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      hostTargets: [{ host_id: 'antigravity', target_path: geminiMd }],
    });
    try {
      const base = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-indent-spaces',
          type: 'preference',
          title: 'Use Spaces Indentation',
          summary: 'Always use spaces for source code indentation.',
          tags: ['indentation', 'style'],
        },
        body: 'Always use spaces for indentation in all files.\n',
      });
      assert.equal(base.status, 'applied');

      const conflictPrompt = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-indent-tabs',
          type: 'preference',
          title: 'Use Tabs Indentation',
          summary: 'Never use spaces for indentation; use tabs.',
          tags: ['indentation', 'style'],
        },
        body: 'Never use spaces for indentation; prefer tabs.\n',
      });
      assert.equal(conflictPrompt.status, 'conflict_prompt');
      assert.ok(conflictPrompt.gate_verdict.warnings.some((w) => w.includes('pref-indent-spaces')));

      // Choice 2: keep_old
      const kept = await curator.resolvePrefConflict({
        conflict_choice: 'keep_old',
        existing_doc_key: 'ring0:pref-indent-spaces',
        incoming_frontmatter: { id: 'pref-indent-tabs', title: 'Use Tabs Indentation' },
        incoming_body: 'Never use spaces for indentation; prefer tabs.\n',
      });
      assert.deepEqual(kept.active_doc_keys, ['ring0:pref-indent-spaces']);

      // Choice 3: coexist_scoped
      const coexisted = await curator.resolvePrefConflict({
        conflict_choice: 'coexist_scoped',
        existing_doc_key: 'ring0:pref-indent-spaces',
        scope_condition: 'Makefiles only',
        incoming_frontmatter: {
          id: 'pref-indent-tabs',
          type: 'preference',
          title: 'Use Tabs Indentation',
          tags: ['makefile'],
        },
        incoming_body: 'Use tabs when editing Makefiles.\n',
      });
      assert.equal(coexisted.active_doc_keys.length, 2);
      const scopedDoc = curator.context.index.palace.readDocument('ring0', '10-Self/pref-indent-tabs.md');
      assert.equal(scopedDoc.frontmatter.ext?.['preference']?.['scope'], 'Makefiles only');

      // Choice 1: overwrite (auto records supersedes & supersedes old card)
      const overwritten = await curator.resolvePrefConflict({
        conflict_choice: 'overwrite',
        existing_doc_key: 'ring0:pref-indent-spaces',
        incoming_frontmatter: {
          id: 'pref-indent-4spaces',
          type: 'preference',
          title: 'Use 4 Spaces Everywhere',
          summary: 'Supersedes old indentation rule with 4 spaces.',
        },
        incoming_body: 'Always use 4 spaces indentation everywhere.\n',
      });
      assert.equal(overwritten.superseded_doc_key, 'ring0:pref-indent-spaces');
      const oldPref = curator.context.index.palace.readDocument('ring0', '10-Self/pref-indent-spaces.md');
      const newPref = curator.context.index.palace.readDocument('ring0', '10-Self/pref-indent-4spaces.md');
      assert.equal(oldPref.frontmatter.status, 'superseded');
      assert.deepEqual(newPref.frontmatter.supersedes, ['ring0:pref-indent-spaces']);
      const geminiContent = fs.readFileSync(geminiMd, 'utf8');
      assert.ok(geminiContent.includes('Use 4 Spaces Everywhere'));
      assert.equal(geminiContent.includes('Use Spaces Indentation'), false);
    } finally {
      curator.close();
    }
  });

  it('protects Ring 0 hard-invariant unless owner_override is true', async () => {
    const { root } = createPrefPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const inv = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'never-skip-hooks',
          type: 'principle',
          title: 'Never Bypass Commit Hooks',
          summary: 'Hard invariant forbidding hook bypass.',
          policy_level: 'hard-invariant',
        },
        body: 'Never bypass pre-commit or commit-msg verification.\n',
      });
      assert.equal(inv.status, 'applied');
      const invSha = inv.new_sha256!;

      // Update without owner_override blocks
      const deniedUpdate = await curator.propose({
        op: 'update',
        source_channel: 'explicit_preference',
        target_id: 'ring0:never-skip-hooks',
        expected_sha256: invSha,
        frontmatter: { policy_level: 'default-preference' },
        body: 'Downgrade attempt without owner flag.\n',
      });
      assert.equal(deniedUpdate.status, 'rejected');
      assert.equal(deniedUpdate.error?.code, 'PCOS_ERR_INVARIANT_OVERRIDE');

      // Retire without owner_override blocks
      const deniedRetire = await curator.curate({
        action: 'retire',
        target_id: 'ring0:never-skip-hooks',
        expected_sha256: invSha,
        retire_mode: 'archive',
        dry_run: false,
      });
      assert.equal(deniedRetire.error?.code, 'PCOS_ERR_INVARIANT_OVERRIDE');

      // Explicit Ring 0 owner_override allows downgrade + archive retirement
      const allowedUpdate = await curator.propose({
        op: 'update',
        source_channel: 'explicit_preference',
        target_id: 'ring0:never-skip-hooks',
        expected_sha256: invSha,
        owner_override: true,
        frontmatter: { policy_level: 'default-preference' },
        body: 'Owner downgraded invariant to default preference.\n',
      });
      assert.equal(allowedUpdate.status, 'applied');

      const allowedRetire = await curator.curate({
        action: 'retire',
        target_id: 'ring0:never-skip-hooks',
        expected_sha256: allowedUpdate.new_sha256!,
        retire_mode: 'archive',
        owner_override: true,
        dry_run: false,
      });
      assert.equal(allowedRetire.error, undefined);
      assert.equal(fs.existsSync(path.join(root, '99-Archive', 'never-skip-hooks.md')), true);
    } finally {
      curator.close();
    }
  });

  it('syncs distinct host targets concurrently while serializing duplicate target paths (DEF-006)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-pref-par-'));
    tempDirs.push(tmp);
    const root = path.join(tmp, 'palace');
    const sharedPath = path.join(tmp, 'AGENTS_SHARED.md');
    const claudePath = path.join(tmp, 'CLAUDE.md');
    const cursorPath = path.join(tmp, 'pcos-preferences.mdc');
    for (const dir of ['05-Inbox', '10-Self', '99-Archive', '.pcos']) {
      fs.mkdirSync(path.join(root, dir), { recursive: true });
    }
    fs.writeFileSync(
      path.join(root, 'palace.yaml'),
      'schema_version: 1\npalace_id: pref-par-test\nowner_ring: ring-0\nasset_policy:\n  employer_allowed_schemes: [local]\n  personal_allowed_schemes: [local]\n  max_git_file_bytes: 2097152\nmounts: []\nindexing:\n  auto_hydrate_human_notes: true\n  strict_validate_agent_writes: true\n  trash_retention_days: 30\n',
      'utf8'
    );
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      hostTargets: [
        { host_id: 'antigravity', target_path: sharedPath },
        { host_id: 'codex', target_path: sharedPath },
        { host_id: 'claude-code', target_path: claudePath },
        { host_id: 'cursor', target_path: cursorPath },
      ],
    });
    try {
      const res = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-parallel-sync',
          type: 'preference',
          title: 'Parallel Sync Check',
          summary: 'Verify multi-target parallel host sync.',
        },
        body: 'Always keep distinct host targets in sync.\n',
      });
      assert.equal(res.status, 'applied');
      assert.ok(fs.readFileSync(sharedPath, 'utf8').includes('pref-parallel-sync'));
      assert.ok(fs.readFileSync(claudePath, 'utf8').includes('pref-parallel-sync'));
      assert.ok(fs.readFileSync(cursorPath, 'utf8').includes('pref-parallel-sync'));
    } finally {
      curator.close();
    }
  });
});
