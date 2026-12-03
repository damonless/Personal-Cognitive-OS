import {
  PcosError,
  type CoreFrontmatter,
  type PolicyLevel,
  type QualifiedId,
} from '@pcos/contracts';
import { computeSha256, resolveContainedPath } from '@pcos/palace-fs';
import { recordPreferenceChange } from '@pcos/telemetry';
import {
  buildCoreFrontmatter,
  extractBareId,
  resolveTargetDocument,
  sanitizeSlugId,
  todayIsoDate,
} from './context.js';
import { executeSupersede } from './evolution.js';
import {
  listActivePreferenceDocs,
  syncPreferencesToHosts,
  writePreferenceCard,
} from './preferences.js';
import type {
  CuratorContext,
  PreferenceConflictCandidate,
  ResolvePrefConflictInput,
  ResolvePrefConflictResult,
} from './types.js';

const POSITIVE_CUES = ['always', 'must', 'prefer', 'use', 'enable', '统一', '必须', '优先', '坚持', '启用'];
const NEGATIVE_CUES = ['never', 'forbid', 'avoid', 'disable', 'ban', '禁止', '不要', '切勿', '严禁', '禁用'];

function tokenizeDirective(text: string): Set<string> {
  const stop = new Set(['the', 'and', 'for', 'with', 'use', 'always', 'never', 'must', 'prefer', 'avoid', '统一', '必须', '不要', '禁止']);
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/u)
      .filter((t) => t.length >= 2 && !stop.has(t))
  );
}

function detectPolarity(text: string): 'positive' | 'negative' | 'neutral' {
  const lower = text.toLowerCase();
  const hasPos = POSITIVE_CUES.some((c) => lower.includes(c));
  const hasNeg = NEGATIVE_CUES.some((c) => lower.includes(c));
  if (hasNeg && !hasPos) return 'negative';
  if (hasPos && !hasNeg) return 'positive';
  return 'neutral';
}

function tokenOverlapRatio(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let hits = 0;
  for (const t of a) if (b.has(t)) hits += 1;
  return hits / Math.min(a.size, b.size);
}

function readScopeCondition(fm: CoreFrontmatter): string | undefined {
  const bucket = fm.ext?.['preference'];
  if (!bucket) return undefined;
  const scope = bucket['scope'];
  return typeof scope === 'string' && scope.trim() ? scope.trim() : undefined;
}

function readConflictKey(fm: CoreFrontmatter): string | undefined {
  const bucket = fm.ext?.['preference'];
  if (!bucket) return undefined;
  const key = bucket['conflict_key'] ?? bucket['topic'];
  return typeof key === 'string' && key.trim() ? key.trim().toLowerCase() : undefined;
}

/**
 * Detect conflicting active `10-Self/` preferences via ID collision, `conflict_key`,
 * opposite directive polarity, or strong topic overlap.
 */
export function detectPreferenceConflicts(
  ctx: CuratorContext,
  incomingFm: CoreFrontmatter,
  incomingBody: string,
  ignoreDocKey?: QualifiedId
): PreferenceConflictCandidate[] {
  const activeDocs = listActivePreferenceDocs(ctx);
  const inText = `${incomingFm.title} ${incomingFm.summary} ${incomingBody}`;
  const inTokens = tokenizeDirective(`${incomingFm.title} ${incomingFm.summary} ${(incomingFm.tags ?? []).join(' ')}`);
  const inPolarity = detectPolarity(inText);
  const inKey = readConflictKey(incomingFm);
  const inScope = readScopeCondition(incomingFm);
  const conflicts: PreferenceConflictCandidate[] = [];

  for (const existing of activeDocs) {
    if (ignoreDocKey && existing.doc_key === ignoreDocKey) continue;
    const exScope = readScopeCondition(existing.frontmatter);
    if (inScope && exScope && inScope !== exScope) continue;

    const exText = `${existing.frontmatter.title} ${existing.frontmatter.summary} ${existing.body}`;
    const exTokens = tokenizeDirective(
      `${existing.frontmatter.title} ${existing.frontmatter.summary} ${(existing.frontmatter.tags ?? []).join(' ')}`
    );
    const exPolarity = detectPolarity(exText);
    const exKey = readConflictKey(existing.frontmatter);

    let reason: string | null = null;
    if (existing.frontmatter.id === incomingFm.id) {
      reason = 'same_preference_id';
    } else if (inKey && exKey && inKey === exKey) {
      reason = `shared_conflict_key:${inKey}`;
    } else {
      const overlap = tokenOverlapRatio(inTokens, exTokens);
      if (overlap >= 0.4 && inPolarity !== 'neutral' && exPolarity !== 'neutral' && inPolarity !== exPolarity) {
        reason = 'opposite_directive_polarity';
      } else if (overlap >= 0.65 && existing.body.trim() !== incomingBody.trim()) {
        reason = 'competing_topic_directive';
      }
    }

    if (reason) {
      conflicts.push({
        doc_key: existing.doc_key,
        rel_path: existing.rel_path,
        title: existing.frontmatter.title,
        summary: existing.frontmatter.summary,
        policy_level: (existing.frontmatter.policy_level ?? 'default-preference') as PolicyLevel,
        sha256: existing.sha256,
        reason,
      });
    }
  }
  return conflicts;
}

/**
 * 3-Way preference conflict resolution (H4-A):
 * `overwrite` (auto-writes `supersedes`), `keep_old` (no-op), or `coexist_scoped` (adds scoped rule).
 */
export async function resolvePreferenceConflict(
  ctx: CuratorContext,
  input: ResolvePrefConflictInput
): Promise<ResolvePrefConflictResult> {
  const existing = await resolveTargetDocument(ctx, input.existing_doc_key);
  const expectedSha = input.expected_sha256 ?? existing.doc.sha256;
  if (expectedSha !== existing.doc.sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${existing.doc.doc_key}`, {
      expected_sha256: expectedSha,
      actual_sha256: existing.doc.sha256,
    });
  }

  if (input.conflict_choice === 'keep_old') {
    return { choice: 'keep_old', active_doc_keys: [existing.doc.doc_key], host_sync_count: 0 };
  }

  const nowDate = todayIsoDate(ctx.now());
  const rawIncoming = { ...input.incoming_frontmatter };
  const baseSlug = sanitizeSlugId(
    typeof rawIncoming['id'] === 'string' ? rawIncoming['id'] : existing.doc.frontmatter.id,
    input.incoming_body
  );

  if (input.conflict_choice === 'overwrite') {
    const newId =
      baseSlug === existing.doc.frontmatter.id
        ? sanitizeSlugId(`${baseSlug}-v-${computeSha256(input.incoming_body).slice(0, 6)}`, input.incoming_body)
        : baseSlug;
    const { frontmatter, rawMap } = buildCoreFrontmatter(
      { ...rawIncoming, id: newId },
      {
        id: newId,
        type: 'preference',
        title: typeof rawIncoming['title'] === 'string' ? rawIncoming['title'] : existing.doc.frontmatter.title,
        status: 'active',
        updated: nowDate,
        summary: input.incoming_body.slice(0, 120),
        visibility: 'personal',
        editable: 'human-owned',
        policy_level: 'default-preference',
      }
    );
    const supRes = await executeSupersede(ctx, {
      mountId: 'ring0',
      newRelPath: `10-Self/${newId}.md`,
      newFrontmatter: frontmatter,
      newRawFrontmatter: rawMap,
      newBody: input.incoming_body,
      supersedesId: existing.doc.doc_key,
      expectedSha256: expectedSha,
      sourceChannel: 'explicit_preference',
      humanConfirmed: true,
      ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
    });
    const newAbsPath = resolveContainedPath(existing.mount.root_path, supRes.rel_path).absPath;
    const prefRec = recordPreferenceChange(ctx.telemetry, {
      pref_key: supRes.doc_key,
      target_path: newAbsPath,
      doc_key: supRes.doc_key,
      snapshot_id: supRes.snapshot_id,
      ts: ctx.now().toISOString(),
    });
    const hostSyncCount = await syncPreferencesToHosts(ctx);
    return {
      choice: 'overwrite',
      active_doc_keys: [supRes.doc_key],
      superseded_doc_key: existing.doc.doc_key,
      undo_id: prefRec.undo_id,
      snapshot_id: prefRec.snapshot_id,
      host_sync_count: hostSyncCount,
    };
  }

  const scopeText = input.scope_condition?.trim() || 'scoped-context';
  const scopedId =
    baseSlug === existing.doc.frontmatter.id
      ? sanitizeSlugId(`${baseSlug}-${sanitizeSlugId(scopeText, scopeText).slice(0, 16)}`, `${baseSlug}:${scopeText}`)
      : baseSlug;
  const prevExt = (rawIncoming['ext'] as Record<string, Record<string, unknown>> | undefined) ?? {};
  const prevPrefExt = prevExt['preference'] ?? {};
  const scopedExt = { ...prevExt, preference: { ...prevPrefExt, scope: scopeText } };
  const scopedBody = input.incoming_body.includes('## Scope Condition')
    ? input.incoming_body
    : `${input.incoming_body.trimEnd()}\n\n## Scope Condition\nApplies when: ${scopeText}\n`;

  const { frontmatter, rawMap } = buildCoreFrontmatter(
    { ...rawIncoming, id: scopedId, ext: scopedExt },
    {
      id: scopedId,
      type: 'preference',
      title: `${typeof rawIncoming['title'] === 'string' ? rawIncoming['title'] : existing.doc.frontmatter.title} (${scopeText})`.slice(0, 160),
      status: 'active',
      updated: nowDate,
      summary: `${scopeText}: ${input.incoming_body}`.slice(0, 120),
      visibility: 'personal',
      editable: 'human-owned',
      policy_level: 'default-preference',
    }
  );
  const outcome = await writePreferenceCard(ctx, {
    frontmatter,
    rawFrontmatter: rawMap,
    body: scopedBody,
    relPath: `10-Self/${extractBareId(scopedId)}.md`,
    humanConfirmed: true,
    ...(input.owner_override !== undefined ? { ownerOverride: input.owner_override } : {}),
  });
  return {
    choice: 'coexist_scoped',
    active_doc_keys: [existing.doc.doc_key, outcome.doc_key],
    undo_id: outcome.undo_id,
    snapshot_id: outcome.snapshot_id,
    host_sync_count: outcome.host_sync_count,
  };
}
