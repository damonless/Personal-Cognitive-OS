import { PcosError } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

/**
 * `pcos undo-pref [undo_id]` — <=1s preference rollback + host sync restoration.
 */
export async function runUndoPrefCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const explicitId = getStringFlag(args.flags, 'undo-id', 'id') ?? args.positionals[0];

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    let undoId = explicitId;
    if (!undoId) {
      const latestActive = (curator.context.telemetry.sqlite
        .prepare(
          "SELECT undo_id FROM pref_history WHERE reverted = 0 AND pref_key LIKE 'ring0:%' ORDER BY rowid DESC LIMIT 1"
        )
        .get() ??
        curator.context.telemetry.sqlite
          .prepare('SELECT undo_id FROM pref_history WHERE reverted = 0 ORDER BY rowid DESC LIMIT 1')
          .get()) as { undo_id?: string } | undefined;
      if (!latestActive?.undo_id) {
        throw new PcosError('PCOS_ERR_NOT_FOUND', 'No active preference change available to undo');
      }
      undoId = latestActive.undo_id;
    }

    const res = await curator.undoPreference(undoId);
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos undo-pref',
      code: 'OK',
      data: {
        undo_id: res.undo_id,
        pref_key: res.pref_key,
        restored_sha256: res.restored_sha256,
        host_sync_count: res.host_sync_count,
      },
      humanLines: [
        `[OK] Reverted preference ${res.pref_key} (undo_id=${res.undo_id}, host_syncs=${res.host_sync_count})`,
      ],
    };
  } finally {
    curator.close();
  }
}
