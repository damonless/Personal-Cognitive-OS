import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PcosError } from '@pcos/contracts';
import { getBoolFlag, type FlagValue, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

export const MCP_CONFIG_HOSTS = [
  'cursor', 'vscode', 'claude-code', 'claude-desktop', 'codex', 'windsurf', 'antigravity', 'generic',
] as const;

export type McpConfigHost = (typeof MCP_CONFIG_HOSTS)[number];

type McpConfigMode = 'npx' | 'source';
type TargetPlatform = 'win32' | 'darwin' | 'linux';

interface HostConfigPayload {
  readonly config_format: 'json' | 'toml';
  readonly config_path_hint: string;
  readonly mcp_config: Record<string, unknown>;
  readonly config_text: string;
  readonly toml_config?: string;
  readonly cli_command: string | null;
  readonly deeplink: string | null;
}

const MCP_HOST_SET: ReadonlySet<string> = new Set(MCP_CONFIG_HOSTS);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const WIN32_CMD_META_RE = /[&|<>^%]/;
const WIN32_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const WIN32_UNC_RE = /^\\\\[^\\]+\\[^\\]+/;
const SAFE_POSIX_ARG_RE = /^[A-Za-z0-9_./:@=-]+$/;
const SAFE_WIN32_ARG_RE = /^[A-Za-z0-9_./:\\@=-]+$/;
const HOOK_EVENTS = ['PreInvocation', 'Stop', 'PreToolUse', 'PostToolUseFailure'] as const;
const SERVER_NAME = 'palacekernel';
const MCP_ENTRY_REL = ['packages', 'mcp-server', 'dist', 'cli-entry.js'] as const;
const HOOK_ENTRY_REL = ['packages', 'host-sync', 'dist', 'hook', 'entry.js'] as const;

const STATIC_CONFIG_HINTS: Readonly<Partial<Record<McpConfigHost, string>>> = {
  vscode: '.vscode/mcp.json',
  cursor: '.cursor/mcp.json',
  'claude-code': '.mcp.json',
  codex: '~/.codex/config.toml',
  windsurf: '~/.codeium/windsurf/mcp_config.json',
  antigravity: '~/.gemini/antigravity/mcp_config.json',
  generic: 'mcp.json',
};

function getStrictOptionalStringFlag(
  flags: Readonly<Record<string, FlagValue>>,
  key: string
): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(flags, key)) return undefined;
  const val = flags[key];
  if (typeof val !== 'string' || val.trim().length === 0) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Flag "--${key}" requires a single non-empty string value.`);
  }
  if (CONTROL_CHAR_RE.test(val)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Flag "--${key}" must not contain ASCII control characters.`);
  }
  return val.trim();
}

function parseHostFlag(flags: Readonly<Record<string, FlagValue>>): McpConfigHost {
  const raw = getStrictOptionalStringFlag(flags, 'host');
  if (raw === undefined) return 'generic';
  if (!MCP_HOST_SET.has(raw)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unknown host "${raw}". Valid hosts: ${MCP_CONFIG_HOSTS.join(', ')}`);
  }
  return raw as McpConfigHost;
}

function parseModeFlag(flags: Readonly<Record<string, FlagValue>>): McpConfigMode {
  const raw = getStrictOptionalStringFlag(flags, 'mode');
  if (raw === undefined) return 'npx';
  if (raw === 'npx' || raw === 'source') return raw;
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unknown mode "${raw}". Valid modes: npx, source`);
}

function parsePlatformFlag(flags: Readonly<Record<string, FlagValue>>): TargetPlatform {
  const raw = getStrictOptionalStringFlag(flags, 'platform');
  const posixDefault: TargetPlatform = process.platform === 'darwin' ? 'darwin' : 'linux';
  if (raw === undefined) return process.platform === 'win32' ? 'win32' : posixDefault;
  if (raw === 'posix') return posixDefault;
  if (raw === 'win32' || raw === 'darwin' || raw === 'linux') return raw;
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unknown platform "${raw}". Valid platforms: win32, darwin, linux, posix`);
}

function isSamePlatformFamily(targetPlatform: TargetPlatform): boolean {
  return (targetPlatform === 'win32') === (process.platform === 'win32');
}

function resolveRawPalaceInput(
  flags: Readonly<Record<string, FlagValue>>,
  targetPlatform: TargetPlatform,
  cwd: string
): string {
  const palaceFlag = getStrictOptionalStringFlag(flags, 'palace');
  const dirFlag = getStrictOptionalStringFlag(flags, 'dir');
  const explicit = palaceFlag ?? dirFlag;
  if (explicit !== undefined) return explicit;
  if (isSamePlatformFamily(targetPlatform)) {
    const envRoot = process.env['PCOS_PALACE_ROOT'];
    if (envRoot !== undefined && envRoot.trim().length > 0) {
      if (CONTROL_CHAR_RE.test(envRoot)) {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'PCOS_PALACE_ROOT must not contain ASCII control characters.');
      }
      return envRoot.trim();
    }
    if (fs.existsSync(path.join(cwd, 'palace.yaml'))) return cwd;
  }
  throw new PcosError(
    'PCOS_ERR_SCHEMA_INVALID',
    'pcos mcp-config requires --palace <dir> (or run inside an initialized palace directory)'
  );
}

function stripTrailingSep(norm: string, targetPlatform: TargetPlatform): string {
  if (targetPlatform !== 'win32') return norm.length > 1 && norm.endsWith('/') ? norm.slice(0, -1) : norm;
  const root = path.win32.parse(norm).root;
  let cleaned = norm;
  while (cleaned.length > root.length && cleaned.endsWith('\\')) cleaned = cleaned.slice(0, -1);
  return cleaned;
}

function normalizeTargetPath(
  raw: string,
  targetPlatform: TargetPlatform,
  cwd: string,
  label: string
): string {
  if (CONTROL_CHAR_RE.test(raw)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${label} must not contain ASCII control characters.`);
  }
  if (targetPlatform === 'win32') {
    if (raw.includes('"')) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${label} must not contain double-quote characters on win32.`);
    }
    if (WIN32_DRIVE_RE.test(raw) || WIN32_UNC_RE.test(raw)) return stripTrailingSep(path.win32.normalize(raw), 'win32');
    if (process.platform === 'win32' && !raw.startsWith('/') && !raw.startsWith('\\\\')) {
      return stripTrailingSep(path.win32.resolve(cwd, raw), 'win32');
    }
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${label} "${raw}" must be an absolute Windows drive or UNC path.`);
  }
  if (WIN32_DRIVE_RE.test(raw) || raw.startsWith('\\\\')) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${label} "${raw}" is incompatible with --platform ${targetPlatform}.`);
  }
  if (raw.startsWith('/')) return stripTrailingSep(path.posix.normalize(raw), targetPlatform);
  if (process.platform !== 'win32') return stripTrailingSep(path.posix.resolve(cwd, raw), targetPlatform);
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${label} "${raw}" must be an absolute POSIX path.`);
}

function findSourceRoot(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    const candidate = path.resolve(envRoot.trim());
    if (fs.existsSync(path.join(candidate, ...MCP_ENTRY_REL))) return candidate;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    if (fs.existsSync(path.join(dir, ...MCP_ENTRY_REL))) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  throw new PcosError(
    'PCOS_ERR_NOT_FOUND',
    'Could not locate packages/mcp-server/dist/cli-entry.js. Build the workspace or pass --repo-root <dir>.'
  );
}

function resolveSourceEntrypoints(
  flags: Readonly<Record<string, FlagValue>>,
  targetPlatform: TargetPlatform,
  cwd: string
): { mcpEntry: string; hookEntry: string } {
  const pathApi = targetPlatform === 'win32' ? path.win32 : path.posix;
  const rawRepoRoot = getStrictOptionalStringFlag(flags, 'repo-root');
  if (rawRepoRoot === undefined && !isSamePlatformFamily(targetPlatform)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      'Cross-platform --mode source requires explicit --repo-root <dir> for the target platform.'
    );
  }
  const repoRoot = normalizeTargetPath(rawRepoRoot ?? findSourceRoot(), targetPlatform, cwd, '--repo-root');
  return {
    mcpEntry: pathApi.join(repoRoot, ...MCP_ENTRY_REL),
    hookEntry: pathApi.join(repoRoot, ...HOOK_ENTRY_REL),
  };
}

function quotePosixArg(arg: string): string {
  return SAFE_POSIX_ARG_RE.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

function quoteWin32Arg(arg: string): string {
  if (arg.length > 0 && SAFE_WIN32_ARG_RE.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

function formatShellArgv(argv: readonly string[], targetPlatform: TargetPlatform): string {
  const quote = targetPlatform === 'win32' ? quoteWin32Arg : quotePosixArg;
  return argv.map(quote).join(' ');
}

function formatTomlBasicString(value: string): string {
  const escapes: Readonly<Record<string, string>> = {
    '\\': '\\\\', '"': '\\"', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r',
  };
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i]!;
    const code = value.charCodeAt(i);
    out += escapes[ch] ?? (code <= 0x1f || code === 0x7f ? `\\u${code.toString(16).padStart(4, '0')}` : ch);
  }
  return `${out}"`;
}

function renderCodexToml(command: string, serverArgs: readonly string[]): string {
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${formatTomlBasicString(command)}`,
    `args = [${serverArgs.map(formatTomlBasicString).join(', ')}]`,
  ].join('\n');
}

function buildConfigPathHint(host: McpConfigHost, targetPlatform: TargetPlatform): string {
  if (host !== 'claude-desktop') return STATIC_CONFIG_HINTS[host] ?? 'mcp.json';
  if (targetPlatform === 'win32') return '%APPDATA%\\Claude\\claude_desktop_config.json';
  return targetPlatform === 'darwin'
    ? '~/Library/Application Support/Claude/claude_desktop_config.json'
    : '~/.config/Claude/claude_desktop_config.json';
}

function buildVscodePayload(hint: string, targetPlatform: TargetPlatform, command: string, serverArgs: readonly string[]): HostConfigPayload {
  const mcpConfig = { servers: { [SERVER_NAME]: { type: 'stdio', command, args: serverArgs } } };
  const payloadJson = JSON.stringify({ name: SERVER_NAME, type: 'stdio', command, args: serverArgs });
  return {
    config_format: 'json', config_path_hint: hint, mcp_config: mcpConfig,
    config_text: JSON.stringify(mcpConfig, null, 2),
    cli_command: targetPlatform === 'win32' ? null : `code --add-mcp ${quotePosixArg(payloadJson)}`,
    deeplink: `vscode:mcp/install?${encodeURIComponent(payloadJson)}`,
  };
}

function buildHostPayload(
  host: McpConfigHost, targetPlatform: TargetPlatform, command: string, serverArgs: readonly string[]
): HostConfigPayload {
  const hint = buildConfigPathHint(host, targetPlatform);
  if (host === 'vscode') return buildVscodePayload(hint, targetPlatform, command, serverArgs);
  const mcpConfig = { mcpServers: { [SERVER_NAME]: { command, args: serverArgs } } };
  if (host === 'cursor') {
    const encoded = Buffer.from(JSON.stringify({ command, args: serverArgs }), 'utf8').toString('base64');
    return {
      config_format: 'json', config_path_hint: hint, mcp_config: mcpConfig,
      config_text: JSON.stringify(mcpConfig, null, 2), cli_command: null,
      deeplink: `cursor://anysphere.cursor-deeplink/mcp/install?name=${SERVER_NAME}&config=${encodeURIComponent(encoded)}`,
    };
  }
  if (host === 'codex') {
    const toml = renderCodexToml(command, serverArgs);
    return {
      config_format: 'toml', config_path_hint: hint, mcp_config: mcpConfig, config_text: toml, toml_config: toml,
      cli_command: `codex mcp add ${SERVER_NAME} -- ${formatShellArgv([command, ...serverArgs], targetPlatform)}`, deeplink: null,
    };
  }
  const cliCommand = host === 'claude-code'
    ? `claude mcp add --transport stdio ${SERVER_NAME} -- ${formatShellArgv([command, ...serverArgs], targetPlatform)}`
    : null;
  return { config_format: 'json', config_path_hint: hint, mcp_config: mcpConfig, config_text: JSON.stringify(mcpConfig, null, 2), cli_command: cliCommand, deeplink: null };
}

function buildInvocationSpec(
  flags: Readonly<Record<string, FlagValue>>, mode: McpConfigMode, targetPlatform: TargetPlatform, palacePath: string, cwd: string
) {
  const entry = mode === 'source' ? resolveSourceEntrypoints(flags, targetPlatform, cwd) : null;
  const command = entry ? 'node' : targetPlatform === 'win32' ? 'cmd' : 'npx';
  const npxPrefix = targetPlatform === 'win32' ? ['/c', 'npx'] : [];
  const serverArgs = entry ? [entry.mcpEntry, '--palace', palacePath] : [...npxPrefix, '-y', SERVER_NAME, 'mcp', '--palace', palacePath];
  const hookArgs = entry
    ? [entry.hookEntry, 'PreInvocation', '--palace', palacePath]
    : [...npxPrefix, '-y', '-p', SERVER_NAME, 'pcos-antigravity-hook', 'PreInvocation', '--palace', palacePath];
  return { command, serverArgs, hook: { command, args: hookArgs, events: [...HOOK_EVENTS], cli_command: formatShellArgv([command, ...hookArgs], targetPlatform) } };
}

function buildMcpConfigHintLines(payload: HostConfigPayload): string[] {
  return [
    `Target file: ${payload.config_path_hint}`,
    ...(payload.deeplink ? [`One-click deeplink: ${payload.deeplink}`] : []),
    ...(payload.cli_command ? [`CLI shortcut: ${payload.cli_command}`] : []),
  ];
}

/**
 * `pcos mcp-config` — render ready-to-paste host MCP config, CLI snippet, and native deeplinks.
 */
export async function runMcpConfigCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const host = parseHostFlag(args.flags);
  const mode = parseModeFlag(args.flags);
  const targetPlatform = parsePlatformFlag(args.flags);
  const deeplinkOnly = getBoolFlag(args.flags, 'deeplink');
  const showHints = getBoolFlag(args.flags, 'hints');
  if (deeplinkOnly && host !== 'cursor' && host !== 'vscode') {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', '--deeplink is only supported for --host cursor or --host vscode');
  }
  const palacePath = normalizeTargetPath(resolveRawPalaceInput(args.flags, targetPlatform, cwd), targetPlatform, cwd, '--palace');
  if (mode === 'npx' && targetPlatform === 'win32' && WIN32_CMD_META_RE.test(palacePath)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `--palace "${palacePath}" contains cmd.exe metacharacters incompatible with --mode npx on win32. Use a clean path or --mode source.`
    );
  }
  const { command, serverArgs, hook } = buildInvocationSpec(args.flags, mode, targetPlatform, palacePath, cwd);
  const payload = buildHostPayload(host, targetPlatform, command, serverArgs);
  const includeTtyHints = !deeplinkOnly || showHints;
  return {
    ok: true, exitCode: CLI_EXIT_CODES.OK, command: 'pcos mcp-config', code: 'OK',
    data: {
      host, mode, platform: targetPlatform, palace_path: palacePath, server_name: SERVER_NAME,
      config_format: payload.config_format, config_path_hint: payload.config_path_hint,
      mcp_config: payload.mcp_config, config_text: payload.config_text,
      ...(payload.toml_config !== undefined ? { toml_config: payload.toml_config } : {}),
      cli_command: payload.cli_command, deeplink: payload.deeplink, hook,
    },
    ...(includeTtyHints ? { ttyHints: buildMcpConfigHintLines(payload) } : {}),
    ...(showHints ? { forceTtyHints: true } : {}),
    humanLines: [deeplinkOnly ? (payload.deeplink ?? '') : payload.config_text],
  };
}
