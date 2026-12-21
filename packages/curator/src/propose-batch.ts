import fs from 'node:fs';
import {
  PcosError,
  type CatalogCard4Line,
  type CoreFrontmatter,
  type DocType,
  type ProposeInput,
  type ProposeOperation,
  type ProposeOutput,
  type QualifiedId,
} from '@pcos/contracts';
import { assertGatePassed } from '@pcos/gatekeeper';
import { extractFirstCodeAnchorRepoId, resolveContainedPath, resolveMountForPropose, type ResolvedMount } from '@pcos/palace-fs';
import {
  buildCoreFrontmatter,
  buildGateContext,
  countActiveDomainCards,
  extractBareId,
  makeFallbackSummary,
  makeFallbackTitle,
  resolveTargetDocument,
  sanitizeSlugId,
  toExistingState,
  todayIsoDate,
} from './context.js';
import { rollbackSnapshotsSafe } from './evolution.js';
import { routeAuthority } from './librarian.js';
import { syncPreferencesToHosts } from './preferences.js';
import {
  assertAiDistilledTargetInInbox,
  assertNoBatchCollisions,
  createCuratorPeerResolver,
  findDeepestExistingDir,
  readExtString,
  removeCreatedEmptyDirs,
  type BatchPeerEntry,
} from './propose-guards.js';
import type { CuratorContext, ResolvedDocumentTarget } from './types.js';

interface PreparedBatchOp {
  readonly op: ProposeOperation;
  readonly mount: ResolvedMount;
  readonly relPath: string;
  readonly absPath: string;
  readonly docKey: QualifiedId;
  readonly frontmatter: CoreFrontmatter;
  readonly rawMap: Record<string, unknown>;
  readonly body: string;
  readonly expectedSha256?: string;
  readonly existingTarget?: ResolvedDocumentTarget;
  readonly supersededTarget?: ResolvedDocumentTarget;
  readonly preview: CatalogCard4Line;
  readonly createOnly: boolean;
}

async function prepareBatchOp(
  ctx: CuratorContext,
  input: ProposeInput,
  op: ProposeOperation,
  nowDate: string
): Promise<PreparedBatchOp> {
  const rawFm = { ...(op.frontmatter ?? {}) };
  const rawBody = op.body ?? '';
  const defaultType: DocType = input.source_channel === 'ai_distilled' ? 'inbox' : 'domain';

  if (op.op === 'update') {
    if (!op.target_id || !op.expected_sha256) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Batch update requires target_id and expected_sha256');
    }
    const existing = await resolveTargetDocument(ctx, op.target_id);
    assertAiDistilledTargetInInbox(input.source_channel, existing.mount, existing.doc.rel_path, 'batch update');
    const nextFm = input.source_channel === 'ai_distilled' ? { ...rawFm, status: 'inbox' } : rawFm;
    const { frontmatter, rawMap } = buildCoreFrontmatter(
      { ...(existing.doc.frontmatter as unknown as Record<string, unknown>), ...nextFm, id: existing.doc.frontmatter.id },
      {
        id: existing.doc.frontmatter.id, type: existing.doc.frontmatter.type,
        title: existing.doc.frontmatter.title,
        status: input.source_channel === 'ai_distilled' ? 'inbox' : existing.doc.frontmatter.status,
        updated: nowDate, summary: existing.doc.frontmatter.summary,
      }
    );
    const body = op.body ?? existing.doc.body;
    const { absPath, posixRelPath } = resolveContainedPath(existing.mount.root_path, existing.doc.rel_path);
    return {
      op, mount: existing.mount, relPath: posixRelPath, absPath, docKey: existing.doc.doc_key,
      frontmatter, rawMap, body, expectedSha256: op.expected_sha256, existingTarget: existing, createOnly: false,
      preview: {
        target_rel_path: `${existing.mount.id}/${posixRelPath}`,
        type_and_tags: `${frontmatter.type} | ${(frontmatter.tags ?? []).slice(0, 4).join(', ')}`,
        summary: frontmatter.summary.slice(0, 120),
        links_and_dedup: `op=update | links=${(frontmatter.links ?? []).length}`,
      },
    };
  }

  let supersededTarget: ResolvedDocumentTarget | undefined;
  let explicitMount = op.target_mount ?? input.target_mount;
  if (op.op === 'supersede') {
    if (!op.supersedes_id || !op.expected_sha256) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Batch supersede requires supersedes_id and expected_sha256');
    }
    supersededTarget = await resolveTargetDocument(ctx, op.supersedes_id);
    assertAiDistilledTargetInInbox(input.source_channel, supersededTarget.mount, supersededTarget.doc.rel_path, 'batch supersede');
    if (supersededTarget.doc.sha256 !== op.expected_sha256) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${supersededTarget.doc.doc_key}`);
    }
    explicitMount = explicitMount ?? supersededTarget.mount.id;
  }

  const fallbackTitle = makeFallbackTitle(rawBody, op.target_id ? extractBareId(op.target_id) : 'entry');
  const docId = typeof rawFm['id'] === 'string' && rawFm['id'].trim()
    ? rawFm['id'].trim()
    : op.target_id ? extractBareId(op.target_id) : sanitizeSlugId(fallbackTitle, rawBody);
  const repoId = op.repo_id ?? input.repo_id ?? extractFirstCodeAnchorRepoId(rawFm);
  const mount = resolveMountForPropose(ctx.index.palace.config.registry, {
    ...(explicitMount !== undefined ? { explicitMount } : {}),
    ...(repoId !== undefined ? { repoId } : {}),
  });
  const reqRel = op.target_rel_path ?? readExtString(rawFm, 'routing', 'rel_path');
  const reqZone = op.target_zone ?? readExtString(rawFm, 'routing', 'zone');
  const projSlug = op.project_slug ?? input.project_slug;
  const route = routeAuthority({
    source_channel: input.source_channel, target_mount: mount.id, mount, doc_id: docId, frontmatter: rawFm,
    ...(reqRel !== undefined ? { requested_rel_path: reqRel } : {}),
    ...(reqZone !== undefined ? { requested_zone: reqZone } : {}),
    ...(projSlug !== undefined ? { project_slug: projSlug } : {}),
    ...(input.auto_confirm !== undefined ? { auto_confirm: input.auto_confirm } : {}),
  });
  const targetMount = ctx.index.palace.config.registry.get(route.target_mount);
  const oldIsEmployer = supersededTarget !== undefined &&
    (supersededTarget.mount.visibility === 'employer' || supersededTarget.doc.frontmatter.visibility === 'employer');
  const createFm = {
    ...rawFm,
    ...(input.source_channel === 'ai_distilled' ? { status: 'inbox' } : {}),
    ...(oldIsEmployer ? { visibility: 'employer' } : {}),
  };
  const { frontmatter: baseFm, rawMap } = buildCoreFrontmatter(createFm, {
    id: docId, type: supersededTarget ? supersededTarget.doc.frontmatter.type : defaultType,
    title: fallbackTitle, status: input.source_channel === 'ai_distilled' ? 'inbox' : 'active',
    updated: nowDate, summary: makeFallbackSummary(rawBody, fallbackTitle),
    visibility: oldIsEmployer ? 'employer' : targetMount.visibility,
    editable: input.source_channel === 'ai_distilled' ? 'agent-managed' : 'human-owned',
    policy_level: 'default-preference',
  });
  const frontmatter = supersededTarget
    ? { ...baseFm, supersedes: [...new Set([...(baseFm.supersedes ?? []), supersededTarget.doc.doc_key])] }
    : baseFm;
  const { absPath, posixRelPath } = resolveContainedPath(targetMount.root_path, route.target_rel_path);
  return {
    op, mount: targetMount, relPath: posixRelPath, absPath, docKey: `${targetMount.id}:${frontmatter.id}`,
    frontmatter, rawMap, body: rawBody, createOnly: true,
    ...(op.expected_sha256 ? { expectedSha256: op.expected_sha256 } : {}),
    ...(supersededTarget ? { supersededTarget } : {}),
    preview: {
      target_rel_path: `${targetMount.id}/${posixRelPath}`,
      type_and_tags: `${frontmatter.type} | ${(frontmatter.tags ?? []).slice(0, 4).join(', ')}`,
      summary: frontmatter.summary.slice(0, 120),
      links_and_dedup: `op=${op.op} | links=${(frontmatter.links ?? []).length}`,
    },
  };
}

function buildBatchPeerResolver(
  ctx: CuratorContext,
  prepared: readonly PreparedBatchOp[],
  targetVisibility: 'personal' | 'employer' | 'public'
): (rawRef: string) => string | null {
  const extra: BatchPeerEntry[] = [];
  for (const p of prepared) {
    extra.push({
      docKey: p.docKey, mountId: p.mount.id, docId: p.frontmatter.id,
      relPath: p.relPath, type: p.frontmatter.type, status: p.frontmatter.status,
      visibility: p.frontmatter.visibility ?? p.mount.visibility,
    });
    if (p.supersededTarget) {
      extra.push({
        docKey: p.supersededTarget.doc.doc_key, mountId: p.supersededTarget.mount.id,
        docId: p.supersededTarget.doc.frontmatter.id, relPath: p.supersededTarget.doc.rel_path,
        type: p.supersededTarget.doc.frontmatter.type, status: 'superseded',
        visibility: p.supersededTarget.doc.frontmatter.visibility ?? p.supersededTarget.mount.visibility,
      });
    }
  }
  return createCuratorPeerResolver(ctx, extra, targetVisibility);
}

async function runBatchOpGates(
  ctx: CuratorContext, input: ProposeInput, p: PreparedBatchOp,
  opts: {
    nowDate: string; skipSnapshot: boolean; humanConfirmed: boolean;
    combinedBody: string; domainCount: number; peerResolver: (rawRef: string) => string | null;
  }
): Promise<{ readonly oldSnapId?: string; readonly mainSnapId?: string; readonly warnings: readonly string[] }> {
  let oldSnapId: string | undefined;
  const warnings: string[] = [];
  if (p.supersededTarget) {
    const oldUpdatedFm: CoreFrontmatter = { ...p.supersededTarget.doc.frontmatter, status: 'superseded', updated: opts.nowDate };
    const oldGate = await ctx.gatePipeline.run(buildGateContext(ctx, {
      action: 'supersede', mount: p.supersededTarget.mount, relPath: p.supersededTarget.doc.rel_path,
      frontmatter: oldUpdatedFm, body: p.supersededTarget.doc.body,
      expectedSha256: p.expectedSha256!, existingDoc: toExistingState(p.supersededTarget.doc),
      sourceChannel: input.source_channel, humanConfirmed: opts.humanConfirmed, skipSnapshot: opts.skipSnapshot,
      ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    }));
    assertGatePassed(oldGate);
    oldSnapId = oldGate.snapshot_id;
    warnings.push(...oldGate.verdict.warnings);
  }
  const contrastiveEvidence = readExtString(p.rawMap, 'memory', 'evidence');
  const mainGate = await ctx.gatePipeline.run(buildGateContext(ctx, {
    action: p.op.op === 'update' ? 'update' : 'create',
    mount: p.mount, relPath: p.relPath, frontmatter: p.frontmatter, rawFrontmatter: p.rawMap, body: p.body,
    sourceChannel: input.source_channel, humanConfirmed: opts.humanConfirmed, skipSnapshot: opts.skipSnapshot,
    existingDomainCardCount: opts.domainCount, peerResolver: opts.peerResolver,
    ...(p.op.op === 'update' && p.expectedSha256 ? { expectedSha256: p.expectedSha256 } : {}),
    ...(p.existingTarget ? { existingDoc: toExistingState(p.existingTarget.doc) } : {}),
    ...(p.supersededTarget ? { supersededDoc: toExistingState(p.supersededTarget.doc) } : {}),
    ...(contrastiveEvidence !== undefined ? { contrastiveEvidence } : {}),
    ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    ...(input.fact_ledger ? { factLedger: input.fact_ledger, batchCombinedBody: opts.combinedBody } : {}),
  }));
  if (!mainGate.verdict.passed) {
    if (!opts.skipSnapshot && oldSnapId) await rollbackSnapshotsSafe(ctx, [oldSnapId]);
    assertGatePassed(mainGate);
  }
  warnings.push(...mainGate.verdict.warnings);
  return {
    ...(oldSnapId ? { oldSnapId } : {}),
    ...(mainGate.snapshot_id ? { mainSnapId: mainGate.snapshot_id } : {}),
    warnings,
  };
}

async function restoreBatchOnFailure(
  ctx: CuratorContext,
  backups: Map<string, Buffer | null>,
  wrotePaths: ReadonlySet<string>,
  createdDirBounds: Map<string, { ancestor: string; stopRoot: string }>,
  snapIds: readonly string[],
  dirtyHints: readonly { mountId: string; relPath: string }[]
): Promise<void> {
  let prunedAnyDir = false;
  for (const [absPath, prev] of backups.entries()) {
    if (!wrotePaths.has(absPath)) continue;
    if (prev === null) {
      if (fs.existsSync(absPath)) fs.unlinkSync(absPath);
      const bounds = createdDirBounds.get(absPath);
      if (bounds) {
        removeCreatedEmptyDirs(absPath, bounds.ancestor, bounds.stopRoot);
        prunedAnyDir = true;
      }
    } else {
      fs.writeFileSync(absPath, prev);
    }
  }
  await rollbackSnapshotsSafe(ctx, snapIds);
  if (prunedAnyDir) {
    await ctx.index.sync({ fullScan: true });
  } else if (dirtyHints.length > 0) {
    try {
      await ctx.index.sync({ dirtyHints });
    } catch {
      await ctx.index.sync({ fullScan: true });
    }
  }
}

/**
 * Atomic multi-card batch fusion for `pcos_propose(operations[])` (ADR-0002 D4).
 * Previews all operations in one `pending_confirmation` response when `auto_confirm !== true`.
 * Writes all operations atomically with full disk, directory, snapshot, and index rollback on failure.
 */
export async function proposeBatch(ctx: CuratorContext, input: ProposeInput): Promise<ProposeOutput> {
  const ops = input.operations ?? [];
  const nowDate = todayIsoDate(ctx.now());
  const prepared: PreparedBatchOp[] = [];
  for (const op of ops) prepared.push(await prepareBatchOp(ctx, input, op, nowDate));
  assertNoBatchCollisions(prepared);

  const combinedBody = prepared.map((p) => p.body).join('\n\n');
  const warnings: string[] = [];
  const domainCounts = new Map<string, number>();
  const peerResolvers = new Map<string, (rawRef: string) => string | null>();
  const getPeerResolver = (vis: 'personal' | 'employer' | 'public') => {
    let r = peerResolvers.get(vis);
    if (!r) { r = buildBatchPeerResolver(ctx, prepared, vis); peerResolvers.set(vis, r); }
    return r;
  };
  const dryConfirmed = input.source_channel !== 'ai_distilled' || input.auto_confirm === true;
  for (const p of prepared) {
    if (!domainCounts.has(p.mount.id)) domainCounts.set(p.mount.id, countActiveDomainCards(ctx, p.mount.id));
    const dry = await runBatchOpGates(ctx, input, p, {
      nowDate, skipSnapshot: true, humanConfirmed: dryConfirmed,
      combinedBody, domainCount: domainCounts.get(p.mount.id) ?? 0, peerResolver: getPeerResolver(p.mount.visibility),
    });
    warnings.push(...dry.warnings);
  }

  const affectedKeys = prepared.map((p) => p.docKey);
  const batchPreview = prepared.map((p) => p.preview);
  if (input.auto_confirm !== true) {
    return {
      status: 'pending_confirmation',
      ...(affectedKeys[0] ? { doc_key: affectedKeys[0] } : {}),
      affected_keys: affectedKeys, batch_preview: batchPreview,
      gate_verdict: { passed: true, blocked_by: [], warnings },
    };
  }

  const backups = new Map<string, Buffer | null>();
  const wrotePaths = new Set<string>();
  const createdDirBounds = new Map<string, { ancestor: string; stopRoot: string }>();
  const capture = (absPath: string, stopRoot: string): void => {
    if (backups.has(absPath)) return;
    const exists = fs.existsSync(absPath);
    backups.set(absPath, exists ? fs.readFileSync(absPath) : null);
    if (!exists) createdDirBounds.set(absPath, { ancestor: findDeepestExistingDir(absPath, stopRoot), stopRoot });
  };
  const snapIds: string[] = [];
  const dirtyHints: { mountId: string; relPath: string }[] = [];
  try {
    for (const p of prepared) {
      const committed = await runBatchOpGates(ctx, input, p, {
        nowDate, skipSnapshot: false, humanConfirmed: true,
        combinedBody, domainCount: domainCounts.get(p.mount.id) ?? 0, peerResolver: getPeerResolver(p.mount.visibility),
      });
      capture(p.absPath, p.mount.root_path);
      await ctx.index.palace.writeDocument({
        mountId: p.mount.id, relPath: p.relPath, frontmatter: p.frontmatter, body: p.body,
        ...(p.createOnly ? { createOnly: true } : { expectedSha256: p.expectedSha256! }),
      });
      wrotePaths.add(p.absPath);
      if (committed.mainSnapId) snapIds.push(committed.mainSnapId);
      dirtyHints.push({ mountId: p.mount.id, relPath: p.relPath });
      if (p.supersededTarget) {
        capture(p.supersededTarget.absPath, p.supersededTarget.mount.root_path);
        await ctx.index.palace.writeDocument({
          mountId: p.supersededTarget.mount.id, relPath: p.supersededTarget.doc.rel_path,
          frontmatter: { ...p.supersededTarget.doc.frontmatter, status: 'superseded', updated: nowDate },
          body: p.supersededTarget.doc.body, expectedSha256: p.expectedSha256!,
        });
        wrotePaths.add(p.supersededTarget.absPath);
        if (committed.oldSnapId) snapIds.push(committed.oldSnapId);
        dirtyHints.push({ mountId: p.supersededTarget.mount.id, relPath: p.supersededTarget.doc.rel_path });
      }
    }
    await ctx.index.sync({ dirtyHints });
    if (prepared.some((p) => p.mount.id === 'ring0' && p.relPath.startsWith('10-Self/'))) await syncPreferencesToHosts(ctx);
  } catch (err) {
    await restoreBatchOnFailure(ctx, backups, wrotePaths, createdDirBounds, snapIds, dirtyHints);
    throw err;
  }

  return {
    status: input.source_channel === 'ai_distilled' ? 'quarantined_inbox' : 'applied',
    ...(affectedKeys[0] ? { doc_key: affectedKeys[0] } : {}),
    affected_keys: affectedKeys, batch_preview: batchPreview,
    ...(snapIds[0] ? { snapshot_id: snapIds[0] } : {}),
    gate_verdict: { passed: true, blocked_by: [], warnings },
  };
}
