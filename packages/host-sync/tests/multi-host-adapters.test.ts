import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { HOST_IDS, PcosError, type PreferenceCard } from '@pcos/contracts';
import {
  CURSOR_DEFAULT_MDC_HEADER,
  ClaudeCodeAdapter,
  CodexAdapter,
  CursorAdapter,
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  WindsurfAdapter,
  createDefaultHostRegistry,
  estimatePreferenceTokens,
  renderPreferenceBlockWithBudget,
} from '@pcos/host-sync';
import { TelemetryDb } from '@pcos/telemetry';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

const CORE_CARDS: readonly PreferenceCard[] = [
  {
    doc_key: 'ring0:hard-safety',
    title: 'Never Bypass Verification',
    summary: 'Always run build, typecheck, and tests before commit',
    body: 'Never pass --no-verify to git commit under any circumstances.',
    policy_level: 'hard-invariant',
    sha256: 'a'.repeat(64),
  },
  {
    doc_key: 'ring0:style-bullets',
    title: 'Concise Bullet Delivery',
    summary: 'Prefer short bulleted summaries over long paragraphs',
    body: 'Use crisp active-voice bullets with exact file paths.',
    policy_level: 'default-preference',
    sha256: 'b'.repeat(64),
  },
];

describe('Phase 3 Multi-Host HostAdapters (Q8-B)', () => {
  it('createDefaultHostRegistry registers all 5 canonical HostIds and detects presence', async () => {
    const homeDir = makeTempDir('pcos-5host-home-');
    const wsDir = makeTempDir('pcos-5host-ws-');
    fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.claude'), { recursive: true });
    fs.mkdirSync(path.join(homeDir, '.codex'), { recursive: true });
    fs.mkdirSync(path.join(wsDir, '.cursor'), { recursive: true });
    fs.writeFileSync(path.join(wsDir, '.windsurfrules'), '# Local Windsurf\n', 'utf8');

    const registry = createDefaultHostRegistry({ homeDir });
    assert.deepEqual(
      registry.list().map((a) => a.hostId).sort(),
      [...HOST_IDS].sort()
    );

    const detected = await registry.detectAvailableHosts(wsDir);
    assert.deepEqual(
      detected.map((a) => a.hostId).sort(),
      [...HOST_IDS].sort()
    );
  });

  it('ClaudeCodeAdapter and CodexAdapter support workspace & home targets, idempotency, malformed guards, and <1s rollback', async () => {
    const palaceDir = makeTempDir('pcos-cc-palace-');
    const homeDir = makeTempDir('pcos-cc-home-');
    const wsDir = makeTempDir('pcos-cc-ws-');
    const db = TelemetryDb.open(palaceDir);

    try {
      const claude = new ClaudeCodeAdapter({ homeDir, telemetryDb: db });
      const codex = new CodexAdapter({ homeDir, telemetryDb: db });

      const claudeTarget = claude.resolveDefaultTarget(homeDir, wsDir);
      const codexTarget = codex.resolveDefaultTarget(homeDir);
      assert.equal(claudeTarget.target_path, path.join(wsDir, 'CLAUDE.md'));
      assert.equal(codexTarget.target_path, path.join(homeDir, '.codex', 'AGENTS.md'));

      fs.writeFileSync(claudeTarget.target_path, '# Project Claude Notes\n\nKeep tests green.\n', 'utf8');

      const c1 = await claude.syncPreferencesWithUndo(CORE_CARDS, claudeTarget);
      assert.equal(c1.changed, true);
      assert.ok(c1.undo_id);
      const c2 = await claude.syncPreferencesWithUndo(CORE_CARDS, claudeTarget);
      assert.equal(c2.changed, false);
      assert.equal(await claude.checkPreferenceDrift(CORE_CARDS, claudeTarget), false);

      // Rollback restores original CLAUDE.md in <1s
      const t0 = performance.now();
      await claude.rollbackPreferences(c1.undo_id);
      assert.ok(performance.now() - t0 < 1000);
      assert.equal(fs.readFileSync(claudeTarget.target_path, 'utf8'), '# Project Claude Notes\n\nKeep tests green.\n');

      // Codex sync + malformed marker protection
      const x1 = await codex.syncPreferencesWithUndo(CORE_CARDS, codexTarget);
      assert.equal(x1.changed, true);
      assert.ok(fs.readFileSync(codexTarget.target_path, 'utf8').includes(PCOS_MARKER_BEGIN));

      const brokenCodex = `# Broken\n${PCOS_MARKER_BEGIN}\nmissing end\n`;
      fs.writeFileSync(codexTarget.target_path, brokenCodex, 'utf8');
      await assert.rejects(
        () => codex.syncPreferences(CORE_CARDS, codexTarget),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID'
      );
      assert.equal(fs.readFileSync(codexTarget.target_path, 'utf8'), brokenCodex);
    } finally {
      db.close();
    }
  });

  it('CursorAdapter injects MDC frontmatter on new .mdc files, deletes standalone empty file on clean, and rolls back', async () => {
    const palaceDir = makeTempDir('pcos-cursor-palace-');
    const homeDir = makeTempDir('pcos-cursor-home-');
    const wsDir = makeTempDir('pcos-cursor-ws-');
    const db = TelemetryDb.open(palaceDir);

    try {
      const cursor = new CursorAdapter({ homeDir, telemetryDb: db });
      const target = cursor.resolveDefaultTarget(homeDir, wsDir);
      assert.ok(target.target_path.endsWith(path.join('.cursor', 'rules', 'pcos-preferences.mdc')));

      const s1 = await cursor.syncPreferencesWithUndo(CORE_CARDS, target);
      assert.equal(s1.changed, true);
      const createdText = fs.readFileSync(target.target_path, 'utf8');
      assert.ok(createdText.startsWith(CURSOR_DEFAULT_MDC_HEADER));
      assert.ok(createdText.includes(PCOS_MARKER_BEGIN));
      assert.equal(await cursor.checkPreferenceDrift(CORE_CARDS, target), false);

      // Cleaning a standalone .mdc file deletes it, and rollback restores it cleanly
      const cleaned = await cursor.cleanPreferences(target);
      assert.equal(cleaned.changed, true);
      assert.equal(fs.existsSync(target.target_path), false);
      assert.ok(cleaned.undo_id);
      await cursor.rollbackPreferences(cleaned.undo_id);
      assert.equal(fs.readFileSync(target.target_path, 'utf8'), createdText);

      // Preserves custom prose inside .mdc when cleaning
      fs.writeFileSync(target.target_path, `${createdText}\n## Human Cursor Rule\nKeep C99.\n`, 'utf8');
      await cursor.cleanPreferences(target);
      const afterCleanWithProse = fs.readFileSync(target.target_path, 'utf8');
      assert.ok(afterCleanWithProse.includes('alwaysApply: true'));
      assert.ok(afterCleanWithProse.includes('## Human Cursor Rule'));
      assert.equal(afterCleanWithProse.includes(PCOS_MARKER_BEGIN), false);
    } finally {
      db.close();
    }
  });

  it('WindsurfAdapter enforces <=6,000-char hard cap, preserves hard-invariants over default-preferences, and protects human prose', async () => {
    const palaceDir = makeTempDir('pcos-wsurf-palace-');
    const homeDir = makeTempDir('pcos-wsurf-home-');
    const wsDir = makeTempDir('pcos-wsurf-ws-');
    const db = TelemetryDb.open(palaceDir);

    const manyCards: PreferenceCard[] = [
      {
        doc_key: 'ring0:inv-primary',
        title: 'Critical Safety Invariant',
        summary: 'Must always survive Windsurf budget trimming',
        body: 'Critical invariant body rule.',
        policy_level: 'hard-invariant',
        sha256: 'c'.repeat(64),
      },
      ...Array.from({ length: 18 }, (_, i) => ({
        doc_key: `ring0:pref-${String(i + 1).padStart(2, '0')}`,
        title: `Preference Rule ${i + 1}`,
        summary: `Summary for preference rule number ${i + 1} with deterministic text.`,
        body: `${'Verbose preference guidance line for Windsurf budget trimming test. '.repeat(8)}`,
        policy_level: 'default-preference' as const,
        sha256: 'd'.repeat(64),
      })),
    ];

    try {
      const budgetRes = renderPreferenceBlockWithBudget(manyCards, { maxChars: 2400, maxTokens: 700 });
      assert.equal(budgetRes.truncated, true);
      assert.ok(budgetRes.charCount <= 2400);
      assert.ok(estimatePreferenceTokens(budgetRes.block) <= 700);
      assert.ok(budgetRes.block.includes('ring0:inv-primary'));

      const windsurf = new WindsurfAdapter({ homeDir, telemetryDb: db });
      const target = windsurf.resolveDefaultTarget(homeDir, wsDir);
      assert.equal(target.target_path, path.join(wsDir, '.windsurfrules'));

      const humanHeader = '# Existing Windsurf Workspace Rules\n\n' + 'Human rule line.\n'.repeat(120);
      fs.writeFileSync(target.target_path, humanHeader, 'utf8');

      const syncRes = await windsurf.syncPreferencesWithUndo(manyCards, target);
      assert.equal(syncRes.changed, true);
      assert.equal(syncRes.truncated, true);
      assert.ok(syncRes.warning);

      const finalContent = fs.readFileSync(target.target_path, 'utf8');
      assert.ok(finalContent.length <= WINDSURF_MAX_CHARS, `Got length=${finalContent.length}`);
      assert.ok(finalContent.includes('# Existing Windsurf Workspace Rules'));
      assert.ok(finalContent.includes('ring0:inv-primary'));
      assert.ok(finalContent.includes(PCOS_MARKER_BEGIN));
      assert.ok(finalContent.includes(PCOS_MARKER_END));
      assert.equal(await windsurf.checkPreferenceDrift(manyCards, target), false);

      // Idempotent second sync does not rewrite
      const second = await windsurf.syncPreferencesWithUndo(manyCards, target);
      assert.equal(second.changed, false);

      // Overflow human prose (>= 6,000 chars): skip without corrupting human content
      const overflowTarget = { host_id: 'windsurf' as const, target_path: path.join(wsDir, 'overflow.windsurfrules') };
      const overflowProse = '# Overflow Rules\n' + 'x'.repeat(WINDSURF_MAX_CHARS + 50);
      fs.writeFileSync(overflowTarget.target_path, overflowProse, 'utf8');
      const overflowRes = await windsurf.syncPreferencesWithUndo(CORE_CARDS, overflowTarget);
      assert.equal(overflowRes.changed, false);
      assert.equal(overflowRes.truncated, true);
      assert.equal(fs.readFileSync(overflowTarget.target_path, 'utf8'), overflowProse);
    } finally {
      db.close();
    }
  });

  it('compacts largest default-preference bodies first so short operational rules keep full bodies (DEF-004)', async () => {
    const palaceDir = makeTempDir('pcos-vol-trim-palace-');
    const homeDir = makeTempDir('pcos-vol-trim-home-');
    const wsDir = makeTempDir('pcos-vol-trim-ws-');
    const db = TelemetryDb.open(palaceDir);
    try {
      const cards: PreferenceCard[] = [
        {
          doc_key: 'ring0:inv-core',
          title: 'Core Invariant',
          summary: 'Always enforce core safety.',
          body: 'Core invariant body.',
          policy_level: 'hard-invariant',
          sha256: 'a'.repeat(64),
        },
        {
          doc_key: 'ring0:a-large-profile',
          title: 'Large User Profile Seed',
          summary: 'Verbose profile seed card.',
          body: 'Detailed background profile line. '.repeat(120),
          policy_level: 'default-preference',
          sha256: 'b'.repeat(64),
        },
        {
          doc_key: 'ring0:z-short-op-1',
          title: 'Short Op One',
          summary: 'Short rule 1.',
          body: 'SHORT_RULE_ONE_BODY',
          policy_level: 'default-preference',
          sha256: 'c'.repeat(64),
        },
        {
          doc_key: 'ring0:z-short-op-2',
          title: 'Short Op Two',
          summary: 'Short rule 2.',
          body: 'SHORT_RULE_TWO_BODY',
          policy_level: 'default-preference',
          sha256: 'd'.repeat(64),
        },
      ];

      const res = renderPreferenceBlockWithBudget(cards, { maxChars: 1400, maxTokens: 500 });
      assert.equal(res.truncated, true);
      assert.ok(res.block.includes('ring0:inv-core'));
      assert.ok(res.block.includes('ring0:a-large-profile'));
      assert.equal(res.block.includes('Detailed background profile line.'), false);
      assert.ok(res.block.includes('SHORT_RULE_ONE_BODY'));
      assert.ok(res.block.includes('SHORT_RULE_TWO_BODY'));

      const windsurf = new WindsurfAdapter({ homeDir, telemetryDb: db, maxChars: 1400, maxTokens: 500 });
      const target = windsurf.resolveDefaultTarget(homeDir, wsDir);
      await windsurf.syncPreferences(cards, target);
      assert.equal(await windsurf.checkPreferenceDrift(cards, target), false);
    } finally {
      db.close();
    }
  });

  it('emits summary-only inline markers, compaction footer notices, and hard-invariant line-boundary warnings (DEF-026)', async () => {
    const palaceDir = makeTempDir('pcos-def026-palace-');
    const homeDir = makeTempDir('pcos-def026-home-');
    const db = TelemetryDb.open(palaceDir);
    try {
      const compactRes = renderPreferenceBlockWithBudget(
        [
          {
            doc_key: 'ring0:empty-pref',
            title: 'Empty Pref',
            summary: 'Empty body card.',
            body: '   ',
            policy_level: 'default-preference',
            sha256: 'e'.repeat(64),
          },
          {
            doc_key: 'ring0:large-pref',
            title: 'Large Pref',
            summary: 'Large body card.',
            body: 'Detailed verbose policy clause. '.repeat(30),
            policy_level: 'default-preference',
            sha256: 'f'.repeat(64),
          },
        ],
        { maxChars: 420 }
      );
      assert.equal(compactRes.compactedCount, 1);
      assert.equal(compactRes.droppedCount, 0);
      assert.ok(compactRes.warning);
      assert.ok(compactRes.block.includes('[summary-only: body compacted to fit host budget; inspect `ring0:large-pref` for full text]'));
      assert.equal(compactRes.block.includes('ring0:empty-pref` for full text'), false);
      assert.ok(compactRes.block.includes('compacted 1 card body(ies)'));

      const invLines = Array.from({ length: 14 }, (_, i) => `- Clause ${i + 1}: keep verification strict.`).join('\n');
      const hardCard: PreferenceCard = {
        doc_key: 'ring0:hard-clauses',
        title: 'Hard Clauses',
        summary: 'Multi-line hard invariant.',
        body: invLines,
        policy_level: 'hard-invariant',
        sha256: '1'.repeat(64),
      };
      const hardRes = renderPreferenceBlockWithBudget([hardCard], { maxChars: 520 });
      assert.equal(hardRes.hardInvariantTruncated, true);
      assert.ok(hardRes.warning?.includes('WARNING: hard-invariant clauses truncated'));
      assert.ok(hardRes.block.includes('Clause 1: keep verification strict.'));
      assert.ok(hardRes.block.includes('WARNING: hard-invariant clauses truncated on line boundary'));

      const claude = new ClaudeCodeAdapter({ homeDir, telemetryDb: db, maxChars: 520 });
      const target = claude.resolveDefaultTarget(homeDir);
      const syncOut = await claude.syncPreferencesWithUndo([hardCard], target);
      assert.equal(syncOut.changed, true);
      assert.ok(syncOut.warning?.includes('hard-invariant'));
    } finally {
      db.close();
    }
  });
});
