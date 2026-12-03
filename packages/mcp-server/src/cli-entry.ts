#!/usr/bin/env node
import path from 'node:path';
import { PcosMcpServer } from './server.js';

function resolvePalaceFromArgs(argv: readonly string[]): string {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--palace' && argv[i + 1]) {
      return path.resolve(argv[i + 1]!);
    }
    if (argv[i]?.startsWith('--palace=')) {
      return path.resolve(argv[i]!.slice('--palace='.length));
    }
  }
  const fromEnv = process.env['PCOS_PALACE_ROOT'];
  if (fromEnv && fromEnv.trim()) {
    return path.resolve(fromEnv.trim());
  }
  return process.cwd();
}

const palaceRoot = resolvePalaceFromArgs(process.argv.slice(2));
const server = PcosMcpServer.open({ palaceRoot });
const transport = server.attachStdio(process.stdin, process.stdout);

const shutdown = () => {
  transport.close();
  server.close();
  process.exit(0);
};

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
