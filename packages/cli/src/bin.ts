#!/usr/bin/env node
import { assertSupportedNodeVersion } from './node-version.js';

if (!assertSupportedNodeVersion(process.versions.node)) {
  process.exit(1);
}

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

const { runCli } = await import('./dispatcher.js');
const exitCode = await runCli(process.argv.slice(2));
process.exit(exitCode);
