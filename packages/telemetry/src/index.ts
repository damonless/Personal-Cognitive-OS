export { TelemetryDb, resolveTelemetryDbPath } from './db.js';
export {
  getDocRecallStats,
  listGateEvents,
  listRecallEvents,
  recordGateEvent,
  recordRecallEvent,
  type DocRecallStats,
  type GateEventRecord,
  type RecallEventRecord,
  type RecallHitInput,
  type RecordGateEventInput,
  type RecordRecallEventInput,
} from './events.js';
export {
  captureWriteSnapshot,
  getWriteSnapshot,
  listWriteSnapshots,
  purgeMountTelemetry,
  rollbackFromSnapshot,
  type CaptureSnapshotInput,
  type PurgeMountTelemetryResult,
  type SnapshotOpType,
  type WriteSnapshotRecord,
} from './snapshots.js';
export {
  getPreferenceChain,
  recordPreferenceChange,
  undoPreferenceChange,
  type PrefHistoryRecord,
  type RecordPrefChangeInput,
  type UndoPrefResult,
} from './pref-history.js';
export {
  aggregateRecallBlindspots,
  getBatchDocRecallStats,
  summarizeGateEvents,
  type BatchDocRecallStats,
  type GateEventSummary,
  type GateEventSummaryOptions,
  type GateFindingAggregate,
  type HighExposureDocStat,
  type HighExposureQueryStat,
  type RecallBlindspotOptions,
  type RecallBlindspotSummary,
  type ZeroHitQueryStat,
} from './recall-analytics.js';
