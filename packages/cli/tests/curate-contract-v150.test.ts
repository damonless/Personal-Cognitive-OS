import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json: {
    readonly ok: boolean;
    readonly command: string;
    readonly code: string;
    readonly data: Record<string, unknown>;
    readonly error?: { readonly code: string; readonly message: string };
  } | null;
}

async function execCli(argv: readonly string[], cwd: string): Promise<CapturedRun> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    cwd,
  });
  const stdout = out.join('');
  const stderr = err.join('');
  let json: CapturedRun['json'] = null;
  if (argv.includes('--json')) {
    const lines = stdout.trimEnd().split('\n');
    assert.equal(lines.length, 1, `Expected single-line JSON on stdout, got: ${stdout}`);
    json = JSON.parse(lines[0]!) as CapturedRun['json'];
  }
  return { code, stdout, stderr, json };
}

describe('@pcos/cli curate v1.5.0 CurateInput contract alignment', () => {
  it('supports reflect_brief, --target-mount, --destination-mount, --decay-mode, and --grace-days', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-curate-v150-'));
    const palaceDir = path.join(tmp, 'palace');
    const packDir = path.join(tmp, 'pack-rw');
    fs.mkdirSync(path.join(packDir, '80-Domains'), { recursive: true });
    const today = new Date().toISOString().slice(0, 10);
    fs.writeFileSync(
      path.join(packDir, '80-Domains', 'pack-card.md'),
      `---\nid: pack-card\ntype: domain\ntitle: Pack Card\nstatus: active\nupdated: ${today}\nsummary: Mounted pack card.\n---\n\n# Pack Card\n\nBody.\n`,
      'utf8'
    );

    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const mountRes = await execCli(
        [
          'mount', '--palace', palaceDir, '--id', 'ext-rw', '--path', packDir,
          '--mode', 'gated-rw', '--whitelist', '**/*', '--validator', 'core-frontmatter',
          '--visibility', 'personal', '--json',
        ],
        tmp
      );
      assert.equal(mountRes.code, CLI_EXIT_CODES.OK);

      const feedFile = path.join(tmp, 'fresh-note.md');
      fs.writeFileSync(
        feedFile,
        `---\nid: fresh-unrecalled\ntype: note\ntitle: Fresh Unrecalled Note\nupdated: ${today}\nsummary: Fresh note with zero recall hits.\n---\n\n# Fresh\n\nBody.\n`,
        'utf8'
      );
      const ing = await execCli(['ingest', feedFile, '--palace', palaceDir, '--auto', '--json'], tmp);
      assert.equal(ing.code, CLI_EXIT_CODES.OK);
      const sha256 = String(ing.json?.data['new_sha256'] ?? '');
      assert.equal(sha256.length, 64);

      // 1. pcos curate reflect_brief --json
      const briefAll = await execCli(['curate', 'reflect_brief', '--palace', palaceDir, '--json'], tmp);
      assert.equal(briefAll.code, CLI_EXIT_CODES.OK);
      assert.equal(briefAll.json?.ok, true);
      assert.equal(briefAll.json?.data['action'], 'reflect_brief');
      const reportAll = (briefAll.json?.data['findings'] as Record<string, unknown>[])[0]!;
      assert.equal(reportAll['sub_mount_view'], false);
      assert.ok((reportAll['scoped_mount_ids'] as string[]).includes('ring0'));
      assert.ok((reportAll['scoped_mount_ids'] as string[]).includes('ext-rw'));

      // 2. pcos curate reflect_brief --target-mount ring0 --json
      const briefRing0 = await execCli(
        ['curate', 'reflect_brief', '--target-mount', 'ring0', '--palace', palaceDir, '--json'],
        tmp
      );
      assert.equal(briefRing0.code, CLI_EXIT_CODES.OK);
      const reportRing0 = (briefRing0.json?.data['findings'] as Record<string, unknown>[])[0]!;
      assert.deepEqual(reportRing0['scoped_mount_ids'], ['ring0']);
      assert.equal(reportRing0['sub_mount_view'], true);

      // 3. pcos curate decay_audit --decay-mode recall_only --grace-days 0 --json
      const defaultDecay = await execCli(['curate', 'decay_audit', '--palace', palaceDir, '--json'], tmp);
      assert.equal(defaultDecay.code, CLI_EXIT_CODES.OK);
      const defaultKeys = (defaultDecay.json?.data['affected_keys'] as string[]) ?? [];
      assert.equal(defaultKeys.includes('ring0:fresh-unrecalled'), false);

      const recallDecay = await execCli(
        ['curate', 'decay_audit', '--decay-mode', 'recall_only', '--grace-days', '0', '--target-mount', 'ring0', '--palace', palaceDir, '--json'],
        tmp
      );
      assert.equal(recallDecay.code, CLI_EXIT_CODES.OK);
      const recallKeys = (recallDecay.json?.data['affected_keys'] as string[]) ?? [];
      assert.equal(recallKeys.includes('ring0:fresh-unrecalled'), true);
      assert.equal(recallKeys.some((k) => k.startsWith('ext-rw:')), false);

      const maxGrace = await execCli(
        ['curate', 'decay_audit', '--decay-mode', 'activity', '--grace-days', '365', '--palace', palaceDir, '--json'],
        tmp
      );
      assert.equal(maxGrace.code, CLI_EXIT_CODES.OK);

      // 4. pcos curate move --destination-mount ext-rw (dry-run forwards destination_mount)
      const moveCross = await execCli(
        [
          'curate', 'move', '--palace', palaceDir,
          '--target-id', 'ring0:fresh-unrecalled',
          '--expected-sha256', sha256,
          '--zone', '80-Domains',
          '--destination-mount', 'ext-rw',
          '--json',
        ],
        tmp
      );
      assert.equal(moveCross.code, CLI_EXIT_CODES.OK);
      const moveFinding = (moveCross.json?.data['findings'] as Record<string, unknown>[])[0]!;
      assert.equal(moveFinding['doc_key'], 'ext-rw:fresh-unrecalled');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects invalid --decay-mode and --grace-days values with exit code 2 (PCOS_ERR_SCHEMA_INVALID)', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-curate-err-'));
    const palaceDir = path.join(tmp, 'palace');
    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);

      for (const badDecayArgs of [
        ['curate', 'decay_audit', '--decay-mode', 'bogus', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--decay-mode', 'recall-only', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--decay-mode', '--palace', palaceDir, '--json'],
      ]) {
        const res = await execCli(badDecayArgs, tmp);
        assert.equal(res.code, CLI_EXIT_CODES.INVALID_ARGS);
        assert.equal(res.json?.ok, false);
        assert.equal(res.json?.code, 'PCOS_ERR_SCHEMA_INVALID');
      }

      for (const badGraceArgs of [
        ['curate', 'decay_audit', '--grace-days', '-1', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--grace-days', '366', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--grace-days', '1.5', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--grace-days', 'abc', '--palace', palaceDir, '--json'],
        ['curate', 'decay_audit', '--grace-days', '--palace', palaceDir, '--json'],
      ]) {
        const res = await execCli(badGraceArgs, tmp);
        assert.equal(res.code, CLI_EXIT_CODES.INVALID_ARGS);
        assert.equal(res.json?.ok, false);
        assert.equal(res.json?.code, 'PCOS_ERR_SCHEMA_INVALID');
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
