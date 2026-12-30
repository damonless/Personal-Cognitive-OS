import type { DocStatus, EditableMode, HostId, InstallProfile, MountMode, Ring, Visibility } from './primitives.js';

export interface AssetPolicy {
  readonly employer_allowed_schemes: readonly ('local' | 'feishu')[];
  readonly personal_allowed_schemes: readonly ('local' | 'feishu' | 'gdrive')[];
  readonly public_allowed_schemes?: readonly ('local' | 'feishu' | 'gdrive')[];
  readonly max_git_file_bytes: number;
  readonly federated_search_backends?: readonly 'gdrive-fulltext'[];
}

export interface AssetRoot {
  readonly id: string;
  readonly description?: string;
  readonly required: boolean;
}

export interface KitEntry {
  readonly id: string;
  readonly enabled: boolean;
}

export interface MountEntry {
  readonly id: string;
  readonly ring: Exclude<Ring, 'ring-0'>;
  readonly mode: MountMode;
  readonly enabled: boolean;
  readonly rel_path?: string;
  readonly local_binding_key?: string;
  readonly visibility: Visibility;
  readonly asset_root_id?: string;
  readonly repo_ids?: readonly string[];
  readonly tools_dir?: string;
  readonly projects_dir?: string;
  readonly archive_dir?: string;
  readonly inbox_dir?: string;
  readonly exclude_paths?: readonly string[];
  readonly ring_routes?: readonly string[];
  readonly schema_adapter_ref?: string;
  readonly write_whitelist?: readonly string[];
  readonly write_schema_validator?: string;
}

export interface IndexingPolicy {
  readonly auto_hydrate_human_notes: boolean;
  readonly strict_validate_agent_writes: boolean;
  readonly trash_retention_days: number;
  readonly decay_audit_days?: number;
  readonly lazy_sync_budget_ms?: number;
}

export interface SchemaAdapterConfig {
  readonly id_field: string;
  readonly type_field: string;
  readonly type_default?: string;
  readonly preserve_raw_type_in_ext?: boolean;
  readonly title_field?: string;
  readonly title_fallback?: 'h1_or_filename' | 'filename' | 'id';
  readonly status_field?: string;
  readonly status_default?: DocStatus;
  readonly updated_fields?: readonly string[];
  readonly updated_fallback?: 'file_mtime' | 'now_iso';
  readonly summary_field?: string;
  readonly summary_fallback?: 'first_paragraph_120' | 'title';
  readonly tags_field?: string;
  readonly supersedes_field?: string;
  readonly editable_field?: string;
  readonly editable_default?: EditableMode;
  readonly asset_ref_fields?: readonly string[];
  readonly value_maps?: readonly string[];
  readonly ext_namespace: string;
  readonly ext_fields?: readonly string[];
}

export interface PalaceManifest {
  readonly schema_version: 1;
  readonly palace_id: string;
  readonly owner_ring: 'ring-0';
  readonly owner_root_rel_path?: string;
  readonly ring_routes?: readonly string[];
  readonly asset_policy: AssetPolicy;
  readonly asset_roots?: readonly AssetRoot[];
  readonly kits?: readonly KitEntry[];
  readonly mounts: readonly MountEntry[];
  readonly schema_adapters?: Readonly<Record<string, SchemaAdapterConfig>>;
  readonly indexing: IndexingPolicy;
}

export interface LocalBinding {
  readonly schema_version: 1;
  readonly machine_id: string;
  readonly install_profile?: InstallProfile;
  readonly bindings: Readonly<Record<string, string>>;
  readonly host_targets?: Partial<Record<HostId, string>>;
  readonly repo_roots?: Readonly<Record<string, string>>;
  readonly enabled_optional_watchers?: readonly string[];
}

export interface KitDocAsset {
  readonly id: string;
  readonly path: string;
  readonly summary?: string;
}

export interface KitToolEntry {
  readonly id: string;
  readonly entrypoint: string;
  readonly runtime: 'node' | 'python';
  readonly self_test_arg: '--self-test';
  readonly timeout_ms: number;
  readonly description?: string;
}

export interface KitExtractorEntry {
  readonly id: string;
  readonly entrypoint: string;
  readonly runtime: 'node' | 'python';
  readonly self_test_arg: '--self-test';
  readonly extensions: readonly string[];
  readonly timeout_ms?: number;
}

export interface KitValidatorEntry {
  readonly id: string;
  readonly entrypoint: string;
}

export interface KitManifest {
  readonly schema_version: 1;
  readonly id: string;
  readonly version: string;
  readonly ring: 'ring-1';
  readonly title: string;
  readonly description: string;
  readonly min_pcos_version?: string;
  readonly applies_to_tags?: readonly string[];
  readonly rules?: readonly KitDocAsset[];
  readonly workflows?: readonly KitDocAsset[];
  readonly templates?: readonly KitDocAsset[];
  readonly tools?: readonly KitToolEntry[];
  readonly extractors?: readonly KitExtractorEntry[];
  readonly write_validators?: readonly KitValidatorEntry[];
}
