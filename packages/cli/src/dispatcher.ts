import { getBoolFlag, parseCliArgs, type ParsedCliArgs } from './args.js';
import { runBootstrapCommand } from './commands/bootstrap.js';
import { runCurateCommand } from './commands/curate.js';
import { runDoctorCommand } from './commands/doctor.js';
import { runIndexCommand, runInspectCommand, runSearchCommand } from './commands/index.js';
import { runIngestCommand } from './commands/ingest.js';
import { runInitCommand } from './commands/init.js';
import { runMcpConfigCommand } from './commands/mcp-config.js';
import { runMigrateCommand } from './commands/migrate.js';
import { runMountCommand } from './commands/mount.js';
import { runStatsCommand } from './commands/stats.js';
import { runSyncHostsCommand } from './commands/sync-hosts.js';
import { runUndoPrefCommand } from './commands/undo-pref.js';
import { runUnmountCommand } from './commands/unmount.js';
import {
  CLI_EXIT_CODES,
  emitOutcome,
  errorToOutcome,
  type CliCommandOutcome,
  type CliExitCode,
  type CliIo,
} from './output.js';

const HELP_TEXT = [
  'Usage: pcos <subcommand> [options]',
  '',
  'Subcommands:',
  '  init | mount | unmount | index | search | inspect | ingest',
  '  bootstrap | doctor | stats | curate | sync-hosts (sync) | undo-pref | migrate | mcp-config',
  '',
  'Global Flags:',
  '  --palace <dir>   Override palace root (or PCOS_PALACE_ROOT)',
  '  --json           Emit single-line JSON envelope on stdout',
].join('\n');

const SUBCOMMAND_RUNNERS: Readonly<
  Record<string, (args: ParsedCliArgs, cwd: string) => Promise<CliCommandOutcome>>
> = {
  init: runInitCommand,
  mount: runMountCommand,
  unmount: runUnmountCommand,
  index: runIndexCommand,
  search: runSearchCommand,
  inspect: runInspectCommand,
  ingest: runIngestCommand,
  bootstrap: runBootstrapCommand,
  doctor: runDoctorCommand,
  stats: runStatsCommand,
  curate: runCurateCommand,
  'sync-hosts': runSyncHostsCommand,
  sync: runSyncHostsCommand,
  'undo-pref': runUndoPrefCommand,
  migrate: runMigrateCommand,
  'mcp-config': runMcpConfigCommand,
};

/**
 * Execute `pcos` CLI with deterministic exit codes (0..5) and human/--json output.
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    cwd: process.cwd(),
  }
): Promise<CliExitCode> {
  const started = performance.now();
  const parsed = parseCliArgs(argv);
  const jsonMode = getBoolFlag(parsed.flags, 'json');
  const cwd = io.cwd ?? process.cwd();

  if (!parsed.subcommand || parsed.subcommand === 'help' || getBoolFlag(parsed.flags, 'help')) {
    const outcome: CliCommandOutcome = {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos help',
      code: 'OK',
      data: {
        subcommands: Object.keys(SUBCOMMAND_RUNNERS),
      },
      humanLines: [HELP_TEXT],
    };
    return emitOutcome(outcome, jsonMode, Math.round(performance.now() - started), io);
  }

  const runner = SUBCOMMAND_RUNNERS[parsed.subcommand];
  if (!runner) {
    const outcome: CliCommandOutcome = {
      ok: false,
      exitCode: CLI_EXIT_CODES.INVALID_ARGS,
      command: `pcos ${parsed.subcommand}`,
      code: 'INVALID_ARGS',
      data: { subcommand: parsed.subcommand },
      error: {
        code: 'INVALID_ARGS',
        message: `Unknown subcommand "${parsed.subcommand}". Run "pcos --help".`,
      },
      humanLines: [`[BLOCK] Unknown subcommand "${parsed.subcommand}". Run "pcos --help".`],
    };
    return emitOutcome(outcome, jsonMode, Math.round(performance.now() - started), io);
  }

  try {
    const outcome = await runner(parsed, cwd);
    return emitOutcome(outcome, jsonMode, Math.round(performance.now() - started), io);
  } catch (err) {
    const outcome = errorToOutcome(`pcos ${parsed.subcommand}`, err);
    return emitOutcome(outcome, jsonMode, Math.round(performance.now() - started), io);
  }
}
