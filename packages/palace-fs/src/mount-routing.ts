import type { Ring } from '@pcos/contracts';
import type { MountRegistry, ResolvedMount } from './manifest-loader.js';

export interface MountSubdirs {
  readonly toolsDir: string;
  readonly projectsDir: string;
  readonly archiveDir: string;
  readonly inboxDir: string;
}

const RING_RANK: Record<Ring, number> = {
  'ring-0': 0,
  'ring-1': 1,
  'ring-2': 2,
  'ring-3': 3,
};

/**
 * Return canonical subdirectory layout for Ring 0 (`00-Personal` / flat) or business packs.
 */
export function getMountSubdirs(mount: ResolvedMount): MountSubdirs {
  if (mount.id === 'ring0' || mount.ring === 'ring-0') {
    return {
      toolsDir: '90-Capabilities/tools',
      projectsDir: '70-Projects',
      archiveDir: '99-Archive',
      inboxDir: '05-Inbox',
    };
  }
  return {
    toolsDir: mount.tools_dir ?? 'tools',
    projectsDir: mount.projects_dir ?? 'projects',
    archiveDir: mount.archive_dir ?? 'archive',
    inboxDir: mount.inbox_dir ?? 'inbox',
  };
}

/**
 * Resolve the highest-precedence enabled mount claiming `repoId` (`ring-3 > ring-2 > ring-1`).
 */
export function resolveMountForRepoId(registry: MountRegistry, repoId: string): ResolvedMount | undefined {
  const candidates = registry.list().filter((m) => m.repo_ids?.includes(repoId));
  if (candidates.length === 0) return undefined;
  return [...candidates].sort((a, b) => RING_RANK[b.ring] - RING_RANK[a.ring])[0];
}

/**
 * Resolve target mount for `pcos_propose`: explicitMount -> repoId -> `'ring0'`.
 */
export function resolveMountForPropose(
  registry: MountRegistry,
  opts: { explicitMount?: string; repoId?: string }
): ResolvedMount {
  if (opts.explicitMount) {
    return registry.get(opts.explicitMount);
  }
  if (opts.repoId) {
    const byRepo = resolveMountForRepoId(registry, opts.repoId);
    if (byRepo) return byRepo;
  }
  return registry.get('ring0');
}

/**
 * Check whether `relPath` lies inside the mount's inbox directory (or Ring 0 `05-Inbox` compatibility path).
 */
export function isPathInMountInbox(mount: ResolvedMount, relPath: string): boolean {
  const posix = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const inboxDir = getMountSubdirs(mount).inboxDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const inPrimary = posix === inboxDir || posix.startsWith(`${inboxDir}/`);
  const inCompat = posix === '05-Inbox' || posix.startsWith('05-Inbox/');
  return inPrimary || inCompat;
}

/**
 * Extract the first valid `code_anchors[].repo_id` from document frontmatter.
 */
export function extractFirstCodeAnchorRepoId(frontmatter?: Readonly<Record<string, unknown>>): string | undefined {
  const anchors = frontmatter?.['code_anchors'];
  if (!Array.isArray(anchors)) return undefined;
  for (const item of anchors) {
    if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
      const repoId = (item as Record<string, unknown>)['repo_id'];
      if (typeof repoId === 'string' && repoId.trim().length > 0) {
        return repoId.trim();
      }
    }
  }
  return undefined;
}
