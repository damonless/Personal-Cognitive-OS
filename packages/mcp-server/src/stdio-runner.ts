import path from 'node:path';
import { isPcosError } from '@pcos/contracts';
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

function mapMcpStartupExitCode(code: string): number {
  switch (code) {
    case 'PCOS_ERR_SCHEMA_INVALID':
    case 'PCOS_ERR_YAML_UNSUPPORTED':
    case 'PCOS_ERR_PORTABILITY_VIOLATION':
      return 2;
    case 'PCOS_ERR_MOUNT_READONLY':
    case 'PCOS_ERR_GATED_RW_DENIED':
    case 'PCOS_ERR_CONFIDENTIALITY_BLOCK':
    case 'PCOS_ERR_INVARIANT_OVERRIDE':
    case 'PCOS_ERR_GATE_1_5_ABSTRACTION':
    case 'PCOS_ERR_REDOS_REJECTED':
    case 'PCOS_ERR_TOKEN_BUDGET_EXCEEDED':
      return 3;
    case 'PCOS_ERR_CONFLICT_SHA256':
      return 4;
    case 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED':
    case 'PCOS_ERR_SANDBOX_TIMEOUT':
      return 5;
    default:
      return 1;
  }
}

export function startMcpStdioCli(argv: readonly string[] = process.argv.slice(2)): void {
  if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    process.stdout.write('Usage: pcos-mcp [--palace <dir>] [--kits-root <dir>]\n');
    process.exit(0);
  }
  const palaceRoot = resolvePalaceFromArgs(argv);
  const kitRoots = resolveKitRootsFromArgs(argv);
  let server: PcosMcpServer;
  try {
    server = PcosMcpServer.open({
      palaceRoot,
      ...(kitRoots.length > 0 ? { kitRoots } : {}),
    });
  } catch (err) {
    if (isPcosError(err)) {
      process.stderr.write(`[BLOCK] ${err.code}: ${err.message}\n`);
      process.exit(mapMcpStartupExitCode(err.code));
    }
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[BLOCK] PCOS_ERR_INTERNAL: ${msg}\n`);
    process.exit(1);
  }
  let closed = false;
  let transport: { close: () => void } | null = null;

  const onSignal = () => shutdown('signal');
  const shutdown = (reason: 'eof' | 'signal') => {
    if (closed) return;
    closed = true;
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    transport?.close();
    server.close();
    if (reason === 'eof') {
      process.exitCode = 0;
      process.stdout.write('', () => process.exit(0));
      return;
    }
    process.exit(0);
  };

  transport = server.attachStdio(process.stdin, process.stdout, { onEnd: () => shutdown('eof') });
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
}
