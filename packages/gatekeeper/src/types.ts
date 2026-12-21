import type {
  AssetPolicy,
  EditableMode,
  FactLedgerCheck,
  GateContext,
  GateMiddlewareResult,
  GateVerdict,
  PcosError,
  PcosErrorCode,
  PolicyLevel,
  Ring,
  Sha256,
  SourceChannel,
  ValidationResult,
} from '@pcos/contracts';
import type { MountRegistry, ResolvedMount } from '@pcos/palace-fs';
import type { SnapshotOpType, TelemetryDb } from '@pcos/telemetry';

export type GateAction = SnapshotOpType | 'validate';

export interface ExistingDocumentState {
  readonly sha256: Sha256;
  readonly ring?: Ring;
  readonly editable?: EditableMode;
  readonly policy_level?: PolicyLevel;
  readonly body?: string;
}

export type WriteSchemaValidator = (
  ctx: GateExecutionContext
) => ValidationResult<unknown> | boolean;

export interface GateExecutionContext extends GateContext {
  readonly action?: GateAction;
  readonly effective_ring?: Ring;
  readonly raw_frontmatter?: unknown;
  readonly source_channel?: SourceChannel;
  readonly human_confirmed?: boolean;
  readonly is_kit_target?: boolean;
  readonly abs_path?: string;
  readonly mount?: ResolvedMount;
  readonly existing_doc?: ExistingDocumentState;
  readonly superseded_doc?: ExistingDocumentState;
  readonly ring0_invariant_ids?: ReadonlySet<string>;
  readonly contrastive_evidence?: string;
  readonly workspace_root?: string;
  readonly regex_patterns?: readonly string[];
  readonly allow_network_tools?: boolean;
  readonly skip_snapshot?: boolean;
  readonly fact_ledger?: FactLedgerCheck;
  readonly batch_combined_body?: string;
  readonly existing_domain_card_count?: number;
  readonly peer_resolver?: (rawRef: string) => string | null;
}

export interface GateMiddlewareOutput extends GateMiddlewareResult {
  readonly snapshot_id?: string;
  readonly detail?: Record<string, unknown>;
}

export interface GateMiddlewarePlugin {
  readonly name: string;
  run(ctx: GateExecutionContext): Promise<GateMiddlewareOutput> | GateMiddlewareOutput;
}

export interface GatePipelineOptions {
  readonly telemetryDb?: TelemetryDb;
  readonly mountRegistry?: MountRegistry;
  readonly assetPolicy?: AssetPolicy;
  readonly writeValidators?: Readonly<Record<string, WriteSchemaValidator>>;
  readonly ring0InvariantIds?: ReadonlySet<string>;
  readonly allowNetworkTools?: boolean;
  readonly strictClausePreservation?: boolean;
  readonly requireSnapshotOnMutate?: boolean;
}

export interface GatePipelineResult {
  readonly verdict: GateVerdict;
  readonly steps: readonly GateMiddlewareResult[];
  readonly blocked_result?: GateMiddlewareResult;
  readonly reason_code?: PcosErrorCode;
  readonly error?: PcosError;
  readonly snapshot_id?: string;
}

export const DEFAULT_GATE_NAMES = [
  'schema-gate',
  'mount-authority-gate',
  'confidentiality-gate',
  'security-secrets-gate',
  'redos-gate',
  'abstraction-gate',
  'evidence-lock-gate',
  'fidelity-gate',
  'snapshot-guard',
] as const;

export type DefaultGateName = (typeof DEFAULT_GATE_NAMES)[number];
