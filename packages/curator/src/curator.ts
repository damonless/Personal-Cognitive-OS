import type { BranchMismatchInfo } from '@pcos/anchor-ast';
import type {
  CodeAnchor,
  CurateInput,
  CurateOutput,
  ProposeInput,
  ProposeOutput,
  QualifiedId,
} from '@pcos/contracts';
import {
  runAnchorAudit,
  runDecayAudit,
  runDedupScan,
  runHealthScore,
  verifyCodeAnchors,
} from './audits.js';
import { createCuratorContext } from './context.js';
import { dispatchCurate } from './curate-dispatch.js';
import { triageInboxBatch } from './inbox-triage.js';
import { probeIngest } from './librarian.js';
import { executeMove, executeRetire } from './lifecycle-moves.js';
import { detectPreferenceConflicts, resolvePreferenceConflict } from './pref-conflict.js';
import {
  listActivePreferenceDocs,
  syncPreferencesToHosts,
  undoPreferenceWithSync,
} from './preferences.js';
import { dispatchPropose } from './propose-dispatch.js';
import { runReflectBrief } from './reflect-brief.js';
import type {
  AnchorAuditFinding,
  CuratorContext,
  CuratorEngineOptions,
  DecayAuditFinding,
  DecayAuditOptions,
  DedupClusterFinding,
  DedupScanOptions,
  EvolutionOutcome,
  HealthScoreReport,
  InboxTriageBatchResult,
  InboxTriageDecisionInput,
  IngestProbeInput,
  IngestProbeResult,
  MoveDocumentInput,
  PreferenceConflictCandidate,
  ReflectBriefOptions,
  ResolvePrefConflictInput,
  ResolvePrefConflictResult,
  RetireDocumentInput,
} from './types.js';

/**
 * Layer 3 `@pcos/curator` anti-entropy evolution & Dual-Brain Librarian engine.
 */
export class CuratorEngine {
  readonly context: CuratorContext;

  private constructor(context: CuratorContext) {
    this.context = context;
  }

  static open(palaceRoot: string, options: CuratorEngineOptions = {}): CuratorEngine {
    return new CuratorEngine(createCuratorContext(palaceRoot, options));
  }

  close(): void {
    this.context.index.close();
    this.context.telemetry.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }

  probeIngest(input: IngestProbeInput): Promise<IngestProbeResult> {
    return probeIngest(this.context, input);
  }

  propose(input: ProposeInput): Promise<ProposeOutput> {
    return dispatchPropose(this.context, input);
  }

  curate(input: CurateInput): Promise<CurateOutput> {
    return dispatchCurate(this.context, input);
  }

  moveDocument(input: MoveDocumentInput): Promise<EvolutionOutcome> {
    return executeMove(this.context, input);
  }

  retireDocument(input: RetireDocumentInput): Promise<EvolutionOutcome> {
    return executeRetire(this.context, input);
  }

  triageInboxBatch(decisions: readonly InboxTriageDecisionInput[], dryRun = false): Promise<InboxTriageBatchResult> {
    return triageInboxBatch(this.context, decisions, dryRun);
  }

  detectPreferenceConflicts(
    incomingFm: Parameters<typeof detectPreferenceConflicts>[1],
    incomingBody: string,
    ignoreDocKey?: QualifiedId
  ): PreferenceConflictCandidate[] {
    return detectPreferenceConflicts(this.context, incomingFm, incomingBody, ignoreDocKey);
  }

  resolvePrefConflict(input: ResolvePrefConflictInput): Promise<ResolvePrefConflictResult> {
    return resolvePreferenceConflict(this.context, input);
  }

  undoPreference(undoId: string) {
    return undoPreferenceWithSync(this.context, undoId);
  }

  syncHosts(options?: { readonly activeMountIds?: readonly string[] }): Promise<number> {
    return syncPreferencesToHosts(this.context, options);
  }

  listActivePreferences() {
    return listActivePreferenceDocs(this.context);
  }

  runDecayAudit(options?: DecayAuditOptions): Promise<DecayAuditFinding[]> {
    return runDecayAudit(this.context, options);
  }

  runDedupScan(options?: DedupScanOptions): Promise<DedupClusterFinding[]> {
    return runDedupScan(this.context, options);
  }

  runAnchorAudit(): Promise<AnchorAuditFinding[]> {
    return runAnchorAudit(this.context);
  }

  verifyAnchors(
    docKey: string,
    anchors: readonly CodeAnchor[],
    options?: {
      readonly repoRoots?: Readonly<Record<string, string>>;
      readonly defaultRepoRoot?: string;
      readonly fallbackToDefaultRepo?: boolean;
    }
  ): Promise<{
    readonly overall_status: string;
    readonly has_drift: boolean;
    readonly stale_warnings: readonly string[];
    readonly branch_warnings: readonly string[];
    readonly branch_mismatches?: readonly BranchMismatchInfo[];
  }> {
    return verifyCodeAnchors(this.context, docKey, anchors, options);
  }

  runHealthScore(options?: DecayAuditOptions): Promise<HealthScoreReport> {
    return runHealthScore(this.context, options);
  }

  runReflectBrief(options?: ReflectBriefOptions): Promise<CurateOutput> {
    return runReflectBrief(this.context, options);
  }
}
