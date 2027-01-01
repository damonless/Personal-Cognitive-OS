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
    readonly meta: { readonly duration_ms: number; readonly warnings: readonly string[] };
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

function listDemoTempDirs(): Set<string> {
  return new Set(
    fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith('palacekernel-demo-'))
  );
}

describe('pcos demo and pcos init --starter', () => {
  it('runs all 4 real microkernel acts in <5s with zero temp residual and clean --json output', async () => {
    const before = listDemoTempDirs();
    const res = await execCli(['demo', '--json'], os.tmpdir());
    assert.equal(res.code, CLI_EXIT_CODES.OK, res.stderr || res.stdout);
    assert.equal(res.stderr, '');
    assert.equal(res.json?.ok, true);
    assert.equal(res.json?.command, 'pcos demo');

    const data = res.json!.data;
    assert.equal(data['kept'], false);
    assert.equal(data['cleaned_up'], true);
    assert.ok(Number(data['total_ms']) < 5000, `Expected demo <5000ms, got ${data['total_ms']}ms`);

    const acts = data['acts'] as Record<string, Record<string, unknown>>;
    assert.equal(acts['act1_retrieval']?.['top_hit'], 'ring0:eviction-hot-key-starvation');
    assert.ok(Number(acts['act1_retrieval']?.['l1_count']) >= 1);
    assert.equal(acts['act2_ast_drift']?.['before_status'], 'fresh');
    assert.equal(acts['act2_ast_drift']?.['after_status'], 'stale');
    assert.equal(acts['act2_ast_drift']?.['has_drift_before'], false);
    assert.equal(acts['act2_ast_drift']?.['has_drift_after'], true);
    assert.ok(Number(acts['act3_failure_recall']?.['hit_count']) >= 1);
    assert.ok((acts['act3_failure_recall']?.['doc_keys'] as string[]).includes('ring0:eviction-hot-key-starvation'));
    assert.equal(acts['act4_secret_block']?.['status'], 'rejected');
    assert.equal(acts['act4_secret_block']?.['error_code'], 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
    assert.equal(acts['act4_secret_block']?.['file_written'], false);

    const after = listDemoTempDirs();
    const leaked = [...after].filter((name) => !before.has(name));
    assert.deepEqual(leaked, []);
  });

  it('supports human output, --help, bare --keep, and --keep <dir> with fail-closed validation', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-demo-keep-'));
    let bareKeptRoot = '';
    try {
      const help = await execCli(['demo', '--help'], tmp);
      assert.equal(help.code, CLI_EXIT_CODES.OK);
      assert.match(help.stdout, /Usage: pcos demo/);
      assert.match(help.stdout, /--keep/);

      const human = await execCli(['demo'], tmp);
      assert.equal(human.code, CLI_EXIT_CODES.OK, human.stderr);
      assert.equal(human.stderr, '');
      assert.match(human.stdout, /1\. Retrieval/);
      assert.match(human.stdout, /2\. AST Drift/);
      assert.match(human.stdout, /3\. Hook Recall/);
      assert.match(human.stdout, /4\. Secret Block/);
      assert.match(human.stdout, /init --dir \.\/my-palace --starter/);

      const explicitDir = path.join(tmp, 'kept-demo');
      const kept = await execCli(['demo', '--keep', explicitDir, '--json'], tmp);
      assert.equal(kept.code, CLI_EXIT_CODES.OK, kept.stderr);
      assert.equal(kept.json?.data['kept'], true);
      assert.equal(kept.json?.data['cleaned_up'], false);
      assert.equal(kept.json?.data['workspace_root'], explicitDir);
      assert.equal(fs.existsSync(path.join(explicitDir, 'palace', 'palace.yaml')), true);
      assert.equal(fs.existsSync(path.join(explicitDir, 'aurora-cache', 'src', 'eviction.ts')), true);

      const nonEmptyReject = await execCli(['demo', '--keep', explicitDir, '--json'], tmp);
      assert.equal(nonEmptyReject.code, CLI_EXIT_CODES.INVALID_ARGS);
      assert.equal(nonEmptyReject.json?.error?.code, 'PCOS_ERR_SCHEMA_INVALID');

      const existingFile = path.join(tmp, 'existing-file.txt');
      fs.writeFileSync(existingFile, 'do not touch', 'utf8');
      const fileReject = await execCli(['demo', '--keep', existingFile, '--json'], tmp);
      assert.equal(fileReject.code, CLI_EXIT_CODES.INVALID_ARGS);
      assert.equal(fs.readFileSync(existingFile, 'utf8'), 'do not touch');

      const emptyFlagReject = await execCli(['demo', '--keep=', '--json'], tmp);
      assert.equal(emptyFlagReject.code, CLI_EXIT_CODES.INVALID_ARGS);

      const keepHelp = await execCli(['demo', '--keep', '-h'], tmp);
      assert.equal(keepHelp.code, CLI_EXIT_CODES.OK);
      assert.match(keepHelp.stdout, /Usage: pcos demo/);
      assert.equal(fs.existsSync(path.join(tmp, '-h')), false);

      const keepFalse = await execCli(['demo', '--keep=false', '--json'], tmp);
      assert.equal(keepFalse.code, CLI_EXIT_CODES.OK, keepFalse.stderr);
      assert.equal(keepFalse.json?.data['kept'], false);
      assert.equal(keepFalse.json?.data['cleaned_up'], true);
      assert.equal(fs.existsSync(path.join(tmp, 'false')), false);

      const danglingLink = path.join(tmp, 'dangling-keep-link');
      try {
        fs.symlinkSync(path.join(tmp, 'missing-target'), danglingLink, process.platform === 'win32' ? 'junction' : 'dir');
        const linkReject = await execCli(['demo', '--keep', danglingLink, '--json'], tmp);
        assert.equal(linkReject.code, CLI_EXIT_CODES.INVALID_ARGS);
        assert.equal(linkReject.json?.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'EPERM') throw err;
      }

      const bareKeep = await execCli(['demo', '--keep', '--json'], tmp);
      assert.equal(bareKeep.code, CLI_EXIT_CODES.OK, bareKeep.stderr);
      bareKeptRoot = String(bareKeep.json?.data['workspace_root'] ?? '');
      assert.equal(bareKeep.json?.data['kept'], true);
      assert.equal(fs.existsSync(path.join(bareKeptRoot, 'palace', 'palace.yaml')), true);
    } finally {
      if (bareKeptRoot) fs.rmSync(bareKeptRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });

  it('creates bilingual starter card idempotently with init --starter without swallowing positional dir', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-init-starter-'));
    const starterPalace = path.join(tmp, 'starter-palace');
    const plainPalace = path.join(tmp, 'plain-palace');
    try {
      const plain = await execCli(['init', plainPalace, '--json'], tmp);
      assert.equal(plain.code, CLI_EXIT_CODES.OK, plain.stderr);
      assert.equal(fs.existsSync(path.join(plainPalace, '80-Domains', 'starter-welcome-memory.md')), false);
      assert.equal(plain.json?.data['starter_card'], undefined);
      const plainCount = Number(plain.json?.data['palace_docs']);

      const first = await execCli(['init', '--starter', starterPalace], tmp);
      assert.equal(first.code, CLI_EXIT_CODES.OK, first.stderr);
      assert.match(first.stdout, /Ask your AI to write your first memory:/);
      assert.match(first.stdout, /starter-welcome-memory\.md/);

      const starterCardPath = path.join(starterPalace, '80-Domains', 'starter-welcome-memory.md');
      assert.equal(fs.existsSync(starterCardPath), true);
      const originalBody = fs.readFileSync(starterCardPath, 'utf8');
      assert.match(originalBody, /欢迎使用 PalaceKernel/);

      const search = await execCli(['search', '--palace', starterPalace, '--level', 'L0', '--limit', '50', '--json'], tmp);
      assert.equal(search.code, CLI_EXIT_CODES.OK, search.stderr);
      const keys = (search.json?.data['results'] as Array<{ doc_key: string }>).map((r) => r.doc_key);
      assert.ok(keys.includes('ring0:starter-welcome-memory'), `Missing starter key in ${JSON.stringify(keys)}`);

      const customBody = originalBody.replace('Edit or delete it anytime.', 'Customized by user.');
      fs.writeFileSync(starterCardPath, customBody, 'utf8');
      const second = await execCli(['init', '--dir', starterPalace, '--starter', '--json'], tmp);
      assert.equal(second.code, CLI_EXIT_CODES.OK, second.stderr);
      assert.equal(second.json?.data['starter_created'], false);
      assert.equal(second.json?.data['starter_card'], '80-Domains/starter-welcome-memory.md');
      assert.equal(Number(second.json?.data['palace_docs']), plainCount + 1);
      assert.equal(typeof second.json?.data['first_memory_prompt'], 'string');
      assert.equal(fs.readFileSync(starterCardPath, 'utf8'), customBody);

      const multiTpl = path.join(tmp, 'multi-ring-tpl');
      fs.mkdirSync(path.join(multiTpl, '00-Personal', '80-Domains'), { recursive: true });
      fs.writeFileSync(
        path.join(multiTpl, 'palace.yaml'),
        [
          'schema_version: 1',
          'palace_id: multi-ring-tpl',
          'owner_ring: ring-0',
          'owner_root_rel_path: 00-Personal',
          'asset_policy:',
          '  employer_allowed_schemes: [local, feishu]',
          '  personal_allowed_schemes: [local, feishu, gdrive]',
          '  public_allowed_schemes: [local, feishu, gdrive]',
          '  max_git_file_bytes: 2097152',
          'kits: []',
          'mounts: []',
          'indexing:',
          '  auto_hydrate_human_notes: true',
          '  strict_validate_agent_writes: true',
          '  trash_retention_days: 30',
          '  decay_audit_days: 180',
          '  lazy_sync_budget_ms: 5',
          '',
        ].join('\n'),
        'utf8'
      );
      const multiPalace = path.join(tmp, 'multi-ring-palace');
      const multiInit = await execCli(['init', '--dir', multiPalace, '--template-dir', multiTpl, '--starter', '--json'], tmp);
      assert.equal(multiInit.code, CLI_EXIT_CODES.OK, multiInit.stderr);
      assert.equal(multiInit.json?.data['starter_card'], '00-Personal/80-Domains/starter-welcome-memory.md');
      assert.equal(fs.existsSync(path.join(multiPalace, '00-Personal', '80-Domains', 'starter-welcome-memory.md')), true);
      assert.equal(fs.existsSync(path.join(multiPalace, '80-Domains', 'starter-welcome-memory.md')), false);
      const multiSearch = await execCli(['search', '--palace', multiPalace, '--level', 'L0', '--json'], tmp);
      assert.equal(multiSearch.code, CLI_EXIT_CODES.OK, multiSearch.stderr);
      const multiKeys = (multiSearch.json?.data['results'] as Array<{ doc_key: string }>).map((r) => r.doc_key);
      assert.ok(multiKeys.includes('ring0:starter-welcome-memory'), `Missing multi-ring starter key in ${JSON.stringify(multiKeys)}`);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
  });
});
