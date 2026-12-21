import {
  PcosError,
  isPcosError,
  validateMcpToolInput,
  type CatalogCard4Line,
  type DocType,
  type GateVerdict,
  type ProposeInput,
  type ProposeOutput,
} from '@pcos/contracts';
import { assertGatePassed } from '@pcos/gatekeeper';
import { extractFirstCodeAnchorRepoId, resolveMountForPropose } from '@pcos/palace-fs';
import {
  buildCoreFrontmatter, buildGateContext, countActiveDomainCards, extractBareId,
  makeFallbackSummary, makeFallbackTitle, resolveTargetDocument, sanitizeSlugId, todayIsoDate,
} from './context.js';
import { executeCreate, executeSupersede, executeUpdate } from './evolution.js';
import { probeIngest, routeAuthority } from './librarian.js';
import { detectPreferenceConflicts } from './pref-conflict.js';
import { syncPreferencesToHosts, writePreferenceCard } from './preferences.js';
import { proposeBatch } from './propose-batch.js';
import type { CuratorContext } from './types.js';

function readExtString(fm: Record<string, unknown> | undefined, ns: string, key: string): string | undefined {
  const ext = fm?.['ext'];
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return undefined;
  const bucket = (ext as Record<string, unknown>)[ns];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return undefined;
  const val = (bucket as Record<string, unknown>)[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

function rejectedPropose(err: PcosError, warnings: readonly string[] = []): ProposeOutput {
  const gateName = err.code === 'PCOS_ERR_CONFLICT_SHA256'
    ? 'evidence-lock-gate'
    : err.code === 'PCOS_ERR_GATE_1_5_ABSTRACTION'
      ? 'abstraction-gate'
      : err.code === 'PCOS_ERR_REDOS_REJECTED'
        ? 'redos-gate'
        : err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
          ? 'confidentiality-gate'
          : err.message.startsWith('fidelity-gate')
            ? 'fidelity-gate'
            : 'mount-authority-gate';
  return {
    status: 'rejected',
    gate_verdict: { passed: false, blocked_by: [gateName], warnings },
    error: err.toErrorEnvelope(),
  };
}

function resolveDocIdForPropose(input: ProposeInput, body: string): string {
  const rawId = input.frontmatter?.['id'];
  if (typeof rawId === 'string' && rawId.trim()) return rawId.trim();
  if (input.target_id) return extractBareId(input.target_id);
  const title = typeof input.frontmatter?.['title'] === 'string' ? input.frontmatter['title'] : makeFallbackTitle(body, 'entry');
  return sanitizeSlugId(title, body);
}

async function proposeUpdate(
  ctx: CuratorContext,
  input: ProposeInput,
  rawFm: Record<string, unknown>,
  docId: string,
  nowDate: string,
  contrastiveEvidence?: string
): Promise<ProposeOutput> {
  const existing = await resolveTargetDocument(ctx, input.target_id!);
  const nextRawFm = input.source_channel === 'ai_distilled' ? { ...rawFm, status: 'inbox' } : rawFm;
  const { frontmatter, rawMap } = buildCoreFrontmatter(
    { ...(existing.doc.frontmatter as unknown as Record<string, unknown>), ...nextRawFm, id: existing.doc.frontmatter.id },
    {
      id: docId,
      type: existing.doc.frontmatter.type,
      title: existing.doc.frontmatter.title,
      status: input.source_channel === 'ai_distilled' ? 'inbox' : existing.doc.frontmatter.status,
      updated: nowDate,
      summary: existing.doc.frontmatter.summary,
    }
  );
  if (input.source_channel === 'explicit_preference' && existing.doc.zone === '10-Self') {
    const prefRes = await writePreferenceCard(ctx, {
      frontmatter,
      rawFrontmatter: rawMap,
      body: input.body ?? existing.doc.body,
      relPath: existing.doc.rel_path,
      expectedSha256: input.expected_sha256!,
      isUpdate: true,
      humanConfirmed: true,
      ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    });
    return {
      status: 'applied',
      doc_key: prefRes.doc_key,
      new_sha256: prefRes.new_sha256,
      snapshot_id: prefRes.snapshot_id,
      undo_id: prefRes.undo_id,
      gate_verdict: { passed: true, blocked_by: [], warnings: prefRes.warnings },
    };
  }

  const out = await executeUpdate(ctx, {
    targetId: existing.doc.doc_key,
    expectedSha256: input.expected_sha256!,
    frontmatter,
    rawFrontmatter: rawMap,
    body: input.body ?? existing.doc.body,
    sourceChannel: input.source_channel,
    humanConfirmed: input.source_channel !== 'ai_distilled' || input.auto_confirm === true,
    ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    ...(contrastiveEvidence !== undefined ? { contrastiveEvidence } : {}),
    ...(input.fact_ledger !== undefined ? { factLedger: input.fact_ledger } : {}),
  });
  return {
    status: 'applied',
    doc_key: out.doc_key,
    new_sha256: out.new_sha256,
    snapshot_id: out.snapshot_id,
    gate_verdict: { passed: true, blocked_by: [], warnings: out.warnings },
  };
}

async function proposeSupersede(
  ctx: CuratorContext,
  input: ProposeInput,
  rawFm: Record<string, unknown>,
  body: string,
  explicitMountId: string | undefined,
  docId: string,
  nowDate: string,
  requestedRelPath?: string,
  requestedZone?: string,
  contrastiveEvidence?: string,
  projectSlug?: string
): Promise<ProposeOutput> {
  const oldTarget = await resolveTargetDocument(ctx, input.supersedes_id!);
  const mountId = explicitMountId ?? oldTarget.mount.id;
  const targetMount = ctx.index.palace.config.registry.get(mountId);
  const route = routeAuthority({
    source_channel: input.source_channel,
    target_mount: mountId,
    mount: targetMount,
    doc_id: docId,
    frontmatter: rawFm,
    ...(requestedRelPath !== undefined ? { requested_rel_path: requestedRelPath } : {}),
    ...(requestedZone !== undefined ? { requested_zone: requestedZone } : {}),
    ...(projectSlug !== undefined ? { project_slug: projectSlug } : {}),
    auto_confirm: true,
  });
  const nextRawFm = input.source_channel === 'ai_distilled' ? { ...rawFm, status: 'inbox' } : rawFm;
  const fallbackTitle = makeFallbackTitle(body, docId);
  const { frontmatter, rawMap } = buildCoreFrontmatter(nextRawFm, {
    id: docId,
    type: oldTarget.doc.frontmatter.type,
    title: fallbackTitle,
    status: route.effective_status,
    updated: nowDate,
    summary: makeFallbackSummary(body, fallbackTitle),
    visibility: oldTarget.mount.visibility,
    editable: oldTarget.doc.frontmatter.editable ?? 'human-owned',
    policy_level: 'default-preference',
  });
  const out = await executeSupersede(ctx, {
    mountId: route.target_mount,
    newRelPath: route.target_rel_path,
    newFrontmatter: frontmatter,
    newRawFrontmatter: rawMap,
    newBody: body,
    supersedesId: oldTarget.doc.doc_key,
    expectedSha256: input.expected_sha256!,
    sourceChannel: input.source_channel,
    humanConfirmed: input.source_channel !== 'ai_distilled' || input.auto_confirm === true,
    ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    ...(contrastiveEvidence !== undefined ? { contrastiveEvidence } : {}),
    ...(input.fact_ledger !== undefined ? { factLedger: input.fact_ledger } : {}),
  });
  if (input.source_channel === 'explicit_preference' && route.target_mount === 'ring0') {
    await syncPreferencesToHosts(ctx);
  }
  return {
    status: 'applied',
    doc_key: out.doc_key,
    new_sha256: out.new_sha256,
    snapshot_id: out.snapshot_id,
    gate_verdict: { passed: true, blocked_by: [], warnings: out.warnings },
  };
}

async function proposeCreate(ctx: CuratorContext, input: ProposeInput): Promise<ProposeOutput> {
  const body = input.body ?? '';
  const rawFm = { ...(input.frontmatter ?? {}) };
  const docId = resolveDocIdForPropose(input, body);
  const nowDate = todayIsoDate(ctx.now());
  const requestedRelPath = input.target_rel_path ?? readExtString(rawFm, 'routing', 'rel_path');
  const requestedZone = input.target_zone ?? readExtString(rawFm, 'routing', 'zone');
  const repoId = input.repo_id ?? extractFirstCodeAnchorRepoId(rawFm);
  const resolvedMount = resolveMountForPropose(ctx.index.palace.config.registry, {
    ...(input.target_mount !== undefined ? { explicitMount: input.target_mount } : {}),
    ...(repoId !== undefined ? { repoId } : {}),
  });
  const projectSlug = input.project_slug ?? readExtString(rawFm, 'routing', 'project_slug');
  const contrastiveEvidence = readExtString(rawFm, 'memory', 'evidence');

  const route = routeAuthority({
    source_channel: input.source_channel,
    target_mount: resolvedMount.id,
    mount: resolvedMount,
    doc_id: docId,
    frontmatter: rawFm,
    ...(requestedRelPath !== undefined ? { requested_rel_path: requestedRelPath } : {}),
    ...(requestedZone !== undefined ? { requested_zone: requestedZone } : {}),
    ...(input.auto_confirm !== undefined ? { auto_confirm: input.auto_confirm } : {}),
    ...(projectSlug !== undefined ? { project_slug: projectSlug } : {}),
  });

  const mount = ctx.index.palace.config.registry.get(route.target_mount);
  const defaultType: DocType =
    input.source_channel === 'explicit_preference'
      ? 'preference'
      : input.source_channel === 'verified_code_memory'
        ? 'memory'
        : input.source_channel === 'ai_distilled'
          ? 'inbox'
          : 'research';
  const fallbackTitle = makeFallbackTitle(body, docId);
  const createRawFm = input.source_channel === 'ai_distilled' ? { ...rawFm, status: 'inbox' } : rawFm;
  const { frontmatter, rawMap } = buildCoreFrontmatter(createRawFm, {
    id: docId,
    type: defaultType,
    title: fallbackTitle,
    status: route.effective_status,
    updated: nowDate,
    summary: makeFallbackSummary(body, fallbackTitle),
    visibility: mount.visibility,
    editable: input.source_channel === 'ai_distilled' ? 'agent-managed' : 'human-owned',
    policy_level: 'default-preference',
  });

  if (input.source_channel === 'explicit_preference') {
    const conflicts = detectPreferenceConflicts(ctx, frontmatter, body);
    if (conflicts.length > 0) {
      const verdict: GateVerdict = {
        passed: true,
        blocked_by: [],
        warnings: conflicts.map(
          (c) => `Preference conflict with ${c.doc_key} (${c.reason}): choose overwrite | keep_old | coexist_scoped`
        ),
      };
      return {
        status: 'conflict_prompt',
        doc_key: `${route.target_mount}:${frontmatter.id}`,
        gate_verdict: verdict,
      };
    }
    const prefRes = await writePreferenceCard(ctx, {
      mountId: route.target_mount,
      frontmatter,
      rawFrontmatter: rawMap,
      body,
      relPath: route.target_rel_path,
      humanConfirmed: true,
      ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    });
    return {
      status: 'applied',
      doc_key: prefRes.doc_key,
      new_sha256: prefRes.new_sha256,
      snapshot_id: prefRes.snapshot_id,
      undo_id: prefRes.undo_id,
      gate_verdict: { passed: true, blocked_by: [], warnings: prefRes.warnings },
    };
  }

  let catalogCard: CatalogCard4Line | undefined;
  if (input.source_channel === 'human_fed' || input.source_channel === 'ai_distilled') {
    const probe = await probeIngest(ctx, {
      title: frontmatter.title,
      summary: frontmatter.summary,
      body,
      type: frontmatter.type,
      ...(frontmatter.tags ? { tags: frontmatter.tags } : {}),
      target_rel_path: route.target_rel_path,
      ...(frontmatter.links ? { links: frontmatter.links } : {}),
    });
    catalogCard = probe.catalog_card;
  }

  if (input.source_channel === 'human_fed' && route.requires_confirmation) {
    const dryGate = await ctx.gatePipeline.run(
      buildGateContext(ctx, {
        action: 'create',
        mount,
        relPath: route.target_rel_path,
        frontmatter,
        rawFrontmatter: rawMap,
        body,
        sourceChannel: 'human_fed',
        humanConfirmed: false,
        ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
        ...(input.fact_ledger ? { factLedger: input.fact_ledger, existingDomainCardCount: countActiveDomainCards(ctx, mount.id) } : {}),
        skipSnapshot: true,
      })
    );
    assertGatePassed(dryGate);
    return {
      status: 'pending_confirmation',
      doc_key: `${route.target_mount}:${frontmatter.id}`,
      ...(catalogCard !== undefined ? { catalog_card: catalogCard } : {}),
      gate_verdict: dryGate.verdict,
    };
  }

  const out = await executeCreate(ctx, {
    mountId: route.target_mount,
    relPath: route.target_rel_path,
    frontmatter,
    rawFrontmatter: rawMap,
    body,
    sourceChannel: input.source_channel,
    humanConfirmed: input.auto_confirm === true || input.source_channel !== 'human_fed',
    ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    ...(contrastiveEvidence !== undefined ? { contrastiveEvidence } : {}),
    ...(input.fact_ledger !== undefined ? { factLedger: input.fact_ledger } : {}),
  });

  return {
    status: route.quarantined_inbox ? 'quarantined_inbox' : 'applied',
    doc_key: out.doc_key,
    new_sha256: out.new_sha256,
    snapshot_id: out.snapshot_id,
    ...(catalogCard !== undefined ? { catalog_card: catalogCard } : {}),
    gate_verdict: { passed: true, blocked_by: [], warnings: out.warnings },
  };
}

export async function dispatchPropose(ctx: CuratorContext, input: ProposeInput): Promise<ProposeOutput> {
  const check = validateMcpToolInput('pcos_propose', input);
  if (!check.ok) {
    const msg = check.issues.map((i) => `${i.path}: ${i.message}`).join('; ');
    return rejectedPropose(new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid pcos_propose input: ${msg}`));
  }
  try {
    const valid = check.value;
    if (valid.operations && valid.operations.length > 0) {
      return await proposeBatch(ctx, valid);
    }
    const body = valid.body ?? '';
    const rawFm = { ...(valid.frontmatter ?? {}) };
    const docId = resolveDocIdForPropose(valid, body);
    const nowDate = todayIsoDate(ctx.now());
    const contrastiveEvidence = readExtString(rawFm, 'memory', 'evidence');
    if (valid.op === 'update') {
      return await proposeUpdate(ctx, valid, rawFm, docId, nowDate, contrastiveEvidence);
    }
    if (valid.op === 'supersede') {
      return await proposeSupersede(
        ctx,
        valid,
        rawFm,
        body,
        valid.target_mount,
        docId,
        nowDate,
        valid.target_rel_path ?? readExtString(rawFm, 'routing', 'rel_path'),
        valid.target_zone ?? readExtString(rawFm, 'routing', 'zone'),
        contrastiveEvidence,
        valid.project_slug ?? readExtString(rawFm, 'routing', 'project_slug')
      );
    }
    return await proposeCreate(ctx, valid);
  } catch (err) {
    if (isPcosError(err)) return rejectedPropose(err);
    throw err;
  }
}
