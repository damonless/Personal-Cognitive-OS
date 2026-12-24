import { verifyCardFreshnessAsync, type BranchMismatchInfo } from '@pcos/anchor-ast';
import type { CodeAnchor, DecayMode, DocStatus } from '@pcos/contracts';
import { computeSha256 } from '@pcos/palace-fs';
import { getBatchDocRecallStats, type BatchDocRecallStats } from '@pcos/telemetry';
import { evaluateSemanticOverlap, tokenizeSemantic } from './dedup-scoring.js';
import { findBrokenLinksWithIndex, findCrossRingDependencies } from './link-index.js';
import type {
  AnchorAuditFinding, CuratorContext, DecayAuditFinding, DecayAuditOptions,
  DedupClusterFinding, DedupScanOptions, HealthScoreReport, MountHealthStats, ReadonlyMountHealthStats,
} from './types.js';

const MS_PER_DAY = 86_400_000;

interface DocScanRow {
  readonly doc_key: string; readonly mount_id: string; readonly doc_id: string; readonly rel_path: string;
  readonly zone: string; readonly type: string; readonly title: string; readonly status: string;
  readonly policy_level: string; readonly summary: string; readonly sha256: string;
  readonly updated_at: string; readonly has_code_anchors: number; readonly code_anchors_json: string;
}

function partitionMountIds(ctx: CuratorContext): { writable: Set<string>; readonly: Set<string> } {
  const writable = new Set<string>();
  const readonly = new Set<string>();
  for (const m of ctx.index.palace.config.registry.list()) {
    if (m.mode === 'ro') readonly.add(m.id);
    else writable.add(m.id);
  }
  return { writable, readonly };
}

function filterRowsByMounts(rows: readonly DocScanRow[], allowedMounts: ReadonlySet<string> | null): DocScanRow[] {
  if (!allowedMounts) return [...rows];
  return rows.filter((r) => allowedMounts.has(r.mount_id));
}

function evaluateDecayIdleDays(
  row: DocScanRow, recall: BatchDocRecallStats, decayDays: number, nowMs: number, mode: DecayMode, graceDays: number
): number | null {
  const updatedMs = Date.parse(row.updated_at);
  const rawRec = recall.last_recalled_at ? Date.parse(recall.last_recalled_at) : 0;
  const recalledMs = Number.isFinite(rawRec) && rawRec > 0 ? rawRec : 0;
  if (mode !== 'recall_only') {
    const lastActiveMs = Math.max(Number.isFinite(updatedMs) ? updatedMs : 0, recalledMs);
    const daysIdle = Math.floor((nowMs - lastActiveMs) / MS_PER_DAY);
    return daysIdle > decayDays && (recall.hit_count === 0 || (nowMs - recalledMs) / MS_PER_DAY > decayDays) ? daysIdle : null;
  }
  if (recall.hit_count > 0 && recalledMs > 0) {
    return (nowMs - recalledMs) / MS_PER_DAY > decayDays ? Math.floor((nowMs - recalledMs) / MS_PER_DAY) : null;
  }
  const rawSnap = recall.first_snapshot_at ? Date.parse(recall.first_snapshot_at) : 0;
  const firstSnapMs = Number.isFinite(rawSnap) && rawSnap > 0 ? rawSnap : 0;
  const validUpdMs = Number.isFinite(updatedMs) && updatedMs > 0 ? updatedMs : 0;
  const docOriginMs = firstSnapMs > 0 ? (validUpdMs > 0 && firstSnapMs - validUpdMs >= MS_PER_DAY ? validUpdMs : firstSnapMs) : validUpdMs;
  const observedSinceMs = docOriginMs > 0 ? (recalledMs > 0 ? Math.min(docOriginMs, recalledMs) : docOriginMs) : recalledMs;
  if (graceDays > 0 && observedSinceMs > 0 && nowMs - observedSinceMs < graceDays * MS_PER_DAY) return null;
  return observedSinceMs > 0 ? Math.max(0, Math.floor((nowMs - observedSinceMs) / MS_PER_DAY)) : decayDays + 1;
}

function scanDecayRows(
  ctx: CuratorContext, rows: readonly DocScanRow[], decayDays: number, nowMs: number, mode: DecayMode = 'activity', graceDays = 14
): DecayAuditFinding[] {
  const statsMap = getBatchDocRecallStats(ctx.telemetry, rows.map((r) => r.doc_key));
  const findings: DecayAuditFinding[] = [];
  for (const row of rows) {
    const recall = statsMap.get(row.doc_key) ?? {
      doc_key: row.doc_key, hit_count: 0, search_hit_count: 0, inspect_hit_count: 0, last_recalled_at: null, first_snapshot_at: null,
    };
    const daysIdle = evaluateDecayIdleDays(row, recall, decayDays, nowMs, mode, graceDays);
    if (daysIdle !== null) {
      findings.push({
        doc_key: row.doc_key, rel_path: row.rel_path, title: row.title, status: row.status as DocStatus,
        policy_level: row.policy_level as 'default-preference' | 'hard-invariant', updated_at: row.updated_at,
        last_recalled_at: recall.last_recalled_at, hit_count: recall.hit_count, days_idle: daysIdle,
        recommended_actions: ['keep', 'retire', 'demote'],
      });
    }
  }
  findings.sort((a, b) => b.days_idle - a.days_idle);
  return findings;
}

/**
 * Scan active (and optional draft) non-invariant cards idle beyond `decay_days` (default 180d).
 * Excludes read-only (`mode: ro`) mounts by default unless `options.include_ro` is true or `target_mount` is set.
 */
export async function runDecayAudit(
  ctx: CuratorContext,
  options: DecayAuditOptions = {}
): Promise<DecayAuditFinding[]> {
  await ctx.index.sync();
  if (options.target_mount !== undefined) ctx.index.palace.config.registry.get(options.target_mount);
  const decayDays = options.decay_days ?? ctx.index.palace.config.manifest.indexing.decay_audit_days ?? 180;
  const nowMs = ctx.now().getTime();
  const statuses = options.include_drafts ? "('active', 'draft')" : "('active')";
  const allRows = ctx.index.db.sqlite
    .prepare(
      `SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE policy_level != 'hard-invariant' AND status IN ${statuses}`
    )
    .all() as unknown as DocScanRow[];
  const rows =
    options.target_mount !== undefined
      ? filterRowsByMounts(allRows, new Set([options.target_mount]))
      : options.include_ro
        ? allRows
        : filterRowsByMounts(allRows, partitionMountIds(ctx).writable);
  return scanDecayRows(ctx, rows, decayDays, nowMs, options.decay_mode ?? 'activity', options.grace_days ?? 14);
}

function scanDedupRows(ctx: CuratorContext, rows: readonly DocScanRow[]): DedupClusterFinding[] {
  const bodyMap = new Map<string, string>();
  const bodyHashes = new Map<string, string>();
  const tokenMap = new Map<string, Set<string>>();
  for (const r of rows) {
    tokenMap.set(r.doc_key, tokenizeSemantic(`${r.title} ${r.summary}`));
    try {
      const doc = ctx.index.palace.readDocument(r.mount_id, r.rel_path);
      const trimmed = doc.body.trim();
      bodyMap.set(r.doc_key, trimmed);
      bodyHashes.set(r.doc_key, computeSha256(trimmed));
    } catch {
      bodyMap.set(r.doc_key, '');
      bodyHashes.set(r.doc_key, r.sha256);
    }
  }

  const findings: DedupClusterFinding[] = [];
  for (let i = 0; i < rows.length; i += 1) {
    const a = rows[i]!;
    for (let j = i + 1; j < rows.length; j += 1) {
      const b = rows[j]!;
      const sameBody = bodyHashes.get(a.doc_key) === bodyHashes.get(b.doc_key);
      if (sameBody || a.sha256 === b.sha256) {
        findings.push({
          primary_key: a.doc_key,
          duplicate_key: b.doc_key,
          match_kind: 'exact_sha256',
          similarity: 1.0,
          primary_rel_path: a.rel_path,
          duplicate_rel_path: b.rel_path,
        });
        continue;
      }
      if (a.title.trim().toLowerCase() === b.title.trim().toLowerCase()) {
        findings.push({
          primary_key: a.doc_key,
          duplicate_key: b.doc_key,
          match_kind: 'title_match',
          similarity: 0.95,
          primary_rel_path: a.rel_path,
          duplicate_rel_path: b.rel_path,
        });
        continue;
      }
      const overlap = evaluateSemanticOverlap(
        { title: a.title, summary: a.summary, body: bodyMap.get(a.doc_key) ?? '' },
        { title: b.title, summary: b.summary, body: bodyMap.get(b.doc_key) ?? '' },
        tokenMap.get(a.doc_key)!,
        tokenMap.get(b.doc_key)!
      );
      if (overlap.matched) {
        findings.push({
          primary_key: a.doc_key,
          duplicate_key: b.doc_key,
          match_kind: 'semantic_overlap',
          similarity: overlap.similarity,
          primary_rel_path: a.rel_path,
          duplicate_rel_path: b.rel_path,
        });
      }
    }
  }
  return findings;
}

export async function runDedupScan(
  ctx: CuratorContext,
  options: DedupScanOptions = {}
): Promise<DedupClusterFinding[]> {
  await ctx.index.sync();
  const allRows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE status IN ('active', 'draft', 'inbox')"
    )
    .all() as unknown as DocScanRow[];
  const { writable } = partitionMountIds(ctx);
  const rows = options.include_ro ? allRows : filterRowsByMounts(allRows, writable);
  return scanDedupRows(ctx, rows);
}

export async function verifyCodeAnchors(
  ctx: CuratorContext,
  docKey: string,
  anchors: readonly CodeAnchor[],
  options?: {
    readonly repoRoots?: Readonly<Record<string, string>>;
    readonly defaultRepoRoot?: string;
    readonly fallbackToDefaultRepo?: boolean;
  }
): Promise<{
  readonly overall_status: string;
  readonly has_drift: boolean;
  readonly stale_warnings: readonly string[];
  readonly branch_warnings: readonly string[];
  readonly branch_mismatches?: readonly BranchMismatchInfo[];
}> {
  const mergedRoots: Record<string, string> = {};
  if (ctx.repoRoots) {
    const entries = ctx.repoRoots instanceof Map ? [...ctx.repoRoots.entries()] : Object.entries(ctx.repoRoots);
    for (const [k, v] of entries) mergedRoots[k] = v;
  }
  if (options?.repoRoots) {
    for (const [k, v] of Object.entries(options.repoRoots)) mergedRoots[k] = v;
  }
  const report = await verifyCardFreshnessAsync(
    { doc_key: docKey, code_anchors: anchors },
    {
      ...(Object.keys(mergedRoots).length > 0 ? { repoRoots: mergedRoots } : {}),
      defaultRepoRoot: options?.defaultRepoRoot ?? ctx.defaultRepoRoot ?? ctx.palaceRoot,
      ...(options?.fallbackToDefaultRepo !== undefined ? { fallbackToDefaultRepo: options.fallbackToDefaultRepo } : {}),
    }
  );
  const branchMismatches = report.checks.map((c) => c.branch_mismatch).filter((m): m is BranchMismatchInfo => m !== undefined);
  return {
    overall_status: report.overall_status,
    has_drift: report.has_drift,
    stale_warnings: report.stale_warnings,
    branch_warnings: report.branch_warnings,
    ...(branchMismatches.length > 0 ? { branch_mismatches: branchMismatches } : {}),
  };
}

export async function runAnchorAudit(ctx: CuratorContext): Promise<AnchorAuditFinding[]> {
  await ctx.index.sync();
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE has_code_anchors = 1 AND status IN ('active', 'draft', 'inbox')"
    )
    .all() as unknown as DocScanRow[];

  const findings: AnchorAuditFinding[] = [];
  for (const row of rows) {
    const anchors = JSON.parse(row.code_anchors_json || '[]') as CodeAnchor[];
    if (anchors.length === 0) continue;
    const report = await verifyCardFreshnessAsync(
      { doc_key: row.doc_key, code_anchors: anchors },
      {
        ...(ctx.repoRoots !== undefined ? { repoRoots: ctx.repoRoots } : {}),
        defaultRepoRoot: ctx.defaultRepoRoot ?? ctx.palaceRoot,
      }
    );
    if (report.has_drift || report.overall_status !== 'fresh' || report.branch_warnings.length > 0) {
      const branchMismatches = report.checks.map((c) => c.branch_mismatch).filter((m): m is BranchMismatchInfo => m !== undefined);
      findings.push({
        doc_key: row.doc_key,
        rel_path: row.rel_path,
        overall_status: report.overall_status,
        has_drift: report.has_drift,
        stale_warnings: report.stale_warnings,
        ...(report.branch_warnings.length > 0 ? { branch_warnings: report.branch_warnings } : {}),
        ...(branchMismatches.length > 0 ? { branch_mismatches: branchMismatches } : {}),
        anchor_count: anchors.length,
      });
    }
  }
  return findings;
}

function buildPerMountStats(
  ctx: CuratorContext,
  allDocs: readonly { mount_id: string }[],
  options: DecayAuditOptions
): {
  readonly readonlyStats?: Readonly<Record<string, ReadonlyMountHealthStats>>;
  readonly mountStats: Readonly<Record<string, MountHealthStats>>;
} {
  const mounts = ctx.index.palace.config.registry.list();
  const allIds = new Set(mounts.map((m) => m.id));
  const readonlyIds = new Set(mounts.filter((m) => m.mode === 'ro').map((m) => m.id));
  const decayDays = options.decay_days ?? ctx.index.palace.config.manifest.indexing.decay_audit_days ?? 180;
  const nowMs = ctx.now().getTime();
  const statuses = options.include_drafts ? "('active', 'draft')" : "('active')";
  const allBroken = findBrokenLinksWithIndex(ctx, allIds);
  const decayRows = ctx.index.db.sqlite
    .prepare(
      `SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE policy_level != 'hard-invariant' AND status IN ${statuses}`
    )
    .all() as unknown as DocScanRow[];
  const dedupRows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE status IN ('active', 'draft', 'inbox')"
    )
    .all() as unknown as DocScanRow[];

  const mountStats: Record<string, MountHealthStats> = {};
  const readonlyStats: Record<string, ReadonlyMountHealthStats> = {};
  for (const m of mounts) {
    const mountSet = new Set([m.id]);
    const entry: MountHealthStats = {
      ring: m.ring,
      mode: m.mode,
      total_docs: allDocs.filter((d) => d.mount_id === m.id).length,
      broken_links: allBroken.filter((b) => b.src_mount_id === m.id).length,
      duplicate_pairs: scanDedupRows(ctx, filterRowsByMounts(dedupRows, mountSet)).length,
      decay_candidates: scanDecayRows(ctx, filterRowsByMounts(decayRows, mountSet), decayDays, nowMs, options.decay_mode ?? 'activity', options.grace_days ?? 14).length,
    };
    mountStats[m.id] = entry;
    if (readonlyIds.has(m.id)) {
      readonlyStats[m.id] = {
        total_docs: entry.total_docs,
        broken_links: entry.broken_links,
        duplicate_pairs: entry.duplicate_pairs,
        decay_candidates: entry.decay_candidates,
      };
    }
  }
  return {
    mountStats,
    ...(readonlyIds.size > 0 ? { readonlyStats } : {}),
  };
}

export async function runHealthScore(
  ctx: CuratorContext,
  options: DecayAuditOptions = {}
): Promise<HealthScoreReport> {
  await ctx.index.sync();
  const rows = ctx.index.db.sqlite
    .prepare('SELECT mount_id, status, summary, zone FROM documents')
    .all() as { mount_id: string; status: string; summary: string; zone: string }[];

  const { writable } = partitionMountIds(ctx);
  const scoredRows = options.include_ro ? rows : rows.filter((r) => writable.has(r.mount_id));
  const scoredMountFilter = options.include_ro ? undefined : writable;

  const totalDocs = rows.length;
  const activeDocs = rows.filter((r) => r.status === 'active').length;
  const inboxBacklog = scoredRows.filter((r) => r.status === 'inbox').length;
  const sumLens = scoredRows.map((r) => r.summary.length);
  const avgSummaryLen =
    sumLens.length === 0 ? 0 : Math.round(sumLens.reduce((acc, n) => acc + n, 0) / sumLens.length);
  const over120 = sumLens.filter((n) => n > 120).length;

  const brokenAll = findBrokenLinksWithIndex(ctx, scoredMountFilter);
  const brokenDetails = brokenAll.map(({ src_doc_key, target_ref, src_rel_path, source }) => ({ src_doc_key, target_ref, src_rel_path, source }));
  const anchorFindings = await runAnchorAudit(ctx);
  const staleAnchors = anchorFindings.filter((f) => f.has_drift !== false);
  const decayCandidates = await runDecayAudit(ctx, options);
  const dupes = await runDedupScan(ctx, { include_ro: Boolean(options.include_ro) });
  const { readonlyStats, mountStats } = buildPerMountStats(ctx, rows, options);
  const crossRingDeps = findCrossRingDependencies(ctx);

  const penalty =
    Math.min(25, inboxBacklog * 2) +
    Math.min(25, brokenDetails.length * 5) +
    Math.min(20, staleAnchors.length * 5) +
    Math.min(15, decayCandidates.length * 2) +
    Math.min(15, dupes.length * 3);

  return {
    score: Math.max(0, 100 - penalty),
    total_docs: totalDocs,
    active_docs: activeDocs,
    inbox_backlog: inboxBacklog,
    broken_links: brokenDetails.length,
    stale_anchors: staleAnchors.length,
    decay_candidates: decayCandidates.length,
    duplicate_pairs: dupes.length,
    avg_summary_length: avgSummaryLen,
    summary_over_120_count: over120,
    broken_link_details: brokenDetails,
    ...(readonlyStats !== undefined ? { readonly_mount_stats: readonlyStats } : {}),
    mount_stats: mountStats,
    cross_ring_dependencies: crossRingDeps,
  };
}
