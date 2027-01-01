export { runCli } from './dispatcher.js';
export {
  MIN_NODE_VERSION,
  assertSupportedNodeVersion,
  formatNodeVersionError,
  isSupportedNodeVersion,
} from './node-version.js';
export { SUBCOMMAND_HELP, formatSubcommandHelp, type SubcommandHelpSpec } from './subcommand-help.js';
export {
  getBoolFlag,
  getListFlag,
  getStringFlag,
  parseCliArgs,
  resolvePalaceRoot,
  type FlagValue,
  type ParsedCliArgs,
} from './args.js';
export {
  CLI_EXIT_CODES,
  emitOutcome,
  errorToOutcome,
  formatAsciiTable,
  mapErrorCodeToExitCode,
  type CliCommandOutcome,
  type CliExitCode,
  type CliIo,
} from './output.js';
export { runInitCommand } from './commands/init.js';
export { runMountCommand } from './commands/mount.js';
export { runUnmountCommand } from './commands/unmount.js';
export { runIndexCommand, runInspectCommand, runSearchCommand } from './commands/index.js';
export { deriveIngestDocId, runIngestCommand } from './commands/ingest.js';
export { runBootstrapCommand } from './commands/bootstrap.js';
export { runDoctorCommand } from './commands/doctor.js';
export {
  ISSUE_REPORT_PATH_CATCHALL_REGEXES,
  buildIssueReportOutcome,
  evaluateOptionalLayers,
  resolveCliPackageVersion,
  type OptionalLayerStatus,
  type OptionalLayersReport,
} from './commands/doctor-issue-report.js';
export { runStatsCommand } from './commands/stats.js';
export { runCurateCommand } from './commands/curate.js';
export { runDemoCommand } from './commands/demo.js';
export { runSyncHostsCommand } from './commands/sync-hosts.js';
export { runUndoPrefCommand } from './commands/undo-pref.js';
export { MCP_CONFIG_HOSTS, runMcpConfigCommand, type McpConfigHost } from './commands/mcp-config.js';
export { runMigrateCommand } from './commands/migrate.js';
export { parseLegacyFrontmatterBlock } from './commands/legacy-evo-parser.js';
