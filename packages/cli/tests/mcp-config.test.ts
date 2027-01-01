import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLI_EXIT_CODES, MCP_CONFIG_HOSTS, runCli, type McpConfigHost } from '@pcos/cli';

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

const WIN_PALACE_RAW = 'D:\\palaces\\Alice Smith\\My 宫殿 Palaces\\main\\';
const WIN_PALACE_CLEAN = 'D:\\palaces\\Alice Smith\\My 宫殿 Palaces\\main';
const POSIX_PALACE_RAW = '/opt/palaces/alice smith/my 宫殿 palaces/main/';
const POSIX_PALACE_CLEAN = '/opt/palaces/alice smith/my 宫殿 palaces/main';
const WIN_REPO_ROOT = 'D:\\palaces\\repo\\Personal-Cognitive-OS\\';
const POSIX_REPO_ROOT = '/opt/palaces/Personal-Cognitive-OS/';

async function execCli(argv: readonly string[], cwd: string, isTTY?: boolean): Promise<CapturedRun> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    cwd,
    ...(isTTY !== undefined ? { isTTY } : {}),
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

function unescapeTomlBasicString(raw: string): string {
  assert.ok(raw.startsWith('"') && raw.endsWith('"'), `Expected TOML basic string: ${raw}`);
  const inner = raw.slice(1, -1);
  let out = '';
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i]!;
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = inner[++i];
    if (next === '\\') out += '\\';
    else if (next === '"') out += '"';
    else if (next === 'b') out += '\b';
    else if (next === 't') out += '\t';
    else if (next === 'n') out += '\n';
    else if (next === 'f') out += '\f';
    else if (next === 'r') out += '\r';
    else if (next === 'u') {
      const hex = inner.slice(i + 1, i + 5);
      out += String.fromCharCode(parseInt(hex, 16));
      i += 4;
    } else {
      throw new Error(`Unsupported TOML escape \\${next}`);
    }
  }
  return out;
}

function parseCodexTomlSection(toml: string): { command: string; args: string[] } {
  const lines = toml.trim().split('\n');
  assert.equal(lines[0], '[mcp_servers.palacekernel]');
  const cmdMatch = lines[1]?.match(/^command = (".*")$/);
  assert.ok(cmdMatch, `Invalid command line: ${lines[1]}`);
  const argsMatch = lines[2]?.match(/^args = \[(.*)\]$/);
  assert.ok(argsMatch, `Invalid args line: ${lines[2]}`);
  const tokenMatches = argsMatch[1]!.match(/"(?:\\.|[^"\\])*"/g) ?? [];
  return {
    command: unescapeTomlBasicString(cmdMatch[1]!),
    args: tokenMatches.map(unescapeTomlBasicString),
  };
}

function withEnv(key: string, value: string | undefined, fn: () => Promise<void>): Promise<void> {
  const prev = process.env[key];
  if (value === undefined) delete process.env[key];
  else process.env[key] = value;
  return fn().finally(() => {
    if (prev === undefined) delete process.env[key];
    else process.env[key] = prev;
  });
}

describe('pcos mcp-config', () => {
  it('registers mcp-config in help output and exposes all 8 hosts', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-help-'));
    try {
      assert.deepEqual(MCP_CONFIG_HOSTS, [
        'cursor',
        'vscode',
        'claude-code',
        'claude-desktop',
        'codex',
        'windsurf',
        'antigravity',
        'generic',
      ]);
      const help = await execCli(['--help'], tmp);
      assert.equal(help.code, CLI_EXIT_CODES.OK);
      assert.match(help.stdout, /migrate \| mcp-config/);

      const helpJson = await execCli(['--json'], tmp);
      const subs = helpJson.json?.data['subcommands'] as string[];
      assert.equal(subs.length, 16);
      assert.ok(subs.includes('mcp-config'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('generates npx configs across all 8 hosts for win32 and POSIX with spaces, CJK, and trailing slash', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-hosts-'));
    try {
      for (const host of MCP_CONFIG_HOSTS) {
        for (const platform of ['win32', 'linux', 'darwin'] as const) {
          const palaceRaw = platform === 'win32' ? WIN_PALACE_RAW : POSIX_PALACE_RAW;
          const palaceClean = platform === 'win32' ? WIN_PALACE_CLEAN : POSIX_PALACE_CLEAN;
          const expectedCmd = platform === 'win32' ? 'cmd' : 'npx';
          const expectedArgs = platform === 'win32'
            ? ['/c', 'npx', '-y', 'palacekernel', 'mcp', '--palace', palaceClean]
            : ['-y', 'palacekernel', 'mcp', '--palace', palaceClean];

          const res = await execCli(
            ['mcp-config', '--host', host, '--platform', platform, '--palace', palaceRaw, '--json'],
            tmp
          );
          assert.equal(res.code, CLI_EXIT_CODES.OK, `${host}/${platform}: ${res.stderr}`);
          assert.equal(res.stderr, '');
          const data = res.json!.data;
          assert.equal(data['host'], host);
          assert.equal(data['platform'], platform);
          assert.equal(data['palace_path'], palaceClean);

          const hook = data['hook'] as { command: string; args: string[]; events: string[]; cli_command: string };
          assert.equal(hook.command, expectedCmd);
          assert.deepEqual(hook.events, ['PreInvocation', 'Stop', 'PreToolUse', 'PostToolUseFailure']);
          assert.equal(hook.args.at(-1), palaceClean);
          assert.ok(hook.args.includes('pcos-antigravity-hook'));

          if (host === 'codex') {
            assert.equal(data['config_format'], 'toml');
            const parsedToml = parseCodexTomlSection(String(data['toml_config']));
            assert.deepEqual(parsedToml, { command: expectedCmd, args: expectedArgs });
            assert.match(String(data['cli_command']), /^codex mcp add palacekernel -- /);
          } else {
            assert.equal(data['config_format'], 'json');
            const parsedJson = JSON.parse(String(data['config_text'])) as Record<string, unknown>;
            const rootKey = host === 'vscode' ? 'servers' : 'mcpServers';
            const server = (parsedJson[rootKey] as Record<string, Record<string, unknown>>)['palacekernel']!;
            assert.equal(server['command'], expectedCmd);
            assert.deepEqual(server['args'], expectedArgs);
          }

          if (host === 'cursor') {
            const link = String(data['deeplink']);
            const encoded = new URL(link).searchParams.get('config');
            assert.ok(encoded);
            const decoded = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'));
            assert.deepEqual(decoded, { command: expectedCmd, args: expectedArgs });
          } else if (host === 'vscode') {
            const link = String(data['deeplink']);
            assert.ok(link.startsWith('vscode:mcp/install?'));
            const decoded = JSON.parse(decodeURIComponent(link.slice('vscode:mcp/install?'.length)));
            assert.deepEqual(decoded, { name: 'palacekernel', type: 'stdio', command: expectedCmd, args: expectedArgs });
            if (platform === 'win32') assert.equal(data['cli_command'], null);
            else assert.match(String(data['cli_command']), /^code --add-mcp /);
          } else {
            assert.equal(data['deeplink'], null);
          }

          if (host === 'claude-code') {
            assert.match(String(data['cli_command']), /^claude mcp add --transport stdio palacekernel -- /);
          }
          if (host === 'claude-desktop') {
            const hint = String(data['config_path_hint']);
            if (platform === 'win32') assert.match(hint, /%APPDATA%\\Claude/);
            else if (platform === 'darwin') assert.match(hint, /Library\/Application Support\/Claude/);
            else assert.match(hint, /\.config\/Claude/);
          }
        }
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('supports --mode source with explicit --repo-root and pure redirectable human stdout', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-source-'));
    try {
      const winRes = await execCli(
        [
          'mcp-config', '--host', 'cursor', '--mode', 'source', '--platform', 'win32',
          '--repo-root', WIN_REPO_ROOT, '--palace', 'D:\\palaces\\Alice & Bob\\My 宫殿\\main\\', '--json',
        ],
        tmp
      );
      assert.equal(winRes.code, CLI_EXIT_CODES.OK, winRes.stderr);
      const winCfg = winRes.json!.data['mcp_config'] as { mcpServers: { palacekernel: { command: string; args: string[] } } };
      assert.equal(winCfg.mcpServers.palacekernel.command, 'node');
      assert.deepEqual(winCfg.mcpServers.palacekernel.args, [
        'D:\\palaces\\repo\\Personal-Cognitive-OS\\packages\\mcp-server\\dist\\cli-entry.js',
        '--palace',
        'D:\\palaces\\Alice & Bob\\My 宫殿\\main',
      ]);
      const winHook = winRes.json!.data['hook'] as { command: string; args: string[] };
      assert.equal(winHook.command, 'node');
      assert.equal(winHook.args[0], 'D:\\palaces\\repo\\Personal-Cognitive-OS\\packages\\host-sync\\dist\\hook\\entry.js');

      const posixRes = await execCli(
        ['mcp-config', '--host', 'codex', '--mode', 'source', '--platform', 'posix', '--repo-root', POSIX_REPO_ROOT, '--palace', POSIX_PALACE_RAW],
        tmp
      );
      assert.equal(posixRes.code, CLI_EXIT_CODES.OK);
      assert.equal(posixRes.stderr, '');
      assert.ok(!posixRes.stdout.startsWith('[OK]'), 'Human output must not prepend [OK]');
      const parsedToml = parseCodexTomlSection(posixRes.stdout);
      assert.deepEqual(parsedToml, {
        command: 'node',
        args: ['/opt/palaces/Personal-Cognitive-OS/packages/mcp-server/dist/cli-entry.js', '--palace', POSIX_PALACE_CLEAN],
      });

      const humanJson = await execCli(['mcp-config', '--host', 'cursor', '--platform', 'linux', '--palace', POSIX_PALACE_RAW], tmp);
      assert.equal(humanJson.code, CLI_EXIT_CODES.OK);
      assert.ok(!humanJson.stdout.startsWith('[OK]'));
      assert.equal(JSON.parse(humanJson.stdout).mcpServers.palacekernel.command, 'npx');

      const humanLink = await execCli(
        ['mcp-config', '--host', 'vscode', '--platform', 'win32', '--palace', WIN_PALACE_RAW, '--deeplink'],
        tmp
      );
      assert.equal(humanLink.code, CLI_EXIT_CODES.OK);
      assert.ok(humanLink.stdout.trim().startsWith('vscode:mcp/install?'));
      assert.ok(!humanLink.stdout.includes('[OK]'));

      const rootWin = await execCli(['mcp-config', '--host', 'generic', '--platform', 'win32', '--palace', 'D:\\', '--json'], tmp);
      assert.equal(rootWin.code, CLI_EXIT_CODES.OK);
      assert.equal(rootWin.json!.data['palace_path'], 'D:\\');

      const uncWin = await execCli(
        ['mcp-config', '--host', 'generic', '--platform', 'win32', '--palace', '\\\\fileserver\\share\\My 宫殿\\', '--json'],
        tmp
      );
      assert.equal(uncWin.code, CLI_EXIT_CODES.OK);
      assert.equal(uncWin.json!.data['palace_path'], '\\\\fileserver\\share\\My 宫殿');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('rejects invalid flags, duplicates, cross-platform fallbacks, control chars, and win32 cmd injection', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-invalid-'));
    fs.writeFileSync(path.join(tmp, 'palace.yaml'), 'palace_id: demo\n', 'utf8');
    const oppositePlatform = process.platform === 'win32' ? 'linux' : 'win32';
    const crossPath = process.platform === 'win32' ? '/opt/palaces/main' : 'D:\\palaces\\main';

    try {
      await withEnv('PCOS_PALACE_ROOT', undefined, async () => {
        const emptyTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-empty-'));
        try {
          const missing = await execCli(['mcp-config', '--host', 'cursor', '--json'], emptyTmp);
          assert.equal(missing.code, CLI_EXIT_CODES.INVALID_ARGS);
          assert.equal(missing.json?.error?.code, 'PCOS_ERR_SCHEMA_INVALID');

          const localFallback = await execCli(['mcp-config', '--host', 'cursor', '--json'], tmp);
          assert.equal(localFallback.code, CLI_EXIT_CODES.OK);
        } finally {
          fs.rmSync(emptyTmp, { recursive: true, force: true });
        }

        const crossCwd = await execCli(['mcp-config', '--platform', oppositePlatform, '--json'], tmp);
        assert.equal(crossCwd.code, CLI_EXIT_CODES.INVALID_ARGS);
      });

      await withEnv('PCOS_PALACE_ROOT', path.join(tmp, 'env-palace'), async () => {
        const crossEnv = await execCli(['mcp-config', '--platform', oppositePlatform, '--json'], tmp);
        assert.equal(crossEnv.code, CLI_EXIT_CODES.INVALID_ARGS);
      });

      const invalidCases: readonly (readonly string[])[] = [
        ['mcp-config', '--host', 'unknown', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--host', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--host=', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--host', 'cursor', '--host', 'vscode', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--mode', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--mode', 'npx', '--mode', 'source', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--platform', 'solaris', '--palace', POSIX_PALACE_CLEAN],
        ['mcp-config', '--palace', '', '--platform', 'linux'],
        ['mcp-config', '--palace', POSIX_PALACE_CLEAN, '--palace', '/opt/palaces/other', '--platform', 'linux'],
        ['mcp-config', '--host', 'codex', '--deeplink', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--host', 'generic', '--deeplink', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux'],
        ['mcp-config', '--mode', 'source', '--platform', oppositePlatform, '--palace', crossPath],
        ['mcp-config', '--platform', 'win32', '--palace', '/opt/palaces/main'],
        ['mcp-config', '--platform', 'linux', '--palace', 'D:\\palaces\\main'],
        ['mcp-config', '--platform', 'win32', '--palace', 'D:\\bad"quote\\palace'],
        ['mcp-config', '--platform', 'win32', '--mode', 'npx', '--palace', 'D:\\bad&calc\\palace'],
        ['mcp-config', '--platform', 'win32', '--mode', 'npx', '--palace', 'D:\\bad|pipe\\palace'],
        ['mcp-config', '--platform', 'win32', '--mode', 'npx', '--palace', 'D:\\%TEMP%\\palace'],
        ['mcp-config', '--platform', 'linux', '--palace', '/opt/palaces/bad\nline'],
        ['mcp-config', '--platform', 'linux', '--palace', '/opt/palaces/bad\x00nul'],
        ['mcp-config', '--platform', 'win32', '--mode', 'source', '--repo-root', 'D:\\repo\tbad', '--palace', WIN_PALACE_CLEAN],
      ];

      for (const argv of invalidCases) {
        const res = await execCli([...argv, '--json'], tmp);
        assert.equal(res.code, CLI_EXIT_CODES.INVALID_ARGS, `Expected exit 2 for ${JSON.stringify(argv)}, got ${res.code}: ${res.stdout}`);
        assert.equal(res.json?.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
      }

      const unsupportedDeeplinkHosts: readonly McpConfigHost[] = ['claude-code', 'claude-desktop', 'codex', 'windsurf', 'antigravity', 'generic'];
      for (const host of unsupportedDeeplinkHosts) {
        const res = await execCli(['mcp-config', '--host', host, '--deeplink', '--palace', POSIX_PALACE_CLEAN, '--platform', 'linux', '--json'], tmp);
        assert.equal(res.code, CLI_EXIT_CODES.INVALID_ARGS);
      }
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('writes config_path_hint, deeplink, and CLI shortcut to stderr on isTTY or --hints while keeping stdout pure', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-hints-'));
    try {
      const ttyCursor = await execCli(['mcp-config', '--host', 'cursor', '--platform', 'linux', '--palace', POSIX_PALACE_CLEAN], tmp, true);
      assert.equal(ttyCursor.code, CLI_EXIT_CODES.OK);
      assert.equal(JSON.parse(ttyCursor.stdout).mcpServers.palacekernel.command, 'npx');
      assert.match(ttyCursor.stderr, /Target file: \.cursor\/mcp\.json/);
      assert.match(ttyCursor.stderr, /One-click deeplink: cursor:\/\/anysphere\.cursor-deeplink\/mcp\/install\?/);

      const hintsCodex = await execCli(['mcp-config', '--host', 'codex', '--platform', 'linux', '--palace', POSIX_PALACE_CLEAN, '--hints'], tmp, false);
      assert.equal(hintsCodex.code, CLI_EXIT_CODES.OK);
      assert.equal(parseCodexTomlSection(hintsCodex.stdout).command, 'npx');
      assert.match(hintsCodex.stderr, /Target file: ~\/\.codex\/config\.toml/);
      assert.match(hintsCodex.stderr, /CLI shortcut: codex mcp add palacekernel -- /);

      const hintsVscode = await execCli(['mcp-config', '--host', 'vscode', '--platform', 'linux', '--palace', POSIX_PALACE_CLEAN, '--hints'], tmp, false);
      assert.equal(hintsVscode.code, CLI_EXIT_CODES.OK);
      assert.equal(JSON.parse(hintsVscode.stdout).servers.palacekernel.command, 'npx');
      assert.match(hintsVscode.stderr, /Target file: \.vscode\/mcp\.json/);
      assert.match(hintsVscode.stderr, /One-click deeplink: vscode:mcp\/install\?/);
      assert.match(hintsVscode.stderr, /CLI shortcut: code --add-mcp /);

      const ttyJson = await execCli(['mcp-config', '--host', 'cursor', '--platform', 'linux', '--palace', POSIX_PALACE_CLEAN, '--json', '--hints'], tmp, true);
      assert.equal(ttyJson.code, CLI_EXIT_CODES.OK);
      assert.equal(ttyJson.stderr, '');

      const ttyDeeplink = await execCli(['mcp-config', '--host', 'cursor', '--platform', 'linux', '--palace', POSIX_PALACE_CLEAN, '--deeplink'], tmp, true);
      assert.equal(ttyDeeplink.code, CLI_EXIT_CODES.OK);
      assert.equal(ttyDeeplink.stderr, '');
      assert.ok(ttyDeeplink.stdout.trim().startsWith('cursor://'));
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
