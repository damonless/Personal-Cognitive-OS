import fs from 'node:fs';
import path from 'node:path';
import { PcosError } from '@pcos/contracts';
import { sanitizeSandboxEnv } from './env-sanitizer.js';
import { spawnBoundedProcess } from './process-runner.js';

export const DEFAULT_FEDERATED_ALLOWED_BINS = ['gwscli', 'drivemcp'] as const;

const FEDERATED_SAFE_ENV_KEYS: ReadonlySet<string> = new Set([
  'APPDATA',
  'LOCALAPPDATA',
  'XDG_CONFIG_HOME',
  'XDG_CACHE_HOME',
  'GWSCLI_CONFIG',
  'DRIVEMCP_CONFIG',
]);

const DEFAULT_FEDERATED_TIMEOUT_MS = 5_000;
const MIN_FEDERATED_TIMEOUT_MS = 500;
const MAX_FEDERATED_TIMEOUT_MS = 15_000;

export interface FederatedCommandRequest {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly cwd?: string;
  readonly timeoutMs?: number;
}

export interface FederatedCommandResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly stdoutTruncated: boolean;
}

export interface FederatedExecutorOptions {
  readonly cwd?: string;
  readonly timeoutMs?: number;
  readonly allowedCommands?: readonly string[];
  readonly rawEnv?: NodeJS.ProcessEnv;
}

function normalizeCommandBasename(cmd: string): string {
  const base = path.basename(cmd.trim());
  if (process.platform === 'win32') {
    return base.replace(/\.(?:exe|cmd|bat)$/i, '').toLowerCase();
  }
  return base;
}

function buildFederatedChildEnv(rawEnv: NodeJS.ProcessEnv): Record<string, string> {
  const env = sanitizeSandboxEnv(rawEnv);
  for (const [key, val] of Object.entries(rawEnv)) {
    if (val === undefined) continue;
    const upper = key.toUpperCase();
    if (FEDERATED_SAFE_ENV_KEYS.has(upper)) {
      env[key] = val;
    }
  }
  env['PCOS_SANDBOX'] = '1';
  env['PCOS_FEDERATED'] = '1';
  return env;
}

function clampTimeout(ms: number | undefined, fallback: number): number {
  const raw = ms ?? fallback;
  if (!Number.isFinite(raw)) return fallback;
  return Math.max(MIN_FEDERATED_TIMEOUT_MS, Math.min(MAX_FEDERATED_TIMEOUT_MS, Math.floor(raw)));
}

function resolveCommandInvocation(
  cmd: string,
  args: readonly string[],
  env: Record<string, string>
): { readonly cmd: string; readonly args: readonly string[] } {
  if (process.platform !== 'win32') return { cmd, args };
  const pathVal = env['PATH'] ?? process.env['PATH'] ?? '';
  const dirs = pathVal.split(';').filter(Boolean);
  const hasExt = /\.[a-z0-9]+$/i.test(cmd);
  const exts = hasExt ? [''] : ['.exe', '.cmd', '.bat'];
  let resolved = cmd;
  if (!path.isAbsolute(cmd)) {
    outer: for (const dir of dirs) {
      for (const ext of exts) {
        const candidate = path.join(dir, `${cmd}${ext}`);
        if (fs.existsSync(candidate)) {
          resolved = candidate;
          break outer;
        }
      }
    }
  }
  if (/\.(?:cmd|bat)$/i.test(resolved)) {
    const comspec = env['COMSPEC'] ?? process.env['COMSPEC'] ?? 'cmd.exe';
    return { cmd: comspec, args: ['/d', '/c', resolved, ...args] };
  }
  return { cmd: resolved, args };
}

/**
 * Create a bounded, sanitized child-process executor for read-only federated search CLIs
 * (`gwscli` / `drivemcp`), inheriting 64KB UTF-8 caps and process-tree timeout cleanup.
 */
export function createFederatedCommandExecutor(
  options: FederatedExecutorOptions = {}
): (req: FederatedCommandRequest) => Promise<FederatedCommandResult> {
  const allowed = new Set(
    (options.allowedCommands ?? DEFAULT_FEDERATED_ALLOWED_BINS).map((c) => normalizeCommandBasename(c))
  );
  const defaultCwd = path.resolve(options.cwd ?? process.cwd());
  const defaultTimeout = clampTimeout(options.timeoutMs, DEFAULT_FEDERATED_TIMEOUT_MS);

  return async (req: FederatedCommandRequest): Promise<FederatedCommandResult> => {
    const cmdName = normalizeCommandBasename(req.cmd);
    if (!cmdName || !allowed.has(cmdName)) {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        `Disallowed federated search command "${req.cmd}"`
      );
    }
    const env = buildFederatedChildEnv(options.rawEnv ?? process.env);
    const invocation = resolveCommandInvocation(req.cmd, req.args, env);
    const res = await spawnBoundedProcess({
      cmd: invocation.cmd,
      args: invocation.args,
      cwd: path.resolve(req.cwd ?? defaultCwd),
      env,
      timeoutMs: clampTimeout(req.timeoutMs, defaultTimeout),
    });
    return {
      exitCode: res.exitCode,
      stdout: res.stdout,
      stderr: res.stderr,
      durationMs: res.durationMs,
      timedOut: res.timedOut,
      stdoutTruncated: res.stdoutTruncated,
    };
  };
}
