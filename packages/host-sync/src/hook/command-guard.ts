import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export interface CommandGuardOptions { readonly cwd?: string; readonly allowGitPush?: boolean; }
export type CommandGuardVerdict =
  | { readonly blocked: false }
  | { readonly blocked: true; readonly rule: 'git-no-verify' | 'dirty-unscoped-git-add' | 'unauthorized-git-push'; readonly reason: string };

type ShellFlavor = 'posix' | 'win';
interface CmdToken { readonly text: string; readonly quoted: boolean; }
type SegmentEvent = { readonly kind: 'push' } | { readonly kind: 'pop' } | { readonly kind: 'cmd'; readonly tokens: readonly CmdToken[] };

const SHELL_TOOL_RE = /^(?:bash|sh|zsh|pwsh|powershell|cmd|shell|terminal|run_command|execute_command|exec|command|run_terminal_cmd)$/i;
const POSIX_SHELL_RE = /^(?:bash|sh|zsh)$/i;
const WIN_SHELL_RE = /^(?:pwsh|powershell|cmd)$/i;
const ENV_ASSIGN_RE = /^[A-Za-z_][A-Za-z0-9_]*=/;
const GIT_GLOBAL_VAL_FLAGS = new Set(['-c', '--git-dir', '--work-tree', '--namespace', '--exec-path', '--super-prefix', '--config-env', '--attr-source']);
const GIT_INFO_EXIT_FLAGS = new Set(['-v', '--version', '-h', '--help', '--html-path', '--man-path', '--info-path']);
const COMMIT_VALUE_FLAGS = new Set(['-m', '--message', '-F', '--file', '-c', '--reedit-message', '-C', '--reuse-message', '--author', '--date', '--cleanup', '--trailer', '-t', '--template', '--fixup', '--squash']);
const MERGE_VALUE_FLAGS = new Set(['-m', '--message', '-F', '--file', '-s', '--strategy', '-X', '--strategy-option']);
const ADD_VALUE_FLAGS = new Set(['--chmod', '--pathspec-from-file']);
const PUSH_VALUE_FLAGS = new Set(['-o', '--push-option', '--repo', '--receive-pack', '--exec']);
const FORBIDDEN_ADD_EXTS = new Set(['.db', '.db-wal', '.db-shm', '.sqlite', '.sqlite3', '.pem', '.key', '.p12', '.pfx', '.pyc']);
const FORBIDDEN_OBSIDIAN_FILES = new Set(['.obsidian/workspace.json', '.obsidian/workspace-mobile.json', '.obsidian/graph.json']);
const PS_SKIP_VAL_FLAGS = new Set(['-windowstyle', '-executionpolicy', '-ep', '-inputformat', '-outputformat']);
const CMD_SKIP_FLAGS = new Set(['/d', '/s', '/q', '/u', '/a', '/e:on', '/e:off', '/v:on', '/v:off', '/f:on', '/f:off']);

const isRec = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const firstStr = (vals: readonly unknown[]): string | undefined => vals.find((v): v is string => typeof v === 'string' && v.trim().length > 0)?.trim();
const normalizeExeName = (raw: string): string => path.win32.basename(raw).toLowerCase().replace(/\.(?:exe|cmd|bat|ps1|sh)$/i, '');
const hasSegment = (norm: string, seg: string): boolean => norm === seg || norm.startsWith(`${seg}/`) || norm.endsWith(`/${seg}`) || norm.includes(`/${seg}/`);
const quoteArg = (s: string): string => (s.length === 0 ? '""' : /[\s;&|"'`()]/.test(s) ? `"${s.replace(/([\\"`$])/g, '\\$1')}"` : s);
const quoteIfNeeded = (tok: CmdToken): string => (!tok.quoted && tok.text.length > 0 && !/[\s;&|"'`()]/.test(tok.text) ? tok.text : `"${tok.text.replace(/([\\"`$])/g, '\\$1')}"`);

function pickToolInput(payload: Record<string, unknown>): Record<string, unknown> | undefined {
  for (const key of ['tool_input', 'toolInput', 'arguments', 'input']) if (isRec(payload[key])) return payload[key];
  return undefined;
}

function inferShellFlavor(payload: Record<string, unknown>): ShellFlavor {
  const toolName = firstStr([payload['tool_name'], payload['toolName'], payload['tool']]) ?? '';
  if (WIN_SHELL_RE.test(toolName)) return 'win';
  if (POSIX_SHELL_RE.test(toolName)) return 'posix';
  return process.platform === 'win32' ? 'win' : 'posix';
}

function formatArgList(val: unknown): string | null {
  if (typeof val === 'string') return val.trim().length > 0 ? val : null;
  if (!Array.isArray(val) || val.length === 0 || !val.every((item) => typeof item === 'string')) return null;
  return val.map(quoteArg).join(' ');
}

export function extractShellCommandFromPayload(payload: Record<string, unknown>): string | null {
  const toolName = firstStr([payload['tool_name'], payload['toolName'], payload['tool']]);
  if (toolName && !SHELL_TOOL_RE.test(toolName)) return null;
  for (const container of [pickToolInput(payload), payload]) {
    if (!container) continue;
    for (const key of ['command', 'CommandLine', 'cmd']) {
      const cmd = formatArgList(container[key]);
      if (cmd !== null) return cmd;
    }
  }
  return null;
}

function resolveInitialCwd(payload: Record<string, unknown>, options?: CommandGuardOptions): string {
  const input = pickToolInput(payload);
  return path.resolve(firstStr([
    input?.['cwd'], input?.['Cwd'], input?.['workdir'], input?.['working_directory'], input?.['workingDirectory'],
    payload['cwd'], payload['Cwd'], payload['workspaceRoot'], payload['workspace_root'], payload['workspace'], options?.cwd,
  ]) ?? process.cwd());
}

function extractInlineSubstitutions(input: string, flavor: ShellFlavor): string[] {
  const subs: string[] = [];
  let inSingle = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!; const next = input[i + 1];
    if (ch === "'" && (flavor === 'win' || input[i - 1] !== '\\')) { inSingle = !inSingle; continue; }
    if (inSingle) continue;
    if (ch === '$' && next === '(') {
      let depth = 1; let j = i + 2;
      while (j < input.length && depth > 0) { if (input[j] === '(') depth += 1; else if (input[j] === ')') depth -= 1; j += 1; }
      if (depth === 0) { subs.push(input.slice(i + 2, j - 1)); i = j - 1; }
    } else if (flavor === 'posix' && ch === '`' && input[i - 1] !== '\\') {
      const end = input.indexOf('`', i + 1);
      if (end > i + 1) { subs.push(input.slice(i + 1, end)); i = end; }
    }
  }
  return subs;
}

function splitCommandSegments(input: string, flavor: ShellFlavor, allowBsQuoteEsc = flavor === 'posix'): SegmentEvent[] {
  const events: SegmentEvent[] = [];
  let seg: CmdToken[] = []; let cur = ''; let hasTok = false; let quoted = false; let quote: '' | "'" | '"' = '';
  const flushTok = (): void => { if (hasTok) { seg.push({ text: cur, quoted }); cur = ''; hasTok = false; quoted = false; } };
  const flushSeg = (): void => { flushTok(); if (seg.length > 0) { events.push({ kind: 'cmd', tokens: seg }); seg = []; } };
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i]!; const next = input[i + 1];
    if (quote === "'") { if (ch === "'") quote = ''; else cur += ch; continue; }
    if (quote === '"') {
      if (flavor === 'win' && ch === '`' && next) { cur += next; i += 1; continue; }
      if (allowBsQuoteEsc && ch === '\\' && next && '"\\$`'.includes(next)) { cur += next; i += 1; continue; }
      if (ch === '"') { if (flavor === 'win' && next === '"') { cur += '"'; i += 1; } else quote = ''; continue; }
      cur += ch; continue;
    }
    if (ch === "'" || ch === '"') { quote = ch; hasTok = true; quoted = true; continue; }
    if (flavor === 'posix' && ch === '\\' && next && (next === ' ' || next === '\t' || (!hasTok && ';&|"\''.includes(next)))) {
      cur += next; hasTok = true; i += 1; continue;
    }
    if (ch === ' ' || ch === '\t') { flushTok(); continue; }
    if (ch === '$' && next === '(') { flushSeg(); events.push({ kind: 'push' }); i += 1; continue; }
    if (ch === '(' || ch === ')') { flushSeg(); events.push({ kind: ch === '(' ? 'push' : 'pop' }); continue; }
    if (flavor === 'posix' && ch === '`') { flushSeg(); continue; }
    if (ch === ';' || ch === '\n' || ch === '\r') { flushSeg(); continue; }
    if (ch === '|') { if (next === '|') i += 1; flushSeg(); continue; }
    if (ch === '&') {
      if (next === '&') { i += 1; flushSeg(); continue; }
      if (input[i - 1] === '>' || next === '>') { cur += ch; hasTok = true; continue; }
      flushSeg(); continue;
    }
    cur += ch; hasTok = true;
  }
  if (quote === '"' && allowBsQuoteEsc) return splitCommandSegments(input, flavor, false);
  flushSeg();
  return events;
}

function stripLeadingWrappers(tokens: readonly CmdToken[]): number {
  let idx = 0;
  while (idx < tokens.length) {
    const tok = tokens[idx]!;
    if (!tok.quoted && (tok.text === '&' || ENV_ASSIGN_RE.test(tok.text))) { idx += 1; continue; }
    const name = normalizeExeName(tok.text);
    if (name === 'env') {
      idx += 1;
      while (idx < tokens.length) {
        const arg = tokens[idx]!.text;
        if (arg === '-i' || arg === '--ignore-environment' || ENV_ASSIGN_RE.test(arg) || arg.startsWith('--unset=') || (arg.startsWith('-u') && arg.length > 2)) idx += 1;
        else if (arg === '-u' || arg === '--unset') idx += 2;
        else break;
      }
      continue;
    }
    if (name === 'command') {
      idx += 1;
      while (idx < tokens.length && tokens[idx]!.text === '-p') idx += 1;
      if (idx < tokens.length && (tokens[idx]!.text === '-v' || tokens[idx]!.text === '-V')) return tokens.length;
      continue;
    }
    break;
  }
  return idx;
}

function extractWrappedShellCommand(exe: string, args: readonly CmdToken[]): { command: string; flavor: ShellFlavor } | null {
  const joinRest = (start: number): string | null => {
    const rest = args.slice(start);
    return rest.length === 0 ? null : rest.length === 1 ? rest[0]!.text : rest.map(quoteIfNeeded).join(' ');
  };
  if (exe === 'bash' || exe === 'sh' || exe === 'zsh') {
    for (let i = 0; i < args.length; i += 1) {
      const t = args[i]!.text;
      if (t === '--') break;
      if (t === '-o') { i += 1; continue; }
      if (!args[i]!.quoted && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(t)) return args[i + 1] ? { command: args[i + 1]!.text, flavor: 'posix' } : null;
      if (!t.startsWith('-')) break;
    }
    return null;
  }
  if (exe === 'powershell' || exe === 'pwsh') {
    for (let i = 0; i < args.length; i += 1) {
      const low = args[i]!.text.toLowerCase();
      if (low === '-command' || low === '-c') { const c = joinRest(i + 1); return c ? { command: c, flavor: 'win' } : null; }
      if (PS_SKIP_VAL_FLAGS.has(low)) { i += 1; continue; }
      if (!low.startsWith('-')) return null;
    }
    return null;
  }
  if (exe === 'cmd') {
    for (let i = 0; i < args.length; i += 1) {
      const low = args[i]!.text.toLowerCase();
      if (low === '/c') { const c = joinRest(i + 1); return c ? { command: c, flavor: 'win' } : null; }
      if (!CMD_SKIP_FLAGS.has(low)) break;
    }
  }
  return null;
}

function parseCdTarget(exe: string, args: readonly CmdToken[]): string | null {
  if (exe !== 'cd' && exe !== 'set-location' && exe !== 'sl' && exe !== 'chdir') return null;
  for (const tok of args) {
    const low = tok.text.toLowerCase();
    if (!tok.quoted && (low === '/d' || low === '-p' || low === '-l' || low === '-path' || low === '-literalpath')) continue;
    return tok.text === '-' ? null : tok.text;
  }
  return null;
}

function parseGitInvocation(args: readonly CmdToken[], startCwd: string): { subcommand: string; subArgs: readonly CmdToken[]; gitCwd: string } | null {
  let gitCwd = startCwd;
  for (let i = 0; i < args.length; i += 1) {
    const t = args[i]!.text;
    if (t === '--' || GIT_INFO_EXIT_FLAGS.has(t)) return null;
    if (t === '-C') { if (!args[i + 1]) return null; gitCwd = path.resolve(gitCwd, args[i + 1]!.text); i += 1; continue; }
    if (t.startsWith('-C') && t.length > 2) { gitCwd = path.resolve(gitCwd, t.slice(2)); continue; }
    if (GIT_GLOBAL_VAL_FLAGS.has(t)) { i += 1; continue; }
    if (t.startsWith('-')) continue;
    return { subcommand: t.toLowerCase(), subArgs: args.slice(i + 1), gitCwd };
  }
  return null;
}

function checkShortCluster(flag: string, valueShorts: string, stuckOptShorts: string, target: string): { hit: boolean; consumesNext: boolean } {
  if (!/^-[a-zA-Z]+$/.test(flag)) return { hit: false, consumesNext: false };
  for (let idx = 1; idx < flag.length; idx += 1) {
    const ch = flag[idx]!;
    if (ch === target) return { hit: true, consumesNext: false };
    if (valueShorts.includes(ch)) return { hit: false, consumesNext: idx === flag.length - 1 };
    if (stuckOptShorts.includes(ch)) return { hit: false, consumesNext: false };
  }
  return { hit: false, consumesNext: false };
}

function checkNoVerify(subcommand: string, subArgs: readonly CmdToken[]): CommandGuardVerdict | null {
  const valFlags = subcommand === 'commit' ? COMMIT_VALUE_FLAGS : subcommand === 'merge' ? MERGE_VALUE_FLAGS : subcommand === 'push' ? PUSH_VALUE_FLAGS : null;
  const valShorts = subcommand === 'commit' ? 'mFcCt' : subcommand === 'merge' ? 'mFsX' : '';
  const stuckShorts = subcommand === 'commit' ? 'uS' : '';
  for (let i = 0; i < subArgs.length; i += 1) {
    const t = subArgs[i]!.text;
    if (t === '--') break;
    if (valFlags?.has(t)) { i += 1; continue; }
    if (t === '--no-verify') return { blocked: true, rule: 'git-no-verify', reason: `Blocked "git ${subcommand} --no-verify": verification hooks cannot be bypassed.` };
    if (t.startsWith('--') || (subcommand !== 'commit' && subcommand !== 'merge')) continue;
    const cluster = checkShortCluster(t, valShorts, stuckShorts, 'n');
    if (cluster.hit) return { blocked: true, rule: 'git-no-verify', reason: `Blocked "git ${subcommand} -n": hook bypass flag is not permitted.` };
    if (cluster.consumesNext) i += 1;
  }
  return null;
}

function isForbiddenAddPath(repoRel: string): boolean {
  const norm = repoRel.trim().replace(/\\/g, '/').toLowerCase().replace(/^(?:\.\/)+/, '').replace(/\/+$/, '');
  if (!norm) return false;
  const base = path.posix.basename(norm);
  if (hasSegment(norm, 'scratch') || hasSegment(norm, '.pcos') || base === 'local.yaml' || base === 'local.json') return true;
  if (base === '.env' || (base.startsWith('.env.') && base !== '.env.example') || FORBIDDEN_ADD_EXTS.has(path.posix.extname(base))) return true;
  for (const suffix of FORBIDDEN_OBSIDIAN_FILES) if (norm === suffix || norm.endsWith(`/${suffix}`)) return true;
  return false;
}

function runGitQuery(cwd: string, args: readonly string[]): string | null {
  try {
    return execFileSync('git', [...args], { cwd, timeout: 500, encoding: 'utf8', maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] });
  } catch { return null; }
}

function normalizeAddSpec(rawSpec: string, showPrefix: string, topLevelAbs: string, gitCwd: string): { repoRel: string; scope: { fullRepo: boolean; prefix: string } | null } {
  const magicMatch = /^(:(?:\/|\([^)]*\)|[!^])+)(.*)$/.exec(rawSpec.trim());
  const magic = magicMatch?.[1] ?? '';
  const body = (magicMatch ? magicMatch[2]! : rawSpec).trim();
  if (magic && (/[!^]/.test(magic) || /\bexclude\b/i.test(magic) || body === '')) return { repoRel: '', scope: { fullRepo: true, prefix: '' } };
  const rootAnchored = magic.includes('/') || /\btop\b/i.test(magic);
  let joined: string;
  if (path.win32.isAbsolute(body) || body.startsWith('/')) {
    const rel = path.relative(topLevelAbs, path.resolve(gitCwd, body)).replace(/\\/g, '/');
    if (!rel || rel === '.' || rel === '..' || rel.startsWith('../')) return { repoRel: rel, scope: { fullRepo: true, prefix: '' } };
    joined = rel;
  } else {
    const clean = body.replace(/\\/g, '/');
    joined = rootAnchored || !showPrefix ? clean : `${showPrefix}${clean}`;
  }
  const globIdx = joined.search(/[*?[]/);
  if (globIdx !== -1) {
    const dirPart = joined.slice(0, globIdx);
    const parent = dirPart.includes('/') ? path.posix.normalize(dirPart.slice(0, dirPart.lastIndexOf('/'))) : '';
    const clean = !parent || parent === '.' || parent === '..' || parent.startsWith('../') ? '' : parent.replace(/\/+$/, '');
    return { repoRel: joined, scope: { fullRepo: clean === '', prefix: clean } };
  }
  const norm = path.posix.normalize(joined).replace(/\/+$/, '');
  if (!norm || norm === '.' || norm === '..' || norm.startsWith('../')) return { repoRel: norm, scope: { fullRepo: true, prefix: '' } };
  const fsTarget = rootAnchored ? path.resolve(topLevelAbs, body) : path.resolve(gitCwd, body);
  if (body === '.' || body === './' || body.endsWith('/') || body.endsWith('\\')) return { repoRel: norm, scope: { fullRepo: false, prefix: norm } };
  try { return { repoRel: norm, scope: fs.statSync(fsTarget).isDirectory() ? { fullRepo: false, prefix: norm } : null }; } catch { return { repoRel: norm, scope: null }; }
}

function checkDirtyGitAdd(subArgs: readonly CmdToken[], gitCwd: string): CommandGuardVerdict | null {
  let hasAll = false; let hasUpdate = false; let hasForce = false; let afterDashDash = false;
  const pathspecs: string[] = [];
  for (let i = 0; i < subArgs.length; i += 1) {
    const t = subArgs[i]!.text;
    if (!afterDashDash && t === '--') { afterDashDash = true; continue; }
    if (!afterDashDash && t.startsWith('-') && t !== '-') {
      if (t === '--dry-run' || t === '--help' || /^-[a-zA-Z]*[nh][a-zA-Z]*$/.test(t)) return null;
      if (ADD_VALUE_FLAGS.has(t)) { i += 1; continue; }
      if (t === '--all' || t === '--no-ignore-removal' || /^-[a-zA-Z]*A[a-zA-Z]*$/.test(t)) hasAll = true;
      if (t === '--update' || /^-[a-zA-Z]*u[a-zA-Z]*$/.test(t)) hasUpdate = true;
      if (t === '--force' || /^-[a-zA-Z]*f[a-zA-Z]*$/.test(t)) hasForce = true;
      continue;
    }
    pathspecs.push(t);
  }
  const topRaw = runGitQuery(gitCwd, ['rev-parse', '--show-toplevel']);
  const prefixRaw = topRaw !== null ? runGitQuery(gitCwd, ['rev-parse', '--show-prefix']) : null;
  if (topRaw === null || prefixRaw === null) return null;
  const topLevelAbs = path.resolve(topRaw.trim());
  const rawPfx = prefixRaw.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  const normPrefix = rawPfx && !rawPfx.endsWith('/') ? `${rawPfx}/` : rawPfx;
  const resolvedSpecs = pathspecs.map((s) => ({ raw: s, ...normalizeAddSpec(s, normPrefix, topLevelAbs, gitCwd) }));
  for (const item of resolvedSpecs) {
    if (isForbiddenAddPath(item.raw) || isForbiddenAddPath(item.repoRel)) {
      return { blocked: true, rule: 'dirty-unscoped-git-add', reason: `Blocked "git add ${item.raw}": forbidden local/runtime path.` };
    }
  }
  if (hasUpdate && !hasAll) return null;
  const scopes = hasAll ? [{ fullRepo: true, prefix: '' }] : resolvedSpecs.map((s) => s.scope).filter((s): s is { fullRepo: boolean; prefix: string } => s !== null);
  if (scopes.length === 0) return null;
  const gitStatusArgs = ['status', '--porcelain=v1', '-z', '--untracked-files=all', ...(hasForce ? ['--ignored=matching'] : [])];
  const statusRaw = runGitQuery(gitCwd, gitStatusArgs);
  if (statusRaw === null) return null;
  const dirty = statusRaw.split('\0')
    .filter((e) => e.startsWith('?? ') || (hasForce && e.startsWith('!! ')))
    .map((e) => e.slice(3).replace(/\\/g, '/').replace(/\/+$/, ''))
    .filter((u) => isForbiddenAddPath(u));
  for (const scope of scopes) {
    const hits = scope.fullRepo ? dirty : dirty.filter((u) => u === scope.prefix || u.startsWith(`${scope.prefix}/`));
    if (hits.length > 0) return { blocked: true, rule: 'dirty-unscoped-git-add', reason: `Blocked unscoped "git add": ${hits.length} dirty artifact(s) in scope (e.g. ${hits[0]}).` };
  }
  return null;
}

function checkGitPush(subArgs: readonly CmdToken[], payload: Record<string, unknown>, options?: CommandGuardOptions): CommandGuardVerdict | null {
  for (let i = 0; i < subArgs.length; i += 1) {
    const t = subArgs[i]!.text;
    if (t === '--') break;
    if (PUSH_VALUE_FLAGS.has(t)) { i += 1; continue; }
    if (t === '--dry-run' || t === '--help') return null;
    if (!t.startsWith('--')) {
      const dry = checkShortCluster(t, 'o', '', 'n');
      const hlp = checkShortCluster(t, 'o', '', 'h');
      if (dry.hit || hlp.hit) return null;
      if (dry.consumesNext) { i += 1; continue; }
    }
  }
  const allowed = options?.allowGitPush === true || payload['allowGitPush'] === true || payload['allow_git_push'] === true || process.env['PCOS_ALLOW_GIT_PUSH'] === '1';
  return allowed ? null : { blocked: true, rule: 'unauthorized-git-push', reason: 'Blocked "git push": explicit authorization (--allow-git-push or PCOS_ALLOW_GIT_PUSH=1) is required.' };
}

function evaluateCommandLine(cmd: string, startCwd: string, flavor: ShellFlavor, depth: number, payload: Record<string, unknown>, options?: CommandGuardOptions): CommandGuardVerdict | null {
  if (depth < 3) {
    for (const sub of extractInlineSubstitutions(cmd, flavor)) {
      const subHit = evaluateCommandLine(sub, startCwd, flavor, depth + 1, payload, options);
      if (subHit) return subHit;
    }
  }
  let curCwd = startCwd;
  const cwdStack: string[] = [];
  for (const ev of splitCommandSegments(cmd, flavor)) {
    if (ev.kind === 'push') { cwdStack.push(curCwd); continue; }
    if (ev.kind === 'pop') { curCwd = cwdStack.pop() ?? curCwd; continue; }
    const seg = ev.tokens;
    const start = stripLeadingWrappers(seg);
    if (start >= seg.length) continue;
    const exe = normalizeExeName(seg[start]!.text);
    const args = seg.slice(start + 1);
    const cdTarget = parseCdTarget(exe, args);
    if (cdTarget !== null) { curCwd = path.resolve(curCwd, cdTarget); continue; }
    if (depth < 2) {
      const wrapped = extractWrappedShellCommand(exe, args);
      if (wrapped !== null) {
        const inner = evaluateCommandLine(wrapped.command, curCwd, wrapped.flavor, depth + 1, payload, options);
        if (inner) return inner;
        continue;
      }
    }
    if (exe !== 'git') continue;
    const parsed = parseGitInvocation(args, curCwd);
    if (!parsed) continue;
    const hit = checkNoVerify(parsed.subcommand, parsed.subArgs)
      ?? (parsed.subcommand === 'add' ? checkDirtyGitAdd(parsed.subArgs, parsed.gitCwd) : null)
      ?? (parsed.subcommand === 'push' ? checkGitPush(parsed.subArgs, payload, options) : null);
    if (hit) return hit;
  }
  return null;
}

export function evaluatePreToolUseCommandGuard(payload: Record<string, unknown>, options?: CommandGuardOptions): CommandGuardVerdict {
  const cmd = extractShellCommandFromPayload(payload);
  if (!cmd) return { blocked: false };
  return evaluateCommandLine(cmd, resolveInitialCwd(payload, options), inferShellFlavor(payload), 0, payload, options) ?? { blocked: false };
}
