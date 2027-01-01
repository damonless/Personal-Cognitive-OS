import path from 'node:path';

export type FlagValue = string | boolean | readonly string[];

export interface ParsedCliArgs {
  readonly subcommand: string;
  readonly positionals: readonly string[];
  readonly flags: Readonly<Record<string, FlagValue>>;
}

const PURE_BOOL_FLAGS = new Set(['help', 'json', 'hints', 'deeplink', 'issue-report', 'starter']);

function appendFlag(
  flags: Record<string, FlagValue>,
  key: string,
  val: string | boolean
): void {
  const existing = flags[key];
  if (existing === undefined) {
    flags[key] = val;
    return;
  }
  if (typeof val === 'boolean') {
    flags[key] = val;
    return;
  }
  if (Array.isArray(existing)) {
    flags[key] = [...existing, val];
    return;
  }
  if (typeof existing === 'string') {
    flags[key] = [existing, val];
    return;
  }
  flags[key] = val;
}

/**
 * Parse CLI argv into subcommand, positionals, and flags (zero third-party deps).
 */
export function parseCliArgs(argv: readonly string[]): ParsedCliArgs {
  const positionals: string[] = [];
  const flags: Record<string, FlagValue> = {};
  let subcommand = '';

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? '';
    if (token === '--') {
      positionals.push(...argv.slice(i + 1));
      break;
    }
    if (token.startsWith('--')) {
      const body = token.slice(2);
      const eqIdx = body.indexOf('=');
      if (eqIdx !== -1) {
        appendFlag(flags, body.slice(0, eqIdx), body.slice(eqIdx + 1));
        continue;
      }
      if (PURE_BOOL_FLAGS.has(body)) {
        appendFlag(flags, body, true);
        continue;
      }
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith('--') && next !== '-h') {
        appendFlag(flags, body, next);
        i += 1;
      } else {
        appendFlag(flags, body, true);
      }
      continue;
    }
    if (token === '-h') {
      appendFlag(flags, 'help', true);
      continue;
    }
    if (!subcommand) {
      subcommand = token;
    } else {
      positionals.push(token);
    }
  }

  return { subcommand, positionals, flags };
}

export function getStringFlag(
  flags: Readonly<Record<string, FlagValue>>,
  ...names: readonly string[]
): string | undefined {
  for (const name of names) {
    const val = flags[name];
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    if (Array.isArray(val) && typeof val[0] === 'string' && val[0].trim().length > 0) {
      return val[0].trim();
    }
  }
  return undefined;
}

export function getBoolFlag(
  flags: Readonly<Record<string, FlagValue>>,
  ...names: readonly string[]
): boolean {
  for (const name of names) {
    const val = flags[name];
    if (val === true) return true;
    if (typeof val === 'string') {
      const norm = val.trim().toLowerCase();
      if (norm === 'true' || norm === '1' || norm === 'yes') return true;
      if (norm === 'false' || norm === '0' || norm === 'no') return false;
    }
  }
  return false;
}

export function getListFlag(
  flags: Readonly<Record<string, FlagValue>>,
  ...names: readonly string[]
): string[] {
  const out: string[] = [];
  for (const name of names) {
    const val = flags[name];
    if (typeof val === 'string') {
      for (const part of val.split(',')) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
    } else if (Array.isArray(val)) {
      for (const entry of val) {
        for (const part of entry.split(',')) {
          const trimmed = part.trim();
          if (trimmed) out.push(trimmed);
        }
      }
    }
  }
  return out;
}

export function resolvePalaceRoot(
  flags: Readonly<Record<string, FlagValue>>,
  cwd = process.cwd()
): string {
  const explicit = getStringFlag(flags, 'palace', 'dir');
  if (explicit) return path.resolve(cwd, explicit);
  const fromEnv = process.env['PCOS_PALACE_ROOT'];
  if (fromEnv && fromEnv.trim()) return path.resolve(cwd, fromEnv.trim());
  return path.resolve(cwd);
}
