import path from 'node:path';
import { PcosError, type MountEntry, type PalaceManifest } from '@pcos/contracts';
import type { ResolvedMount } from './manifest-loader.js';

function normalizeForCompare(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  const root = path.parse(resolved).root;
  const trimmed = resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

function isSamePath(a: string, b: string): boolean {
  return normalizeForCompare(a) === normalizeForCompare(b);
}

function isStrictlyInside(parentAbs: string, childAbs: string): boolean {
  const parentNorm = normalizeForCompare(parentAbs);
  const childNorm = normalizeForCompare(childAbs);
  if (parentNorm === childNorm) return false;
  const prefix = parentNorm.endsWith(path.sep) ? parentNorm : `${parentNorm}${path.sep}`;
  return childNorm.startsWith(prefix);
}

/**
 * Validate and normalize a portable relative path (POSIX slashes, no leading/trailing `/`, no `..` or drive prefix).
 */
export function normalizePortableRelPath(raw: string): string {
  const trimmed = raw.trim();
  if (
    trimmed.startsWith('/') ||
    trimmed.startsWith('\\') ||
    /^[A-Za-z]:/.test(trimmed) ||
    path.isAbsolute(trimmed)
  ) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Portable relative path must not be absolute: "${raw}"`);
  }
  const posix = trimmed.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/^\/+|\/+$/g, '');
  if (posix === '') return '';
  const segs = posix.split('/');
  if (segs.some((seg) => seg === '..' || seg === '.')) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Portable relative path cannot contain "." or "..": "${raw}"`);
  }
  return segs.join('/');
}

/**
 * Reject reserved `ring0` mount ID and duplicate mount IDs in `palace.yaml`.
 */
export function assertUniqueMountIds(mounts: readonly MountEntry[]): void {
  const seen = new Set<string>();
  for (const mount of mounts) {
    if (mount.id === 'ring0') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Mount ID "ring0" is reserved for the owner core mount');
    }
    if (seen.has(mount.id)) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Duplicate mount ID "${mount.id}" in palace.yaml`);
    }
    seen.add(mount.id);
  }
}

/**
 * Reject duplicate `repo_ids` claims across enabled mounts within the same ring.
 */
export function assertUniqueRepoIdClaims(mounts: readonly MountEntry[]): void {
  const claimedByRing = new Map<string, Map<string, string>>();
  for (const mount of mounts) {
    if (!mount.enabled || !mount.repo_ids?.length) continue;
    let claims = claimedByRing.get(mount.ring);
    if (!claims) {
      claims = new Map<string, string>();
      claimedByRing.set(mount.ring, claims);
    }
    for (const repoId of mount.repo_ids) {
      const existing = claims.get(repoId);
      if (existing) {
        throw new PcosError(
          'PCOS_ERR_SCHEMA_INVALID',
          `Duplicate repo_id "${repoId}" claimed in ${mount.ring} by "${existing}" and "${mount.id}"`
        );
      }
      claims.set(repoId, mount.id);
    }
  }
}

/**
 * Resolve the Ring 0 owner root (`palaceRoot` in flat mode, or strict child in sibling-root mode).
 */
export function resolveOwnerRing0Root(
  palaceRoot: string,
  ownerRootRelPath?: string
): { rootPath: string; relPath: string } {
  const absPalace = path.resolve(palaceRoot);
  if (ownerRootRelPath === undefined || ownerRootRelPath.trim() === '') {
    return { rootPath: absPalace, relPath: '' };
  }
  const relPath = normalizePortableRelPath(ownerRootRelPath);
  if (!relPath) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid owner_root_rel_path "${ownerRootRelPath}"`);
  }
  const rootPath = path.resolve(absPalace, relPath);
  if (!isStrictlyInside(absPalace, rootPath)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `owner_root_rel_path "${ownerRootRelPath}" must stay strictly inside palaceRoot`
    );
  }
  return { rootPath, relPath };
}

/**
 * Resolve a mount's physical root from either in-repo `rel_path` or `.pcos/local.yaml` `local_binding_key`.
 */
export function resolveMountRootPath(
  palaceRoot: string,
  mount: MountEntry,
  bindings: Readonly<Record<string, string>>
): { rootPath: string; relPath?: string } {
  const hasRel = mount.rel_path !== undefined;
  const hasKey = mount.local_binding_key !== undefined;
  if (hasRel === hasKey) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Mount "${mount.id}" must specify exactly one of rel_path or local_binding_key`
    );
  }
  if (mount.rel_path !== undefined) {
    const relPath = normalizePortableRelPath(mount.rel_path);
    if (!relPath) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Mount "${mount.id}" rel_path cannot be empty`);
    }
    const absPalace = path.resolve(palaceRoot);
    const rootPath = path.resolve(absPalace, relPath);
    if (!isStrictlyInside(absPalace, rootPath)) {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        `Mount "${mount.id}" rel_path "${mount.rel_path}" escapes palaceRoot`
      );
    }
    return { rootPath, relPath };
  }
  const key = mount.local_binding_key!;
  const boundPath = bindings[key];
  if (!boundPath) {
    throw new PcosError(
      'PCOS_ERR_NOT_FOUND',
      `Enabled mount "${mount.id}" missing local binding "${key}"`
    );
  }
  return { rootPath: path.resolve(boundPath) };
}

/**
 * Enforce non-overlapping mount roots across Ring 0 and mounted packs.
 */
export function assertDisjointMountTopology(
  palaceRoot: string,
  ownerRelPath: string,
  mounts: readonly ResolvedMount[]
): void {
  const normOwnerRel = ownerRelPath ? normalizePortableRelPath(ownerRelPath) : '';
  const fallbackRing0 = normOwnerRel ? path.resolve(palaceRoot, normOwnerRel) : path.resolve(palaceRoot);
  const hasRing0 = mounts.some((m) => m.id === 'ring0');

  for (let i = 0; i < mounts.length; i += 1) {
    const a = mounts[i]!;
    for (let j = i + 1; j < mounts.length; j += 1) {
      const b = mounts[j]!;
      if (isSamePath(a.root_path, b.root_path)) {
        throw new PcosError(
          'PCOS_ERR_SCHEMA_INVALID',
          `Mounts "${a.id}" and "${b.id}" resolve to the same root path`
        );
      }
      const bothNonRing0 = a.id !== 'ring0' && b.id !== 'ring0';
      if (bothNonRing0 || normOwnerRel !== '') {
        if (isStrictlyInside(a.root_path, b.root_path) || isStrictlyInside(b.root_path, a.root_path)) {
          throw new PcosError(
            'PCOS_ERR_SCHEMA_INVALID',
            `Mounts "${a.id}" and "${b.id}" cannot overlap as parent/child`
          );
        }
      }
    }
    if (!hasRing0 && a.id !== 'ring0') {
      if (isSamePath(fallbackRing0, a.root_path)) {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Mount "${a.id}" equals ring0 root path`);
      }
      if (normOwnerRel !== '' && (isStrictlyInside(fallbackRing0, a.root_path) || isStrictlyInside(a.root_path, fallbackRing0))) {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Mount "${a.id}" overlaps sibling ring0 root path`);
      }
    }
  }
}

/**
 * Compute POSIX relative exclusions for any child mount sitting strictly inside a parent mount (flat mode).
 */
export function computeChildMountExclusions(mounts: readonly ResolvedMount[]): Map<string, string[]> {
  const result = new Map<string, string[]>();
  for (const parent of mounts) {
    const children: string[] = [];
    for (const child of mounts) {
      if (parent.id === child.id) continue;
      if (isStrictlyInside(parent.root_path, child.root_path)) {
        const rel = path
          .relative(path.resolve(parent.root_path), path.resolve(child.root_path))
          .replace(/\\/g, '/')
          .replace(/^\/+|\/+$/g, '');
        if (rel && !children.includes(rel)) children.push(rel);
      }
    }
    if (children.length > 0) {
      children.sort();
      result.set(parent.id, children);
    }
  }
  return result;
}

/**
 * Resolve all enabled mounts, enforce disjoint topology, and attach flat-mode child exclusions.
 */
export function buildResolvedMounts(
  palaceRoot: string,
  manifest: PalaceManifest,
  bindings: Readonly<Record<string, string>>,
  ownerRoot: { readonly rootPath: string; readonly relPath: string }
): ResolvedMount[] {
  assertUniqueMountIds(manifest.mounts);
  assertUniqueRepoIdClaims(manifest.mounts);
  const declaredAssetRoots = new Set((manifest.asset_roots ?? []).map((a) => a.id));
  const resolvedMounts: ResolvedMount[] = [
    {
      id: 'ring0',
      ring: 'ring-0',
      mode: 'gated-rw',
      visibility: 'personal',
      root_path: ownerRoot.rootPath,
      ...(ownerRoot.relPath ? { rel_path: ownerRoot.relPath } : {}),
      ...(manifest.ring_routes && manifest.ring_routes.length > 0 ? { ring_routes: manifest.ring_routes } : {}),
    },
  ];
  for (const mount of manifest.mounts) {
    if (!mount.enabled) continue;
    if (mount.asset_root_id && !declaredAssetRoots.has(mount.asset_root_id)) {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        `Mount "${mount.id}" references undeclared asset_root_id "${mount.asset_root_id}"`
      );
    }
    const { rootPath, relPath } = resolveMountRootPath(palaceRoot, mount, bindings);
    const adapter = mount.schema_adapter_ref ? manifest.schema_adapters?.[mount.schema_adapter_ref] : undefined;
    if (mount.schema_adapter_ref && !adapter) {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        `Mount "${mount.id}" references missing schema_adapter "${mount.schema_adapter_ref}"`
      );
    }
    const excludePaths = mount.exclude_paths?.map((p) => normalizePortableRelPath(p)).filter(Boolean);
    resolvedMounts.push({
      id: mount.id,
      ring: mount.ring,
      mode: mount.mode,
      visibility: mount.visibility,
      root_path: rootPath,
      ...(relPath ? { rel_path: relPath } : {}),
      ...(mount.asset_root_id ? { asset_root_id: mount.asset_root_id } : {}),
      ...(mount.repo_ids ? { repo_ids: mount.repo_ids } : {}),
      ...(mount.tools_dir ? { tools_dir: normalizePortableRelPath(mount.tools_dir) } : {}),
      ...(mount.projects_dir ? { projects_dir: normalizePortableRelPath(mount.projects_dir) } : {}),
      ...(mount.archive_dir ? { archive_dir: normalizePortableRelPath(mount.archive_dir) } : {}),
      ...(mount.inbox_dir ? { inbox_dir: normalizePortableRelPath(mount.inbox_dir) } : {}),
      ...(excludePaths && excludePaths.length > 0 ? { exclude_paths: excludePaths } : {}),
      ...(mount.ring_routes && mount.ring_routes.length > 0 ? { ring_routes: mount.ring_routes } : {}),
      ...(adapter ? { schema_adapter: adapter } : {}),
      ...(mount.write_whitelist ? { write_whitelist: mount.write_whitelist } : {}),
      ...(mount.write_schema_validator ? { write_schema_validator: mount.write_schema_validator } : {}),
    });
  }
  assertDisjointMountTopology(palaceRoot, ownerRoot.relPath, resolvedMounts);
  if (ownerRoot.relPath !== '') return resolvedMounts;
  const childExclusions = computeChildMountExclusions(resolvedMounts);
  return resolvedMounts.map((m) => {
    const ex = childExclusions.get(m.id);
    return ex && ex.length > 0 ? { ...m, child_exclusions: ex } : m;
  });
}
