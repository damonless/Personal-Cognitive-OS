import fs from 'node:fs';
import path from 'node:path';
import type {
  CoreFrontmatter,
  HydratedDocument,
  PolicyLevel,
  PreferenceCard,
  Ring,
  Sha256,
} from '@pcos/contracts';
import { assertGatePassed } from '@pcos/gatekeeper';
import {
  deriveEffectiveRing,
  resolveContainedPath,
  resolveEffectivePolicies,
  resolveMountForRepoId,
  type PolicyCard,
} from '@pcos/palace-fs';
import { recordPreferenceChange, undoPreferenceChange } from '@pcos/telemetry';
import { buildGateContext, toExistingState } from './context.js';
import { rollbackSnapshotsSafe } from './evolution.js';
import type { CuratorContext, PreferenceWriteOutcome } from './types.js';

function getDocEffectiveRing(ctx: CuratorContext, doc: HydratedDocument): Ring {
  const mount = ctx.index.palace.config.registry.get(doc.mount_id);
  return deriveEffectiveRing({
    mountId: mount.id,
    mountRing: mount.ring,
    mountVisibility: mount.visibility,
    relPath: doc.rel_path,
    docType: doc.frontmatter.type,
    ...(mount.ring_routes ? { ringRoutes: mount.ring_routes } : {}),
    ...(mount.projects_dir ? { projectsDir: mount.projects_dir } : {}),
  });
}

export function listActivePreferenceDocs(ctx: CuratorContext): HydratedDocument[] {
  const ring0 = ctx.index.palace.config.registry.get('ring0');
  const selfDir = path.join(ring0.root_path, '10-Self');
  if (!fs.existsSync(selfDir)) return [];
  const docs: HydratedDocument[] = [];
  for (const entry of fs.readdirSync(selfDir, { withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
    try {
      const doc = ctx.index.palace.readDocument('ring0', `10-Self/${entry.name}`);
      if (
        doc.frontmatter.status === 'active' &&
        (doc.frontmatter.type === 'preference' || doc.frontmatter.type === 'principle') &&
        getDocEffectiveRing(ctx, doc) === 'ring-0'
      ) {
        docs.push(doc);
      }
    } catch {
      // skip invalid card
    }
  }
  docs.sort((a, b) => {
    const rankA = a.frontmatter.policy_level === 'hard-invariant' ? 0 : 1;
    const rankB = b.frontmatter.policy_level === 'hard-invariant' ? 0 : 1;
    if (rankA !== rankB) return rankA - rankB;
    return a.doc_key.localeCompare(b.doc_key);
  });
  return docs;
}

export function listEffectivePreferenceDocs(
  ctx: CuratorContext,
  activeMountIds?: readonly string[]
): HydratedDocument[] {
  const scopedMounts = activeMountIds ?? ctx.index.palace.config.registry.getActiveMountIds();
  const byKey = new Map<string, HydratedDocument>();
  for (const doc of listActivePreferenceDocs(ctx)) {
    byKey.set(doc.doc_key, doc);
  }
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT mount_id, rel_path, effective_ring FROM documents WHERE status = 'active' AND type IN ('preference', 'principle')"
    )
    .all() as { mount_id: string; rel_path: string; effective_ring: string }[];
  for (const row of rows) {
    if (row.mount_id === 'ring0' && row.effective_ring !== 'ring-0') continue;
    try {
      const doc = ctx.index.palace.readDocument(row.mount_id, row.rel_path);
      if (doc.frontmatter.status !== 'active') continue;
      if (doc.mount_id === 'ring0' && getDocEffectiveRing(ctx, doc) !== 'ring-0') continue;
      byKey.set(doc.doc_key, doc);
    } catch {
      // skip unreadable card
    }
  }
  const cards: Array<PolicyCard & { readonly doc: HydratedDocument }> = [];
  for (const doc of byKey.values()) {
    try {
      cards.push({
        doc_id: doc.frontmatter.id,
        ring: getDocEffectiveRing(ctx, doc),
        policy_level: (doc.frontmatter.policy_level ?? 'default-preference') as PolicyLevel,
        mount_id: doc.mount_id,
        doc,
      });
    } catch {
      // skip card from unknown mount
    }
  }
  const resolved = resolveEffectivePolicies(cards, scopedMounts).map((c) => c.doc);
  resolved.sort((a, b) => {
    const rankA = a.frontmatter.policy_level === 'hard-invariant' ? 0 : 1;
    const rankB = b.frontmatter.policy_level === 'hard-invariant' ? 0 : 1;
    return rankA !== rankB ? rankA - rankB : a.doc_key.localeCompare(b.doc_key);
  });
  return resolved;
}

export function toPreferenceCards(docs: readonly HydratedDocument[]): PreferenceCard[] {
  return docs.map((d) => ({
    doc_key: d.doc_key,
    title: d.frontmatter.title,
    summary: d.frontmatter.summary,
    body: d.body,
    policy_level: (d.frontmatter.policy_level ?? 'default-preference') as PolicyLevel,
    sha256: d.sha256,
  }));
}

function isPathInsideWorkspace(targetPath: string, workspaceRoot: string): boolean {
  const absTarget = path.resolve(targetPath);
  const absRoot = path.resolve(workspaceRoot);
  const cmpTarget = process.platform === 'win32' ? absTarget.toLowerCase() : absTarget;
  const cmpRoot = process.platform === 'win32' ? absRoot.toLowerCase() : absRoot;
  const rel = path.relative(cmpRoot, cmpTarget);
  return !rel.startsWith('..') && !path.isAbsolute(rel);
}

function resolveTargetMountIds(
  ctx: CuratorContext,
  targetPath: string,
  explicitMountIds?: readonly string[]
): readonly string[] {
  if (explicitMountIds !== undefined) return explicitMountIds;
  const registry = ctx.index.palace.config.registry;
  const entries =
    ctx.repoRoots instanceof Map
      ? [...ctx.repoRoots.entries()]
      : ctx.repoRoots
        ? Object.entries(ctx.repoRoots)
        : [];
  for (const [repoId, repoRoot] of entries) {
    if (!isPathInsideWorkspace(targetPath, repoRoot)) continue;
    const bound = resolveMountForRepoId(registry, repoId);
    if (bound && bound.id !== 'ring0') return ['ring0', bound.id];
  }
  if (ctx.defaultRepoRoot && isPathInsideWorkspace(targetPath, ctx.defaultRepoRoot)) {
    const defaultSlug = path.basename(path.resolve(ctx.defaultRepoRoot));
    const bound = resolveMountForRepoId(registry, defaultSlug);
    if (bound && bound.id !== 'ring0') return ['ring0', bound.id];
  }
  return ['ring0'];
}

export async function syncPreferencesToHosts(
  ctx: CuratorContext,
  options?: { readonly activeMountIds?: readonly string[] }
): Promise<number> {
  if (ctx.hostTargets.length === 0) return 0;
  const cardsCache = new Map<string, PreferenceCard[]>();
  const getCards = (mountIds: readonly string[]): PreferenceCard[] => {
    const cacheKey = mountIds.join('\0');
    let cached = cardsCache.get(cacheKey);
    if (!cached) {
      cached = toPreferenceCards(listEffectivePreferenceDocs(ctx, mountIds));
      cardsCache.set(cacheKey, cached);
    }
    return cached;
  };
  const buckets = new Map<string, typeof ctx.hostTargets[number][]>();
  for (const target of ctx.hostTargets) {
    if (!ctx.hostRegistry.has(target.host_id)) continue;
    const resolved = path.resolve(target.target_path);
    const key = process.platform === 'win32' ? resolved.toLowerCase() : resolved;
    const list = buckets.get(key);
    if (list) list.push(target);
    else buckets.set(key, [target]);
  }
  const counts = await Promise.all(
    [...buckets.values()].map(async (bucket) => {
      for (const target of bucket) {
        const adapter = ctx.hostRegistry.get(target.host_id);
        const targetMounts = resolveTargetMountIds(ctx, target.target_path, options?.activeMountIds);
        await adapter.syncPreferences(getCards(targetMounts), target);
      }
      return bucket.length;
    })
  );
  return counts.reduce((sum, n) => sum + n, 0);
}

export interface WritePreferenceParams {
  readonly mountId?: string;
  readonly frontmatter: CoreFrontmatter;
  readonly rawFrontmatter?: Record<string, unknown>;
  readonly body: string;
  readonly relPath?: string;
  readonly expectedSha256?: Sha256;
  readonly isUpdate?: boolean;
  readonly ownerOverride?: boolean;
  readonly humanConfirmed?: boolean;
}

export async function writePreferenceCard(
  ctx: CuratorContext,
  params: WritePreferenceParams
): Promise<PreferenceWriteOutcome> {
  const mountId = params.mountId ?? 'ring0';
  const mount = ctx.index.palace.config.registry.get(mountId);
  const defaultRel =
    mountId === 'ring0' ? `10-Self/${params.frontmatter.id}.md` : `capabilities/preferences/${params.frontmatter.id}.md`;
  const relPath = params.relPath ?? defaultRel;
  const { absPath } = resolveContainedPath(mount.root_path, relPath);
  const existingOnDisk = fs.existsSync(absPath) ? ctx.index.palace.readDocument(mountId, relPath) : undefined;

  const gateRes = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: params.isUpdate ? 'update' : 'create',
      mount,
      relPath,
      frontmatter: params.frontmatter,
      rawFrontmatter: params.rawFrontmatter ?? params.frontmatter,
      body: params.body,
      sourceChannel: 'explicit_preference',
      ...(params.expectedSha256 !== undefined ? { expectedSha256: params.expectedSha256 } : {}),
      ...(existingOnDisk !== undefined ? { existingDoc: toExistingState(existingOnDisk) } : {}),
      humanConfirmed: params.humanConfirmed ?? true,
      ...(params.ownerOverride !== undefined ? { ownerOverride: params.ownerOverride } : {}),
    })
  );
  assertGatePassed(gateRes);
  const snapshotId = gateRes.snapshot_id ?? '';
  const docKey = `${mountId}:${params.frontmatter.id}`;

  const prefRec = recordPreferenceChange(ctx.telemetry, {
    pref_key: docKey,
    target_path: absPath,
    doc_key: docKey,
    ...(snapshotId ? { snapshot_id: snapshotId } : {}),
    ts: ctx.now().toISOString(),
  });

  try {
    const writeRes = await ctx.index.palace.writeDocument({
      mountId,
      relPath,
      frontmatter: params.frontmatter,
      body: params.body,
      ...(params.expectedSha256 !== undefined ? { expectedSha256: params.expectedSha256 } : { createOnly: !params.isUpdate }),
    });
    await ctx.index.sync({ dirtyHints: [{ mountId, relPath }] });
    const hostSyncCount = mountId === 'ring0' ? await syncPreferencesToHosts(ctx) : 0;
    return {
      doc_key: writeRes.doc_key,
      rel_path: relPath,
      new_sha256: writeRes.sha256,
      snapshot_id: prefRec.snapshot_id,
      undo_id: prefRec.undo_id,
      host_sync_count: hostSyncCount,
      warnings: gateRes.verdict.warnings,
    };
  } catch (err) {
    if (prefRec.snapshot_id) await rollbackSnapshotsSafe(ctx, [prefRec.snapshot_id]);
    throw err;
  }
}

/**
 * 1-second atomic preference undo: restores `10-Self/` file from `telemetry.db` snapshot
 * and immediately re-syncs all configured host adapters (`GEMINI.md`, etc.).
 */
export async function undoPreferenceWithSync(
  ctx: CuratorContext,
  undoId: string
): Promise<{
  readonly undo_id: string;
  readonly pref_key: string;
  readonly next_undo_id: string | null;
  readonly restored_sha256: Sha256 | null;
  readonly host_sync_count: number;
}> {
  const res = await undoPreferenceChange(ctx.telemetry, { undo_id: undoId });
  const ring0Root = ctx.index.palace.config.registry.get('ring0').root_path;
  const undoneRel = path.relative(ring0Root, res.undone.target_path).replace(/\\/g, '/');
  await ctx.index.sync(undoneRel && !undoneRel.startsWith('..') ? { dirtyHints: [{ mountId: 'ring0', relPath: undoneRel }] } : {});
  const hostSyncCount = await syncPreferencesToHosts(ctx);
  return {
    undo_id: res.undone.undo_id,
    pref_key: res.undone.pref_key,
    next_undo_id: res.next_undo_id,
    restored_sha256: res.restored_sha256,
    host_sync_count: hostSyncCount,
  };
}
