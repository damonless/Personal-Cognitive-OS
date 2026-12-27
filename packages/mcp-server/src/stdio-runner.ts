import path from 'node:path';
import { PcosMcpServer } from './server.js';

export function resolvePalaceFromArgs(argv: readonly string[]): string {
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

export function resolveKitRootsFromArgs(argv: readonly string[]): string[] {
  const roots: string[] = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--kits-root' && argv[i + 1]) {
      roots.push(path.resolve(argv[i + 1]!));
    } else if (argv[i]?.startsWith('--kits-root=')) {
      roots.push(path.resolve(argv[i]!.slice('--kits-root='.length)));
    }
  }
  return roots;
}

export function startMcpStdioCli(argv: readonly string[] = process.argv.slice(2)): void {
  const palaceRoot = resolvePalaceFromArgs(argv);
  const kitRoots = resolveKitRootsFromArgs(argv);
  const server = PcosMcpServer.open({
    palaceRoot,
    ...(kitRoots.length > 0 ? { kitRoots } : {}),
  });
  const transport = server.attachStdio(process.stdin, process.stdout);

  const shutdown = () => {
    transport.close();
    server.close();
    process.exit(0);
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
