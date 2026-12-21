import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosError, type PreferenceCard } from '@pcos/contracts';
import {
  AntigravityAdapter,
  HostAdapterRegistry,
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  truncateManagedBlockToChars,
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

const SAMPLE_CARDS: readonly PreferenceCard[] = [
  {
    doc_key: 'ring0:style-concise',
    title: 'Concise Replies',
    summary: 'Keep technical answers concise and direct',
    body: 'Use bullet lists instead of prose walls.',
    policy_level: 'default-preference',
    sha256: 'a'.repeat(64),
  },
  {
    doc_key: 'ring0:commit-rules',
    title: 'Zero No-Verify',
    summary: 'Never bypass git commit hooks',
    body: 'Always run full typecheck and test suite.',
    policy_level: 'hard-invariant',
    sha256: 'b'.repeat(64),
  },
];

describe('AntigravityAdapter & HostAdapterRegistry', () => {
  it('registers adapters, detects host presence, and throws PCOS_ERR_NOT_FOUND for unknown hosts', async () => {
    const homeDir = makeTempDir('pcos-agy-home-');
    fs.mkdirSync(path.join(homeDir, '.gemini'), { recursive: true });
    const adapter = new AntigravityAdapter({ homeDir });
    const registry = new HostAdapterRegistry().register(adapter);

    assert.equal(registry.has('antigravity'), true);
    assert.equal(registry.get('antigravity').hostId, 'antigravity');
    assert.throws(() => registry.get('cursor'), (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_NOT_FOUND');

    const detected = await registry.detectAvailableHosts();
    assert.deepEqual(detected.map((a) => a.hostId), ['antigravity']);
  });

  it('performs deterministic round-trip idempotent marker block upsert and clean removal', async () => {
    const homeDir = makeTempDir('pcos-agy-sync-');
    const targetPath = path.join(homeDir, '.gemini', 'GEMINI.md');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, '# Human Rules\n\nKeep my manual note.\n', 'utf8');

    const adapter = new AntigravityAdapter({ homeDir });
    const target = adapter.resolveDefaultTarget(homeDir);

    const first = await adapter.syncPreferences(SAMPLE_CARDS, target);
    assert.equal(first.changed, true);
    const contentAfterFirst = fs.readFileSync(targetPath, 'utf8');
    assert.ok(contentAfterFirst.includes('# Human Rules'));
    assert.ok(contentAfterFirst.includes(PCOS_MARKER_BEGIN));
    assert.ok(contentAfterFirst.includes(PCOS_MARKER_END));
    assert.ok(contentAfterFirst.indexOf('hard-invariant') < contentAfterFirst.indexOf('default-preference'));

    // Round-trip idempotency
    const second = await adapter.syncPreferences(SAMPLE_CARDS, target);
    assert.equal(second.changed, false);
    assert.equal(second.sha256, first.sha256);
    assert.equal(fs.readFileSync(targetPath, 'utf8'), contentAfterFirst);

    // Clean removal preserves surrounding human content
    const cleaned = await adapter.cleanPreferences(target);
    assert.equal(cleaned.changed, true);
    const afterClean = fs.readFileSync(targetPath, 'utf8');
    assert.equal(afterClean, '# Human Rules\n\nKeep my manual note.\n');
  });

  it('rejects malformed markers without overwriting disk content', async () => {
    const homeDir = makeTempDir('pcos-agy-bad-');
    const targetPath = path.join(homeDir, '.gemini', 'GEMINI.md');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const broken = `# Broken\n${PCOS_MARKER_BEGIN}\nunclosed\n`;
    fs.writeFileSync(targetPath, broken, 'utf8');

    const adapter = new AntigravityAdapter({ homeDir });
    await assert.rejects(
      () => adapter.syncPreferences(SAMPLE_CARDS, { host_id: 'antigravity', target_path: targetPath }),
      (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID'
    );
    assert.equal(fs.readFileSync(targetPath, 'utf8'), broken);
  });

  it('rolls back preference sync via TelemetryDb within 1 second (AC-21)', async () => {
    const palaceDir = makeTempDir('pcos-agy-palace-');
    const homeDir = makeTempDir('pcos-agy-undo-');
    const targetPath = path.join(homeDir, '.gemini', 'GEMINI.md');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const original = '# Original Instructions\n\nStay crisp.\n';
    fs.writeFileSync(targetPath, original, 'utf8');

    const db = TelemetryDb.open(palaceDir);
    try {
      const adapter = new AntigravityAdapter({ homeDir, telemetryDb: db });
      const target = adapter.resolveDefaultTarget(homeDir);

      const syncRes = await adapter.syncPreferencesWithUndo(SAMPLE_CARDS, target);
      assert.equal(syncRes.changed, true);
      assert.ok(syncRes.undo_id);
      assert.ok(fs.readFileSync(targetPath, 'utf8').includes(PCOS_MARKER_BEGIN));

      const t0 = performance.now();
      await adapter.rollbackPreferences(syncRes.undo_id);
      const elapsedMs = performance.now() - t0;
      assert.ok(elapsedMs < 1000, `Expected rollback <1000ms, got ${elapsedMs}ms`);
      assert.equal(fs.readFileSync(targetPath, 'utf8'), original);

      await assert.rejects(
        () => adapter.rollbackPreferences(syncRes.undo_id as string),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_NOT_FOUND'
      );

      // Rolling back a brand-new file removes it cleanly
      const freshTarget = path.join(homeDir, '.gemini', 'NEW_GEMINI.md');
      const createRes = await adapter.syncPreferencesWithUndo(SAMPLE_CARDS, {
        host_id: 'antigravity',
        target_path: freshTarget,
      });
      assert.equal(fs.existsSync(freshTarget), true);
      await adapter.rollbackPreferences(createRes.undo_id as string);
      assert.equal(fs.existsSync(freshTarget), false);
    } finally {
      db.close();
    }
  });

  it('truncates oversized managed blocks cleanly while preserving END marker', () => {
    const bigBlock = `${PCOS_MARKER_BEGIN}\n${'Rule line item for testing truncation.\n'.repeat(300)}${PCOS_MARKER_END}`;
    const res = truncateManagedBlockToChars(bigBlock, WINDSURF_MAX_CHARS);
    assert.equal(res.truncated, true);
    assert.ok(res.block.length <= WINDSURF_MAX_CHARS);
    assert.ok(res.block.startsWith(PCOS_MARKER_BEGIN));
    assert.ok(res.block.trimEnd().endsWith(PCOS_MARKER_END));
  });

  it('enforces default 1500-token budget cap on AntigravityAdapter (DEF-009)', async () => {
    const homeDir = makeTempDir('pcos-agy-cap-');
    const targetPath = path.join(homeDir, '.gemini', 'GEMINI.md');
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const adapter = new AntigravityAdapter({ homeDir });
    const bigCards: PreferenceCard[] = Array.from({ length: 12 }, (_, idx) => ({
      doc_key: `ring0:pref-${idx}`,
      title: `Preference ${idx}`,
      summary: `Summary rule item ${idx} for token budget testing.`,
      body: 'Detailed verbose policy text repeated to exceed 1500 tokens. '.repeat(25),
      policy_level: idx === 0 ? 'hard-invariant' : 'default-preference',
      sha256: String(idx).padStart(64, '0'),
    }));
    const syncRes = await adapter.syncPreferencesWithUndo(bigCards, adapter.resolveDefaultTarget(homeDir));
    assert.equal(syncRes.changed, true);
    assert.equal(syncRes.truncated, true);
    assert.ok(syncRes.warning);
    assert.ok((syncRes.token_estimate ?? 9999) <= 1500, `Expected <=1500t, got ${syncRes.token_estimate}`);
  });

  it('never cuts mid-line on oversized single-line blocks in truncateManagedBlockToChars (DEF-026)', () => {
    const longLine = 'A'.repeat(500);
    const block = `${PCOS_MARKER_BEGIN}\n## PCOS Managed Preferences\n\n${longLine}\n${PCOS_MARKER_END}`;
    const res = truncateManagedBlockToChars(block, 220);
    assert.equal(res.truncated, true);
    assert.ok(res.block.length <= 220);
    assert.ok(res.block.startsWith(PCOS_MARKER_BEGIN));
    assert.ok(res.block.trimEnd().endsWith(PCOS_MARKER_END));
    assert.equal(res.block.includes('AAAA'), false);
  });
});
