import fs from 'node:fs';
import path from 'node:path';
import { HOST_IDS, PcosError, type HostId, type HostTarget } from '@pcos/contracts';
import { CuratorEngine, toPreferenceCards } from '@pcos/curator';
import {
  MarkerFileHostAdapter,
  PCOS_MARKER_END,
  checkRing3Workspace,
  findManagedMarkerBlock,
  renderPreferenceBlock,
  syncRing3Workspace,
} from '@pcos/host-sync';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

const HOST_ID_SET: ReadonlySet<string> = new Set(HOST_IDS);

async function checkHostPreferenceDrift(
  curator: CuratorEngine,
  targets: readonly HostTarget[]
): Promise<{ checked: number; driftedPaths: string[] }> {
  const cards = toPreferenceCards(curator.listActivePreferences());
  const expectedBlock = renderPreferenceBlock(cards);
  const driftedPaths: string[] = [];
  for (const target of targets) {
    const adapter = curator.context.hostRegistry.has(target.host_id)
      ? curator.context.hostRegistry.get(target.host_id)
      : null;
    if (adapter instanceof MarkerFileHostAdapter) {
      if (await adapter.checkPreferenceDrift(cards, target)) {
        driftedPaths.push(target.target_path);
      }
      continue;
    }
    if (!fs.existsSync(target.target_path)) {
      driftedPaths.push(target.target_path);
      continue;
    }
    const raw = fs.readFileSync(target.target_path, 'utf8');
    const located = findManagedMarkerBlock(raw);
    if (located.status !== 'paired') {
      driftedPaths.push(target.target_path);
      continue;
    }
    const currentBlock = raw.slice(located.startIdx, located.endIdx + PCOS_MARKER_END.length);
    if (currentBlock.trim() !== expectedBlock.trim()) {
      driftedPaths.push(target.target_path);
    }
  }
  return { checked: targets.length, driftedPaths };
}

/**
 * `pcos sync-hosts` / `pcos sync` — sync host preferences and/or Ring 3 physical mirror with `--check`.
 */
export async function runSyncHostsCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const checkOnly = getBoolFlag(args.flags, 'check');
  const rawHostFlag = getStringFlag(args.flags, 'host');
  if (rawHostFlag !== undefined && !HOST_ID_SET.has(rawHostFlag)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Unknown host "${rawHostFlag}". Valid hosts: ${HOST_IDS.join(', ')}`
    );
  }
  const hostId = (rawHostFlag ?? 'antigravity') as HostId;
  const explicitTarget = getStringFlag(args.flags, 'target');
  const repoDir = getStringFlag(args.flags, 'repo');
  const kitSource = getStringFlag(args.flags, 'kit-source');
  const targetSubdir = getStringFlag(args.flags, 'subdir');

  const explicitTargets: HostTarget[] | undefined = explicitTarget
    ? [{ host_id: hostId, target_path: path.resolve(cwd, explicitTarget) }]
    : undefined;

  const curator = CuratorEngine.open(palaceRoot, {
    enableWatcher: false,
    ...(explicitTargets !== undefined ? { hostTargets: explicitTargets } : {}),
  });

  try {
    const hostTargets =
      explicitTargets ??
      (rawHostFlag !== undefined
        ? curator.context.hostTargets.filter((t) => t.host_id === hostId)
        : curator.context.hostTargets);

    if (checkOnly) {
      const driftedPaths: string[] = [];
      let checkedCount = 0;

      if (hostTargets.length > 0) {
        const hostDrift = await checkHostPreferenceDrift(curator, hostTargets);
        checkedCount += hostDrift.checked;
        driftedPaths.push(...hostDrift.driftedPaths);
      }

      if (repoDir && kitSource) {
        const mirrorDrift = checkRing3Workspace({
          sourceDir: path.resolve(cwd, kitSource),
          workspaceRoot: path.resolve(cwd, repoDir),
          ...(targetSubdir !== undefined ? { targetSubdir } : {}),
        });
        checkedCount += mirrorDrift.drifted_paths.length + mirrorDrift.missing_paths.length + 1;
        driftedPaths.push(...mirrorDrift.drifted_paths, ...mirrorDrift.missing_paths);
      }

      if (driftedPaths.length > 0) {
        return {
          ok: false,
          exitCode: CLI_EXIT_CODES.CONFLICT_OR_DRIFT,
          command: 'pcos sync --check',
          code: 'DRIFT_DETECTED',
          data: { checked: checkedCount, drifted: driftedPaths.length, drifted_paths: driftedPaths },
          error: {
            code: 'DRIFT_DETECTED',
            message: `Detected ${driftedPaths.length} drifted target(s)`,
            detail: { drifted_paths: driftedPaths },
          },
          humanLines: [`[DRIFT] ${driftedPaths.length} target(s) out of sync: ${driftedPaths.join(', ')}`],
        };
      }

      return {
        ok: true,
        exitCode: CLI_EXIT_CODES.OK,
        command: 'pcos sync --check',
        code: 'OK',
        data: { checked: checkedCount, drifted: 0 },
        humanLines: [`[OK] Sync check clean (${checkedCount} target(s) verified)`],
      };
    }

    const syncedHosts = await curator.syncHosts();
    let mirroredFiles = 0;
    if (repoDir && kitSource) {
      if (!fs.existsSync(path.resolve(cwd, kitSource))) {
        throw new PcosError('PCOS_ERR_NOT_FOUND', `Mirror source not found: ${kitSource}`);
      }
      const res = syncRing3Workspace({
        sourceDir: path.resolve(cwd, kitSource),
        workspaceRoot: path.resolve(cwd, repoDir),
        ...(targetSubdir !== undefined ? { targetSubdir } : {}),
      });
      mirroredFiles = res.fileCount;
    }

    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos sync',
      code: 'OK',
      data: { synced_hosts: syncedHosts, mirrored_files: mirroredFiles },
      humanLines: [`[OK] Synced ${syncedHosts} host target(s) and mirrored ${mirroredFiles} file(s)`],
    };
  } finally {
    curator.close();
  }
}
