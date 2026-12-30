export const RINGS = ['ring-0', 'ring-1', 'ring-2', 'ring-3'] as const;
export type Ring = (typeof RINGS)[number];

export const DISCLOSURE_TIERS = ['L0', 'L1', 'L2'] as const;
export type DisclosureTier = (typeof DISCLOSURE_TIERS)[number];

export const DOC_STATUSES = ['inbox', 'draft', 'active', 'superseded', 'archived'] as const;
export type DocStatus = (typeof DOC_STATUSES)[number];

export const DOC_TYPES = [
  'atlas',
  'inbox',
  'preference',
  'principle',
  'exploration',
  'prd',
  'delta-spec',
  'architecture',
  'adr',
  'research',
  'learning',
  'project-state',
  'memory',
  'domain',
  'reference',
  'moc',
  'rule',
  'skill',
  'tool',
  'template',
  'plan',
  'note',
] as const;
export type DocType = (typeof DOC_TYPES)[number];

export const VISIBILITIES = ['personal', 'employer', 'public'] as const;
export type Visibility = (typeof VISIBILITIES)[number];

export const EDITABLE_MODES = ['human-owned', 'agent-managed', 'generated'] as const;
export type EditableMode = (typeof EDITABLE_MODES)[number];

export const POLICY_LEVELS = ['hard-invariant', 'default-preference'] as const;
export type PolicyLevel = (typeof POLICY_LEVELS)[number];

export const ASSET_SCHEMES = ['local', 'feishu', 'gdrive'] as const;
export type AssetScheme = (typeof ASSET_SCHEMES)[number];

export const MOUNT_MODES = ['ro', 'gated-rw'] as const;
export type MountMode = (typeof MOUNT_MODES)[number];

export const HOST_IDS = ['antigravity', 'claude-code', 'codex', 'cursor', 'windsurf'] as const;
export type HostId = (typeof HOST_IDS)[number];

export const INSTALL_PROFILES = ['core', 'obsidian', 'full'] as const;
export type InstallProfile = (typeof INSTALL_PROFILES)[number];

export type Scalar = string | number | boolean | null;
export type FlatYamlValue = Scalar | readonly Scalar[];

export type QualifiedId = string;
export type QualifiedRef = string;
export type AssetUri = string;
export type Sha256 = string;
export type IsoDateString = string;

const RING_SET: ReadonlySet<string> = new Set(RINGS);
const DOC_STATUS_SET: ReadonlySet<string> = new Set(DOC_STATUSES);
const DOC_TYPE_SET: ReadonlySet<string> = new Set(DOC_TYPES);
const VISIBILITY_SET: ReadonlySet<string> = new Set(VISIBILITIES);
const INSTALL_PROFILE_SET: ReadonlySet<string> = new Set(INSTALL_PROFILES);

export function isRing(value: unknown): value is Ring {
  return typeof value === 'string' && RING_SET.has(value);
}

export function isDocStatus(value: unknown): value is DocStatus {
  return typeof value === 'string' && DOC_STATUS_SET.has(value);
}

export function isDocType(value: unknown): value is DocType {
  return typeof value === 'string' && DOC_TYPE_SET.has(value);
}

export function isVisibility(value: unknown): value is Visibility {
  return typeof value === 'string' && VISIBILITY_SET.has(value);
}

export function isInstallProfile(value: unknown): value is InstallProfile {
  return typeof value === 'string' && INSTALL_PROFILE_SET.has(value);
}
