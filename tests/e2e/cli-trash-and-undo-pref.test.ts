import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runCli } from '@pcos/cli';
import { CuratorEngine } from '@pcos/curator';
import { PalaceFs, listTrashEntries } from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

async function execCliJson(
  argv: readonly string[],
  cwd: string
): Promise<{ exitCode: number; json: { ok: boolean; code: string; data?: Record<string, unknown> } }> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  const json = JSON.parse((stdout || stderr).trim()) as { ok: boolean; code: string; data?: Record<string, unknown> };
  return { exitCode, json };
}

test('pcos init in space-containing path, CRLF parsing, and PowerShell --json stdout purity', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-cli-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const spacedBase = path.join(root, 'Personal Cognitive Space');
  const palaceDir = path.join(spacedBase, 'ring0-palace');
  const initOut = await execCliJson(['init', palaceDir, '--json'], root);
  assert.equal(initOut.exitCode, 0);

  // CRLF frontmatter document parsing
  const crlfPath = path.join(palaceDir, '50-Research', 'crlf-note.md');
  fs.writeFileSync(
    crlfPath,
    [
      '---',
      'id: crlf-note',
      'type: research',
      'title: CRLF Parsing Verification',
      'status: active',
      'updated: 2026-12-03',
      'summary: Ensures CRLF frontmatter parses cleanly on Windows',
      'tags: [windows, crlf]',
      '---',
      '# CRLF Note',
      '',
      'Line one.',
      '',
    ].join('\r\n'),
    'utf8'
  );

  const palace = PalaceFs.open(palaceDir);
  const doc = palace.readDocument('ring0', '50-Research/crlf-note.md');
  assert.equal(doc.frontmatter.id, 'crlf-note');

  const binPath = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin.js');
  const rawStdout = execFileSync(process.execPath, [binPath, 'stats', '--palace', palaceDir, '--json'], {
    encoding: 'utf8',
  });
  const parsed = JSON.parse(rawStdout) as { ok: boolean; data: { total_docs: number } };
  assert.equal(parsed.ok, true);
  assert.ok(parsed.data.total_docs >= 1);

  if (process.platform === 'win32') {
    const psScript = `& node '${binPath.replace(/'/g, "''")}' stats --palace '${palaceDir.replace(/'/g, "''")}' --json | ConvertFrom-Json | Select-Object -ExpandProperty ok`;
    const psOut = execFileSync('powershell', ['-NoProfile', '-Command', psScript], { encoding: 'utf8' }).trim();
    assert.equal(psOut, 'True');
  }

  const doctorOut = await execCliJson(['doctor', '--palace', palaceDir, '--json'], root);
  assert.equal(doctorOut.exitCode, 0);
});

test('30-day .pcos/trash/ retention, lossless restore, and >30d purge', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-trash-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  await execCliJson(['init', palaceDir, '--json'], root);

  const palace = PalaceFs.open(palaceDir);
  const written = await palace.writeDocument({
    mountId: 'ring0',
    relPath: '70-Projects/trash-e2e.md',
    frontmatter: {
      id: 'trash-e2e',
      type: 'memory',
      title: 'Trash E2E',
      status: 'active',
      updated: '2026-12-03',
      summary: '30-day trash retention test',
      editable: 'agent-managed',
    },
    body: '# Trash E2E\n\nKeep reversible.\n',
    createOnly: true,
  });

  const t0 = new Date('2026-12-01T00:00:00Z');
  const meta1 = await palace.moveToTrash('ring0', '70-Projects/trash-e2e.md', {
    expectedSha256: written.sha256,
    now: t0,
  });
  assert.equal(palace.purgeExpiredTrash(new Date(t0.getTime() + 10 * 86_400_000)).length, 0);
  assert.equal(listTrashEntries(palaceDir).length, 1);

  const restored = await palace.restoreFromTrash(meta1.trash_id);
  assert.equal(restored.sha256, written.sha256);

  const meta2 = await palace.moveToTrash('ring0', '70-Projects/trash-e2e.md', {
    expectedSha256: written.sha256,
    now: t0,
  });
  const purged = palace.purgeExpiredTrash(new Date(t0.getTime() + 31 * 86_400_000));
  assert.deepEqual(purged, [meta2.trash_id]);
  assert.equal(listTrashEntries(palaceDir).length, 0);
});

test('Explicit preference sync to Antigravity GEMINI.md and <=1s undo-pref rollback', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-pref-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const geminiPath = path.join(root, 'GEMINI.md');
  const initialGemini = '# Host Rules\n\nExisting user rules.\n';
  fs.writeFileSync(geminiPath, initialGemini, 'utf8');
  await execCliJson(['init', palaceDir, '--json'], root);

  const curator = CuratorEngine.open(palaceDir, {
    enableWatcher: false,
    hostTargets: [{ host_id: 'antigravity', target_path: geminiPath }],
  });
  try {
    const proposed = await curator.propose({
      op: 'create',
      source_channel: 'explicit_preference',
      frontmatter: {
        id: 'pref-concise',
        type: 'preference',
        title: 'Concise STE-Lite Style',
        status: 'active',
        updated: '2026-12-03',
        summary: 'Prefer short active-voice sentences',
        tags: ['writing'],
      },
      body: 'Use short active-voice sentences.\n',
    });
    assert.equal(proposed.status, 'applied');
    assert.ok(proposed.undo_id);

    const syncOut = await execCliJson(
      ['sync-hosts', '--palace', palaceDir, '--target', geminiPath, '--json'],
      root
    );
    assert.equal(syncOut.exitCode, 0);
    const afterSync = fs.readFileSync(geminiPath, 'utf8');
    assert.ok(afterSync.includes('<!-- PCOS-MANAGED-BEGIN -->'));
    assert.ok(afterSync.includes('pref-concise'));

    const checkClean = await execCliJson(
      ['sync-hosts', '--palace', palaceDir, '--target', geminiPath, '--check', '--json'],
      root
    );
    assert.equal(checkClean.exitCode, 0);

    const tStart = performance.now();
    const undoRes = await curator.undoPreference(proposed.undo_id!);
    const undoMs = performance.now() - tStart;
    assert.ok(undoMs < 1000, `Expected undoPreference < 1000ms, got ${undoMs.toFixed(2)}ms`);
    assert.equal(undoRes.pref_key, 'ring0:pref-concise');
    const afterUndo = fs.readFileSync(geminiPath, 'utf8');
    assert.equal(afterUndo.includes('pref-concise'), false);
  } finally {
    curator.close();
  }
});
