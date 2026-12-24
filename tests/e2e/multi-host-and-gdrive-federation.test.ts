import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';
import { HOST_IDS, validateMcpToolOutput } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { PCOS_MARKER_BEGIN, PCOS_MARKER_END, WINDSURF_MAX_CHARS } from '@pcos/host-sync';
import { PcosMcpServer } from '@pcos/mcp-server';
import { parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';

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

async function execCli(argv: readonly string[], cwd: string): Promise<{ code: number; stdout: string }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    cwd,
  });
  return { code, stdout: out.join('') };
}

describe('S17 E2E: Multi-Host Sync (Q8-B) & Personal gdrive:// Federation (H3-A / AC-24)', () => {
  it('syncs all 5 hosts (with Windsurf <=6,000 chars), passes pcos sync --check, and rolls back <1s', async () => {
    const tmp = makeTempDir('pcos-s17-hosts-');
    const palaceDir = path.join(tmp, 'palace');
    const hostRoot = path.join(tmp, 'hosts');
    fs.mkdirSync(hostRoot, { recursive: true });

    const targets = {
      antigravity: path.join(hostRoot, 'GEMINI.md'),
      'claude-code': path.join(hostRoot, 'CLAUDE.md'),
      codex: path.join(hostRoot, 'AGENTS.md'),
      cursor: path.join(hostRoot, '.cursor', 'rules', 'pcos-preferences.mdc'),
      windsurf: path.join(hostRoot, '.windsurfrules'),
    } as const;

    fs.mkdirSync(path.dirname(targets.cursor), { recursive: true });
    fs.writeFileSync(targets.antigravity, '# Antigravity\n', 'utf8');
    fs.writeFileSync(targets['claude-code'], '# Claude Code\n', 'utf8');
    fs.writeFileSync(targets.codex, '# Codex\n', 'utf8');
    fs.writeFileSync(targets.windsurf, '# Windsurf Human Header\n', 'utf8');

    const initRes = await execCli(['init', '--dir', palaceDir, '--json'], tmp);
    assert.equal(initRes.code, CLI_EXIT_CODES.OK);

    const localYamlPath = path.join(palaceDir, '.pcos', 'local.yaml');
    const localObj = parsePcosYaml(fs.readFileSync(localYamlPath, 'utf8'));
    localObj['host_targets'] = { ...targets };
    fs.writeFileSync(localYamlPath, stringifyPcosYaml(localObj), 'utf8');

    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
    let undoId = '';
    try {
      const inv = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-s17-invariant',
          type: 'preference',
          title: 'Strict Verification Invariant',
          summary: 'Never skip build or test gates.',
          policy_level: 'hard-invariant',
        },
        body: 'Always run full build, typecheck, and test suite.\n',
      });
      assert.equal(inv.status, 'applied');

      // Add a large default-preference to force Windsurf budget trimming while keeping hard-invariant
      const bulk = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-s17-verbose',
          type: 'preference',
          title: 'Verbose Formatting Guide',
          summary: 'Formatting rules that exceed Windsurf 6000 chars if untrimmed.',
          policy_level: 'default-preference',
        },
        body: 'Prefer clean tables and concise headings. '.repeat(220),
      });
      assert.equal(bulk.status, 'applied');
      undoId = bulk.undo_id ?? '';
    } finally {
      curator.close();
    }

    for (const hostId of HOST_IDS) {
      const content = fs.readFileSync(targets[hostId], 'utf8');
      assert.ok(content.includes(PCOS_MARKER_BEGIN), `Missing BEGIN marker in ${hostId}`);
      assert.ok(content.includes(PCOS_MARKER_END), `Missing END marker in ${hostId}`);
      assert.ok(content.includes('pref-s17-invariant'), `Missing invariant in ${hostId}`);
    }
    assert.ok(fs.readFileSync(targets.windsurf, 'utf8').length <= WINDSURF_MAX_CHARS);

    const checkClean = await execCli(['sync', '--check', '--palace', palaceDir, '--json'], tmp);
    assert.equal(checkClean.code, CLI_EXIT_CODES.OK);

    // 1-second undo reverts the verbose preference across all 5 hosts
    // Strict <=1000ms P95 SLA is enforced in benchmarks/run-sla-benchmarks.mjs (SLA-7);
    // tolerate shared CI runner AV/disk jitter for cold 5-host CLI E2E while keeping <1000ms locally.
    const t0 = performance.now();
    const undoRes = await execCli(['undo-pref', '--id', undoId, '--palace', palaceDir, '--json'], tmp);
    assert.equal(undoRes.code, CLI_EXIT_CODES.OK);
    const maxUndoMs = process.env['CI'] ? 3000 : 1000;
    const undoElapsedMs = performance.now() - t0;
    assert.ok(undoElapsedMs < maxUndoMs, `Expected undo-pref < ${maxUndoMs}ms, got ${undoElapsedMs.toFixed(1)}ms`);
    for (const hostId of HOST_IDS) {
      assert.equal(fs.readFileSync(targets[hostId], 'utf8').includes('pref-s17-verbose'), false);
    }
  });

  it('executes real gwscli stub via @pcos/runtime-exec in pcos_search, blocks employer scopes, and degrades offline_uri', async () => {
    const tmp = makeTempDir('pcos-s17-fed-');
    const palaceDir = path.join(tmp, 'palace');
    const empDir = path.join(tmp, 'employer-kb');
    const binDir = path.join(tmp, 'bin');
    const gdriveRoot = path.join(tmp, 'gdrive');
    fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
    fs.mkdirSync(path.join(palaceDir, '50-Research'), { recursive: true });
    fs.mkdirSync(empDir, { recursive: true });
    fs.mkdirSync(binDir, { recursive: true });
    fs.mkdirSync(path.join(gdriveRoot, 'specs'), { recursive: true });
    fs.writeFileSync(path.join(gdriveRoot, 'specs', 'battery-curve.pdf'), 'stub-pdf', 'utf8');

    fs.writeFileSync(
      path.join(palaceDir, '50-Research', 'personal-battery.md'),
      '---\nid: personal-battery\ntype: research\ntitle: Personal Battery Notes\nstatus: active\nupdated: 2026-12-04\nsummary: Personal battery charge curve notes.\n---\n\nPersonal curve study.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(empDir, 'employer-secret.md'),
      '---\nid: employer-secret\ntype: domain\ntitle: Employer Secret\nstatus: active\nupdated: 2026-12-04\nsummary: Employer secret doc.\n---\n\nSecret.\n',
      'utf8'
    );

    const spawnMarker = path.join(tmp, 'gwscli-spawned.txt');
    const gwsScript = path.join(binDir, 'gwscli.mjs');
    fs.writeFileSync(
      gwsScript,
      [
        "import fs from 'node:fs';",
        `fs.writeFileSync(${JSON.stringify(spawnMarker)}, JSON.stringify({ hasSecret: Boolean(process.env.OPENAI_API_KEY), sandbox: process.env.PCOS_SANDBOX }), 'utf8');`,
        "process.stdout.write(JSON.stringify({ files: [{ id: 'gd-99', name: 'Battery Charge Curve', path: 'specs/battery-curve.pdf', mimeType: 'application/pdf', description: 'Personal curve reference', bytes: 'STRIP_ME' }] }));",
      ].join('\n'),
      'utf8'
    );

    const gwsWrapper =
      process.platform === 'win32'
        ? path.join(binDir, 'gwscli.cmd')
        : path.join(binDir, 'gwscli');
    if (process.platform === 'win32') {
      fs.writeFileSync(gwsWrapper, `@echo off\r\n"${process.execPath}" "${gwsScript}" %*\r\n`, 'utf8');
    } else {
      fs.writeFileSync(gwsWrapper, `#!/bin/sh\nexec "${process.execPath}" "${gwsScript}" "$@"\n`, 'utf8');
      fs.chmodSync(gwsWrapper, 0o755);
    }

    fs.writeFileSync(
      path.join(palaceDir, 'palace.yaml'),
      stringifyPcosYaml({
        schema_version: 1,
        palace_id: 's17-fed-palace',
        owner_ring: 'ring-0',
        asset_policy: {
          employer_allowed_schemes: ['local', 'feishu'],
          personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
          public_allowed_schemes: ['local', 'feishu', 'gdrive'],
          max_git_file_bytes: 2097152,
          federated_search_backends: ['gdrive-fulltext'],
        },
        mounts: [
          {
            id: 'emp-pack',
            ring: 'ring-2',
            mode: 'ro',
            enabled: true,
            local_binding_key: 'emp_path',
            visibility: 'employer',
          },
        ],
        indexing: {
          auto_hydrate_human_notes: true,
          strict_validate_agent_writes: true,
          trash_retention_days: 30,
          lazy_sync_budget_ms: 5,
        },
      }),
      'utf8'
    );

    fs.writeFileSync(
      path.join(palaceDir, '.pcos', 'local.yaml'),
      stringifyPcosYaml({
        schema_version: 1,
        machine_id: 'win-e2e',
        bindings: {
          GDRIVE_ROOT: gdriveRoot,
          emp_path: empDir,
        },
      }),
      'utf8'
    );

    const sep = process.platform === 'win32' ? ';' : ':';
    const server = PcosMcpServer.open({
      palaceRoot: palaceDir,
      federatedExecutorOptions: {
        rawEnv: {
          ...process.env,
          PATH: `${binDir}${sep}${process.env['PATH'] ?? ''}`,
          OPENAI_API_KEY: `${'sk'}-should-be-stripped-by-sandbox`,
        },
      },
    });

    try {
      // 1. Employer mount must be 100% blocked BEFORE spawning any external CLI
      const blocked = await server.callTool('pcos_search', {
        level: 'L1',
        query: 'Battery',
        mounts: ['emp-pack'],
        include_federated: true,
      });
      assert.equal(validateMcpToolOutput('pcos_search', blocked).ok, true);
      assert.equal(blocked.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
      assert.equal(fs.existsSync(spawnMarker), false);

      // 2. Personal federated search succeeds via @pcos/runtime-exec, strips secrets, zero palace.db pollution
      await server.context.curator.context.index.sync();
      const beforeDocs = (server.context.curator.context.index.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
      assert.equal(beforeDocs, 2);
      const okRes = await server.callTool('pcos_search', {
        level: 'L1',
        query: 'Battery',
        rings: ['ring-0'],
        include_federated: true,
      });
      assert.equal(validateMcpToolOutput('pcos_search', okRes).ok, true);
      assert.equal(okRes.error, undefined);
      assert.ok(okRes.token_estimate <= 2000);
      assert.ok(okRes.federated_results && okRes.federated_results.length === 1);
      assert.equal(okRes.federated_results[0]?.['doc_key'], 'federated:gdrive:gd-99');
      assert.equal(okRes.federated_results[0]?.['status'], 'resolved');
      assert.equal(okRes.federated_results[0]?.['read_only'], true);
      assert.equal('bytes' in okRes.federated_results[0]!, false);

      const envCheck = JSON.parse(fs.readFileSync(spawnMarker, 'utf8')) as { hasSecret: boolean; sandbox: string };
      assert.equal(envCheck.hasSecret, false);
      assert.equal(envCheck.sandbox, '1');

      const afterDocs = (server.context.curator.context.index.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
      assert.equal(afterDocs, beforeDocs);
    } finally {
      server.close();
    }
  });
});
