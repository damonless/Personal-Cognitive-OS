import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, it } from 'node:test';
import {
  L0_HOOK_TOKEN_BUDGET,
  MAX_HOOK_REMINDERS_PER_TURN,
  TOTAL_HOOK_TOKEN_BUDGET,
  captureTranscriptSignals,
  clearLazyProbeCache,
  composeHookInjection,
  createDefaultHookConvState,
  handleHookInvocation,
  loadL0PalaceOverview,
  probePalaceLazy,
  readTranscriptTailSteps,
  resolveHookPalaceRoot,
} from '@pcos/host-sync';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function setupMockPalace(palaceDir: string): string[] {
  const zones = [
    '00-Atlas',
    '05-Inbox',
    '10-Self',
    '20-Explorations',
    '30-Specs',
    '40-Architecture',
    '50-Research',
    '60-Learning',
    '70-Projects',
    '80-Domains',
    '90-Capabilities',
    '95-References',
    '99-Archive',
  ];
  for (const z of zones) {
    fs.mkdirSync(path.join(palaceDir, z), { recursive: true });
  }
  fs.mkdirSync(path.join(palaceDir, '05-Inbox', 'incoming'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), 'schema_version: 1\npalace_id: test\n', 'utf8');

  const dbPath = path.join(palaceDir, '.pcos', 'palace.db');
  const db = new DatabaseSync(dbPath);
  try {
    db.exec(`
      CREATE TABLE mounts (mount_id TEXT PRIMARY KEY, root_path TEXT NOT NULL);
      CREATE TABLE mount_dirs (mount_id TEXT NOT NULL, rel_dir TEXT NOT NULL, mtime_ms INTEGER NOT NULL, PRIMARY KEY (mount_id, rel_dir));
      CREATE TABLE documents (doc_key TEXT PRIMARY KEY, mount_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL, policy_level TEXT NOT NULL, zone TEXT NOT NULL, summary TEXT NOT NULL, updated_at TEXT NOT NULL);
    `);
    db.prepare('INSERT INTO mounts (mount_id, root_path) VALUES (?, ?)').run('ring0', palaceDir);
    const insDir = db.prepare('INSERT INTO mount_dirs (mount_id, rel_dir, mtime_ms) VALUES (?, ?, ?)');
    for (const z of zones) {
      const st = fs.statSync(path.join(palaceDir, z));
      insDir.run('ring0', z, Math.trunc(st.mtimeMs));
    }
    db.prepare(
      'INSERT INTO documents (doc_key, mount_id, title, status, policy_level, zone, summary, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
    ).run('ring0:inv-1', 'ring0', 'Zero Secrets', 'active', 'hard-invariant', '10-Self', 'Never commit secrets', '2026-12-03T00:00:00Z');
  } finally {
    db.close();
  }
  return zones;
}

afterEach(() => {
  clearLazyProbeCache();
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Modular pcos-antigravity-hook', () => {
  it('probes 05-Inbox/incoming/ and palace.db mount_dirs in <5ms (AC-11)', async () => {
    const palaceDir = makeTempDir('pcos-hook-probe-');
    setupMockPalace(palaceDir);

    // Warm up 2 calls, then measure 20 clean probes
    await probePalaceLazy(palaceDir);
    await probePalaceLazy(palaceDir);
    const timings: number[] = [];
    for (let i = 0; i < 20; i += 1) {
      const res = await probePalaceLazy(palaceDir);
      assert.equal(res.incomingCount, 0);
      assert.equal(res.indexState, 'clean');
      assert.equal(res.needsIncrementalSync, false);
      timings.push(res.elapsedMs);
    }
    const sortedTimings = [...timings].sort((a, b) => a - b);
    const minMs = sortedTimings[0] ?? 999;
    const medianMs = sortedTimings[Math.floor(sortedTimings.length / 2)] ?? 999;
    assert.ok(minMs < 5, `Expected min lazy probe <5ms, got ${minMs.toFixed(2)}ms`);
    assert.ok(medianMs < 10, `Expected median lazy probe <10ms under parallel test load, got ${medianMs.toFixed(2)}ms`);

    // Drop a file in 05-Inbox/incoming/
    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'note.md'), '# Captured\n', 'utf8');
    const incomingRes = await probePalaceLazy(palaceDir);
    assert.equal(incomingRes.incomingCount, 1);
    assert.deepEqual(incomingRes.incomingFiles, ['note.md']);
    const incomingSteady = await probePalaceLazy(palaceDir);
    assert.equal(incomingSteady.incomingCount, 1);
    assert.ok(incomingSteady.elapsedMs < 15, `Expected steady cached probe <15ms, got ${incomingSteady.elapsedMs}ms`);

    // Modify a zone dir mtime to trigger dirty index detection
    const targetZone = path.join(palaceDir, '80-Domains');
    fs.writeFileSync(path.join(targetZone, 'new-card.md'), '# Domain\n', 'utf8');
    const dirtyRes = await probePalaceLazy(palaceDir);
    assert.equal(dirtyRes.indexState, 'dirty');
    assert.equal(dirtyRes.needsIncrementalSync, true);
    assert.ok(dirtyRes.dirtyMountDirs.includes('ring0:80-Domains'));
  });

  it('captures bilingual signals, avoids technical noise, and respects pcos_propose reset', () => {
    const tmp = makeTempDir('pcos-hook-sig-');
    const transcript = path.join(tmp, 'transcript.jsonl');
    const bigPad = 'x'.repeat(160 * 1024);
    const lines = [
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: bigPad }),
      JSON.stringify({ step_index: 2, type: 'PLANNER_RESPONSE', content: 'Checking...' }),
      JSON.stringify({ step_index: 3, type: 'USER_INPUT', content: '以后统一用中文精简输出，不要再用表格' }),
    ];
    fs.writeFileSync(transcript, `${lines.join('\n')}\n`, 'utf8');

    const steps = readTranscriptTailSteps(transcript);
    const explicitReport = captureTranscriptSignals(steps);
    assert.equal(explicitReport.kind, 'explicit_preference');
    assert.equal(explicitReport.shouldInject, true);

    const noiseSteps = [
      { step_index: 1, type: 'PLANNER_RESPONSE', content: 'ok' },
      { step_index: 2, type: 'USER_INPUT', content: 'Check `sql tables` and `json formatting` please' },
    ];
    assert.equal(captureTranscriptSignals(noiseSteps).kind, 'none');

    const afterPropose = [
      ...steps,
      {
        step_index: 4,
        type: 'PLANNER_RESPONSE',
        tool_calls: [{ name: 'call_mcp_tool', arguments: JSON.stringify({ ToolName: 'pcos_propose', Arguments: {} }) }],
      },
    ];
    const resetReport = captureTranscriptSignals(afterPropose);
    assert.equal(resetReport.shouldInject, false);
    assert.equal(resetReport.lastPcosProposeStep, 4);
  });

  it('enforces L0 <= 500t and total <= 2500t budgets and returns empty {} when idle', async () => {
    const palaceDir = makeTempDir('pcos-hook-ctx-');
    setupMockPalace(palaceDir);
    const statePath = path.join(palaceDir, 'state.json');

    const idle = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-idle' },
      { statePath }
    );
    assert.deepEqual(idle, {});

    const longHints = Array.from({ length: 60 }, (_, i) => `Hint ${i}: ${'detail '.repeat(25)}`);
    const composed = composeHookInjection({
      probe: await probePalaceLazy(palaceDir),
      signals: captureTranscriptSignals([
        { step_index: 1, type: 'PLANNER_RESPONSE', content: 'ok' },
        { step_index: 2, type: 'USER_INPUT', content: 'always prefer short answers' },
      ]),
      l0Overview: { text: `- [hard-invariant] ${'rule '.repeat(400)}`, tokens: 900, entryCount: 1 },
      l1Hints: longHints,
    });
    assert.ok(composed.l0Tokens <= L0_HOOK_TOKEN_BUDGET);
    assert.ok(composed.totalTokens <= TOTAL_HOOK_TOKEN_BUDGET);
    assert.equal(composed.injectSteps.length, 1);

    const stopOut = await handleHookInvocation('Stop', { conversationId: 'conv-idle' }, { statePath });
    assert.deepEqual(stopOut, { decision: 'allow' });
    assert.equal(resolveHookPalaceRoot({ workspaceRoot: path.join(palaceDir, '70-Projects') }), palaceDir);
  });

  it('runs dist/hook/entry.js CLI (--self-test, PreInvocation, Stop) cleanly', () => {
    const entryJs = path.resolve(process.cwd(), 'packages', 'host-sync', 'dist', 'hook', 'entry.js');
    const selfTestRes = spawnSync(process.execPath, [entryJs, '--self-test'], { encoding: 'utf8' });
    assert.equal(selfTestRes.status, 0);
    assert.equal(selfTestRes.stderr.trim(), '');
    assert.ok(selfTestRes.stdout.includes('passed'));

    const stopOut = execFileSync(process.execPath, [entryJs, 'Stop'], {
      input: JSON.stringify({ conversationId: 'cli-stop-test' }),
      encoding: 'utf8',
    });
    assert.deepEqual(JSON.parse(stopOut.trim()), { decision: 'allow' });

    const palaceDir = makeTempDir('pcos-hook-cli-palace-');
    setupMockPalace(palaceDir);
    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'note.md'), '# Note\n', 'utf8');
    const preOut = execFileSync(process.execPath, [entryJs, 'PreInvocation', '--palace', palaceDir], {
      input: JSON.stringify({ conversationId: 'cli-pre-palace' }),
      encoding: 'utf8',
    });
    const preJson = JSON.parse(preOut.trim()) as { injectSteps?: { systemMessage: string }[] };
    assert.ok(preJson.injectSteps && preJson.injectSteps.length === 1);

    const linkDir = makeTempDir('pcos-hook-symlink-');
    const linkPath = path.join(linkDir, 'pcos-antigravity-hook-link.js');
    let symlinkCreated = false;
    try {
      fs.symlinkSync(entryJs, linkPath, 'file');
      symlinkCreated = true;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || (code !== 'EPERM' && code !== 'ENOSYS')) throw err;
    }
    if (symlinkCreated) {
      const linkRes = spawnSync(process.execPath, [linkPath, '--self-test'], { encoding: 'utf8' });
      assert.equal(linkRes.status, 0);
      assert.equal(linkRes.stderr.trim(), '');
      assert.ok(linkRes.stdout.includes('passed'));
    }
  });

  it('probes 00-Personal/05-Inbox/incoming in single-repo sibling-root mode (I-04)', async () => {
    const palaceDir = makeTempDir('pcos-hook-sibling-');
    const ring0Root = path.join(palaceDir, '00-Personal');
    const incomingDir = path.join(ring0Root, '05-Inbox', 'incoming');
    const domainDir = path.join(ring0Root, '80-Domains');
    fs.mkdirSync(incomingDir, { recursive: true });
    fs.mkdirSync(domainDir, { recursive: true });
    fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
    fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), 'schema_version: 1\npalace_id: sibling-test\n', 'utf8');
    fs.writeFileSync(path.join(incomingDir, 'inbox-item.md'), '# Sibling Capture\n', 'utf8');

    const dbPath = path.join(palaceDir, '.pcos', 'palace.db');
    const db = new DatabaseSync(dbPath);
    try {
      db.exec(`
        CREATE TABLE mounts (mount_id TEXT PRIMARY KEY, root_path TEXT NOT NULL);
        CREATE TABLE mount_dirs (mount_id TEXT NOT NULL, rel_dir TEXT NOT NULL, mtime_ms INTEGER NOT NULL, PRIMARY KEY (mount_id, rel_dir));
      `);
      db.prepare('INSERT INTO mounts (mount_id, root_path) VALUES (?, ?)').run('ring0', ring0Root);
      const insDir = db.prepare('INSERT INTO mount_dirs (mount_id, rel_dir, mtime_ms) VALUES (?, ?, ?)');
      insDir.run('ring0', '05-Inbox/incoming', Math.trunc(fs.statSync(incomingDir).mtimeMs));
      insDir.run('ring0', '80-Domains', Math.trunc(fs.statSync(domainDir).mtimeMs));
    } finally {
      db.close();
    }

    const coldRes = await probePalaceLazy(palaceDir);
    assert.equal(coldRes.incomingDir, incomingDir);
    assert.equal(coldRes.incomingCount, 1);
    assert.deepEqual(coldRes.incomingFiles, ['inbox-item.md']);
    assert.equal(coldRes.indexState, 'clean');

    const warmRes = await probePalaceLazy(palaceDir);
    assert.equal(warmRes.incomingDir, incomingDir);
    assert.equal(warmRes.incomingCount, 1);
    assert.deepEqual(warmRes.incomingFiles, ['inbox-item.md']);
    assert.equal(warmRes.indexState, 'clean');

    const bypassRes = await probePalaceLazy(palaceDir, { bypassCache: true });
    assert.equal(bypassRes.incomingDir, incomingDir);
    assert.equal(bypassRes.incomingCount, 1);
  });

  it('restricts loadL0PalaceOverview and hook L0 injection to ring0 by default (I-04)', async () => {
    const palaceDir = makeTempDir('pcos-hook-l0-isolation-');
    setupMockPalace(palaceDir);
    const dbPath = path.join(palaceDir, '.pcos', 'palace.db');
    const db = new DatabaseSync(dbPath);
    try {
      db.prepare('INSERT INTO mounts (mount_id, root_path) VALUES (?, ?)').run(
        'pack-emp',
        path.join(palaceDir, '20-Packs', 'pack-emp')
      );
      const insDoc = db.prepare(
        'INSERT INTO documents (doc_key, mount_id, title, status, policy_level, zone, summary, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)'
      );
      insDoc.run(
        'ring0:pref-1',
        'ring0',
        'Personal Concise Style',
        'active',
        'default-preference',
        '10-Self',
        'Keep outputs concise',
        '2026-12-04T00:00:00Z'
      );
      insDoc.run(
        'pack-emp:inv-leak',
        'pack-emp',
        'Pack Secret Rule',
        'active',
        'hard-invariant',
        '10-Self',
        'Pack invariant must not leak to global L0',
        '2026-12-05T00:00:00Z'
      );
      insDoc.run(
        'pack-emp:self-leak',
        'pack-emp',
        'Pack Self Rule',
        'active',
        'default-preference',
        '10-Self/style',
        'Pack 10-Self must not leak to global L0',
        '2026-12-05T00:00:00Z'
      );
    } finally {
      db.close();
    }

    const defaultOverview = loadL0PalaceOverview(palaceDir);
    assert.ok(defaultOverview);
    assert.ok(defaultOverview.text.includes('ring0:inv-1'));
    assert.ok(defaultOverview.text.includes('ring0:pref-1'));
    assert.equal(defaultOverview.text.includes('pack-emp:inv-leak'), false);
    assert.equal(defaultOverview.text.includes('pack-emp:self-leak'), false);

    const activeWithPack = loadL0PalaceOverview(palaceDir, { activeMountIds: ['ring0', 'pack-emp'] });
    assert.ok(activeWithPack);
    assert.ok(activeWithPack.text.includes('ring0:inv-1'));
    assert.equal(activeWithPack.text.includes('pack-emp:inv-leak'), false);

    const packOnlyFilter = loadL0PalaceOverview(palaceDir, { activeMountIds: ['pack-emp'] });
    assert.equal(packOnlyFilter, null);

    const explicitOptInPack = loadL0PalaceOverview(palaceDir, {
      ring0Only: false,
      activeMountIds: ['pack-emp'],
    });
    assert.ok(explicitOptInPack);
    assert.ok(explicitOptInPack.text.includes('pack-emp:inv-leak'));
    assert.equal(explicitOptInPack.text.includes('ring0:inv-1'), false);

    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'note.md'), '# Note\n', 'utf8');
    const hookOut = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'l0-isolation-hook', activeMountIds: ['ring0', 'pack-emp'] },
      { statePath: path.join(palaceDir, 'state.json'), includeL0Overview: true }
    );
    assert.ok('injectSteps' in hookOut && hookOut.injectSteps && hookOut.injectSteps.length === 1);
    const msg = hookOut.injectSteps[0]!.systemMessage;
    assert.ok(msg.includes('ring0:inv-1'));
    assert.equal(msg.includes('pack-emp:inv-leak'), false);
    assert.equal(msg.includes('pack-emp:self-leak'), false);
  });

  it('gates mid-turn invocationNum > 0 and suppresses writes for read-only subagents (DEF-011)', async () => {
    const palaceDir = makeTempDir('pcos-hook-def011-');
    setupMockPalace(palaceDir);
    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'item.md'), '# Item\n', 'utf8');
    const statePath = path.join(palaceDir, 'state.json');

    const midTurn = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-mid', invocationNum: 2 },
      { statePath }
    );
    assert.deepEqual(midTurn, {});

    const txPath = path.join(palaceDir, 'tx.jsonl');
    fs.writeFileSync(
      txPath,
      JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'always prefer short answers' }) + '\n',
      'utf8'
    );
    const roOut = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-ro', transcriptPath: txPath, readOnly: true },
      { statePath }
    );
    const roMsg = 'injectSteps' in roOut && roOut.injectSteps ? roOut.injectSteps.map((s) => s.systemMessage).join('\n') : '';
    assert.equal(roMsg.includes('pcos_propose'), false);
  });

  it('emits conditional reminder only for unstaged raw attachments without pcos_propose', () => {
    const rawStep = [
      {
        step_index: 1,
        type: 'USER_INPUT',
        content: 'Check this spec spreadsheet.',
      },
      {
        step_index: 2,
        type: 'MODEL',
        tool_calls: [{ name: 'run_command', args: { CommandLine: 'python check.py C:\\data\\documents\\spec.xlsx' } }],
      },
    ];
    const sig = captureTranscriptSignals(rawStep);
    assert.equal(sig.kind, 'verified_distillation_candidate');
    assert.equal(sig.reason, 'unstaged_raw_attachment');
    const injected = composeHookInjection({
      probe: { palaceRoot: null, incomingDir: null, incomingCount: 0, incomingFiles: [], needsIncrementalSync: false, indexState: 'clean', dirtyMountDirs: [], elapsedMs: 1, withinBudget: true },
      signals: sig,
    });
    assert.match(injected.injectSteps[0]?.systemMessage ?? '', /pcos-catalog stage/);

    const afterPropose = captureTranscriptSignals([
      ...rawStep,
      { step_index: 3, type: 'MODEL', tool_calls: [{ name: 'pcos_propose', args: {} }] },
    ]);
    assert.equal(afterPropose.kind, 'none');
  });

  it('handles attachment spaces, earlier pcos_propose, Stop clearing, MAX_HOOK_REMINDERS_PER_TURN=1, and read-only inbox suppression (DEF-028)', async () => {
    assert.equal(MAX_HOOK_REMINDERS_PER_TURN, 1);

    // Earlier pcos_propose must not blind later attachment with spaces in path
    const laterAttachment = captureTranscriptSignals([
      { step_index: 1, type: 'USER_INPUT', content: 'Review earlier rule and new spec.' },
      { step_index: 2, type: 'MODEL', tool_calls: [{ name: 'pcos_propose', args: {} }] },
      {
        step_index: 3,
        type: 'MODEL',
        tool_calls: [{ name: 'read_file', args: { Path: 'C:\\data\\00-intake\\Power Spec Rev 2.pdf' } }],
      },
    ]);
    assert.equal(laterAttachment.kind, 'verified_distillation_candidate');
    assert.equal(laterAttachment.reason, 'unstaged_raw_attachment');
    assert.equal(laterAttachment.shouldInject, true);

    // Same-turn cap blocks repeated reminders even if user step was not yet recorded
    const capped = captureTranscriptSignals(
      [
        { step_index: 1, type: 'PLANNER_RESPONSE', content: 'ok' },
        { step_index: 2, type: 'USER_INPUT', content: 'always prefer short answers' },
      ],
      { ...createDefaultHookConvState(), turnReminderCount: 1 }
    );
    assert.equal(capped.shouldInject, false);

    // Multi-turn Stop advances lastClearedStep and mid-turn allows attachment once without spamming
    const palaceDir = makeTempDir('pcos-hook-def028-');
    setupMockPalace(palaceDir);
    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'item.md'), '# Item\n', 'utf8');
    const statePath = path.join(palaceDir, 'state.json');
    const txPath = path.join(palaceDir, 'tx.jsonl');
    fs.writeFileSync(
      txPath,
      [
        JSON.stringify({ step_index: 1, type: 'USER_INPUT', content: 'Inspect this file.' }),
        JSON.stringify({
          step_index: 2,
          type: 'MODEL',
          tool_calls: [{ name: 'read_file', args: { Path: 'C:\\work\\documents\\Design Report.docx' } }],
        }),
      ].join('\n') + '\n',
      'utf8'
    );

    // Read-only subagent via enableWriteTools=false or subagentRole suppresses both Inbox incoming and pcos_propose
    const roByFlag = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-ro-flag', transcriptPath: txPath, enableWriteTools: false },
      { statePath }
    );
    assert.deepEqual(roByFlag, {});
    const roByRole = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-ro-role', transcriptPath: txPath, subagentRole: 'Codebase Reviewer' },
      { statePath }
    );
    assert.deepEqual(roByRole, {});

    // Mid-turn invocationNum > 0 allows unstaged_raw_attachment once, then suppresses second call in same turn
    const midAttach = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-attach', transcriptPath: txPath, invocationNum: 1 },
      { statePath }
    );
    assert.ok('injectSteps' in midAttach && midAttach.injectSteps?.length === 1);
    const midSpam = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-attach', transcriptPath: txPath, invocationNum: 2 },
      { statePath }
    );
    assert.deepEqual(midSpam, {});

    // Stop clears lastRemindedStep so next turn does not re-trigger the cleared attachment
    await handleHookInvocation('Stop', { conversationId: 'conv-attach' }, { statePath });
    fs.appendFileSync(txPath, JSON.stringify({ step_index: 3, type: 'USER_INPUT', content: 'Continue.' }) + '\n', 'utf8');
    fs.rmSync(path.join(palaceDir, '05-Inbox', 'incoming', 'item.md'));
    const nextTurn = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-attach', transcriptPath: txPath, invocationNum: 0 },
      { statePath }
    );
    assert.deepEqual(nextTurn, {});

    // Stateless calls (no transcript) against the same palace remind once and suppress repeat call
    fs.writeFileSync(path.join(palaceDir, '05-Inbox', 'incoming', 'item2.md'), '# Item 2\n', 'utf8');
    const stateless1 = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-stateless', invocationNum: 0 },
      { statePath }
    );
    assert.ok('injectSteps' in stateless1 && stateless1.injectSteps?.length === 1);
    const stateless2 = await handleHookInvocation(
      'PreInvocation',
      { palaceRoot: palaceDir, conversationId: 'conv-stateless', invocationNum: 0 },
      { statePath }
    );
    assert.deepEqual(stateless2, {});
  });
});
