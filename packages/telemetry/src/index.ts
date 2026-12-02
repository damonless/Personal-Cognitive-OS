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
  rollbackFromSnapshot,
  type CaptureSnapshotInput,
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
