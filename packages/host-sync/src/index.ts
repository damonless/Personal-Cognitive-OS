export {
  HostAdapterRegistry,
  createDefaultHostRegistry,
  registerDefaultHostAdapters,
} from './adapter.js';
export type {
  DefaultHostRegistryOptions,
  DriftReport,
  HostAdapter,
  HostId,
  HostSyncUndoResult,
  HostTarget,
  MirrorPair,
  PreferenceCard,
  SyncResult,
} from './adapter.js';

export {
  MarkerFileHostAdapter,
  assertValidTargetFile,
  isRealDirectory,
  isRealFile,
} from './marker-host-adapter.js';
export type { BaseHostAdapterOptions, PlannedHostFileWrite } from './marker-host-adapter.js';

export { AntigravityAdapter } from './antigravity.js';
export type { AntigravityAdapterOptions } from './antigravity.js';

export { ClaudeCodeAdapter, CodexAdapter } from './claude-codex.js';
export type { ClaudeCodeAdapterOptions, CodexAdapterOptions } from './claude-codex.js';

export {
  CURSOR_DEFAULT_MDC_FILENAME,
  CURSOR_DEFAULT_MDC_HEADER,
  CursorAdapter,
} from './cursor.js';
export type { CursorAdapterOptions } from './cursor.js';

export { DEFAULT_WINDSURF_MAX_TOKENS, WindsurfAdapter } from './windsurf.js';
export type { WindsurfAdapterOptions } from './windsurf.js';

export {
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  estimatePreferenceTokens,
  findManagedMarkerBlock,
  removeManagedBlock,
  renderPreferenceBlock,
  renderPreferenceBlockWithBudget,
  truncateManagedBlockToChars,
  upsertManagedBlock,
} from './marker-block.js';
export type {
  MarkerBlockLocation,
  PreferenceBudgetOptions,
  RemoveManagedResult,
  RenderedBudgetBlock,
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
  L0OverviewOptions,
} from './hook/context-injector.js';

export {
  evaluatePreToolUseCommandGuard,
  extractShellCommandFromPayload,
} from './hook/command-guard.js';
export type { CommandGuardOptions, CommandGuardVerdict } from './hook/command-guard.js';

export {
  DEFAULT_FAILURE_COOLDOWN_MS,
  FAILURE_RECALL_TOKEN_BUDGET,
  MAX_FAILURE_FINGERPRINTS,
  MAX_FAILURE_RECALL_CARDS,
  SQLITE_BUSY_TIMEOUT_MS,
  buildSafeFts5OrQuery,
  computeFailureFingerprint,
  escapeFts5PhraseToken,
  extractFailureRecallTokens,
  extractFailureTextFromPayload,
  formatFailureRecallMessage,
  recallFailurePitfalls,
} from './hook/failure-recall.js';
export type {
  ExtractedRecallTokens,
  FailureRecallCard,
  FailureRecallOptions,
  FailureRecallResult,
} from './hook/failure-recall.js';

export { handleHookInvocation, resolveHookPalaceRoot, runHookCli } from './hook/runner.js';
export type { HookEventName, HookOutputPayload, HookRuntimeOptions } from './hook/runner.js';
