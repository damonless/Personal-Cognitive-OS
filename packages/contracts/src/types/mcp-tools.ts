import type { ErrorEnvelope } from '../errors.js';
import type { AssetScheme, DocStatus, QualifiedId, Ring, Sha256 } from './primitives.js';

export const MCP_TOOL_NAMES = [
  'pcos_search',
  'pcos_inspect',
  'pcos_run',
  'pcos_propose',
  'pcos_curate',
] as const;

export type McpToolName = (typeof MCP_TOOL_NAMES)[number];

export interface ResolvedAsset {
  readonly uri: string;
  readonly scheme: AssetScheme;
  readonly status: 'resolved' | 'offline_uri' | 'blocked';
  readonly resolved_path?: string;
}

export type AnchorFreshnessStatus = 'fresh' | 'moved' | 'stale' | 'missing_file' | 'missing_symbol';

export interface AnchorFreshness {
  readonly file: string;
  readonly symbol: string;
  readonly status: AnchorFreshnessStatus;
  readonly line_start?: number;
  readonly line_end?: number;
}

export interface GateVerdict {
  readonly passed: boolean;
  readonly blocked_by: readonly string[];
  readonly warnings: readonly string[];
}

export interface CatalogCard4Line {
  readonly target_rel_path: string;
  readonly type_and_tags: string;
  readonly summary: string;
  readonly links_and_dedup: string;
}

export interface RecommendedTool {
  readonly tool_id: string;
  readonly mount_id?: string;
  readonly summary: string;
  readonly score: number;
}

export interface PeerGraph {
  readonly outbound: readonly QualifiedId[];
  readonly inbound: readonly QualifiedId[];
  readonly cases: readonly QualifiedId[];
  readonly tools: readonly string[];
}

export interface FactLedgerItem {
  readonly token: string;
  readonly comparator?: '<=' | '>=' | '<' | '>' | '==' | '!=';
  readonly value: string;
  readonly unit?: string;
  readonly required?: boolean;
}

export interface FactLedgerCheck {
  readonly asset_id?: string;
  readonly items: readonly FactLedgerItem[];
}

export interface ProposeOperation {
  readonly op: ProposeOp;
  readonly target_mount?: string;
  readonly target_rel_path?: string;
  readonly target_zone?: string;
  readonly target_id?: QualifiedId;
  readonly supersedes_id?: QualifiedId;
  readonly expected_sha256?: Sha256;
  readonly frontmatter?: Record<string, unknown>;
  readonly body?: string;
  readonly project_slug?: string;
  readonly repo_id?: string;
}

export interface SearchInput {
  readonly level: 'L0' | 'L1';
  readonly query?: string;
  readonly rings?: readonly Ring[];
  readonly types?: readonly string[];
  readonly mounts?: readonly string[];
  readonly statuses?: readonly DocStatus[];
  readonly repo_id?: string;
  readonly ext_filter?: Readonly<Record<string, string>>;
  readonly include_federated?: boolean;
  readonly limit?: number;
}

export interface SearchOutput {
  readonly level: 'L0' | 'L1';
  readonly token_estimate: number;
  readonly lazy_sync_ms: number;
  readonly results: readonly Record<string, unknown>[];
  readonly recommended_tools?: readonly RecommendedTool[];
  readonly federated_results?: readonly Record<string, unknown>[];
  readonly error?: ErrorEnvelope;
}

export interface LineRange {
  readonly start: number;
  readonly end: number;
}

export interface InspectInput {
  readonly id: QualifiedId;
  readonly tier?: 'L2';
  readonly section?: string;
  readonly line_range?: LineRange;
  readonly verify_anchors?: boolean;
}

export interface InspectOutput {
  readonly doc_key: QualifiedId;
  readonly rel_path: string;
  readonly sha256: Sha256;
  readonly token_estimate: number;
  readonly content: string;
  readonly sections?: readonly string[];
  readonly resolved_assets?: readonly ResolvedAsset[];
  readonly anchor_freshness?: readonly AnchorFreshness[];
  readonly peers?: PeerGraph;
  readonly error?: ErrorEnvelope;
}

export interface RunInput {
  readonly tool_id: string;
  readonly args: Record<string, unknown>;
  readonly timeout_ms?: number;
}

export interface RunOutput {
  readonly tool_id: string;
  readonly exit_code: number;
  readonly self_test_verified: boolean;
  readonly duration_ms: number;
  readonly stdout: string;
  readonly stderr?: string;
  readonly truncated: boolean;
  readonly error?: ErrorEnvelope;
}

export type ProposeOp = 'create' | 'update' | 'supersede';

export type SourceChannel =
  | 'human_fed'
  | 'ai_distilled'
  | 'verified_code_memory'
  | 'explicit_preference';

export interface ProposeInput {
  readonly op?: ProposeOp;
  readonly source_channel: SourceChannel;
  readonly target_mount?: string;
  readonly target_rel_path?: string;
  readonly target_zone?: string;
  readonly repo_id?: string;
  readonly target_id?: QualifiedId;
  readonly supersedes_id?: QualifiedId;
  readonly expected_sha256?: Sha256;
  readonly frontmatter?: Record<string, unknown>;
  readonly body?: string;
  readonly auto_confirm?: boolean;
  readonly owner_override?: boolean;
  readonly project_slug?: string;
  readonly operations?: readonly ProposeOperation[];
  readonly fact_ledger?: FactLedgerCheck;
}

export type ProposeStatus =
  | 'applied'
  | 'pending_confirmation'
  | 'quarantined_inbox'
  | 'conflict_prompt'
  | 'rejected';

export interface ProposeOutput {
  readonly status: ProposeStatus;
  readonly doc_key?: QualifiedId;
  readonly new_sha256?: Sha256;
  readonly snapshot_id?: string;
  readonly undo_id?: string;
  readonly catalog_card?: CatalogCard4Line;
  readonly affected_keys?: readonly QualifiedId[];
  readonly batch_preview?: readonly CatalogCard4Line[];
  readonly gate_verdict: GateVerdict;
  readonly error?: ErrorEnvelope;
}

export type CurateAction =
  | 'move'
  | 'retire'
  | 'inbox_triage'
  | 'decay_audit'
  | 'dedup_scan'
  | 'anchor_audit'
  | 'health_score'
  | 'resolve_pref_conflict'
  | 'undo_pref'
  | 'restore'
  | 'reflect_brief';

export type RetireMode = 'archive' | 'trash';
export type ConflictChoice = 'overwrite' | 'keep_old' | 'coexist_scoped';
export type DecayMode = 'activity' | 'recall_only';

export interface CurateInput {
  readonly action: CurateAction;
  readonly target_id?: QualifiedId;
  readonly expected_sha256?: Sha256;
  readonly destination_zone?: string;
  readonly destination_mount?: string;
  readonly target_mount?: string;
  readonly decay_mode?: DecayMode;
  readonly grace_days?: number;
  readonly retire_mode?: RetireMode;
  readonly conflict_choice?: ConflictChoice;
  readonly undo_id?: string;
  readonly trash_id?: string;
  readonly dry_run?: boolean;
  readonly owner_override?: boolean;
}

export interface CurateOutput {
  readonly action: string;
  readonly dry_run: boolean;
  readonly summary: string;
  readonly affected_keys?: readonly QualifiedId[];
  readonly snapshot_id?: string;
  readonly findings?: readonly Record<string, unknown>[];
  readonly error?: ErrorEnvelope;
}

export interface McpToolContractMap {
  readonly pcos_search: { readonly input: SearchInput; readonly output: SearchOutput };
  readonly pcos_inspect: { readonly input: InspectInput; readonly output: InspectOutput };
  readonly pcos_run: { readonly input: RunInput; readonly output: RunOutput };
  readonly pcos_propose: { readonly input: ProposeInput; readonly output: ProposeOutput };
  readonly pcos_curate: { readonly input: CurateInput; readonly output: CurateOutput };
}
