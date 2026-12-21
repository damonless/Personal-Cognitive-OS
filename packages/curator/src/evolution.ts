import {
  PcosError,
  type CoreFrontmatter,
  type FactLedgerCheck,
  type QualifiedId,
  type Sha256,
  type SourceChannel,
} from '@pcos/contracts';
import { assertGatePassed } from '@pcos/gatekeeper';
import { formatMarkdownDocument } from '@pcos/palace-fs';
import { rollbackFromSnapshot } from '@pcos/telemetry';
import {
  buildGateContext,
  countActiveDomainCards,
  normalizePosixRelPath,
  resolveTargetDocument,
  toExistingState,
  todayIsoDate,
} from './context.js';
import { createCuratorPeerResolver } from './propose-guards.js';
import type { CuratorContext, EvolutionOutcome } from './types.js';

export interface CreateDocParams {
  readonly mountId: string;
  readonly relPath: string;
  readonly frontmatter: CoreFrontmatter;
  readonly rawFrontmatter?: Record<string, unknown>;
  readonly body: string;
  readonly sourceChannel?: SourceChannel;
  readonly humanConfirmed?: boolean;
  readonly ownerOverride?: boolean;
  readonly contrastiveEvidence?: string;
  readonly factLedger?: FactLedgerCheck;
}

export interface UpdateDocParams {
  readonly targetId: QualifiedId;
  readonly expectedSha256: Sha256;
  readonly frontmatter: CoreFrontmatter;
  readonly rawFrontmatter?: Record<string, unknown>;
  readonly body: string;
  readonly sourceChannel?: SourceChannel;
  readonly humanConfirmed?: boolean;
  readonly ownerOverride?: boolean;
  readonly contrastiveEvidence?: string;
  readonly factLedger?: FactLedgerCheck;
}

export interface SupersedeDocParams {
  readonly mountId: string;
  readonly newRelPath: string;
  readonly newFrontmatter: CoreFrontmatter;
  readonly newRawFrontmatter?: Record<string, unknown>;
  readonly newBody: string;
  readonly supersedesId: QualifiedId;
  readonly expectedSha256: Sha256;
  readonly sourceChannel?: SourceChannel;
  readonly humanConfirmed?: boolean;
  readonly ownerOverride?: boolean;
  readonly contrastiveEvidence?: string;
  readonly factLedger?: FactLedgerCheck;
}

export async function rollbackSnapshotsSafe(ctx: CuratorContext, snapshotIds: readonly string[]): Promise<void> {
  for (let i = snapshotIds.length - 1; i >= 0; i -= 1) {
    const id = snapshotIds[i];
    if (!id) continue;
    try {
      await rollbackFromSnapshot(ctx.telemetry, id);
    } catch {
      // Best-effort reverse rollback for remaining snapshots
    }
  }
}

export async function executeCreate(ctx: CuratorContext, params: CreateDocParams): Promise<EvolutionOutcome> {
  const mount = ctx.index.palace.config.registry.get(params.mountId);
  const gateRes = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'create',
      mount,
      relPath: params.relPath,
      frontmatter: params.frontmatter,
      rawFrontmatter: params.rawFrontmatter ?? params.frontmatter,
      body: params.body,
      ...(params.sourceChannel !== undefined ? { sourceChannel: params.sourceChannel } : {}),
      ...(params.humanConfirmed !== undefined ? { humanConfirmed: params.humanConfirmed } : {}),
      ...(params.ownerOverride !== undefined ? { ownerOverride: params.ownerOverride } : {}),
      ...(params.contrastiveEvidence !== undefined ? { contrastiveEvidence: params.contrastiveEvidence } : {}),
      existingDomainCardCount: countActiveDomainCards(ctx, mount.id),
      peerResolver: createCuratorPeerResolver(ctx, [], mount.visibility),
      ...(params.factLedger !== undefined ? { factLedger: params.factLedger } : {}),
    })
  );
  assertGatePassed(gateRes);
  const snapId = gateRes.snapshot_id ?? '';

  try {
    const writeRes = await ctx.index.palace.writeDocument({
      mountId: mount.id,
      relPath: params.relPath,
      frontmatter: params.frontmatter,
      body: params.body,
      createOnly: true,
    });
    const normRel = normalizePosixRelPath(params.relPath);
    await ctx.index.sync({ dirtyHints: [{ mountId: mount.id, relPath: normRel }] });
    return {
      doc_key: writeRes.doc_key,
      rel_path: normRel,
      new_sha256: writeRes.sha256,
      snapshot_id: snapId,
      affected_keys: [writeRes.doc_key],
      warnings: gateRes.verdict.warnings,
    };
  } catch (err) {
    if (snapId) await rollbackSnapshotsSafe(ctx, [snapId]);
    throw err;
  }
}

export async function executeUpdate(ctx: CuratorContext, params: UpdateDocParams): Promise<EvolutionOutcome> {
  const target = await resolveTargetDocument(ctx, params.targetId);
  const gateRes = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'update',
      mount: target.mount,
      relPath: target.doc.rel_path,
      frontmatter: params.frontmatter,
      rawFrontmatter: params.rawFrontmatter ?? params.frontmatter,
      body: params.body,
      expectedSha256: params.expectedSha256,
      existingDoc: toExistingState(target.doc),
      ...(params.sourceChannel !== undefined ? { sourceChannel: params.sourceChannel } : {}),
      humanConfirmed: params.humanConfirmed ?? true,
      ...(params.ownerOverride !== undefined ? { ownerOverride: params.ownerOverride } : {}),
      ...(params.contrastiveEvidence !== undefined ? { contrastiveEvidence: params.contrastiveEvidence } : {}),
      existingDomainCardCount: countActiveDomainCards(ctx, target.mount.id),
      peerResolver: createCuratorPeerResolver(ctx, [], target.mount.visibility),
      ...(params.factLedger !== undefined ? { factLedger: params.factLedger } : {}),
    })
  );
  assertGatePassed(gateRes);
  const snapId = gateRes.snapshot_id ?? '';

  try {
    const writeRes = await ctx.index.palace.writeDocument({
      mountId: target.mount.id,
      relPath: target.doc.rel_path,
      frontmatter: params.frontmatter,
      body: params.body,
      expectedSha256: params.expectedSha256,
    });
    await ctx.index.sync({ dirtyHints: [{ mountId: target.mount.id, relPath: target.doc.rel_path }] });
    return {
      doc_key: writeRes.doc_key,
      rel_path: target.doc.rel_path,
      new_sha256: writeRes.sha256,
      snapshot_id: snapId,
      affected_keys: [writeRes.doc_key],
      warnings: gateRes.verdict.warnings,
    };
  } catch (err) {
    if (snapId) await rollbackSnapshotsSafe(ctx, [snapId]);
    throw err;
  }
}

/**
 * Transactional paired write for `supersede`: creates the new card referencing `[oldDocKey]`
 * and sets the old card to `status: 'superseded'`, rolling back both snapshots on failure.
 */
export async function executeSupersede(ctx: CuratorContext, params: SupersedeDocParams): Promise<EvolutionOutcome> {
  const oldTarget = await resolveTargetDocument(ctx, params.supersedesId);
  if (oldTarget.doc.sha256 !== params.expectedSha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${oldTarget.doc.doc_key}`, {
      expected_sha256: params.expectedSha256,
      actual_sha256: oldTarget.doc.sha256,
    });
  }
  const newMount = ctx.index.palace.config.registry.get(params.mountId);
  const prevSupersedes = params.newFrontmatter.supersedes ?? [];
  const mergedSupersedes = prevSupersedes.includes(oldTarget.doc.doc_key)
    ? prevSupersedes
    : [...prevSupersedes, oldTarget.doc.doc_key];
  const newFm: CoreFrontmatter = { ...params.newFrontmatter, supersedes: mergedSupersedes };
  const oldUpdatedFm: CoreFrontmatter = {
    ...oldTarget.doc.frontmatter,
    status: 'superseded',
    updated: todayIsoDate(ctx.now()),
  };

  const oldGate = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'supersede',
      mount: oldTarget.mount,
      relPath: oldTarget.doc.rel_path,
      frontmatter: oldUpdatedFm,
      body: oldTarget.doc.body,
      expectedSha256: params.expectedSha256,
      existingDoc: toExistingState(oldTarget.doc),
      ...(params.sourceChannel !== undefined ? { sourceChannel: params.sourceChannel } : {}),
      humanConfirmed: params.humanConfirmed ?? true,
      ...(params.ownerOverride !== undefined ? { ownerOverride: params.ownerOverride } : {}),
    })
  );
  assertGatePassed(oldGate);

  const newGate = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'create',
      mount: newMount,
      relPath: params.newRelPath,
      frontmatter: newFm,
      rawFrontmatter: { ...(params.newRawFrontmatter ?? newFm), supersedes: mergedSupersedes },
      body: params.newBody,
      supersededDoc: toExistingState(oldTarget.doc),
      ...(params.sourceChannel !== undefined ? { sourceChannel: params.sourceChannel } : {}),
      humanConfirmed: params.humanConfirmed ?? true,
      ...(params.ownerOverride !== undefined ? { ownerOverride: params.ownerOverride } : {}),
      ...(params.contrastiveEvidence !== undefined ? { contrastiveEvidence: params.contrastiveEvidence } : {}),
      existingDomainCardCount: countActiveDomainCards(ctx, newMount.id),
      peerResolver: createCuratorPeerResolver(ctx, [], newMount.visibility),
      ...(params.factLedger !== undefined ? { factLedger: params.factLedger } : {}),
    })
  );
  if (!newGate.verdict.passed) {
    if (oldGate.snapshot_id) await rollbackSnapshotsSafe(ctx, [oldGate.snapshot_id]);
    assertGatePassed(newGate);
  }

  const snaps = [oldGate.snapshot_id, newGate.snapshot_id].filter((s): s is string => Boolean(s));
  try {
    const newWrite = await ctx.index.palace.writeDocument({
      mountId: newMount.id,
      relPath: params.newRelPath,
      frontmatter: newFm,
      body: params.newBody,
      createOnly: true,
    });
    await ctx.index.palace.writeDocument({
      mountId: oldTarget.mount.id,
      relPath: oldTarget.doc.rel_path,
      frontmatter: oldUpdatedFm,
      body: oldTarget.doc.body,
      expectedSha256: params.expectedSha256,
    });
    const normNewRel = normalizePosixRelPath(params.newRelPath);
    await ctx.index.sync({
      dirtyHints: [
        { mountId: newMount.id, relPath: normNewRel },
        { mountId: oldTarget.mount.id, relPath: oldTarget.doc.rel_path },
      ],
    });
    return {
      doc_key: newWrite.doc_key,
      rel_path: normNewRel,
      new_sha256: newWrite.sha256,
      snapshot_id: newGate.snapshot_id ?? oldGate.snapshot_id ?? '',
      affected_keys: [newWrite.doc_key, oldTarget.doc.doc_key],
      warnings: [...oldGate.verdict.warnings, ...newGate.verdict.warnings],
    };
  } catch (err) {
    await rollbackSnapshotsSafe(ctx, snaps);
    throw err;
  }
}

export function renderMarkdownCardText(fm: CoreFrontmatter, body: string): string {
  return formatMarkdownDocument(fm as unknown as Record<string, unknown>, body);
}
