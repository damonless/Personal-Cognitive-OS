export interface SubcommandHelpSpec {
  readonly usage: string;
  readonly options: readonly string[];
  readonly examples: readonly string[];
}

const SYNC_HELP: SubcommandHelpSpec = {
  usage: 'pcos sync-hosts|sync [options]',
  options: [
    '--palace <dir>  Override palace root (or PCOS_PALACE_ROOT)',
    '--check  Check preference and mirror drift without writing (exit 4 on drift)',
    '--host <id>  Target host ID',
    '--target <file>  Explicit host marker file path',
    '--repo <dir>  Repository root for Ring 3 mirror sync/check',
    '--kit-source <dir>  Source directory to mirror into repo',
    '--subdir <rel>  Target subdir under repo .agents/',
    '--json  Emit single-line JSON envelope on stdout',
  ],
  examples: ['pcos sync --check --palace <dir>', 'pcos sync-hosts --palace <dir> --host antigravity'],
};

const h = (usage: string, options: readonly string[], examples: readonly string[]): SubcommandHelpSpec => ({
  usage, options, examples,
});

export const SUBCOMMAND_HELP: Readonly<Record<string, SubcommandHelpSpec>> = {
  init: h('pcos init [dir] [options]', [
    '--dir, --palace <dir>  Target palace directory (default: cwd)',
    '--palace-id <id>  Portable palace ID in palace.yaml',
    '--machine-id <id>  Local machine ID in .pcos/local.yaml',
    '--profile <core|obsidian|full>  Install profile (default: core)',
    '--assets-root <dir>  Cold assets directory bound to ASSETS_ROOT',
    '--template-dir <dir>  Custom palace-template directory',
    '--starter  Create bilingual starter welcome card (80-Domains/starter-welcome-memory.md)',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos init --dir ./my-palace --profile core', 'pcos init ./my-palace --json']),
  mount: h('pcos mount --id <mount_id> (--path <dir> | --rel-path <rel>) [options]', [
    '--palace <dir>  Override palace root',
    '--id <mount_id>  Logical mount ID',
    '--path <dir>  External directory bound in .pcos/local.yaml',
    '--rel-path <rel>  In-palace relative directory in palace.yaml',
    '--ring <ring-1|ring-2|ring-3>  Target ring (default: ring-2)',
    '--mode <ro|gated-rw>  Access mode (default: ro)',
    '--visibility <personal|employer|public>  Mount visibility (default: employer)',
    '--whitelist <globs> | --validator <id>  Required for gated-rw',
    '--repo-ids <ids> | --asset-root-id <id> | --adapter <id> | --exclude-paths <paths>',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos mount --palace <dir> --id team-kb --path ../team-kb --mode ro']),
  unmount: h('pcos unmount --id <mount_id> [options]', [
    '--palace <dir>  Override palace root',
    '--id <mount_id>  Mount ID to disable or remove (cannot be ring0)',
    '--remove-slot  Remove slot from palace.yaml instead of disabling',
    '--purge  Run 7-step zero-ghost purge across index, telemetry, trash, and hosts',
    '--delete-files  Delete mount files from disk (requires --purge)',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos unmount --palace <dir> --id team-kb', 'pcos unmount --palace <dir> --id team-kb --purge']),
  index: h('pcos index [options]', [
    '--palace <dir>  Override palace root',
    '--rebuild  Full database rebuild and edge re-resolution',
    '--full  Force full scan during incremental sync',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos index --palace <dir>', 'pcos index --palace <dir> --rebuild']),
  search: h('pcos search [query] [options]', [
    '--palace <dir>  Override palace root',
    '--query <text>  Search text',
    '--level <L0|L1>  Disclosure level (default: L1 with query, else L0)',
    '--ring <rings> | --type <types> | --mount <mounts>  Filter facets',
    '--repo-id, --repo <id>  Filter by code anchor repo_id',
    '--federated  Include federated search backends',
    '--limit <1..50>  Max results (default: 10)',
    '--rebuild  Rebuild index before searching',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos search "auth token" --palace <dir>', 'pcos search --level L0 --mount kit-software-engineering']),
  inspect: h('pcos inspect <id> [options]', [
    '--palace <dir>  Override palace root',
    '--id <doc_key>  Qualified document key (or positional arg)',
    '--section <heading>  Slice a specific markdown heading section',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos inspect ring0:readme --palace <dir>', 'pcos inspect kit-software-engineering:rule-a --section Rules']),
  ingest: h('pcos ingest <path> [options]', [
    '--palace <dir>  Override palace root',
    '--file, --source <path>  Source markdown file (or positional arg)',
    '--id <id> | --type <type> | --visibility <personal|employer|public>',
    '--mount <id> | --zone <zone> | --rel-path <rel> | --project-slug <s> | --repo-id <id>',
    '--asset-ref <uri>  Add asset reference URI (repeatable)',
    '--auto  Apply immediately without pending confirmation',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos ingest ./note.md --palace <dir>', 'pcos ingest ./note.md --palace <dir> --auto']),
  bootstrap: h('pcos bootstrap [repo] [options]', [
    '--repo <dir>  Target repository directory (default: cwd)',
    '--palace <dir>  Palace root for PROJECT_STATE creation',
    '--kit, --kits <ids>  Ring 1 kit IDs (default: software-engineering)',
    '--kits-root <dir> | --slug <slug> | --mount <mount_id>',
    '--force-profile  Overwrite existing .agents/PROFILE.md',
    '--no-hooks  Skip installing git hook stubs',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos bootstrap --repo ./my-repo --palace <dir> --kit software-engineering']),
  doctor: h('pcos doctor [options]', [
    '--palace <dir>  Override palace root',
    '--fix  Purge expired trash and run full rescan before scoring',
    '--include-ro  Include read-only mounts in health score penalties',
    '--issue-report  Emit redacted, shareable markdown diagnostic report',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos doctor --palace <dir>', 'pcos doctor --palace <dir> --issue-report']),
  stats: h('pcos stats [options]', [
    '--palace <dir>  Override palace root',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos stats --palace <dir>', 'pcos stats --palace <dir> --json']),
  curate: h('pcos curate <action> [options]', [
    '--palace <dir>  Override palace root',
    '--target-id, --id <doc_key> | --expected-sha256 <hex>',
    '--zone <zone> | --destination-mount <id> | --target-mount <id>',
    '--decay-mode <activity|recall_only> | --grace-days <0..365>',
    '--retire-mode <archive|trash> | --choice <choice> | --undo-id <id> | --trash-id <id>',
    '--owner-override | --dry-run | --apply',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos curate health-score --palace <dir>', 'pcos curate decay-audit --palace <dir> --decay-mode recall_only']),
  'sync-hosts': SYNC_HELP,
  sync: SYNC_HELP,
  'undo-pref': h('pcos undo-pref [undo_id] [options]', [
    '--palace <dir>  Override palace root',
    '--undo-id, --id <id>  Explicit undo ID (default: latest active Ring 0 pref)',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos undo-pref --palace <dir>', 'pcos undo-pref undo_123 --palace <dir>']),
  migrate: h('pcos migrate --source <legacy_dir> [options]', [
    '--palace <dir>  Override palace root',
    '--source <dir>  Legacy .evo/ directory to scan read-only',
    '--slug <slug> | --repo <dir> | --target-mount <id> | --visibility <vis>',
    '--dry-run / --apply  Preview by default; pass --apply to import',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos migrate --source ./.evo --palace <dir>', 'pcos migrate --source ./.evo --palace <dir> --apply']),
  'mcp-config': h('pcos mcp-config [options]', [
    '--palace, --dir <dir>  Palace root (or PCOS_PALACE_ROOT / cwd palace)',
    '--host <id>  cursor|vscode|claude-code|claude-desktop|codex|windsurf|antigravity|generic',
    '--mode <npx|source> | --platform <win32|darwin|linux|posix> | --repo-root <dir>',
    '--deeplink  Print only Cursor/VS Code install deeplink on stdout',
    '--hints  Write target file, deeplink, and CLI shortcut to stderr',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos mcp-config --host cursor --palace <dir>', 'pcos mcp-config --host codex --palace <dir> --hints']),
  demo: h('pcos demo [--keep [dir]] [--json]', [
    '--keep [dir]  Preserve demo workspace (empty/new dir, or auto temp dir when omitted)',
    '--json  Emit single-line JSON envelope on stdout',
  ], ['pcos demo', 'pcos demo --keep ./my-demo']),
};

/** Format concise Usage, Options, and Examples block for a registered subcommand. */
export function formatSubcommandHelp(subcommand: string): string | null {
  const spec = SUBCOMMAND_HELP[subcommand];
  if (!spec) return null;
  return [`Usage: ${spec.usage}`, '', 'Options:', ...spec.options.map((o) => `  ${o}`), '', 'Examples:', ...spec.examples.map((e) => `  ${e}`)].join('\n');
}
