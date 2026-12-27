#!/usr/bin/env node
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

const { startMcpStdioCli } = await import('./stdio-runner.js');
startMcpStdioCli(process.argv.slice(2));
