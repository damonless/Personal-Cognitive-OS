import path from 'node:path';
import { PcosError, type CoreFrontmatter, type DocType } from '@pcos/contracts';
import {
  buildCoreFrontmatter,
  buildGateContext,
  defaultZoneForType,
  resolveSafeZone,
  resolveTargetDocument,
  todayIsoDate,
} from './context.js';
import { executeUpdate } from './evolution.js';
import { listIncomingInboxFiles, probeIngest } from './librarian.js';
import { executeMove, executeRetire } from './lifecycle-moves.js';
import type {
  CuratorContext,
  InboxTriageBatchResult,
  InboxTriageDecisionInput,
  InboxTriageItem,
} from './types.js';

interface InboxScanRow {
  readonly doc_key: string;
  readonly rel_path: string;
}

/**
 * Scan `05-Inbox/` candidates and run Gatekeeper dry-run pre-checks + dedup probes.
 */
export async function listInboxTriageCandidates(ctx: CuratorContext): Promise<InboxTriageItem[]> {
  await ctx.index.sync();
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, rel_path FROM documents WHERE mount_id = 'ring0' AND (zone = '05-Inbox' OR status = 'inbox') AND rel_path NOT LIKE '05-Inbox/incoming/%' ORDER BY updated_at ASC"
    )
    .all() as unknown as InboxScanRow[];

  const items: InboxTriageItem[] = [];
  const ring0 = ctx.index.palace.config.registry.get('ring0');
  for (const row of rows) {
    const doc = ctx.index.palace.readDocument('ring0', row.rel_path);
    const targetZone = defaultZoneForType(doc.frontmatter.type);
    const gateRes = await ctx.gatePipeline.run(
      buildGateContext(ctx, {
        action: 'validate',
        mount: ring0,
        relPath: `${targetZone}/${path.posix.basename(doc.rel_path)}`,
        frontmatter: { ...doc.frontmatter, status: 'active' },
        body: doc.body,
        humanConfirmed: true,
        skipSnapshot: true,
      })
    );
    const probe = await probeIngest(ctx, {
      title: doc.frontmatter.title,
      summary: doc.frontmatter.summary,
      body: doc.body,
      type: doc.frontmatter.type,
      ...(doc.frontmatter.tags ? { tags: doc.frontmatter.tags } : {}),
    });
    const dupes = probe.similar_matches.filter((m) => m.doc_key !== doc.doc_key);
    items.push({
      doc_key: doc.doc_key,
      rel_path: doc.rel_path,
      title: doc.frontmatter.title,
      type: doc.frontmatter.type as DocType,
      updated: doc.frontmatter.updated,
      sha256: doc.sha256,
      gate_passed: gateRes.verdict.passed,
      gate_blocked_by: gateRes.verdict.blocked_by,
      gate_warnings: gateRes.verdict.warnings,
      duplicate_candidates: dupes,
    });
  }
  return items;
}

async function applySingleInboxDecision(
  ctx: CuratorContext,
  item: InboxTriageDecisionInput
): Promise<{ readonly affectedKey: string; readonly snapshotId: string }> {
  const target = await resolveTargetDocument(ctx, item.target_id);
  if (target.doc.sha256 !== item.expected_sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${target.doc.doc_key}`, {
      expected_sha256: item.expected_sha256,
      actual_sha256: target.doc.sha256,
    });
  }

  if (item.decision === 'reject') {
    const ret = await executeRetire(ctx, {
      target_id: target.doc.doc_key,
      expected_sha256: item.expected_sha256,
      retire_mode: 'trash',
      human_confirmed: item.human_confirmed ?? true,
      ...(item.owner_override !== undefined ? { owner_override: item.owner_override } : {}),
    });
    return { affectedKey: ret.doc_key, snapshotId: ret.snapshot_id };
  }

  if (item.decision === 'merge') {
    if (!item.merge_into_id) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Inbox merge decision requires merge_into_id');
    }
    const primary = await resolveTargetDocument(ctx, item.merge_into_id);
    const mergedBody = `${primary.doc.body.trimEnd()}\n\n<!-- Merged from ${target.doc.doc_key} -->\n${target.doc.body.trim()}\n`;
    const mergedFm: CoreFrontmatter = {
      ...primary.doc.frontmatter,
      updated: todayIsoDate(ctx.now()),
    };
    const upd = await executeUpdate(ctx, {
      targetId: primary.doc.doc_key,
      expectedSha256: primary.doc.sha256,
      frontmatter: mergedFm,
      body: mergedBody,
      humanConfirmed: item.human_confirmed ?? true,
      ...(item.owner_override !== undefined ? { ownerOverride: item.owner_override } : {}),
    });
    await executeRetire(ctx, {
      target_id: target.doc.doc_key,
      expected_sha256: item.expected_sha256,
      retire_mode: 'archive',
      human_confirmed: true,
    });
    return { affectedKey: upd.doc_key, snapshotId: upd.snapshot_id };
  }

  if (item.human_confirmed === false) {
    throw new PcosError('PCOS_ERR_GATED_RW_DENIED', 'Inbox promotion requires human confirmation');
  }
  let currentSha = item.expected_sha256;
  let docType = target.doc.frontmatter.type;
  if (item.decision === 'edit' && (item.edited_frontmatter || item.edited_body !== undefined)) {
    const built = buildCoreFrontmatter(
      { ...(target.doc.frontmatter as unknown as Record<string, unknown>), ...(item.edited_frontmatter ?? {}) },
      {
        id: target.doc.frontmatter.id,
        type: target.doc.frontmatter.type,
        title: target.doc.frontmatter.title,
        status: target.doc.frontmatter.status,
        updated: todayIsoDate(ctx.now()),
        summary: target.doc.frontmatter.summary,
      }
    );
    if (built.frontmatter.policy_level === 'hard-invariant' && item.owner_override !== true) {
      throw new PcosError('PCOS_ERR_INVARIANT_OVERRIDE', 'Promoting inbox card to hard-invariant requires owner_override');
    }
    const upd = await executeUpdate(ctx, {
      targetId: target.doc.doc_key,
      expectedSha256: currentSha,
      frontmatter: built.frontmatter,
      rawFrontmatter: built.rawMap,
      body: item.edited_body ?? target.doc.body,
      humanConfirmed: true,
      ...(item.owner_override !== undefined ? { ownerOverride: item.owner_override } : {}),
    });
    currentSha = upd.new_sha256;
    docType = built.frontmatter.type;
  } else if (target.doc.frontmatter.policy_level === 'hard-invariant' && item.owner_override !== true) {
    throw new PcosError('PCOS_ERR_INVARIANT_OVERRIDE', 'Promoting inbox card to hard-invariant requires owner_override');
  }

  const destZone = item.destination_zone ? resolveSafeZone(item.destination_zone) : defaultZoneForType(docType);
  const moved = await executeMove(ctx, {
    target_id: target.doc.doc_key,
    expected_sha256: currentSha,
    destination_zone: destZone,
    new_status: 'active',
    human_confirmed: true,
    ...(item.owner_override !== undefined ? { owner_override: item.owner_override } : {}),
  });
  return { affectedKey: moved.doc_key, snapshotId: moved.snapshot_id };
}

export async function triageInboxBatch(
  ctx: CuratorContext,
  decisions: readonly InboxTriageDecisionInput[] = [],
  dryRun = true
): Promise<InboxTriageBatchResult> {
  const candidates = await listInboxTriageCandidates(ctx);
  const incomingFiles = listIncomingInboxFiles(ctx);
  if (dryRun || decisions.length === 0) {
    return {
      dry_run: true,
      candidates,
      applied_keys: [],
      incoming_files: incomingFiles,
      snapshot_ids: [],
    };
  }
  const appliedKeys: string[] = [];
  const snapshotIds: string[] = [];
  for (const decision of decisions) {
    const out = await applySingleInboxDecision(ctx, decision);
    appliedKeys.push(out.affectedKey);
    if (out.snapshotId) snapshotIds.push(out.snapshotId);
  }
  return {
    dry_run: false,
    candidates,
    applied_keys: appliedKeys,
    incoming_files: incomingFiles,
    snapshot_ids: snapshotIds,
  };
}
