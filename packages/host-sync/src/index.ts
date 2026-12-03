export { HostAdapterRegistry } from './adapter.js';
export type {
  DriftReport,
  HostAdapter,
  HostId,
  HostSyncUndoResult,
  HostTarget,
  MirrorPair,
  PreferenceCard,
  SyncResult,
} from './adapter.js';

export { AntigravityAdapter } from './antigravity.js';
export type { AntigravityAdapterOptions } from './antigravity.js';

export {
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  findManagedMarkerBlock,
  removeManagedBlock,
  renderPreferenceBlock,
  truncateManagedBlockToChars,
  upsertManagedBlock,
} from './marker-block.js';
export type {
  MarkerBlockLocation,
  RemoveManagedResult,
  TruncateManagedResult,
  UpsertManagedResult,
} from './marker-block.js';

export {
  MIRROR_MANIFEST_FILENAME,
  checkMirrorDrift,
  checkRing3Workspace,
  runMirrorFlags,
  syncMirrorPairs,
  syncRing3Workspace,
} from './mirror.js';
export type {
  DetailedDriftReport,
  MirrorManifest,
  MirrorManifestEntry,
  WorkspaceMirrorOptions,
} from './mirror.js';

export { clearLazyProbeCache, probePalaceLazy } from './hook/lazy-probe.js';
export type { IndexProbeState, LazyProbeOptions, LazyProbeResult } from './hook/lazy-probe.js';

export {
  HOOK_COOLDOWN_STEPS,
  MAX_HOOK_REMINDERS_PER_TURN,
  TAIL_READ_BYTES,
  captureTranscriptSignals,
  createDefaultHookConvState,
  normalizeTranscriptString,
  parseTranscriptObject,
  readTranscriptTailSteps,
  stripCodeSpans,
} from './hook/signal-capture.js';
export type {
  CapturedSignalReport,
  HookConversationState,
  HookSignalKind,
  TranscriptStep,
} from './hook/signal-capture.js';

export {
  L0_HOOK_TOKEN_BUDGET,
  L1_HOOK_TOKEN_BUDGET,
  TOTAL_HOOK_TOKEN_BUDGET,
  composeHookInjection,
  estimateHookTokens,
  loadL0PalaceOverview,
  truncateLinesToBudget,
} from './hook/context-injector.js';
export type {
  HookComposeInput,
  HookInjectionResult,
  L0ContextSlice,
} from './hook/context-injector.js';

export { handleHookInvocation, resolveHookPalaceRoot, runHookCli } from './hook/entry.js';
export type { HookEventName, HookOutputPayload, HookRuntimeOptions } from './hook/entry.js';
