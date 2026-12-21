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

function readExtStr(fm: Record<string, unknown>, ns: string, key: string): string | undefined {
  const ext = fm['ext'];
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return undefined;
  const bucket = (ext as Record<string, unknown>)[ns];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return undefined;
  const val = (bucket as Record<string, unknown>)[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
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
  const reqRel = op.target_rel_path ?? readExtStr(rawFm, 'routing', 'rel_path');
  const reqZone = op.target_zone ?? readExtStr(rawFm, 'routing', 'zone');
  const projSlug = op.project_slug ?? input.project_slug;
  const route = routeAuthority({
    source_channel: input.source_channel, target_mount: mount.id, mount, doc_id: docId, frontmatter: rawFm,
    ...(reqRel !== undefined ? { requested_rel_path: reqRel } : {}),
    ...(reqZone !== undefined ? { requested_zone: reqZone } : {}),
    ...(projSlug !== undefined ? { project_slug: projSlug } : {}),
    auto_confirm: true,
  });
  const targetMount = ctx.index.palace.config.registry.get(route.target_mount);
  const createFm = input.source_channel === 'ai_distilled' ? { ...rawFm, status: 'inbox' } : rawFm;
  const { frontmatter: baseFm, rawMap } = buildCoreFrontmatter(createFm, {
    id: docId, type: supersededTarget ? supersededTarget.doc.frontmatter.type : defaultType,
    title: fallbackTitle, status: input.source_channel === 'ai_distilled' ? 'inbox' : 'active',
    updated: nowDate, summary: makeFallbackSummary(rawBody, fallbackTitle),
    visibility: targetMount.visibility,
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

/**
 * Atomic multi-card batch fusion for `pcos_propose(operations[])` (ADR-0002 D4).
 * Previews all operations in one `pending_confirmation` response when `auto_confirm !== true`.
 * Writes all operations atomically with full rollback on any mid-batch failure.
 */
export async function proposeBatch(ctx: CuratorContext, input: ProposeInput): Promise<ProposeOutput> {
  const ops = input.operations ?? [];
  const nowDate = todayIsoDate(ctx.now());
  const prepared: PreparedBatchOp[] = [];
  for (const op of ops) prepared.push(await prepareBatchOp(ctx, input, op, nowDate));

  const combinedBody = prepared.map((p) => p.body).join('\n\n');
  const warnings: string[] = [];
  const domainCounts = new Map<string, number>();
  for (const p of prepared) {
    if (!domainCounts.has(p.mount.id)) domainCounts.set(p.mount.id, countActiveDomainCards(ctx, p.mount.id));
    const dryGate = await ctx.gatePipeline.run(
      buildGateContext(ctx, {
        action: p.op.op === 'update' ? 'update' : 'create',
        mount: p.mount, relPath: p.relPath, frontmatter: p.frontmatter, rawFrontmatter: p.rawMap, body: p.body,
        sourceChannel: input.source_channel, humanConfirmed: input.source_channel !== 'ai_distilled' || input.auto_confirm === true, skipSnapshot: true,
        ...(p.expectedSha256 ? { expectedSha256: p.expectedSha256 } : {}),
        ...(p.existingTarget ? { existingDoc: toExistingState(p.existingTarget.doc) } : {}),
        ...(p.supersededTarget ? { supersededDoc: toExistingState(p.supersededTarget.doc) } : {}),
        ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
        ...(input.fact_ledger ? { factLedger: input.fact_ledger, batchCombinedBody: combinedBody, existingDomainCardCount: domainCounts.get(p.mount.id) ?? 0 } : {}),
      })
    );
    assertGatePassed(dryGate);
    warnings.push(...dryGate.verdict.warnings);
  }

  const affectedKeys = prepared.map((p) => p.docKey);
  const batchPreview = prepared.map((p) => p.preview);
  if (input.source_channel !== 'ai_distilled' && input.auto_confirm !== true) {
    return {
      status: 'pending_confirmation',
      ...(affectedKeys[0] ? { doc_key: affectedKeys[0] } : {}),
      affected_keys: affectedKeys,
      batch_preview: batchPreview,
      gate_verdict: { passed: true, blocked_by: [], warnings },
    };
  }

  const backups = new Map<string, Buffer | null>();
  const capture = (absPath: string): void => {
    if (!backups.has(absPath)) backups.set(absPath, fs.existsSync(absPath) ? fs.readFileSync(absPath) : null);
  };
  const snapIds: string[] = [];
  const dirtyHints: { mountId: string; relPath: string }[] = [];
  try {
    for (const p of prepared) {
      capture(p.absPath);
      const g = await ctx.gatePipeline.run(
        buildGateContext(ctx, {
          action: p.op.op === 'update' ? 'update' : 'create',
          mount: p.mount, relPath: p.relPath, frontmatter: p.frontmatter, rawFrontmatter: p.rawMap, body: p.body,
          sourceChannel: input.source_channel, humanConfirmed: true,
          ...(p.expectedSha256 ? { expectedSha256: p.expectedSha256 } : {}),
          ...(p.existingTarget ? { existingDoc: toExistingState(p.existingTarget.doc) } : {}),
          ...(p.supersededTarget ? { supersededDoc: toExistingState(p.supersededTarget.doc) } : {}),
          ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
          ...(input.fact_ledger ? { factLedger: input.fact_ledger, batchCombinedBody: combinedBody, existingDomainCardCount: domainCounts.get(p.mount.id) ?? 0 } : {}),
        })
      );
      assertGatePassed(g);
      if (g.snapshot_id) snapIds.push(g.snapshot_id);
      await ctx.index.palace.writeDocument({
        mountId: p.mount.id, relPath: p.relPath, frontmatter: p.frontmatter, body: p.body,
        ...(p.createOnly ? { createOnly: true } : { expectedSha256: p.expectedSha256! }),
      });
      dirtyHints.push({ mountId: p.mount.id, relPath: p.relPath });
      if (p.supersededTarget) {
        capture(p.supersededTarget.absPath);
        await ctx.index.palace.writeDocument({
          mountId: p.supersededTarget.mount.id, relPath: p.supersededTarget.doc.rel_path,
          frontmatter: { ...p.supersededTarget.doc.frontmatter, status: 'superseded', updated: nowDate },
          body: p.supersededTarget.doc.body, expectedSha256: p.expectedSha256!,
        });
        dirtyHints.push({ mountId: p.supersededTarget.mount.id, relPath: p.supersededTarget.doc.rel_path });
      }
    }
    await ctx.index.sync({ dirtyHints });
    if (prepared.some((p) => p.mount.id === 'ring0' && p.relPath.startsWith('10-Self/'))) await syncPreferencesToHosts(ctx);
  } catch (err) {
    for (const [absPath, prev] of backups.entries()) {
      if (prev === null) { if (fs.existsSync(absPath)) fs.unlinkSync(absPath); }
      else fs.writeFileSync(absPath, prev);
    }
    await rollbackSnapshotsSafe(ctx, snapIds);
    throw err;
  }

  return {
    status: input.source_channel === 'ai_distilled' ? 'quarantined_inbox' : 'applied',
    ...(affectedKeys[0] ? { doc_key: affectedKeys[0] } : {}),
    affected_keys: affectedKeys,
    batch_preview: batchPreview,
    ...(snapIds[0] ? { snapshot_id: snapIds[0] } : {}),
    gate_verdict: { passed: true, blocked_by: [], warnings },
  };
}
