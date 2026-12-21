import type { DocType, Ring, Visibility } from '@pcos/contracts';

export interface RingDeriveInput {
  readonly mountId: string;
  readonly mountRing: Ring;
  readonly mountVisibility: Visibility;
  readonly relPath: string;
  readonly docType: DocType;
  readonly isKit?: boolean;
  readonly ringRoutes?: readonly string[];
  readonly projectsDir?: string;
}

const VALID_RINGS: ReadonlySet<string> = new Set(['ring-0', 'ring-1', 'ring-2', 'ring-3']);

function parseRingRoutes(raw: readonly string[] | undefined): Array<{ prefix: string; ring: Ring }> {
  if (!raw || raw.length === 0) return [];
  const parsed: Array<{ prefix: string; ring: Ring }> = [];
  for (const item of raw) {
    const eq = item.indexOf('=');
    if (eq <= 0) continue;
    const prefix = item.slice(0, eq).replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    const ring = item.slice(eq + 1).trim();
    if (prefix && VALID_RINGS.has(ring)) {
      parsed.push({ prefix, ring: ring as Ring });
    }
  }
  parsed.sort((a, b) => b.prefix.length - a.prefix.length);
  return parsed;
}

function matchesDirPrefix(posixLower: string, prefixLower: string): boolean {
  const clean = prefixLower.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
  if (!clean) return false;
  return posixLower === clean || posixLower.startsWith(`${clean}/`);
}

function clampPackRing(candidate: Ring, mountId: string, mountVisibility: Visibility): Ring {
  if (mountId === 'ring0' || mountVisibility === 'personal') return candidate;
  return candidate === 'ring-0' || candidate === 'ring-1' ? 'ring-2' : candidate;
}

/**
 * Deterministically derive a document's cognitive effective_ring while keeping
 * mount_id ownership and atomic pack unmount boundaries untouched (ADR-0002).
 */
export function deriveEffectiveRing(input: RingDeriveInput): Ring {
  const posix = input.relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const lower = posix.toLowerCase();
  const isOwnerMount = input.mountId === 'ring0';
  const isKitMount =
    Boolean(input.isKit) ||
    input.mountId.startsWith('kit-') ||
    input.mountRing === 'ring-1' ||
    matchesDirPrefix(lower, '10-kits');

  for (const route of parseRingRoutes(input.ringRoutes)) {
    if (matchesDirPrefix(lower, route.prefix)) {
      return isOwnerMount || isKitMount ? route.ring : clampPackRing(route.ring, input.mountId, input.mountVisibility);
    }
  }

  if (isKitMount) return 'ring-1';

  if (isOwnerMount) {
    if (matchesDirPrefix(lower, '10-self')) return 'ring-0';
    if (matchesDirPrefix(lower, '90-capabilities')) return 'ring-1';
    if (
      (matchesDirPrefix(lower, '30-product') || matchesDirPrefix(lower, '40-architecture')) &&
      (input.docType === 'principle' || input.docType === 'rule')
    ) {
      return 'ring-1';
    }
    if (matchesDirPrefix(lower, input.projectsDir || '70-projects')) return 'ring-3';
    return 'ring-2';
  }

  const projectsPrefix = input.projectsDir || 'projects';
  if (matchesDirPrefix(lower, projectsPrefix)) return 'ring-3';
  return 'ring-2';
}
