import fs from 'node:fs';
import path from 'node:path';
import type { InstallProfile } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { resolvePalaceDbPath } from '@pcos/index-engine';
import { resolveTelemetryDbPath } from '@pcos/telemetry';
import { getBoolFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';
import {
  buildIssueReportOutcome,
  collectOptionalLayerWarnings,
  evaluateOptionalLayers,
  type OptionalLayersReport,
} from './doctor-issue-report.js';
import { countDocsByOrigin, syncCliVirtualKits, type DocOriginCounts } from './index.js';

const MAX_BROKEN_LINK_LINES = 20;

function formatBrokenLinkLines(
  details: readonly { readonly src_doc_key: string; readonly target_ref: string; readonly src_rel_path?: string; readonly source?: string }[]
): string[] {
  if (details.length === 0) return [];
  const lines = details.slice(0, MAX_BROKEN_LINK_LINES).map(
    (d) => `  - [${d.source ?? 'link'}] ${d.src_doc_key} (${d.src_rel_path ?? '-'}) -> ${d.target_ref}`
  );
  if (details.length > MAX_BROKEN_LINK_LINES) {
    lines.push(`  ... and ${details.length - MAX_BROKEN_LINK_LINES} more (use --json for full list)`);
  }
  return lines;
}

function formatMountStatsLines(
  mountStats?: Readonly<Record<string, { readonly ring: string; readonly mode: string; readonly total_docs: number; readonly broken_links: number; readonly duplicate_pairs: number; readonly decay_candidates: number }>>,
  readonlyStats?: Readonly<Record<string, { readonly total_docs: number; readonly broken_links: number; readonly duplicate_pairs: number; readonly decay_candidates: number }>>
): string[] {
  if (mountStats && Object.keys(mountStats).length > 0) {
    const rows = Object.entries(mountStats)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, st]) => [
        id,
        st.ring,
        st.mode,
        String(st.total_docs),
        String(st.broken_links),
        String(st.duplicate_pairs),
        String(st.decay_candidates),
      ]);
    return formatAsciiTable(['Mount', 'Ring', 'Mode', 'Docs', 'Broken', 'Dups', 'Decay'], rows);
  }
  if (readonlyStats && Object.keys(readonlyStats).length > 0) {
    const rows = Object.entries(readonlyStats)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([id, st]) => [id, String(st.total_docs), String(st.broken_links), String(st.duplicate_pairs), String(st.decay_candidates)]);
    return formatAsciiTable(['Readonly Mount', 'Docs', 'Broken', 'Dups', 'Decay'], rows);
  }
  return [];
}

function formatCrossRingLines(
  deps?: readonly { readonly src_doc_key: string; readonly src_ring: string; readonly target_ref: string; readonly target_mount_id: string; readonly target_ring: string }[]
): string[] {
  if (!deps || deps.length === 0) return [];
  const lines = deps.slice(0, MAX_BROKEN_LINK_LINES).map(
    (d) => `  - [cross-ring] ${d.src_doc_key} (${d.src_ring}) -> ${d.target_ref} (${d.target_mount_id}/${d.target_ring})`
  );
  if (deps.length > MAX_BROKEN_LINK_LINES) {
    lines.push(`  ... and ${deps.length - MAX_BROKEN_LINK_LINES} more cross-ring refs (use --json for full list)`);
  }
  return lines;
}

function collectHealthWarnings(
  health: Awaited<ReturnType<CuratorEngine['runHealthScore']>>,
  installProfile: InstallProfile,
  optionalLayers: OptionalLayersReport
): string[] {
  const warnings: string[] = [];
  if (health.broken_links > 0) warnings.push(`${health.broken_links} broken link(s)`);
  if (health.stale_anchors > 0) warnings.push(`${health.stale_anchors} card(s) with stale code anchors`);
  if (health.duplicate_pairs > 0) warnings.push(`${health.duplicate_pairs} duplicate pair(s)`);
  if (health.summary_over_120_count > 0) warnings.push(`${health.summary_over_120_count} summary > 120 chars`);
  if ((health.cross_ring_dependencies?.length ?? 0) > 0) {
    warnings.push(`${health.cross_ring_dependencies!.length} cross-ring dependency violation(s)`);
  }
  warnings.push(...collectOptionalLayerWarnings(installProfile, optionalLayers));
  return warnings;
}

function buildDoctorMetricRows(
  health: Awaited<ReturnType<CuratorEngine['runHealthScore']>>,
  docCounts: DocOriginCounts,
  installProfile: string,
  dbIsolated: boolean
): string[][] {
  return [
    ['install_profile', installProfile],
    ['total_docs', String(docCounts.total_docs)],
    ['palace_docs', String(docCounts.palace_docs)],
    ['kit_docs', String(docCounts.kit_docs)],
    ['active_docs', String(health.active_docs)],
    ['inbox_backlog', String(health.inbox_backlog)],
    ['broken_links', String(health.broken_links)],
    ['stale_anchors', String(health.stale_anchors)],
    ['decay_candidates', String(health.decay_candidates)],
    ['duplicate_pairs', String(health.duplicate_pairs)],
    ['db_isolated', String(dbIsolated)],
  ];
}

function buildStandardDoctorOutcome(input: {
  readonly health: Awaited<ReturnType<CuratorEngine['runHealthScore']>>;
  readonly docCounts: DocOriginCounts;
  readonly installProfile: string;
  readonly optionalLayers: OptionalLayersReport;
  readonly dbIsolated: boolean;
  readonly palaceDbExists: boolean;
  readonly telemetryDbExists: boolean;
  readonly purgedTrash: number;
  readonly warnings: readonly string[];
}): CliCommandOutcome {
  const { health, docCounts, warnings } = input;
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos doctor',
    code: 'OK',
    data: {
      ...health,
      total_docs: docCounts.total_docs,
      palace_docs: docCounts.palace_docs,
      kit_docs: docCounts.kit_docs,
      install_profile: input.installProfile,
      optional_layers: input.optionalLayers,
      db_isolated: input.dbIsolated,
      palace_db_exists: input.palaceDbExists,
      telemetry_db_exists: input.telemetryDbExists,
      purged_trash_count: input.purgedTrash,
    },
    warnings,
    humanLines: [
      `[${warnings.length > 0 ? 'WARN' : 'OK'}] Palace Health Score: ${health.score}/100`,
      ...formatAsciiTable(['Metric', 'Value'], buildDoctorMetricRows(health, docCounts, input.installProfile, input.dbIsolated)),
      ...formatMountStatsLines(health.mount_stats, health.readonly_mount_stats),
      ...(input.optionalLayers.obsidian.status === 'pending_first_open'
        ? ['Info: Optional Layer B (.obsidian/) is pending first open — open this palace folder in Obsidian as a vault to initialize .obsidian/.']
        : []),
      ...formatBrokenLinkLines(health.broken_link_details),
      ...formatCrossRingLines(health.cross_ring_dependencies),
    ],
  };
}

function inspectDbStatus(palaceRoot: string): {
  readonly dbIsolated: boolean;
  readonly palaceDbExists: boolean;
  readonly telemetryDbExists: boolean;
} {
  const palaceDbPath = resolvePalaceDbPath(palaceRoot);
  const telemetryDbPath = resolveTelemetryDbPath(palaceRoot);
  return {
    dbIsolated: path.resolve(palaceDbPath) !== path.resolve(telemetryDbPath),
    palaceDbExists: fs.existsSync(palaceDbPath),
    telemetryDbExists: fs.existsSync(telemetryDbPath),
  };
}

/**
 * `pcos doctor` — palace health diagnostics (broken links, stale code anchors, 180d decay, DB isolation).
 */
export async function runDoctorCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const fix = getBoolFlag(args.flags, 'fix');
  const includeRo = getBoolFlag(args.flags, 'include-ro');
  const issueReport = getBoolFlag(args.flags, 'issue-report');
  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    let purgedTrash = 0;
    if (fix) {
      purgedTrash = curator.context.index.palace.purgeExpiredTrash().length;
      await curator.context.index.sync({ fullScan: true });
    }
    syncCliVirtualKits(curator.context.index, fix);
    const health = await curator.runHealthScore({ include_ro: includeRo });
    const docCounts = countDocsByOrigin(curator.context.index);
    const dbStatus = inspectDbStatus(palaceRoot);
    const { config } = curator.context.index.palace;
    const { installProfile, optionalLayers } = evaluateOptionalLayers(palaceRoot, config.localBinding);
    const warnings = collectHealthWarnings(health, installProfile, optionalLayers);
    if (issueReport) {
      return buildIssueReportOutcome({
        palaceRoot, manifestPalaceId: config.manifest.palace_id, manifestMounts: config.manifest.mounts,
        localBinding: config.localBinding, mounts: config.registry.list(), health, docCounts,
        installProfile, optionalLayers, rawWarnings: warnings, ...dbStatus,
      });
    }
    return buildStandardDoctorOutcome({
      health, docCounts, installProfile, optionalLayers, ...dbStatus, purgedTrash, warnings,
    });
  } finally {
    curator.close();
  }
}
