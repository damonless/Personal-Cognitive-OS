import type { BranchMismatchInfo } from '@pcos/anchor-ast';
import type {
  CatalogCard4Line, CodeAnchor, ConflictChoice, CoreFrontmatter, CurateOutput, DecayMode,
  DocStatus, DocType, EditableMode, HostId, HostTarget, HydratedDocument, MountMode,
  PolicyLevel, ProposeOutput, QualifiedId, RetireMode, Ring, Sha256, SourceChannel, Visibility,
} from '@pcos/contracts';
import type { GatePipeline, WriteSchemaValidator } from '@pcos/gatekeeper';
import type { HostAdapterRegistry } from '@pcos/host-sync';
import type { IndexEngine } from '@pcos/index-engine';
import type { ResolvedMount } from '@pcos/palace-fs';
import type {
  GateFindingAggregate, HighExposureDocStat, HighExposureQueryStat, TelemetryDb, ZeroHitQueryStat,
} from '@pcos/telemetry';

export interface CuratorEngineOptions {
  readonly localOverrideJson?: string;
  readonly enableWatcher?: boolean;
  readonly customPalaceDbPath?: string;
  readonly customTelemetryDbPath?: string;
  readonly hostTargets?: readonly HostTarget[];
  readonly hostRegistry?: HostAdapterRegistry;
  readonly gatePipeline?: GatePipeline;
  readonly writeValidators?: Readonly<Record<string, WriteSchemaValidator>>;
  readonly repoRoots?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  readonly defaultRepoRoot?: string;
  readonly allowNetworkTools?: boolean;
  readonly strictClausePreservation?: boolean;
  readonly nowProvider?: () => Date;
}

export interface ResolvedDocumentTarget {
  readonly doc: HydratedDocument;
  readonly absPath: string;
  readonly mount: ResolvedMount;
}

export interface CuratorContext {
  readonly palaceRoot: string;
  readonly index: IndexEngine;
  readonly telemetry: TelemetryDb;
  readonly gatePipeline: GatePipeline;
  readonly hostRegistry: HostAdapterRegistry;
  readonly hostTargets: readonly HostTarget[];
  readonly repoRoots?: ReadonlyMap<string, string> | Readonly<Record<string, string>>;
  readonly defaultRepoRoot?: string;
  readonly now: () => Date;
  readonly onHostSynced?: (hostId: HostId, targetPath: string) => void;
}

export type IngestEntryKind = 'chat_feed' | 'inbox_incoming' | 'cli_ingest' | 'ai_distilled';

export interface IngestProbeInput {
  readonly title?: string;
  readonly summary?: string;
  readonly body: string;
  readonly type?: DocType;
  readonly tags?: readonly string[];
  readonly target_zone?: string;
  readonly target_rel_path?: string;
  readonly target_mount?: string;
  readonly links?: readonly string[];
  readonly entry_kind?: IngestEntryKind;
}

export interface DedupMatch {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly title: string;
  readonly status: DocStatus;
  readonly match_kind: 'exact_sha256' | 'title_match' | 'semantic_overlap';
  readonly score: number;
  readonly sha256: Sha256;
}

export interface IngestProbeResult {
  readonly content_sha256: Sha256;
  readonly recommended_op: 'create' | 'update' | 'supersede';
  readonly duplicate_found: boolean;
  readonly exact_match?: DedupMatch;
  readonly similar_matches: readonly DedupMatch[];
  readonly catalog_card: CatalogCard4Line;
  readonly rendered_4line: string;
}

export interface AuthorityRouteInput {
  readonly source_channel: SourceChannel;
  readonly target_mount?: string;
  readonly mount?: ResolvedMount;
  readonly requested_rel_path?: string;
  readonly requested_zone?: string;
  readonly doc_id: string;
  readonly frontmatter: Record<string, unknown>;
  readonly auto_confirm?: boolean;
  readonly project_slug?: string;
}

export interface AuthorityRouteResult {
  readonly source_channel: SourceChannel;
  readonly target_mount: string;
  readonly target_rel_path: string;
  readonly target_zone: string;
  readonly effective_status: DocStatus;
  readonly requires_confirmation: boolean;
  readonly quarantined_inbox: boolean;
  readonly bypass_violation_reason?: string;
}

export interface PreferenceConflictCandidate {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly title: string;
  readonly summary: string;
  readonly policy_level: PolicyLevel;
  readonly sha256: Sha256;
  readonly reason: string;
}

export interface ResolvePrefConflictInput {
  readonly conflict_choice: ConflictChoice;
  readonly existing_doc_key: QualifiedId;
  readonly expected_sha256?: Sha256;
  readonly incoming_frontmatter: Record<string, unknown>;
  readonly incoming_body: string;
  readonly scope_condition?: string;
  readonly owner_override?: boolean;
}

export interface ResolvePrefConflictResult {
  readonly choice: ConflictChoice;
  readonly active_doc_keys: readonly QualifiedId[];
  readonly superseded_doc_key?: QualifiedId;
  readonly undo_id?: string;
  readonly snapshot_id?: string;
  readonly host_sync_count: number;
}

export interface InboxTriageItem {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly title: string;
  readonly type: DocType;
  readonly updated: string;
  readonly sha256: Sha256;
  readonly gate_passed: boolean;
  readonly gate_blocked_by: readonly string[];
  readonly gate_warnings: readonly string[];
  readonly duplicate_candidates: readonly DedupMatch[];
}

export type InboxTriageDecision = 'approve' | 'edit' | 'merge' | 'reject';

export interface InboxTriageDecisionInput {
  readonly target_id: QualifiedId;
  readonly expected_sha256: Sha256;
  readonly decision: InboxTriageDecision;
  readonly destination_zone?: string;
  readonly merge_into_id?: QualifiedId;
  readonly edited_frontmatter?: Record<string, unknown>;
  readonly edited_body?: string;
  readonly human_confirmed?: boolean;
  readonly owner_override?: boolean;
}

export interface InboxTriageBatchResult {
  readonly dry_run: boolean;
  readonly candidates: readonly InboxTriageItem[];
  readonly applied_keys: readonly QualifiedId[];
  readonly incoming_files: readonly string[];
  readonly snapshot_ids: readonly string[];
}

export interface DecayAuditOptions {
  readonly decay_days?: number;
  readonly include_drafts?: boolean;
  readonly include_ro?: boolean;
  readonly decay_mode?: DecayMode;
  readonly grace_days?: number;
  readonly target_mount?: string;
}

export interface DedupScanOptions {
  readonly include_ro?: boolean;
}

export interface ReadonlyMountHealthStats {
  readonly total_docs: number;
  readonly broken_links: number;
  readonly duplicate_pairs: number;
  readonly decay_candidates: number;
}

export interface MountHealthStats extends ReadonlyMountHealthStats {
  readonly ring: Ring;
  readonly mode: MountMode;
}

export interface CrossRingDependencyFinding {
  readonly src_doc_key: string;
  readonly src_ring: Ring;
  readonly target_ref: string;
  readonly target_mount_id: string;
  readonly target_ring: Ring;
}

export interface DecayAuditFinding {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly title: string;
  readonly status: DocStatus;
  readonly policy_level: PolicyLevel;
  readonly updated_at: string;
  readonly last_recalled_at: string | null;
  readonly hit_count: number;
  readonly days_idle: number;
  readonly recommended_actions: readonly ('keep' | 'retire' | 'demote')[];
}

export interface DedupClusterFinding {
  readonly primary_key: QualifiedId;
  readonly duplicate_key: QualifiedId;
  readonly match_kind: 'exact_sha256' | 'title_match' | 'semantic_overlap';
  readonly similarity: number;
  readonly primary_rel_path: string;
  readonly duplicate_rel_path: string;
}

export interface AnchorAuditFinding {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly overall_status: string;
  readonly has_drift?: boolean;
  readonly stale_warnings: readonly string[];
  readonly branch_warnings?: readonly string[];
  readonly branch_mismatches?: readonly BranchMismatchInfo[];
  readonly anchor_count: number;
}

export interface BrokenLinkDetail {
  readonly src_doc_key: string;
  readonly target_ref: string;
  readonly src_rel_path?: string;
  readonly source?: 'edge' | 'asset_ref';
}

export interface HealthScoreReport {
  readonly score: number;
  readonly total_docs: number;
  readonly active_docs: number;
  readonly inbox_backlog: number;
  readonly broken_links: number;
  readonly stale_anchors: number;
  readonly decay_candidates: number;
  readonly duplicate_pairs: number;
  readonly avg_summary_length: number;
  readonly summary_over_120_count: number;
  readonly broken_link_details: readonly BrokenLinkDetail[];
  readonly readonly_mount_stats?: Readonly<Record<string, ReadonlyMountHealthStats>>;
  readonly mount_stats?: Readonly<Record<string, MountHealthStats>>;
  readonly cross_ring_dependencies?: readonly CrossRingDependencyFinding[];
}

export interface EvolutionOutcome {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly new_sha256: Sha256;
  readonly snapshot_id: string;
  readonly affected_keys: readonly QualifiedId[];
  readonly warnings: readonly string[];
}

export interface MoveDocumentInput {
  readonly target_id: QualifiedId;
  readonly expected_sha256: Sha256;
  readonly destination_zone: string;
  readonly destination_mount?: string;
  readonly new_status?: DocStatus;
  readonly dry_run?: boolean;
  readonly owner_override?: boolean;
  readonly human_confirmed?: boolean;
}

export interface RetireDocumentInput {
  readonly target_id: QualifiedId;
  readonly expected_sha256: Sha256;
  readonly retire_mode: RetireMode;
  readonly dry_run?: boolean;
  readonly owner_override?: boolean;
  readonly human_confirmed?: boolean;
}

export interface PreferenceWriteOutcome {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly new_sha256: Sha256;
  readonly snapshot_id: string;
  readonly undo_id: string;
  readonly host_sync_count: number;
  readonly warnings: readonly string[];
}

export interface NormalizedDraftCard {
  readonly frontmatter: CoreFrontmatter;
  readonly rawFrontmatter: Record<string, unknown>;
  readonly body: string;
  readonly codeAnchors: readonly CodeAnchor[];
  readonly visibility: Visibility;
  readonly editable: EditableMode;
  readonly ring: Ring;
}

export type CuratorProposeResult = ProposeOutput;
export type CuratorCurateResult = CurateOutput;

export interface ReflectBriefOptions {
  readonly target_mount?: string;
  readonly grace_days?: number;
  readonly decay_days?: number;
  readonly owner_override?: boolean;
}

export interface UnwovenRing3Cluster {
  readonly cluster_key: string; readonly theme: string; readonly doc_count: number;
  readonly doc_keys: readonly QualifiedId[]; readonly suggested_ring2_keys: readonly QualifiedId[];
}

export interface ReflectBriefReport {
  readonly scoped_mount_ids: readonly string[];
  readonly sub_mount_view: boolean;
  readonly truncated: boolean;
  readonly token_estimate: number;
  readonly unwoven_ring3_clusters: {
    readonly total_unwoven_ring3_docs: number; readonly total_clusters: number; readonly clusters: readonly UnwovenRing3Cluster[];
  };
  readonly ring2_grounding_coverage: {
    readonly total_ring2_docs: number; readonly with_cases: number; readonly with_asset_refs: number;
    readonly with_code_anchors: number; readonly ungrounded: number; readonly grounded_ratio: number;
    readonly ungrounded_doc_keys: readonly QualifiedId[];
  };
  readonly drift_and_supersede_candidates: {
    readonly total_drifted_anchors: number;
    readonly drifted_anchors: readonly { readonly doc_key: QualifiedId; readonly overall_status: string }[];
    readonly total_supersede_pairs: number;
    readonly supersede_pairs: readonly {
      readonly primary_key: QualifiedId; readonly duplicate_key: QualifiedId;
      readonly match_kind: 'exact_sha256' | 'title_match' | 'semantic_overlap'; readonly similarity: number;
    }[];
  };
  readonly telemetry_blindspots: {
    readonly zero_hit_event_count: number; readonly zero_hit_query_count: number;
    readonly zero_hit_queries_redacted: boolean; readonly zero_hit_queries: readonly ZeroHitQueryStat[];
    readonly high_exposure_zero_inspect_docs: readonly HighExposureDocStat[];
    readonly high_exposure_zero_inspect_queries: readonly HighExposureQueryStat[];
    readonly gate_summary: { readonly warn_count: number; readonly block_count: number; readonly top_findings: readonly GateFindingAggregate[] };
    readonly dormant_recall_only_count: number; readonly dormant_doc_keys: readonly QualifiedId[];
  };
}
