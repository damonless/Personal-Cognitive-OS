import {
  PcosError,
  type ConflictChoice,
  type CurateAction,
  type CurateInput,
  type DecayMode,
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
  'reflect_brief',
]);

const VALID_DECAY_MODES = new Set<DecayMode>(['activity', 'recall_only']);

function readRawStringFlag(flags: ParsedCliArgs['flags'], flagName: string): string | undefined {
  const raw = flags[flagName];
  if (raw === undefined) return undefined;
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid --${flagName}: expected a single non-empty value`);
  }
  return raw.trim();
}

function parseDecayMode(flags: ParsedCliArgs['flags']): DecayMode | undefined {
  const val = readRawStringFlag(flags, 'decay-mode');
  if (val === undefined) return undefined;
  if (!VALID_DECAY_MODES.has(val as DecayMode)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Invalid --decay-mode "${val}": expected "activity" or "recall_only"`
    );
  }
  return val as DecayMode;
}

function parseGraceDays(flags: ParsedCliArgs['flags']): number | undefined {
  const val = readRawStringFlag(flags, 'grace-days');
  if (val === undefined) return undefined;
  if (!/^\d+$/.test(val)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid --grace-days "${val}": expected integer in 0..365`);
  }
  const days = Number(val);
  if (!Number.isSafeInteger(days) || days < 0 || days > 365) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid --grace-days "${val}": expected integer in 0..365`);
  }
  return days;
}

function buildCurateInput(args: ParsedCliArgs): CurateInput {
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
  const destinationMount = readRawStringFlag(args.flags, 'destination-mount');
  const targetMount = readRawStringFlag(args.flags, 'target-mount');
  const decayMode = parseDecayMode(args.flags);
  const graceDays = parseGraceDays(args.flags);
  const retireMode = getStringFlag(args.flags, 'mode', 'retire-mode') as RetireMode | undefined;
  const conflictChoice = getStringFlag(args.flags, 'choice', 'conflict-choice') as ConflictChoice | undefined;
  const undoId = getStringFlag(args.flags, 'undo-id');
  const trashId = getStringFlag(args.flags, 'trash-id');
  const ownerOverride = getBoolFlag(args.flags, 'owner-override');

  return {
    action,
    dry_run: dryRun,
    ...(targetId !== undefined ? { target_id: targetId } : {}),
    ...(expectedSha !== undefined ? { expected_sha256: expectedSha } : {}),
    ...(destinationZone !== undefined ? { destination_zone: destinationZone } : {}),
    ...(destinationMount !== undefined ? { destination_mount: destinationMount } : {}),
    ...(targetMount !== undefined ? { target_mount: targetMount } : {}),
    ...(decayMode !== undefined ? { decay_mode: decayMode } : {}),
    ...(graceDays !== undefined ? { grace_days: graceDays } : {}),
    ...(retireMode !== undefined ? { retire_mode: retireMode } : {}),
    ...(conflictChoice !== undefined ? { conflict_choice: conflictChoice } : {}),
    ...(undoId !== undefined ? { undo_id: undoId } : {}),
    ...(trashId !== undefined ? { trash_id: trashId } : {}),
    ...(ownerOverride ? { owner_override: true } : {}),
  };
}

/**
 * `pcos curate <action>` — execute Curator lifecycle & audit actions (dry-run by default unless `--apply`).
 *
 * Actions: move | retire | inbox_triage | decay_audit | dedup_scan | anchor_audit |
 *          health_score | resolve_pref_conflict | undo_pref | restore | reflect_brief
 * Flags:   --target-id <id> --expected-sha256 <hex> --zone <zone> --destination-mount <id>
 *          --target-mount <id> --decay-mode <activity|recall_only> --grace-days <0..365>
 *          --retire-mode <archive|trash> --conflict-choice <choice> --undo-id <id>
 *          --trash-id <id> --owner-override --dry-run --apply
 */
export async function runCurateCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const input = buildCurateInput(args);

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const out = await curator.curate(input);

    if (out.error) {
      return {
        ok: false,
        exitCode: mapErrorCodeToExitCode(out.error.code),
        command: `pcos curate ${input.action}`,
        code: out.error.code,
        data: out as unknown as Record<string, unknown>,
        error: out.error,
        humanLines: [`[BLOCK] ${out.error.code}: ${out.error.message}`],
      };
    }

    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: `pcos curate ${input.action}`,
      code: 'OK',
      data: out as unknown as Record<string, unknown>,
      humanLines: [`[OK] ${out.summary}`],
    };
  } finally {
    curator.close();
  }
}
