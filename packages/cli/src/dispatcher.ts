import { getBoolFlag, parseCliArgs, type ParsedCliArgs } from './args.js';
import { runBootstrapCommand } from './commands/bootstrap.js';
import { runCurateCommand } from './commands/curate.js';
import { runDemoCommand } from './commands/demo.js';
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
import { SUBCOMMAND_HELP, formatSubcommandHelp } from './subcommand-help.js';

const HELP_TEXT = [
  'Usage: pcos <subcommand> [options]',
  '',
  'Subcommands:',
  '  init | mount | unmount | index | search | inspect | ingest',
  '  bootstrap | doctor | stats | curate | sync-hosts (sync) | undo-pref | migrate | mcp-config | demo',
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
  demo: runDemoCommand,
};

const hasOwn = (obj: object, key: string): boolean => Object.prototype.hasOwnProperty.call(obj, key);

function buildUnknownSubcommandOutcome(subcommand: string): CliCommandOutcome {
  return {
    ok: false,
    exitCode: CLI_EXIT_CODES.INVALID_ARGS,
    command: `pcos ${subcommand}`,
    code: 'INVALID_ARGS',
    data: { subcommand },
    error: { code: 'INVALID_ARGS', message: `Unknown subcommand "${subcommand}". Run "pcos --help".` },
    humanLines: [`[BLOCK] Unknown subcommand "${subcommand}". Run "pcos --help".`],
  };
}

function buildGlobalHelpOutcome(): CliCommandOutcome {
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos help',
    code: 'OK',
    data: { subcommands: Object.keys(SUBCOMMAND_RUNNERS) },
    humanLines: [HELP_TEXT],
  };
}

function buildSubcommandHelpOutcome(subcommand: string): CliCommandOutcome {
  const spec = SUBCOMMAND_HELP[subcommand]!;
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: `pcos ${subcommand} --help`,
    code: 'OK',
    data: { subcommand, usage: spec.usage, options: spec.options, examples: spec.examples },
    humanLines: [formatSubcommandHelp(subcommand)!],
  };
}

function resolveImmediateOutcome(parsed: ParsedCliArgs): CliCommandOutcome | null {
  const isRegistered = (name: string): boolean => hasOwn(SUBCOMMAND_RUNNERS, name) && hasOwn(SUBCOMMAND_HELP, name);
  if (parsed.subcommand === 'help') {
    const target = parsed.positionals[0];
    if (!target) return buildGlobalHelpOutcome();
    return isRegistered(target) ? buildSubcommandHelpOutcome(target) : buildUnknownSubcommandOutcome(target);
  }
  if (!parsed.subcommand) return buildGlobalHelpOutcome();
  if (!hasOwn(SUBCOMMAND_RUNNERS, parsed.subcommand)) return buildUnknownSubcommandOutcome(parsed.subcommand);
  if (getBoolFlag(parsed.flags, 'help') && hasOwn(SUBCOMMAND_HELP, parsed.subcommand)) {
    return buildSubcommandHelpOutcome(parsed.subcommand);
  }
  return null;
}

/**
 * Execute `pcos` CLI with deterministic exit codes (0..5) and human/--json output.
 */
export async function runCli(
  argv: readonly string[],
  io: CliIo = {
    stdout: (s) => process.stdout.write(s),
    stderr: (s) => process.stderr.write(s),
    cwd: process.cwd(),
    isTTY: Boolean(process.stdout.isTTY),
  }
): Promise<CliExitCode> {
  const started = performance.now();
  const parsed = parseCliArgs(argv);
  const jsonMode = getBoolFlag(parsed.flags, 'json');
  const immediate = resolveImmediateOutcome(parsed);
  if (immediate) return emitOutcome(immediate, jsonMode, Math.round(performance.now() - started), io);

  try {
    const outcome = await SUBCOMMAND_RUNNERS[parsed.subcommand]!(parsed, io.cwd ?? process.cwd());
    return emitOutcome(outcome, jsonMode, Math.round(performance.now() - started), io);
  } catch (err) {
    return emitOutcome(errorToOutcome(`pcos ${parsed.subcommand}`, err), jsonMode, Math.round(performance.now() - started), io);
  }
}
