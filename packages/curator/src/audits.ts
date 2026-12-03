import path from 'node:path';
import { verifyCardFreshnessAsync } from '@pcos/anchor-ast';
import type { CodeAnchor, DocStatus } from '@pcos/contracts';
import { computeSha256 } from '@pcos/palace-fs';
import { getDocRecallStats } from '@pcos/telemetry';
import type {
  AnchorAuditFinding,
  CuratorContext,
  DecayAuditFinding,
  DecayAuditOptions,
  DedupClusterFinding,
  HealthScoreReport,
} from './types.js';

const MS_PER_DAY = 86_400_000;

interface DocScanRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly zone: string;
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly policy_level: string;
  readonly summary: string;
  readonly sha256: string;
  readonly updated_at: string;
  readonly has_code_anchors: number;
  readonly code_anchors_json: string;
}

function normTokens(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/u)
      .filter((t) => t.length >= 2)
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

/**
 * Scan active (and optional draft) non-invariant cards idle beyond `decay_days` (default 180d).
 */
export async function runDecayAudit(
  ctx: CuratorContext,
  options: DecayAuditOptions = {}
): Promise<DecayAuditFinding[]> {
  await ctx.index.sync();
  const decayDays = options.decay_days ?? ctx.index.palace.config.manifest.indexing.decay_audit_days ?? 180;
  const nowMs = ctx.now().getTime();
  const statuses = options.include_drafts ? "('active', 'draft')" : "('active')";
  const rows = ctx.index.db.sqlite
    .prepare(
      `SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE policy_level != 'hard-invariant' AND status IN ${statuses}`
    )
    .all() as unknown as DocScanRow[];

  const findings: DecayAuditFinding[] = [];
  for (const row of rows) {
    const recall = getDocRecallStats(ctx.telemetry, row.doc_key);
    const updatedMs = Date.parse(row.updated_at);
    const recalledMs = recall.last_recalled_at ? Date.parse(recall.last_recalled_at) : 0;
    const lastActiveMs = Math.max(Number.isFinite(updatedMs) ? updatedMs : 0, Number.isFinite(recalledMs) ? recalledMs : 0);
    const daysIdle = Math.floor((nowMs - lastActiveMs) / MS_PER_DAY);
    if (daysIdle > decayDays && (recall.hit_count === 0 || (nowMs - recalledMs) / MS_PER_DAY > decayDays)) {
      findings.push({
        doc_key: row.doc_key,
        rel_path: row.rel_path,
        title: row.title,
        status: row.status as DocStatus,
        policy_level: row.policy_level as 'default-preference' | 'hard-invariant',
        updated_at: row.updated_at,
        last_recalled_at: recall.last_recalled_at,
        hit_count: recall.hit_count,
        days_idle: daysIdle,
        recommended_actions: ['keep', 'retire', 'demote'],
      });
    }
  }
  findings.sort((a, b) => b.days_idle - a.days_idle);
  return findings;
}

export async function runDedupScan(ctx: CuratorContext): Promise<DedupClusterFinding[]> {
  await ctx.index.sync();
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, mount_id, doc_id, rel_path, zone, type, title, status, policy_level, summary, sha256, updated_at, has_code_anchors, code_anchors_json FROM documents WHERE status IN ('active', 'draft', 'inbox')"
    )
    .all() as unknown as DocScanRow[];

  const bodyHashes = new Map<string, string>();
  const tokenMap = new Map<string, Set<string>>();
  for (const r of rows) {
    tokenMap.set(r.doc_key, normTokens(`${r.title} ${r.summary}`));
    try {
      const doc = ctx.index.palace.readDocument(r.mount_id, r.rel_path);
      bodyHashes.set(r.doc_key, computeSha256(doc.body.trim()));
    } catch {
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
      const sim = jaccard(tokenMap.get(a.doc_key)!, tokenMap.get(b.doc_key)!);
      if (sim >= 0.72) {
        findings.push({
          primary_key: a.doc_key,
          duplicate_key: b.doc_key,
          match_kind: 'semantic_overlap',
          similarity: Number(sim.toFixed(3)),
          primary_rel_path: a.rel_path,
          duplicate_rel_path: b.rel_path,
        });
      }
    }
  }
  return findings;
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
    if (report.has_drift || report.overall_status !== 'fresh') {
      findings.push({
        doc_key: row.doc_key,
        rel_path: row.rel_path,
        overall_status: report.overall_status,
        stale_warnings: report.stale_warnings,
        anchor_count: anchors.length,
      });
    }
  }
  return findings;
}

function findBrokenLinks(ctx: CuratorContext): { readonly src_doc_key: string; readonly target_ref: string }[] {
  const edges = ctx.index.db.sqlite
    .prepare(
      'SELECT e.src_doc_key, e.target_ref, d.rel_path AS src_rel_path FROM edges e JOIN documents d ON d.doc_key = e.src_doc_key'
    )
    .all() as { src_doc_key: string; target_ref: string; src_rel_path: string }[];
  const broken: { readonly src_doc_key: string; readonly target_ref: string }[] = [];
  for (const edge of edges) {
    const baseRef = edge.target_ref.split('#')[0] ?? edge.target_ref;
    if (ctx.index.getDocument(baseRef)) continue;
    const srcDir = path.posix.dirname(edge.src_rel_path);
    const resolvedRel = path.posix.normalize(path.posix.join(srcDir === '.' ? '' : srcDir, baseRef));
    const pathMatch = ctx.index.db.sqlite
      .prepare('SELECT 1 FROM documents WHERE rel_path IN (?, ?, ?, ?) LIMIT 1')
      .get(baseRef, `${baseRef}.md`, resolvedRel, `${resolvedRel}.md`);
    if (!pathMatch) {
      broken.push({ src_doc_key: edge.src_doc_key, target_ref: edge.target_ref });
    }
  }
  return broken;
}

export async function runHealthScore(
  ctx: CuratorContext,
  options: DecayAuditOptions = {}
): Promise<HealthScoreReport> {
  await ctx.index.sync();
  const rows = ctx.index.db.sqlite
    .prepare('SELECT status, summary, zone FROM documents')
    .all() as { status: string; summary: string; zone: string }[];

  const totalDocs = rows.length;
  const activeDocs = rows.filter((r) => r.status === 'active').length;
  const inboxBacklog = rows.filter((r) => r.status === 'inbox' || r.zone === '05-Inbox').length;
  const sumLens = rows.map((r) => r.summary.length);
  const avgSummaryLen =
    sumLens.length === 0 ? 0 : Math.round(sumLens.reduce((acc, n) => acc + n, 0) / sumLens.length);
  const over120 = sumLens.filter((n) => n > 120).length;

  const brokenDetails = findBrokenLinks(ctx);
  const staleAnchors = await runAnchorAudit(ctx);
  const decayCandidates = await runDecayAudit(ctx, options);
  const dupes = await runDedupScan(ctx);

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
  };
}
