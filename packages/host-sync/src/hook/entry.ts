#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function resolveRealOrAbs(target: string): string {
  try {
    return fs.realpathSync(target);
  } catch {
    return path.resolve(target);
  }
}

const entryArg = process.argv[1];
const isMain = (() => {
  if (!entryArg) return false;
  const a = resolveRealOrAbs(entryArg);
  const b = resolveRealOrAbs(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
})();

if (isMain) {
  const origEmitWarning = process.emitWarning.bind(process);
  process.emitWarning = ((warning: string | Error, ...args: unknown[]) => {
    const msg = typeof warning === 'string' ? warning : (warning?.message ?? '');
    const first = args[0];
    const type =
      typeof first === 'string'
        ? first
        : typeof first === 'object' && first !== null && 'type' in first
          ? String((first as { type?: unknown }).type ?? '')
          : warning instanceof Error
            ? warning.name
            : '';
    if (type === 'ExperimentalWarning' && /SQLite/i.test(msg)) {
      return;
    }
    (origEmitWarning as (...a: unknown[]) => void)(warning, ...args);
  }) as typeof process.emitWarning;
}

const { evaluatePreToolUseCommandGuard, extractShellCommandFromPayload } = await import('./command-guard.js');
const { handleHookInvocation, resolveHookPalaceRoot, runHookCli } = await import('./runner.js');

export {
  evaluatePreToolUseCommandGuard,
  extractShellCommandFromPayload,
  handleHookInvocation,
  resolveHookPalaceRoot,
  runHookCli,
};
export type { CommandGuardOptions, CommandGuardVerdict } from './command-guard.js';
export type { HookEventName, HookOutputPayload, HookRuntimeOptions } from './runner.js';

if (isMain) {
  const isSelfTest = process.argv.includes('--self-test');
  runHookCli()
    .then((code) => process.exit(code))
    .catch((err) => {
      if (isSelfTest) {
        process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
        process.exit(1);
      }
      process.stdout.write('{}\n');
      process.exit(0);
    });
}
