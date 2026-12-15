import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type QualifiedId, type Sha256 } from '@pcos/contracts';
import { assertGatePassed } from '@pcos/gatekeeper';
import { captureWriteSnapshot } from '@pcos/telemetry';
import {
  buildGateContext,
  resolveSafeZone,
  resolveTargetDocument,
  toExistingState,
} from './context.js';
import { rollbackSnapshotsSafe } from './evolution.js';
import { buildMovePlan } from './link-repair.js';
import type {
  CuratorContext,
  EvolutionOutcome,
  MoveDocumentInput,
  RetireDocumentInput,
} from './types.js';

/**
 * Cross-zone move with `expected_sha256` optimistic lock, pre-write snapshots,
 * dry-run planning, and automatic inbound link repair across the mount.
 */
export async function executeMove(ctx: CuratorContext, input: MoveDocumentInput): Promise<EvolutionOutcome> {
  const target = await resolveTargetDocument(ctx, input.target_id);
  if (target.doc.sha256 !== input.expected_sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${target.doc.doc_key}`, {
      expected_sha256: input.expected_sha256,
      actual_sha256: target.doc.sha256,
    });
  }
  const destMount = input.destination_mount
    ? ctx.index.palace.config.registry.get(input.destination_mount)
    : target.mount;
  const destZone = resolveSafeZone(input.destination_zone);
  const newRelPath = `${destZone}/${path.posix.basename(target.doc.rel_path)}`;
  if (destMount.id === target.mount.id && newRelPath === target.doc.rel_path) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Document is already at "${newRelPath}"`);
  }

  if (target.mount.mode === 'ro') {
    throw new PcosError('PCOS_ERR_MOUNT_READONLY', `Source mount "${target.mount.id}" is strictly read-only`);
  }
  if (
    target.mount.ring === 'ring-0' &&
    target.doc.frontmatter.policy_level === 'hard-invariant' &&
    !input.owner_override
  ) {
    throw new PcosError(
      'PCOS_ERR_INVARIANT_OVERRIDE',
      `Moving Ring 0 hard-invariant "${target.doc.frontmatter.id}" requires explicit owner_override`
    );
  }
  const humanConfirmed = input.human_confirmed ?? true;
  if (
    (target.doc.frontmatter.editable ?? 'human-owned') === 'human-owned' &&
    !humanConfirmed &&
    !input.owner_override
  ) {
    throw new PcosError(
      'PCOS_ERR_GATED_RW_DENIED',
      `Cannot move human-owned document "${target.doc.doc_key}" without owner confirmation`
    );
  }

  const plan = buildMovePlan(ctx, target.doc, destMount, newRelPath, input.new_status);
  const sourceVisibility = target.doc.frontmatter.visibility ?? target.mount.visibility;
  const destFm =
    destMount.id !== target.mount.id && plan.nextFrontmatter.visibility !== sourceVisibility
      ? { ...plan.nextFrontmatter, visibility: sourceVisibility }
      : plan.nextFrontmatter;
  const destGate = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'move',
      mount: destMount,
      relPath: newRelPath,
      frontmatter: destFm,
      body: target.doc.body,
      expectedSha256: input.expected_sha256,
      existingDoc: toExistingState(target.doc),
      humanConfirmed: input.human_confirmed ?? true,
      ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
      skipSnapshot: true,
    })
  );
  assertGatePassed(destGate);

  for (const rw of plan.rewrites) {
    const rwMount = ctx.index.palace.config.registry.get(rw.doc.mount_id);
    const rwGate = await ctx.gatePipeline.run(
      buildGateContext(ctx, {
        action: 'update',
        mount: rwMount,
        relPath: rw.doc.rel_path,
        frontmatter: rw.nextFm,
        body: rw.nextBody,
        expectedSha256: rw.doc.sha256,
        existingDoc: toExistingState(rw.doc),
        humanConfirmed: true,
        ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
        skipSnapshot: true,
      })
    );
    assertGatePassed(rwGate);
  }

  const warnings = [...destGate.verdict.warnings, ...plan.warnings];
  const affectedKeys = [target.doc.doc_key, ...plan.rewrites.map((r) => r.doc.doc_key)];
  if (input.dry_run) {
    return {
      doc_key: `${destMount.id}:${target.doc.frontmatter.id}`,
      rel_path: newRelPath,
      new_sha256: target.doc.sha256,
      snapshot_id: '',
      affected_keys: affectedKeys,
      warnings,
    };
  }

  const snaps: string[] = [];
  const srcSnap = captureWriteSnapshot(ctx.telemetry, {
    doc_key: target.doc.doc_key,
    abs_path: target.absPath,
    op_type: 'move',
  });
  snaps.push(srcSnap.snapshot_id);
  const destSnap = captureWriteSnapshot(ctx.telemetry, {
    doc_key: target.doc.doc_key,
    abs_path: plan.destAbsPath,
    op_type: 'move',
  });
  snaps.push(destSnap.snapshot_id);

  try {
    const destWrite = await ctx.index.palace.writeDocument({
      mountId: destMount.id,
      relPath: newRelPath,
      frontmatter: destFm,
      body: target.doc.body,
      createOnly: true,
    });
    fs.rmSync(target.absPath, { force: true });

    for (const rw of plan.rewrites) {
      const rwSnap = captureWriteSnapshot(ctx.telemetry, {
        doc_key: rw.doc.doc_key,
        abs_path: rw.absPath,
        op_type: 'update',
      });
      snaps.push(rwSnap.snapshot_id);
      await ctx.index.palace.writeDocument({
        mountId: rw.doc.mount_id,
        relPath: rw.doc.rel_path,
        frontmatter: rw.nextFm,
        body: rw.nextBody,
        expectedSha256: rw.doc.sha256,
      });
    }

    await ctx.index.sync({
      dirtyHints: [
        { mountId: target.mount.id, relPath: target.doc.rel_path },
        { mountId: destMount.id, relPath: newRelPath },
        ...plan.rewrites.map((rw) => ({ mountId: rw.doc.mount_id, relPath: rw.doc.rel_path })),
      ],
    });
    return {
      doc_key: destWrite.doc_key,
      rel_path: newRelPath,
      new_sha256: destWrite.sha256,
      snapshot_id: srcSnap.snapshot_id,
      affected_keys: affectedKeys,
      warnings,
    };
  } catch (err) {
    await rollbackSnapshotsSafe(ctx, snaps);
    throw err;
  }
}

/**
 * Retire a document to `99-Archive/` (`archive`) or 30-day `.pcos/trash/` (`trash`).
 */
export async function executeRetire(ctx: CuratorContext, input: RetireDocumentInput): Promise<EvolutionOutcome> {
  if (input.retire_mode === 'archive') {
    return executeMove(ctx, {
      target_id: input.target_id,
      expected_sha256: input.expected_sha256,
      destination_zone: '99-Archive',
      new_status: 'archived',
      ...(input.dry_run !== undefined ? { dry_run: input.dry_run } : {}),
      ...(input.owner_override !== undefined ? { owner_override: input.owner_override } : {}),
      ...(input.human_confirmed !== undefined ? { human_confirmed: input.human_confirmed } : {}),
    });
  }

  const target = await resolveTargetDocument(ctx, input.target_id);
  if (target.doc.sha256 !== input.expected_sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${target.doc.doc_key}`, {
      expected_sha256: input.expected_sha256,
      actual_sha256: target.doc.sha256,
    });
  }

  const gateRes = await ctx.gatePipeline.run(
    buildGateContext(ctx, {
      action: 'retire',
      mount: target.mount,
      relPath: target.doc.rel_path,
      frontmatter: { ...target.doc.frontmatter, status: 'archived' },
      body: target.doc.body,
      expectedSha256: input.expected_sha256,
      existingDoc: toExistingState(target.doc),
      humanConfirmed: input.human_confirmed ?? true,
      ...(input.owner_override !== undefined ? { owner_override: input.owner_override } : {}),
      ...(input.dry_run ? { skipSnapshot: true } : {}),
    })
  );
  assertGatePassed(gateRes);

  if (input.dry_run) {
    return {
      doc_key: target.doc.doc_key,
      rel_path: target.doc.rel_path,
      new_sha256: target.doc.sha256,
      snapshot_id: '',
      affected_keys: [target.doc.doc_key],
      warnings: gateRes.verdict.warnings,
    };
  }

  const snapId = gateRes.snapshot_id ?? '';
  try {
    const trashMeta = await ctx.index.palace.moveToTrash(target.mount.id, target.doc.rel_path, {
      expectedSha256: input.expected_sha256,
      now: ctx.now(),
    });
    await ctx.index.sync({ dirtyHints: [{ mountId: target.mount.id, relPath: target.doc.rel_path }] });
    return {
      doc_key: target.doc.doc_key,
      rel_path: `.pcos/trash/${trashMeta.trash_file_rel}`,
      new_sha256: trashMeta.sha256,
      snapshot_id: snapId,
      affected_keys: [target.doc.doc_key],
      warnings: gateRes.verdict.warnings,
    };
  } catch (err) {
    if (snapId) await rollbackSnapshotsSafe(ctx, [snapId]);
    throw err;
  }
}

export async function executeRestoreFromTrash(
  ctx: CuratorContext,
  trashId: string,
  dryRun = false
): Promise<{ readonly doc_key: QualifiedId; readonly rel_path: string; readonly sha256: Sha256 }> {
  if (dryRun) {
    return { doc_key: `trash:${trashId}`, rel_path: trashId, sha256: '' };
  }
  const restored = await ctx.index.palace.restoreFromTrash(trashId);
  await ctx.index.sync({ dirtyHints: [{ mountId: restored.mount_id, relPath: restored.rel_path }] });
  const doc = ctx.index.palace.readDocument(restored.mount_id, restored.rel_path);
  return { doc_key: doc.doc_key, rel_path: restored.rel_path, sha256: restored.sha256 };
}
