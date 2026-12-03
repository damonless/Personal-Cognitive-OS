import { IndexEngine } from '@pcos/index-engine';
import {
  TelemetryDb,
  listGateEvents,
  listRecallEvents,
  listWriteSnapshots,
} from '@pcos/telemetry';
import { resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';

/**
 * `pcos stats` — aggregate `palace.db` index statistics and `telemetry.db` audit counters.
 */
export async function runStatsCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const index = IndexEngine.open(palaceRoot, { enableWatcher: false });
  const telemetry = TelemetryDb.open(palaceRoot);
  try {
    await index.sync();
    const idxStats = index.stats();
    const recalls = listRecallEvents(telemetry, 500);
    const gates = listGateEvents(telemetry, { limit: 500 });
    const snapshots = listWriteSnapshots(telemetry, undefined, 500);
    const prefCount = (
      telemetry.sqlite.prepare('SELECT COUNT(*) AS c FROM pref_history WHERE reverted = 0').get() as { c: number }
    ).c;
    const gateBlocks = gates.filter((g) => g.verdict === 'block').length;

    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos stats',
      code: 'OK',
      data: {
        total_docs: idxStats.documents,
        mounts: idxStats.mounts,
        sections: idxStats.sections,
        total_edges: idxStats.edges,
        recall_events: recalls.length,
        gate_events: gates.length,
        gate_blocks: gateBlocks,
        write_snapshots: snapshots.length,
        pref_history_entries: prefCount,
      },
      humanLines: [
        `[OK] Palace Stats (docs=${idxStats.documents}, recalls=${recalls.length}, snapshots=${snapshots.length})`,
        ...formatAsciiTable(
          ['Category', 'Count'],
          [
            ['total_docs', String(idxStats.documents)],
            ['total_edges', String(idxStats.edges)],
            ['recall_events', String(recalls.length)],
            ['gate_blocks', String(gateBlocks)],
            ['write_snapshots', String(snapshots.length)],
            ['pref_history', String(prefCount)],
          ]
        ),
      ],
    };
  } finally {
    index.close();
    telemetry.close();
  }
}
