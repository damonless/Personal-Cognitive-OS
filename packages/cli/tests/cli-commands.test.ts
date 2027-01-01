import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  CLI_EXIT_CODES,
  MIN_NODE_VERSION,
  SUBCOMMAND_HELP,
  assertSupportedNodeVersion,
  formatNodeVersionError,
  isSupportedNodeVersion,
  mapErrorCodeToExitCode,
  runCli,
} from '@pcos/cli';
import { CuratorEngine } from '@pcos/curator';
import { parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';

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

describe('@pcos/cli thin subcommands & exit codes', () => {
  it('supports init, mount, unmount, index, search, inspect, doctor, and stats with --json and table mode', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-flow-'));
    const palaceDir = path.join(tmp, 'my-palace');
    const packDir = path.join(tmp, 'employer-pack');
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(
      path.join(packDir, 'pack-note.md'),
      '---\nid: pack-note\ntype: domain\ntitle: Pack Note\nstatus: active\nupdated: 2026-12-03\nsummary: Mounted pack note.\n---\n\n# Pack\n\nContent.\n',
      'utf8'
    );

    try {
      const initRes = await execCli(['init', '--dir', palaceDir, '--palace-id', 'cli-palace', '--json'], tmp);
      assert.equal(initRes.code, CLI_EXIT_CODES.OK);
      assert.equal(initRes.json?.ok, true);
      assert.equal(initRes.json?.data['palace_id'], 'cli-palace');

      const mountRes = await execCli(
        ['mount', '--palace', palaceDir, '--id', 'emp-pack', '--path', packDir, '--mode', 'ro', '--json'],
        tmp
      );
      assert.equal(mountRes.code, CLI_EXIT_CODES.OK);
      assert.equal(mountRes.json?.data['indexed_docs'], 1);

      const indexRes = await execCli(['index', '--palace', palaceDir, '--rebuild', '--json'], tmp);
      assert.equal(indexRes.code, CLI_EXIT_CODES.OK);
      assert.ok(Number(indexRes.json?.data['total_docs']) >= 1);

      const searchRes = await execCli(['search', 'Pack', '--palace', palaceDir, '--json'], tmp);
      assert.equal(searchRes.code, CLI_EXIT_CODES.OK);
      assert.ok((searchRes.json?.data['results'] as unknown[]).length >= 1);

      const inspectRes = await execCli(['inspect', 'emp-pack:pack-note', '--palace', palaceDir, '--json'], tmp);
      assert.equal(inspectRes.code, CLI_EXIT_CODES.OK);
      assert.equal(inspectRes.json?.data['doc_key'], 'emp-pack:pack-note');

      const docHuman = await execCli(['doctor', '--palace', palaceDir], tmp);
      assert.equal(docHuman.code, CLI_EXIT_CODES.OK);
      assert.match(docHuman.stdout, /Palace Health Score/);

      const statsRes = await execCli(['stats', '--palace', palaceDir, '--json'], tmp);
      assert.equal(statsRes.code, CLI_EXIT_CODES.OK);
      assert.ok(Number(statsRes.json?.data['total_docs']) >= 1);

      const unmountRes = await execCli(['unmount', '--palace', palaceDir, '--id', 'emp-pack', '--json'], tmp);
      assert.equal(unmountRes.code, CLI_EXIT_CODES.OK);
      assert.equal(unmountRes.json?.data['remaining_docs_for_mount'], 0);
      assert.equal(unmountRes.json?.data['residual_ring0_refs'], 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports ingest, curate, bootstrap, sync-hosts --check, undo-pref, and migrate', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-ops-'));
    const palaceDir = path.join(tmp, 'palace');
    const repoDir = path.join(tmp, 'repo');
    const kitsRoot = path.join(tmp, 'kits');
    const kitDir = path.join(kitsRoot, 'demo-kit');
    const legacyEvo = path.join(tmp, 'legacy-evo');
    const geminiPath = path.join(tmp, 'GEMINI.md');
    fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });
    fs.mkdirSync(kitDir, { recursive: true });
    fs.mkdirSync(path.join(legacyEvo, 'memories'), { recursive: true });
    fs.mkdirSync(path.join(legacyEvo, 'rules'), { recursive: true });
    fs.writeFileSync(path.join(kitDir, 'rule-a.md'), '# Demo Kit Rule\n\nKeep modules small.\n', 'utf8');
    fs.writeFileSync(geminiPath, '# Host\n', 'utf8');
    fs.writeFileSync(
      path.join(legacyEvo, 'rules', 'grounded-rule.md'),
      '---\ntitle: Grounded Rule\n---\n\nAlways validate input schemas before writing files.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(legacyEvo, 'memories', 'ungrounded-mem.md'),
      '---\ntitle: Legacy Memory\n---\n\nRemember to check bounds.\n',
      'utf8'
    );

    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const localYamlPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const localObj = parsePcosYaml(fs.readFileSync(localYamlPath, 'utf8'));
      localObj['host_targets'] = { antigravity: geminiPath };
      fs.writeFileSync(localYamlPath, stringifyPcosYaml(localObj), 'utf8');

      // Ingest human_fed file with --auto
      const feedFile = path.join(tmp, 'feed.md');
      fs.writeFileSync(
        feedFile,
        '---\nid: cli-fed-note\ntype: note\ntitle: CLI Fed Note\nsummary: Ingested from CLI.\n---\n\n# Note\n\nBody.\n',
        'utf8'
      );
      const ingestRes = await execCli(['ingest', feedFile, '--palace', palaceDir, '--auto', '--json'], tmp);
      assert.equal(ingestRes.code, CLI_EXIT_CODES.OK);
      assert.equal(ingestRes.json?.data['status'], 'applied');

      // Curate health-score
      const curateRes = await execCli(['curate', 'health-score', '--palace', palaceDir, '--json'], tmp);
      assert.equal(curateRes.code, CLI_EXIT_CODES.OK);

      // Bootstrap C3 repo
      const bootRes = await execCli(
        ['bootstrap', '--repo', repoDir, '--kit', 'demo-kit', '--kits-root', kitsRoot, '--palace', palaceDir, '--json'],
        tmp
      );
      assert.equal(bootRes.code, CLI_EXIT_CODES.OK);
      assert.ok(fs.existsSync(path.join(repoDir, '.agents', 'PROFILE.md')));
      assert.ok(fs.existsSync(path.join(palaceDir, '70-Projects', 'repo', 'PROJECT_STATE.md')));

      // Sync hosts + --check clean + --check drift (exit 4)
      const curator = CuratorEngine.open(palaceDir, {
        enableWatcher: false,
        hostTargets: [{ host_id: 'antigravity', target_path: geminiPath }],
      });
      let prefUndoId = '';
      try {
        const prefOut = await curator.propose({
          op: 'create',
          source_channel: 'explicit_preference',
          frontmatter: { id: 'pref-cli-test', type: 'preference', title: 'CLI Pref', summary: 'Use strict types.' },
          body: 'Always enable strict TypeScript.\n',
        });
        prefUndoId = prefOut.undo_id ?? '';
      } finally {
        curator.close();
      }
      assert.ok(prefUndoId);

      const syncRes = await execCli(
        ['sync-hosts', '--palace', palaceDir, '--target', geminiPath, '--repo', repoDir, '--kit-source', kitDir, '--subdir', 'kits/demo-kit', '--json'],
        tmp
      );
      assert.equal(syncRes.code, CLI_EXIT_CODES.OK);

      const checkClean = await execCli(
        ['sync', '--check', '--palace', palaceDir, '--target', geminiPath, '--repo', repoDir, '--kit-source', kitDir, '--subdir', 'kits/demo-kit', '--json'],
        tmp
      );
      assert.equal(checkClean.code, CLI_EXIT_CODES.OK);

      // Tamper mirrored file -> exit code 4 (CONFLICT_OR_DRIFT)
      fs.writeFileSync(path.join(repoDir, '.agents', 'kits', 'demo-kit', 'rule-a.md'), '# Tampered\n', 'utf8');
      const checkDrift = await execCli(
        ['sync', '--check', '--palace', palaceDir, '--target', geminiPath, '--repo', repoDir, '--kit-source', kitDir, '--subdir', 'kits/demo-kit', '--json'],
        tmp
      );
      assert.equal(checkDrift.code, CLI_EXIT_CODES.CONFLICT_OR_DRIFT);
      assert.equal(checkDrift.json?.code, 'DRIFT_DETECTED');

      // Undo preference via CLI (without explicit undo_id)
      const undoRes = await execCli(['undo-pref', '--palace', palaceDir, '--json'], tmp);
      assert.equal(undoRes.code, CLI_EXIT_CODES.OK);
      assert.equal(undoRes.json?.data['undo_id'], prefUndoId);
      assert.equal(fs.readFileSync(geminiPath, 'utf8').includes('Always enable strict TypeScript.'), false);

      // Migrate read-only dry-run and apply
      const migDry = await execCli(['migrate', '--source', legacyEvo, '--palace', palaceDir, '--json'], tmp);
      assert.equal(migDry.code, CLI_EXIT_CODES.OK);
      assert.equal(migDry.json?.data['source_bytes_written'], 0);
      assert.equal(migDry.json?.data['scanned'], 2);
      assert.equal(migDry.json?.data['passed_gate'], 1);
      assert.equal(migDry.json?.data['blocked_gate'], 1);

      const migApply = await execCli(['migrate', '--source', legacyEvo, '--palace', palaceDir, '--apply', '--json'], tmp);
      assert.equal(migApply.code, CLI_EXIT_CODES.OK);
      assert.equal((migApply.json?.data['imported_keys'] as unknown[]).length, 1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('enforces deterministic exit codes 1, 2, 3, 4, and 5 across error scenarios', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-exit-'));
    const palaceDir = path.join(tmp, 'palace');
    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);

      // Exit 1: not found (nothing to undo)
      const exit1 = await execCli(['undo-pref', '--palace', palaceDir, '--json'], tmp);
      assert.equal(exit1.code, CLI_EXIT_CODES.INTERNAL_IO);

      // Exit 2: invalid subcommand / missing required args
      const exit2a = await execCli(['no-such-cmd', '--json'], tmp);
      assert.equal(exit2a.code, CLI_EXIT_CODES.INVALID_ARGS);
      const exit2b = await execCli(['mount', '--palace', palaceDir, '--id', 'x', '--path', palaceDir, '--mode', 'gated-rw', '--json'], tmp);
      assert.equal(exit2b.code, CLI_EXIT_CODES.INVALID_ARGS);

      // Exit 3: Gatekeeper block (Gate 1.5 concrete product model token in 90-Capabilities rule)
      const badRule = path.join(tmp, 'bad-rule.md');
      fs.writeFileSync(
        badRule,
        `---\n${stringifyPcosYaml({
          id: 'bad-rule-1',
          type: 'rule',
          title: 'Bad Rule',
          status: 'active',
          updated: '2026-12-03',
          summary: 'Concrete model should be blocked in 90-Capabilities.',
          visibility: 'personal',
        })}---\n\nAlways hardcode INV-X100 threshold.\n`,
        'utf8'
      );
      const exit3 = await execCli(['ingest', badRule, '--palace', palaceDir, '--auto', '--json'], tmp);
      assert.equal(exit3.code, CLI_EXIT_CODES.GATE_BLOCKED);

      // Exit 4: expected_sha256 conflict on curate move
      const goodNote = path.join(tmp, 'good-note.md');
      fs.writeFileSync(
        goodNote,
        '---\nid: move-target\ntype: note\ntitle: Move Target\nsummary: Note to test sha256 mismatch.\n---\n\nBody.\n',
        'utf8'
      );
      await execCli(['ingest', goodNote, '--palace', palaceDir, '--auto', '--json'], tmp);
      const exit4 = await execCli(
        ['curate', 'move', '--palace', palaceDir, '--target-id', 'ring0:move-target', '--expected-sha256', 'a'.repeat(64), '--zone', '80-Domains', '--apply', '--json'],
        tmp
      );
      assert.equal(exit4.code, CLI_EXIT_CODES.CONFLICT_OR_DRIFT);

      // Exit 5: sandbox self-test / timeout mapping
      assert.equal(mapErrorCodeToExitCode('PCOS_ERR_SANDBOX_SELF_TEST_FAILED'), CLI_EXIT_CODES.SANDBOX_FAILED);
      assert.equal(mapErrorCodeToExitCode('PCOS_ERR_SANDBOX_TIMEOUT'), CLI_EXIT_CODES.SANDBOX_FAILED);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('DEF-022: projects, searches, inspects, and purges virtual kit-* mounts across index, search, and inspect', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-kits-'));
    const palaceDir = path.join(tmp, 'palace');
    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const customKitRules = path.join(palaceDir, '10-Kits', 'custom-cli-kit', 'rules');
      fs.mkdirSync(customKitRules, { recursive: true });
      fs.writeFileSync(
        path.join(palaceDir, '10-Kits', 'custom-cli-kit', 'kit.yaml'),
        'id: custom-cli-kit\nname: Custom CLI Kit\n',
        'utf8'
      );
      fs.writeFileSync(
        path.join(customKitRules, 'virtual-kit-rule.md'),
        '---\nid: virtual-kit-rule\ntype: rule\ntitle: Virtual Kit Sentinel Rule\nstatus: active\nupdated: 2026-12-20\nsummary: Virtual kit rule for CLI inspection.\n---\n# Virtual Rule\n\nSentinelTokenKitXYZ.\n',
        'utf8'
      );

      const yamlPath = path.join(palaceDir, 'palace.yaml');
      const manifest = parsePcosYaml(fs.readFileSync(yamlPath, 'utf8'));
      const kits = Array.isArray(manifest['kits']) ? (manifest['kits'] as Record<string, unknown>[]) : [];
      kits.push({ id: 'custom-cli-kit', enabled: true });
      manifest['kits'] = kits;
      fs.writeFileSync(yamlPath, stringifyPcosYaml(manifest), 'utf8');

      // 1. pcos index (incremental) projects virtual kits
      const idxRes = await execCli(['index', '--palace', palaceDir, '--json'], tmp);
      assert.equal(idxRes.code, CLI_EXIT_CODES.OK);

      // 2. pcos inspect reads virtual kit-* document
      const inspectRes = await execCli(['inspect', 'kit-custom-cli-kit:virtual-kit-rule', '--palace', palaceDir, '--json'], tmp);
      assert.equal(inspectRes.code, CLI_EXIT_CODES.OK);
      assert.equal(inspectRes.json?.data['doc_key'], 'kit-custom-cli-kit:virtual-kit-rule');
      assert.match(String(inspectRes.json?.data['content'] ?? ''), /SentinelTokenKitXYZ/);

      // 3. pcos search --rebuild finds built-in and custom virtual kits
      const searchRes = await execCli(['search', 'SentinelTokenKitXYZ', '--palace', palaceDir, '--rebuild', '--json'], tmp);
      assert.equal(searchRes.code, CLI_EXIT_CODES.OK);
      const searchHits = searchRes.json?.data['results'] as { doc_key?: string }[];
      assert.ok(searchHits.some((r) => r.doc_key === 'kit-custom-cli-kit:virtual-kit-rule'));

      // 4. Disabling custom-cli-kit and running pcos search purges virtual kit-custom-cli-kit:* cleanly
      manifest['kits'] = kits.map((k) => (k['id'] === 'custom-cli-kit' ? { ...k, enabled: false } : k));
      fs.writeFileSync(yamlPath, stringifyPcosYaml(manifest), 'utf8');
      const afterDisable = await execCli(['search', 'SentinelTokenKitXYZ', '--palace', palaceDir, '--json'], tmp);
      assert.equal(afterDisable.code, CLI_EXIT_CODES.OK);
      const afterHits = afterDisable.json?.data['results'] as { doc_key?: string }[];
      assert.equal(afterHits.some((r) => String(r.doc_key ?? '').startsWith('kit-custom-cli-kit:')), false);
      const inspectAfter = await execCli(['inspect', 'kit-custom-cli-kit:virtual-kit-rule', '--palace', palaceDir, '--json'], tmp);
      assert.notEqual(inspectAfter.code, CLI_EXIT_CODES.OK);

      // 5. Built-in virtual kit (outside ring0) is indexed when enabled and completely absent when disabled
      const builtInEnabled = await execCli(['search', 'bootstrap', '--palace', palaceDir, '--mount', 'kit-software-engineering', '--json'], tmp);
      assert.equal(builtInEnabled.code, CLI_EXIT_CODES.OK);
      assert.ok((builtInEnabled.json?.data['results'] as unknown[]).length > 0);
      manifest['kits'] = (manifest['kits'] as Record<string, unknown>[]).map((k) =>
        k['id'] === 'software-engineering' ? { ...k, enabled: false } : k
      );
      fs.writeFileSync(yamlPath, stringifyPcosYaml(manifest), 'utf8');
      const builtInDisabled = await execCli(['search', 'bootstrap', '--palace', palaceDir, '--mount', 'kit-software-engineering', '--json'], tmp);
      assert.equal(builtInDisabled.code, CLI_EXIT_CODES.OK);
      assert.equal((builtInDisabled.json?.data['results'] as unknown[]).length, 0);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports subcommand --help / -h across all 16 subcommands without changing global help', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cli-subhelp-'));
    try {
      const globalHelp = await execCli(['--help'], tmp);
      assert.equal(globalHelp.code, CLI_EXIT_CODES.OK);
      assert.match(globalHelp.stdout, /^Usage: pcos <subcommand> \[options\]/);
      const globalHelpJson = await execCli(['--help', '--json'], tmp);
      assert.equal(globalHelpJson.json?.command, 'pcos help');
      const registered = globalHelpJson.json?.data['subcommands'] as string[];
      assert.equal(registered.length, 16);
      assert.deepEqual([...registered].sort(), Object.keys(SUBCOMMAND_HELP).sort());

      const initHelp = await execCli(['init', '--help'], tmp);
      assert.equal(initHelp.code, CLI_EXIT_CODES.OK);
      assert.match(initHelp.stdout, /Usage: pcos init/);
      assert.match(initHelp.stdout, /--profile/);

      const mcpHelp = await execCli(['mcp-config', '-h'], tmp);
      assert.equal(mcpHelp.code, CLI_EXIT_CODES.OK);
      assert.match(mcpHelp.stdout, /Usage: pcos mcp-config/);
      assert.match(mcpHelp.stdout, /--hints/);

      const doctorHelp = await execCli(['doctor', '--help', '--json'], tmp);
      assert.equal(doctorHelp.code, CLI_EXIT_CODES.OK);
      assert.equal(doctorHelp.json?.command, 'pcos doctor --help');
      assert.equal(doctorHelp.json?.data['subcommand'], 'doctor');
      assert.ok(Array.isArray(doctorHelp.json?.data['options']));
      assert.ok(Array.isArray(doctorHelp.json?.data['examples']));
      assert.match(String(doctorHelp.json?.data['usage']), /pcos doctor/);

      for (const sub of registered) {
        const res = await execCli([sub, '--help'], tmp);
        assert.equal(res.code, CLI_EXIT_CODES.OK, sub);
        assert.match(res.stdout, /^Usage: /m, sub);
        assert.match(res.stdout, /^Options:/m, sub);
        assert.match(res.stdout, /^Examples:/m, sub);
      }

      const dryInitDir = path.join(tmp, 'must-not-exist');
      const initWithArg = await execCli(['init', '--help', dryInitDir], tmp);
      assert.equal(initWithArg.code, CLI_EXIT_CODES.OK);
      assert.match(initWithArg.stdout, /Usage: pcos init/);
      assert.equal(fs.existsSync(path.join(dryInitDir, 'palace.yaml')), false);
      assert.equal(fs.existsSync(dryInitDir), false);

      const helpInit = await execCli(['help', 'init'], tmp);
      assert.equal(helpInit.code, CLI_EXIT_CODES.OK);
      assert.match(helpInit.stdout, /Usage: pcos init/);

      const helpBogus = await execCli(['help', 'bogus', '--json'], tmp);
      assert.equal(helpBogus.code, CLI_EXIT_CODES.INVALID_ARGS);
      assert.equal(helpBogus.json?.code, 'INVALID_ARGS');

      const bogusHelp = await execCli(['bogus', '--help', '--json'], tmp);
      assert.equal(bogusHelp.code, CLI_EXIT_CODES.INVALID_ARGS);
      assert.equal(bogusHelp.json?.code, 'INVALID_ARGS');

      const hintsShortHelp = await execCli(['mcp-config', '--hints', '-h'], tmp);
      assert.equal(hintsShortHelp.code, CLI_EXIT_CODES.OK);
      assert.match(hintsShortHelp.stdout, /Usage: pcos mcp-config/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('validates minimum Node.js version cleanly via pure-syntax preflight helpers', () => {
    assert.equal(MIN_NODE_VERSION, '22.5.0');
    assert.equal(isSupportedNodeVersion('20.18.0'), false);
    assert.equal(isSupportedNodeVersion('22.4.9'), false);
    assert.equal(isSupportedNodeVersion('v22.4.9'), false);
    assert.equal(isSupportedNodeVersion('22.5.0'), true);
    assert.equal(isSupportedNodeVersion('v22.5.0'), true);
    assert.equal(isSupportedNodeVersion('24.0.0'), true);
    assert.equal(isSupportedNodeVersion('not-a-version'), false);
    assert.equal(
      formatNodeVersionError('20.18.0'),
      'PalaceKernel requires Node.js >= 22.5.0 (detected v20.18.0). Upgrade at https://nodejs.org/'
    );
    const stderr: string[] = [];
    assert.equal(assertSupportedNodeVersion('22.4.9', (s) => stderr.push(s)), false);
    assert.equal(stderr.join('').trim(), formatNodeVersionError('22.4.9'));
    stderr.length = 0;
    assert.equal(assertSupportedNodeVersion('22.5.0', (s) => stderr.push(s)), true);
    assert.equal(stderr.length, 0);
  });
});
