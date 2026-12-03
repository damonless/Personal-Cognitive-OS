import {
  PcosError,
  type ConflictChoice,
  type CurateAction,
  type QualifiedId,
  type RetireMode,
  type Sha256,
} from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, mapErrorCodeToExitCode, type CliCommandOutcome } from '../output.js';

const VALID_ACTIONS = new Set<CurateAction>([
  'move',
  'retire',
  'inbox_triage',
  'decay_audit',
  'dedup_scan',
  'anchor_audit',
  'health_score',
  'resolve_pref_conflict',
  'undo_pref',
  'restore',
]);

/**
 * `pcos curate <action>` — execute Curator lifecycle & audit actions (dry-run by default unless `--apply`).
 */
export async function runCurateCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const rawAction = (getStringFlag(args.flags, 'action') ?? args.positionals[0] ?? '').replace(/-/g, '_');
  if (!VALID_ACTIONS.has(rawAction as CurateAction)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unknown curate action "${rawAction}"`);
  }
  const action = rawAction as CurateAction;
  const apply = getBoolFlag(args.flags, 'apply');
  const dryRun = getBoolFlag(args.flags, 'dry-run') ? true : !apply;

  const targetId = getStringFlag(args.flags, 'target-id', 'id') as QualifiedId | undefined;
  const expectedSha = getStringFlag(args.flags, 'expected-sha256', 'sha256') as Sha256 | undefined;
  const destinationZone = getStringFlag(args.flags, 'zone', 'destination-zone');
  const retireMode = getStringFlag(args.flags, 'mode', 'retire-mode') as RetireMode | undefined;
  const conflictChoice = getStringFlag(args.flags, 'choice', 'conflict-choice') as ConflictChoice | undefined;
  const undoId = getStringFlag(args.flags, 'undo-id');
  const trashId = getStringFlag(args.flags, 'trash-id');
  const ownerOverride = getBoolFlag(args.flags, 'owner-override');

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const out = await curator.curate({
      action,
      dry_run: dryRun,
      ...(targetId !== undefined ? { target_id: targetId } : {}),
      ...(expectedSha !== undefined ? { expected_sha256: expectedSha } : {}),
      ...(destinationZone !== undefined ? { destination_zone: destinationZone } : {}),
      ...(retireMode !== undefined ? { retire_mode: retireMode } : {}),
      ...(conflictChoice !== undefined ? { conflict_choice: conflictChoice } : {}),
      ...(undoId !== undefined ? { undo_id: undoId } : {}),
      ...(trashId !== undefined ? { trash_id: trashId } : {}),
      ...(ownerOverride ? { owner_override: true } : {}),
    });

    if (out.error) {
      return {
        ok: false,
        exitCode: mapErrorCodeToExitCode(out.error.code),
        command: `pcos curate ${action}`,
        code: out.error.code,
        data: out as unknown as Record<string, unknown>,
        error: out.error,
        humanLines: [`[BLOCK] ${out.error.code}: ${out.error.message}`],
      };
    }

    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: `pcos curate ${action}`,
      code: 'OK',
      data: out as unknown as Record<string, unknown>,
      humanLines: [`[OK] ${out.summary}`],
    };
  } finally {
    curator.close();
  }
}
