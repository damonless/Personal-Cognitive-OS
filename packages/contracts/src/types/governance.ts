import type { PcosErrorCode } from '../errors.js';
import type { CoreFrontmatter } from './frontmatter.js';
import type { HostId, PolicyLevel, QualifiedId, Ring, Sha256, Visibility } from './primitives.js';

export type CommitType =
  | 'feat'
  | 'fix'
  | 'refactor'
  | 'perf'
  | 'docs'
  | 'test'
  | 'chore'
  | 'build'
  | 'ci'
  | 'revert';

export type CanonicalScope =
  | 'contracts'
  | 'palace'
  | 'index'
  | 'ast'
  | 'gatekeeper'
  | 'telemetry'
  | 'exec'
  | 'curator'
  | 'host-sync'
  | 'mcp'
  | 'cli'
  | 'kits'
  | 'docs'
  | 'tooling'
  | 'multi';

export interface GitCommitPolicy {
  readonly schema_version: 1;
  readonly header: {
    readonly max_length: 72;
    readonly pattern: string;
    readonly language: 'en';
    readonly disallow_trailing_period: true;
  };
  readonly canonical_scopes: readonly CanonicalScope[];
  readonly tiers: {
    readonly tier1: {
      readonly types: readonly ('fix' | 'docs' | 'test' | 'chore' | 'build' | 'ci' | 'revert')[];
      readonly required_trailers: readonly ('Why' | 'Verify')[];
    };
    readonly tier2: {
      readonly types: readonly ('feat' | 'refactor' | 'perf')[];
      readonly min_decision_trailers: 1;
      readonly decision_trailer_keys: readonly ('Decision' | 'Rejected' | 'Invariant' | 'Supersedes')[];
      readonly kebab_key_pattern: string;
      readonly multi_scope_trailer: 'Scopes';
    };
  };
  readonly forbidden_trailers: readonly ('Model' | 'Assisted-by' | 'Co-authored-by' | 'Generated-by')[];
  readonly hooks: {
    readonly commit_msg_hook: '.githooks/commit-msg';
    readonly pre_push_hook: '.githooks/pre-push';
    readonly line_endings: 'lf';
    readonly disallow_no_verify: true;
  };
  readonly milestone_tags: {
    readonly cadence_min_commits: 25;
    readonly cadence_max_commits: 30;
    readonly max_annotation_lines: 20;
  };
  readonly git_context: {
    readonly max_brief_chars: 8000;
    readonly max_brief_latency_ms: 1000;
  };
}

export interface PreferenceCard {
  readonly doc_key: QualifiedId;
  readonly title: string;
  readonly summary: string;
  readonly body: string;
  readonly policy_level: PolicyLevel;
  readonly sha256: Sha256;
}

export interface HostTarget {
  readonly host_id: HostId;
  readonly target_path: string;
  readonly workspace_root?: string;
}

export interface SyncResult {
  readonly host_id: HostId;
  readonly target_path: string;
  readonly changed: boolean;
  readonly sha256: Sha256;
}

export interface MirrorPair {
  readonly source_path: string;
  readonly mirror_path: string;
}

export interface DriftReport {
  readonly clean: boolean;
  readonly drifted_paths: readonly string[];
  readonly missing_paths: readonly string[];
}

export interface HostAdapter {
  readonly hostId: HostId;
  detectPresence(workspaceRoot?: string): Promise<boolean>;
  syncPreferences(cards: readonly PreferenceCard[], target: HostTarget): Promise<SyncResult>;
  rollbackPreferences(undoId: string): Promise<void>;
  checkDrift(mirrorPairs: readonly MirrorPair[]): Promise<DriftReport>;
}

export type GateDecision = 'pass' | 'warn' | 'block';

export interface GateContext {
  readonly doc_key: QualifiedId;
  readonly mount_id: string;
  readonly ring: Ring;
  readonly rel_path: string;
  readonly target_zone: string;
  readonly visibility: Visibility;
  readonly frontmatter: CoreFrontmatter;
  readonly body: string;
  readonly expected_sha256?: Sha256;
  readonly owner_override?: boolean;
}

export interface GateMiddlewareResult {
  readonly gate_name: string;
  readonly decision: GateDecision;
  readonly reason_code?: PcosErrorCode;
  readonly message?: string;
}

export interface GateMiddleware {
  readonly name: string;
  run(ctx: GateContext): Promise<GateMiddlewareResult> | GateMiddlewareResult;
}
