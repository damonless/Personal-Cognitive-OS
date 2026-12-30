export const MCP_CONFIG_HOSTS = Object.freeze([
  'cursor', 'vscode', 'claude-code', 'claude-desktop',
  'codex', 'windsurf', 'antigravity', 'generic',
]);

export const DEFAULT_PLACEHOLDER_PATHS = Object.freeze({
  win32: 'D:\\palaces\\my-palace',
  darwin: '/opt/palaces/my-palace',
  linux: '/opt/palaces/my-palace',
});

const MCP_HOST_SET = new Set(MCP_CONFIG_HOSTS);
const CONTROL_CHAR_RE = /[\x00-\x1f\x7f]/;
const WIN32_CMD_META_RE = /[&|<>^%]/;
const WIN32_DRIVE_RE = /^[A-Za-z]:[\\/]/;
const WIN32_DRIVE_SPLIT_RE = /^([A-Za-z]:)[\\/](.*)$/;
const WIN32_UNC_RE = /^\\\\[^\\]+\\[^\\]+/;
const WIN32_UNC_SPLIT_RE = /^\\\\([^\\]+)\\([^\\]+)(?:\\(.*))?$/;
const SAFE_POSIX_ARG_RE = /^[A-Za-z0-9_./:@=-]+$/;
const SAFE_WIN32_ARG_RE = /^[A-Za-z0-9_./:\\@=-]+$/;
const HOOK_EVENTS = Object.freeze(['PreInvocation', 'Stop', 'PreToolUse', 'PostToolUseFailure']);
const SERVER_NAME = 'palacekernel';

const STATIC_CONFIG_HINTS = Object.freeze({
  vscode: '.vscode/mcp.json',
  cursor: '.cursor/mcp.json',
  'claude-code': '.mcp.json',
  codex: '~/.codex/config.toml',
  windsurf: '~/.codeium/windsurf/mcp_config.json',
  antigravity: '~/.gemini/antigravity/mcp_config.json',
  generic: 'mcp.json',
});

const failValidation = (code, messageKey, message) => ({ ok: false, code, messageKey, message });

function collapseSegments(rawSegments) {
  const stack = [];
  for (let i = 0; i < rawSegments.length; i += 1) {
    const seg = rawSegments[i];
    if (seg === '' || seg === '.') continue;
    if (seg === '..') { if (stack.length > 0) stack.pop(); continue; }
    stack.push(seg);
  }
  return stack;
}

function normalizeWin32Absolute(trimmed) {
  if (WIN32_DRIVE_RE.test(trimmed)) {
    const match = trimmed.match(WIN32_DRIVE_SPLIT_RE);
    const stack = collapseSegments(match[2].replace(/\//g, '\\').split('\\'));
    return { ok: true, palacePath: stack.length === 0 ? `${match[1]}\\` : `${match[1]}\\${stack.join('\\')}` };
  }
  if (WIN32_UNC_RE.test(trimmed)) {
    const match = trimmed.replace(/\//g, '\\').match(WIN32_UNC_SPLIT_RE);
    if (!match) return failValidation('NOT_ABSOLUTE', 'errRelative', 'Enter an absolute Windows drive or UNC path.');
    const root = `\\\\${match[1]}\\${match[2]}\\`;
    const stack = collapseSegments((match[3] || '').split('\\'));
    return { ok: true, palacePath: stack.length === 0 ? root : `${root}${stack.join('\\')}` };
  }
  if (trimmed.startsWith('/')) {
    return failValidation('CROSS_PLATFORM', 'errWinNeedsDrive', 'Windows requires a drive letter (D:\\...) or UNC path (\\\\server\\share\\...).');
  }
  return failValidation('NOT_ABSOLUTE', 'errRelative', 'Enter an absolute Windows drive or UNC path.');
}

function normalizePosixAbsolute(trimmed) {
  if (WIN32_DRIVE_RE.test(trimmed) || trimmed.startsWith('\\\\')) {
    return failValidation('CROSS_PLATFORM', 'errPosixNoDrive', 'POSIX paths cannot use a Windows drive letter or UNC prefix.');
  }
  if (!trimmed.startsWith('/')) {
    return failValidation('NOT_ABSOLUTE', 'errRelative', 'Enter an absolute POSIX path starting with /.');
  }
  const stack = collapseSegments(trimmed.split('/'));
  return { ok: true, palacePath: stack.length === 0 ? '/' : `/${stack.join('/')}` };
}

export function encodeUtf8Base64(str) {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

export function formatTomlBasicString(value) {
  const escMap = { '\\': '\\\\', '"': '\\"', '\b': '\\b', '\t': '\\t', '\n': '\\n', '\f': '\\f', '\r': '\\r' };
  let out = '"';
  for (let i = 0; i < value.length; i += 1) {
    const ch = value[i];
    const code = value.charCodeAt(i);
    out += escMap[ch] ?? (code <= 0x1f || code === 0x7f ? `\\u${code.toString(16).padStart(4, '0')}` : ch);
  }
  return `${out}"`;
}

export function quotePosixArg(arg) {
  return SAFE_POSIX_ARG_RE.test(arg) ? arg : `'${arg.replace(/'/g, "'\\''")}'`;
}

export function quoteWin32Arg(arg) {
  if (arg.length > 0 && SAFE_WIN32_ARG_RE.test(arg)) return arg;
  return `"${arg.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\+)$/, '$1$1')}"`;
}

export function formatShellArgv(argv, targetPlatform) {
  const quote = targetPlatform === 'win32' ? quoteWin32Arg : quotePosixArg;
  return argv.map(quote).join(' ');
}

export function validatePalacePathInput(rawInput, targetPlatform, options = {}) {
  const allowEmptyPlaceholder = Boolean(options && options.allowEmptyPlaceholder);
  if (typeof rawInput !== 'string') return failValidation('EMPTY', 'errEmpty', 'Enter an absolute palace path.');
  if (rawInput.length > 0 && CONTROL_CHAR_RE.test(rawInput)) {
    return failValidation('CONTROL_CHAR', 'errControl', 'Path must not contain ASCII control characters.');
  }
  const trimmed = rawInput.trim();
  if (trimmed.length === 0) {
    return allowEmptyPlaceholder
      ? { ok: true, isPlaceholder: true, palacePath: DEFAULT_PLACEHOLDER_PATHS[targetPlatform] }
      : failValidation('EMPTY', 'errEmpty', 'Enter an absolute palace path.');
  }
  if (targetPlatform === 'win32' && trimmed.includes('"')) {
    return failValidation('WIN32_QUOTE', 'errWinQuote', 'Path must not contain double-quote characters on Windows.');
  }
  const norm = targetPlatform === 'win32' ? normalizeWin32Absolute(trimmed) : normalizePosixAbsolute(trimmed);
  if (!norm.ok) return norm;
  if (targetPlatform === 'win32' && WIN32_CMD_META_RE.test(norm.palacePath)) {
    return failValidation('WIN32_CMD_META', 'errWinCmdMeta', 'Path contains cmd.exe metacharacters (& | < > ^ %) incompatible with npx mode on Windows.');
  }
  return { ok: true, isPlaceholder: false, palacePath: norm.palacePath };
}

function resolvePlatform(rawPlatform) {
  if (rawPlatform === 'posix') return 'linux';
  return rawPlatform === 'win32' || rawPlatform === 'darwin' || rawPlatform === 'linux' ? rawPlatform : null;
}

function renderCodexToml(command, serverArgs) {
  return [
    `[mcp_servers.${SERVER_NAME}]`,
    `command = ${formatTomlBasicString(command)}`,
    `args = [${serverArgs.map(formatTomlBasicString).join(', ')}]`,
  ].join('\n');
}

function buildConfigPathHint(host, targetPlatform) {
  if (host !== 'claude-desktop') return STATIC_CONFIG_HINTS[host] || 'mcp.json';
  if (targetPlatform === 'win32') return '%APPDATA%\\Claude\\claude_desktop_config.json';
  return targetPlatform === 'darwin'
    ? '~/Library/Application Support/Claude/claude_desktop_config.json'
    : '~/.config/Claude/claude_desktop_config.json';
}

function buildVscodePayload(hint, targetPlatform, command, serverArgs) {
  const mcpConfig = { servers: { [SERVER_NAME]: { type: 'stdio', command, args: serverArgs } } };
  const payloadJson = JSON.stringify({ name: SERVER_NAME, type: 'stdio', command, args: serverArgs });
  return {
    config_format: 'json', config_path_hint: hint, mcp_config: mcpConfig,
    config_text: JSON.stringify(mcpConfig, null, 2),
    cli_command: targetPlatform === 'win32' ? null : `code --add-mcp ${quotePosixArg(payloadJson)}`,
    deeplink: `vscode:mcp/install?${encodeURIComponent(payloadJson)}`,
  };
}

function buildHostPayload(host, targetPlatform, command, serverArgs) {
  const hint = buildConfigPathHint(host, targetPlatform);
  if (host === 'vscode') return buildVscodePayload(hint, targetPlatform, command, serverArgs);
  const mcpConfig = { mcpServers: { [SERVER_NAME]: { command, args: serverArgs } } };
  if (host === 'cursor') {
    const encoded = encodeUtf8Base64(JSON.stringify({ command, args: serverArgs }));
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
  return {
    config_format: 'json', config_path_hint: hint, mcp_config: mcpConfig,
    config_text: JSON.stringify(mcpConfig, null, 2), cli_command: cliCommand, deeplink: null,
  };
}

function buildSpec(host, targetPlatform, palacePath) {
  const command = targetPlatform === 'win32' ? 'cmd' : 'npx';
  const npxPrefix = targetPlatform === 'win32' ? ['/c', 'npx'] : [];
  const serverArgs = [...npxPrefix, '-y', SERVER_NAME, 'mcp', '--palace', palacePath];
  const hookArgs = [...npxPrefix, '-y', '-p', SERVER_NAME, 'pcos-antigravity-hook', 'PreInvocation', '--palace', palacePath];
  const localCli = formatShellArgv(['npx', '-y', SERVER_NAME, 'mcp-config', '--host', host, '--palace', palacePath], targetPlatform);
  const hook = { command, args: hookArgs, events: [...HOOK_EVENTS], cli_command: formatShellArgv([command, ...hookArgs], targetPlatform) };
  return { command, serverArgs, localCli, hook };
}

export function buildShowcaseHostConfig({ host = 'cursor', platform = 'win32', rawInput = '', allowEmptyPlaceholder = false } = {}) {
  const targetPlatform = resolvePlatform(platform);
  if (!MCP_HOST_SET.has(host) || targetPlatform === null) {
    return failValidation('INVALID_TARGET', 'errTarget', 'Select a supported host and operating system.');
  }
  const checked = validatePalacePathInput(rawInput, targetPlatform, { allowEmptyPlaceholder });
  if (!checked.ok) return checked;
  const { command, serverArgs, localCli, hook } = buildSpec(host, targetPlatform, checked.palacePath);
  const payload = buildHostPayload(host, targetPlatform, command, serverArgs);
  return {
    ok: true, is_placeholder: checked.isPlaceholder, deeplink_guarded: checked.isPlaceholder,
    local_generator_cli: localCli,
    data: {
      host, mode: 'npx', platform: targetPlatform, palace_path: checked.palacePath, server_name: SERVER_NAME,
      config_format: payload.config_format, config_path_hint: payload.config_path_hint,
      mcp_config: payload.mcp_config, config_text: payload.config_text,
      ...(payload.toml_config !== undefined ? { toml_config: payload.toml_config } : {}),
      cli_command: payload.cli_command, deeplink: payload.deeplink, hook,
    },
  };
}
