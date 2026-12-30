import fs from 'node:fs';
import path from 'node:path';
import {
  PcosError,
  assertValid,
  validateLocalBinding,
  validatePalaceManifest,
  validateSchemaAdapter,
  type LocalBinding,
  type InstallProfile,
  type MountMode,
  type PalaceManifest,
  type PolicyLevel,
  type QualifiedId,
  type Ring,
  type SchemaAdapterConfig,
  type Visibility,
} from '@pcos/contracts';
import {
  buildResolvedMounts,
  resolveOwnerRing0Root,
} from './mount-topology.js';
import { parsePcosYaml } from './yaml.js';

export interface ResolvedMount {
  readonly id: string;
  readonly ring: Ring;
  readonly mode: MountMode;
  readonly visibility: Visibility;
  readonly root_path: string;
  readonly rel_path?: string;
  readonly asset_root_id?: string;
  readonly repo_ids?: readonly string[];
  readonly tools_dir?: string;
  readonly projects_dir?: string;
  readonly archive_dir?: string;
  readonly inbox_dir?: string;
  readonly exclude_paths?: readonly string[];
  readonly ring_routes?: readonly string[];
  readonly child_exclusions?: readonly string[];
  readonly schema_adapter?: SchemaAdapterConfig;
  readonly write_whitelist?: readonly string[];
  readonly write_schema_validator?: string;
}

export interface LoadedPalaceConfig {
  readonly palaceRoot: string;
  readonly manifest: PalaceManifest;
  readonly localBinding: LocalBinding | null;
  readonly registry: MountRegistry;
}

const WIN_ABS_PATH_RE = /^[A-Za-z]:[\\/]/;
const UNC_PATH_RE = /^\\\\/;
const TILDE_PATH_RE = /^~[\\/]/;
const POSIX_HOME_RE = new RegExp(`^/(?:Us${'ers'}|home|root|mnt|var|etc|opt|tmp|Volumes)(?:/|$)`);
const SECRET_VALUE_RE = [
  new RegExp(`gho${'_'}[A-Za-z0-9]{20,}`),
  new RegExp(`github${'_pat_'}[A-Za-z0-9_]{20,}`),
  new RegExp(`\\bsk${'-'}[A-Za-z0-9]{24,}\\b`),
  new RegExp(`\\bAKIA${''}[0-9A-Z]{16}\\b`),
  new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----`),
];

function checkPortableValue(val: unknown, keyPath: string): void {
  if (typeof val === 'string') {
    if (
      WIN_ABS_PATH_RE.test(val) ||
      UNC_PATH_RE.test(val) ||
      TILDE_PATH_RE.test(val) ||
      POSIX_HOME_RE.test(val)
    ) {
      throw new PcosError(
        'PCOS_ERR_PORTABILITY_VIOLATION',
        `Non-portable absolute path at "${keyPath}" in palace.yaml`
      );
    }
    for (const re of SECRET_VALUE_RE) {
      if (re.test(val)) {
        throw new PcosError(
          'PCOS_ERR_PORTABILITY_VIOLATION',
          `Potential secret detected at "${keyPath}" in palace.yaml`
        );
      }
    }
    return;
  }
  if (Array.isArray(val)) {
    val.forEach((item, idx) => checkPortableValue(item, `${keyPath}[${idx}]`));
    return;
  }
  if (typeof val === 'object' && val !== null) {
    for (const [k, v] of Object.entries(val)) {
      checkPortableValue(v, keyPath ? `${keyPath}.${k}` : k);
    }
  }
}

/**
 * Verify `palace.yaml` contains zero machine-local paths or embedded secrets.
 */
export function assertPortableManifest(rawYaml: string, parsed: Record<string, unknown>): void {
  for (const line of rawYaml.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    for (const re of SECRET_VALUE_RE) {
      if (re.test(trimmed)) {
        throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', 'Potential secret detected in palace.yaml');
      }
    }
  }
  checkPortableValue(parsed, '');
}

function globToRegExp(glob: string): RegExp {
  const normalized = glob.replace(/\\/g, '/').replace(/^\/+/, '');
  let regex = '^';
  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i] ?? '';
    if (ch === '*' && normalized[i + 1] === '*') {
      const hasSlash = normalized[i + 2] === '/';
      regex += hasSlash ? '(?:.+/)?' : '.*';
      i += hasSlash ? 2 : 1;
    } else if (ch === '*') {
      regex += '[^/]*';
    } else if (ch === '?') {
      regex += '[^/]';
    } else {
      regex += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    }
  }
  regex += '$';
  return new RegExp(regex);
}

export class MountRegistry {
  private readonly mounts = new Map<string, ResolvedMount>();
  private readonly ownerRootPath: string;

  constructor(mounts: readonly ResolvedMount[], ownerRootPath?: string) {
    for (const m of mounts) {
      this.mounts.set(m.id, m);
    }
    this.ownerRootPath = ownerRootPath ?? mounts.find((m) => m.id === 'ring0')?.root_path ?? '';
  }

  get(mountId: string): ResolvedMount {
    const found = this.mounts.get(mountId);
    if (!found) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Mount "${mountId}" is not registered or enabled`);
    }
    return found;
  }

  list(): readonly ResolvedMount[] {
    return [...this.mounts.values()];
  }

  getActiveMountIds(): readonly string[] {
    return [...this.mounts.keys()];
  }

  getOwnerRootPath(): string {
    return this.ownerRootPath;
  }

  /**
   * Normalize bare IDs to `<defaultMountId>:<id>` while preserving explicit `<mount>:<id>`.
   */
  qualifyDocId(
    idOrKey: string,
    defaultMountId = 'ring0'
  ): { mount_id: string; doc_id: string; doc_key: QualifiedId } {
    const colonIdx = idOrKey.indexOf(':');
    if (colonIdx === -1) {
      return { mount_id: defaultMountId, doc_id: idOrKey, doc_key: `${defaultMountId}:${idOrKey}` };
    }
    const mountId = idOrKey.slice(0, colonIdx);
    const docId = idOrKey.slice(colonIdx + 1);
    if (!mountId || !docId) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid qualified document ID: "${idOrKey}"`);
    }
    return { mount_id: mountId, doc_id: docId, doc_key: `${mountId}:${docId}` };
  }

  /**
   * Enforce Ring 2 `ro` / `gated-rw` write guardrails before any disk mutation.
   */
  assertMountWritable(
    mount: ResolvedMount,
    relPath: string,
    options?: { isUpdate?: boolean; expectedSha256?: string; schemaValidated?: boolean }
  ): void {
    if (mount.mode === 'ro') {
      throw new PcosError('PCOS_ERR_MOUNT_READONLY', `Mount "${mount.id}" is strictly read-only`);
    }
    if (mount.ring !== 'ring-0' && mount.mode === 'gated-rw') {
      const posixRel = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
      const whitelist = mount.write_whitelist ?? [];
      if (whitelist.length === 0 || !whitelist.some((pat) => globToRegExp(pat).test(posixRel))) {
        throw new PcosError(
          'PCOS_ERR_GATED_RW_DENIED',
          `Path "${posixRel}" is outside write_whitelist of mount "${mount.id}"`
        );
      }
      if (!mount.write_schema_validator || options?.schemaValidated === false) {
        throw new PcosError(
          'PCOS_ERR_GATED_RW_DENIED',
          `Mount "${mount.id}" requires write_schema_validator pass`
        );
      }
      if (options?.isUpdate && !options.expectedSha256) {
        throw new PcosError(
          'PCOS_ERR_GATED_RW_DENIED',
          `Mount "${mount.id}" requires expected_sha256 for updates`
        );
      }
    }
  }
}

const RING_RANK: Record<Ring, number> = {
  'ring-0': 0,
  'ring-1': 1,
  'ring-2': 2,
  'ring-3': 3,
};

export interface PolicyCard {
  readonly doc_id: string;
  readonly ring: Ring;
  readonly policy_level: PolicyLevel;
  readonly mount_id?: string;
}

/**
 * Resolve effective policy cards by `doc_id` across rings:
 * - Filters to `activeMountIds` when provided (keeping unscoped cards without `mount_id`).
 * - Ring 0 `hard-invariant` cannot be overridden by Ring 1-3 (`PCOS_ERR_INVARIANT_OVERRIDE`).
 * - `default-preference` merges with `ring-3 > ring-2 > ring-1 > ring-0`.
 */
export function resolveEffectivePolicies<T extends PolicyCard>(
  cards: readonly T[],
  activeMountIds?: ReadonlySet<string> | readonly string[]
): T[] {
  const activeSet =
    activeMountIds === undefined
      ? undefined
      : activeMountIds instanceof Set
        ? activeMountIds
        : new Set(activeMountIds);
  const scopedCards = activeSet ? cards.filter((c) => c.mount_id === undefined || activeSet.has(c.mount_id)) : cards;
  const byId = new Map<string, T[]>();
  for (const card of scopedCards) {
    const group = byId.get(card.doc_id);
    if (group) group.push(card);
    else byId.set(card.doc_id, [card]);
  }
  const resolved: T[] = [];
  for (const [docId, group] of byId.entries()) {
    const ring0Invariant = group.find((c) => c.ring === 'ring-0' && c.policy_level === 'hard-invariant');
    if (ring0Invariant) {
      const lowerOverride = group.find((c) => c.ring !== 'ring-0');
      if (lowerOverride) {
        throw new PcosError(
          'PCOS_ERR_INVARIANT_OVERRIDE',
          `Ring "${lowerOverride.ring}" cannot override Ring 0 hard-invariant "${docId}"`
        );
      }
      resolved.push(ring0Invariant);
      continue;
    }
    const sorted = [...group].sort((a, b) => RING_RANK[b.ring] - RING_RANK[a.ring]);
    const winner = sorted[0];
    if (winner) resolved.push(winner);
  }
  return resolved;
}

function mergeLocalBindings(base: LocalBinding | null, override: LocalBinding | null): LocalBinding | null {
  if (!base) return override;
  if (!override) return base;
  const mergedHostTargets =
    base.host_targets || override.host_targets
      ? { ...(base.host_targets ?? {}), ...(override.host_targets ?? {}) }
      : undefined;
  const hostTargets = mergedHostTargets && Object.keys(mergedHostTargets).length > 0 ? mergedHostTargets : undefined;
  const mergedRepoRoots =
    base.repo_roots || override.repo_roots
      ? { ...(base.repo_roots ?? {}), ...(override.repo_roots ?? {}) }
      : undefined;
  const repoRoots = mergedRepoRoots && Object.keys(mergedRepoRoots).length > 0 ? mergedRepoRoots : undefined;
  const watchers = override.enabled_optional_watchers ?? base.enabled_optional_watchers;
  const installProfile = override.install_profile ?? base.install_profile;
  return {
    schema_version: 1,
    machine_id: override.machine_id,
    bindings: { ...base.bindings, ...override.bindings },
    ...(installProfile ? { install_profile: installProfile } : {}),
    ...(hostTargets ? { host_targets: hostTargets } : {}),
    ...(repoRoots ? { repo_roots: repoRoots } : {}),
    ...(watchers ? { enabled_optional_watchers: watchers } : {}),
  };
}

/**
 * Resolve effective installation profile from `.pcos/local.yaml`, defaulting to `'core'`.
 */
export function resolveInstallProfile(localBinding?: LocalBinding | null): InstallProfile {
  return localBinding?.install_profile ?? 'core';
}

/**
 * Load dual-track palace configuration (`palace.yaml` + `.pcos/local.yaml` + `PCOS_LOCAL_OVERRIDE_JSON`).
 */
export function loadPalaceConfig(
  palaceRoot: string,
  options?: { localOverrideJson?: string }
): LoadedPalaceConfig {
  const absRoot = path.resolve(palaceRoot);
  const manifestPath = path.join(absRoot, 'palace.yaml');
  if (!fs.existsSync(manifestPath)) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Missing palace.yaml at "${absRoot}"`);
  }
  const rawManifest = fs.readFileSync(manifestPath, 'utf8');
  const parsedManifest = parsePcosYaml(rawManifest);
  assertPortableManifest(rawManifest, parsedManifest);
  const manifest = assertValid(validatePalaceManifest(parsedManifest), 'Invalid palace.yaml');

  for (const [adapterId, adapterRaw] of Object.entries(manifest.schema_adapters ?? {})) {
    assertValid(validateSchemaAdapter(adapterRaw), `Invalid schema_adapter "${adapterId}"`);
  }

  const localYamlPath = path.join(absRoot, '.pcos', 'local.yaml');
  const diskLocal = fs.existsSync(localYamlPath)
    ? assertValid(validateLocalBinding(parsePcosYaml(fs.readFileSync(localYamlPath, 'utf8'))), 'Invalid .pcos/local.yaml')
    : null;

  const envOverrideRaw = options?.localOverrideJson ?? process.env['PCOS_LOCAL_OVERRIDE_JSON'];
  const envLocal = envOverrideRaw
    ? assertValid(validateLocalBinding(JSON.parse(envOverrideRaw) as unknown), 'Invalid PCOS_LOCAL_OVERRIDE_JSON')
    : null;

  const localBinding = mergeLocalBindings(diskLocal, envLocal);
  const bindings = localBinding?.bindings ?? {};

  for (const assetRoot of manifest.asset_roots ?? []) {
    if (assetRoot.required && !bindings[assetRoot.id]) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Required asset_root "${assetRoot.id}" is unbound`);
    }
  }

  const ownerRoot = resolveOwnerRing0Root(absRoot, manifest.owner_root_rel_path);
  const finalMounts = buildResolvedMounts(absRoot, manifest, bindings, ownerRoot);

  return {
    palaceRoot: absRoot,
    manifest,
    localBinding,
    registry: new MountRegistry(finalMounts, ownerRoot.rootPath),
  };
}
