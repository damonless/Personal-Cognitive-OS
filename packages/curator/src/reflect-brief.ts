import path from 'node:path';
import type { CoreFrontmatter, CurateOutput, QualifiedId, Visibility } from '@pcos/contracts';
import { estimateTokens } from '@pcos/index-engine';
import { aggregateRecallBlindspots, summarizeGateEvents, type GateFindingAggregate, type HighExposureDocStat, type HighExposureQueryStat, type ZeroHitQueryStat } from '@pcos/telemetry';
import { runAnchorAudit, runDecayAudit, runDedupScan } from './audits.js';
import { tokenizeSemantic } from './dedup-scoring.js';
import { suggestRing2Candidates } from './ring2-suggester.js';
import type { CuratorContext, ReflectBriefOptions, ReflectBriefReport, UnwovenRing3Cluster } from './types.js';

const TARGET_TOKEN_BUDGET = 1420;
const HUB_STEMS = new Set(['home', 'readme', 'index', 'atlas', 'moc']);
const NON_HUB_EXCL = new Set(['moc', 'atlas', 'inbox', 'template', 'preference']);
const GENERIC_TAGS = new Set(['memory', 'note', 'case', 'inbox', 'draft']);
const THEME_STOPS = new Set(['the', 'and', 'for', 'with', 'from', 'that', 'this', 'fix', 'bug', 'card', 'doc']);
const QUALIFIED_ID_RE = /^([a-z0-9][a-z0-9-]*:)?[a-z0-9][a-z0-9._-]{1,127}$/;
const PROJECT_PATH_RE = /^(?:70-projects|projects)\/([^/]+)\//i;
interface BriefDocRow {
  readonly doc_key: string; readonly mount_id: string; readonly rel_path: string; readonly type: string; readonly title: string;
  readonly status: string; readonly visibility: Visibility; readonly summary: string; readonly tags_json: string;
  readonly asset_refs_json: string; readonly ext_json: string; readonly has_code_anchors: number; readonly effective_ring: string;
}
interface EdgePairRow { readonly src_doc_key: string; readonly resolved_doc_key: string; }
interface BriefScope { readonly scopedMountIds: readonly string[]; readonly scopedSet: ReadonlySet<string>; readonly isSubMountView: boolean; readonly hasRoScopedMount: boolean; readonly redactZeroHits: boolean; }

const mountOf = (docKey: string): string => (docKey.includes(':') ? docKey.slice(0, docKey.indexOf(':')) : 'ring0');
const visOk = (s: Visibility, c: Visibility): boolean => (s === 'public' ? c === 'public' : c === 'public' || c === s);
const clampStr = (s: string, max: number): { text: string; clipped: boolean } =>
  s.length <= max ? { text: s, clipped: false } : { text: `${s.slice(0, max - 3)}...`, clipped: true };

function isEligibleNonHub(type: string, relPath: string): boolean {
  if (NON_HUB_EXCL.has(type)) return false;
  const norm = relPath.replace(/\\/g, '/');
  return !HUB_STEMS.has(path.posix.basename(norm, path.posix.extname(norm)).toLowerCase());
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string' && x.trim().length > 0) : [];
  } catch { return []; }
}

function extractDocTheme(doc: BriefDocRow): string {
  const tags = parseStringArray(doc.tags_json).map((t) => t.trim().toLowerCase());
  const preferredTag = tags.find((t) => !GENERIC_TAGS.has(t)) ?? tags[0];
  if (preferredTag) return clampStr(preferredTag, 40).text;
  try {
    const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown> | undefined>;
    const slug = ext['routing']?.['project_slug'];
    if (typeof slug === 'string' && slug.trim()) return clampStr(slug.trim().toLowerCase(), 40).text;
  } catch { /* ignore */ }
  const projMatch = doc.rel_path.replace(/\\/g, '/').match(PROJECT_PATH_RE);
  if (projMatch?.[1]) return clampStr(projMatch[1].toLowerCase(), 40).text;
  for (const tok of tokenizeSemantic(`${doc.title} ${doc.summary}`)) {
    if (!THEME_STOPS.has(tok) && tok.length >= 2) return clampStr(tok, 40).text;
  }
  return 'general';
}

function resolveBriefScope(ctx: CuratorContext, options?: ReflectBriefOptions): BriefScope {
  const registry = ctx.index.palace.config.registry;
  const allMounts = registry.list();
  if (options?.target_mount !== undefined) {
    const target = registry.get(options.target_mount);
    return {
      scopedMountIds: [target.id], scopedSet: new Set([target.id]),
      isSubMountView: true, hasRoScopedMount: target.mode === 'ro', redactZeroHits: allMounts.length > 1,
    };
  }
  const activeSet = new Set(registry.getActiveMountIds());
  const isSubMountView = !options?.owner_override && !allMounts.every((m) => activeSet.has(m.id));
  const scopedMountIds = allMounts.filter((m) => m.mode !== 'ro' && (!isSubMountView || activeSet.has(m.id))).map((m) => m.id);
  return {
    scopedMountIds, scopedSet: new Set(scopedMountIds),
    isSubMountView, hasRoScopedMount: false, redactZeroHits: isSubMountView && allMounts.length > 1,
  };
}

function computeUnwovenClusters(
  ctx: CuratorContext, allDocs: readonly BriefDocRow[], edges: readonly EdgePairRow[], scope: BriefScope
) {
  const docVis = new Map(allDocs.map((d) => [d.doc_key, d.visibility]));
  const activeRing2 = new Map(
    allDocs.filter((d) => d.status === 'active' && d.effective_ring === 'ring-2' && isEligibleNonHub(d.type, d.rel_path)).map((d) => [d.doc_key, d.visibility])
  );
  const woven = new Set<string>();
  for (const e of edges) {
    const v2Tgt = activeRing2.get(e.resolved_doc_key), vSrc = docVis.get(e.src_doc_key);
    if (v2Tgt && vSrc && visOk(vSrc, v2Tgt)) woven.add(e.src_doc_key);
    const v2Src = activeRing2.get(e.src_doc_key), vTgt = docVis.get(e.resolved_doc_key);
    if (v2Src && vTgt && visOk(vTgt, v2Src)) woven.add(e.resolved_doc_key);
  }
  const unwoven = allDocs
    .filter((d) => scope.scopedSet.has(d.mount_id) && d.status === 'active' && d.effective_ring === 'ring-3' && isEligibleNonHub(d.type, d.rel_path) && !woven.has(d.doc_key))
    .sort((a, b) => a.doc_key.localeCompare(b.doc_key));
  const groups = new Map<string, { theme: string; vis: Visibility; docs: BriefDocRow[] }>();
  for (const d of unwoven) {
    const theme = extractDocTheme(d);
    const key = `${d.visibility}:${theme}`;
    const cur = groups.get(key) ?? { theme, vis: d.visibility, docs: [] };
    cur.docs.push(d);
    groups.set(key, cur);
  }
  const sorted = [...groups.entries()].sort((a, b) => b[1].docs.length - a[1].docs.length || a[0].localeCompare(b[0]));
  let clipped = sorted.length > 8;
  const clusters: (UnwovenRing3Cluster & { doc_keys: QualifiedId[] })[] = sorted.slice(0, 8).map(([clusterKey, g]) => {
    const sample = g.docs.slice(0, 5);
    if (g.docs.length > 5) clipped = true;
    const tags = [...new Set(sample.flatMap((d) => parseStringArray(d.tags_json).map((t) => t.trim().toLowerCase())))].slice(0, 8);
    const synthFm: CoreFrontmatter = {
      id: 'cluster-probe', type: 'memory', title: sample.map((d) => d.title).join(' '),
      status: 'active', updated: '2026-01-01', summary: sample.map((d) => d.summary).join(' '), visibility: g.vis, tags,
    };
    const hints = suggestRing2Candidates(ctx, {
      sourceChannel: 'verified_code_memory', frontmatter: synthFm, body: '', mountVisibility: g.vis,
      ...(scope.isSubMountView ? { allowedMountIds: scope.scopedSet } : {}),
    });
    return { cluster_key: clusterKey, theme: g.theme, doc_count: g.docs.length, doc_keys: sample.map((d) => d.doc_key), suggested_ring2_keys: hints.map((h) => h.doc_key) };
  });
  return { totalDocs: unwoven.length, totalClusters: sorted.length, clusters, clipped };
}

function computeRing2Grounding(allDocs: readonly BriefDocRow[], edges: readonly EdgePairRow[], scope: BriefScope) {
  const activeRing3 = new Map(
    allDocs.filter((d) => d.status === 'active' && d.effective_ring === 'ring-3' && isEligibleNonHub(d.type, d.rel_path)).map((d) => [d.doc_key, d])
  );
  const ring2Docs = allDocs
    .filter((d) => scope.scopedSet.has(d.mount_id) && d.status === 'active' && d.effective_ring === 'ring-2' && isEligibleNonHub(d.type, d.rel_path))
    .sort((a, b) => a.doc_key.localeCompare(b.doc_key));
  const ring2Vis = new Map(ring2Docs.map((d) => [d.doc_key, d.visibility]));
  const withCaseSet = new Set<string>();
  const markCase = (r2Key: string, r3Key: string): void => {
    const v2 = ring2Vis.get(r2Key), r3 = activeRing3.get(r3Key);
    if (v2 && r3 && visOk(v2, r3.visibility) && (!scope.isSubMountView || scope.scopedSet.has(r3.mount_id))) withCaseSet.add(r2Key);
  };
  for (const e of edges) { markCase(e.src_doc_key, e.resolved_doc_key); markCase(e.resolved_doc_key, e.src_doc_key); }
  let withCases = 0, withAssetRefs = 0, withCodeAnchors = 0;
  const ungroundedKeys: QualifiedId[] = [];
  for (const d of ring2Docs) {
    const c = withCaseSet.has(d.doc_key), a = parseStringArray(d.asset_refs_json).length > 0, k = d.has_code_anchors > 0;
    if (c) withCases += 1;
    if (a) withAssetRefs += 1;
    if (k) withCodeAnchors += 1;
    if (!c && !a && !k) ungroundedKeys.push(d.doc_key);
  }
  const total = ring2Docs.length;
  return { total, withCases, withAssetRefs, withCodeAnchors, ungroundedCount: ungroundedKeys.length, ratio: total === 0 ? 0 : Number(((total - ungroundedKeys.length) / total).toFixed(4)), ungroundedKeys };
}

async function collectTelemetryAndAudits(
  ctx: CuratorContext, scope: BriefScope, visByKey: ReadonlyMap<string, Visibility>, options?: ReflectBriefOptions
) {
  const anchors = (await runAnchorAudit(ctx)).filter((f) => scope.scopedSet.has(mountOf(f.doc_key)) && f.has_drift !== false);
  const dupes = (await runDedupScan(ctx, { include_ro: scope.hasRoScopedMount })).filter((d) => {
    const va = visByKey.get(d.primary_key);
    return va !== undefined && va === visByKey.get(d.duplicate_key) && scope.scopedSet.has(mountOf(d.primary_key)) && scope.scopedSet.has(mountOf(d.duplicate_key));
  });
  const scopedBlind = aggregateRecallBlindspots(ctx.telemetry, { limit: 8, mount_ids: scope.scopedMountIds });
  const blind = scope.redactZeroHits ? scopedBlind : { ...scopedBlind, zero_hit_queries: aggregateRecallBlindspots(ctx.telemetry, { limit: 8 }).zero_hit_queries };
  const gates = summarizeGateEvents(ctx.telemetry, { limit: 6, ...(scope.isSubMountView ? { mount_ids: scope.scopedMountIds } : {}) });
  const dormantAll = (await runDecayAudit(ctx, {
    decay_mode: 'recall_only', grace_days: options?.grace_days ?? 14,
    ...(options?.decay_days !== undefined ? { decay_days: options.decay_days } : {}),
    ...(options?.target_mount !== undefined ? { target_mount: options.target_mount } : { include_ro: scope.hasRoScopedMount }),
  })).filter((f) => scope.scopedSet.has(mountOf(f.doc_key)));
  let clipped = false;
  const zeroHits: ZeroHitQueryStat[] = scope.redactZeroHits ? [] : blind.zero_hit_queries.map((q) => {
    const c = clampStr(q.query_text, 72); if (c.clipped) clipped = true;
    return { ...q, query_text: c.text };
  });
  const highExpQueries: HighExposureQueryStat[] = blind.high_exposure_zero_inspect_queries.map((q) => {
    const c = clampStr(q.query_text, 72); if (c.clipped) clipped = true;
    return { ...q, query_text: c.text };
  });
  return { anchors, dupes, blind, gates, dormantAll, zeroHits, highExpQueries, clipped };
}

function trimBucketsToBudget(
  buckets: readonly { pop: () => boolean; len: () => number }[],
  assemble: (est: number) => { report: ReflectBriefReport; output: CurateOutput },
  onTrim: () => void
): { report: ReflectBriefReport; output: CurateOutput } {
  while (estimateTokens(JSON.stringify(assemble(9999).output)) > TARGET_TOKEN_BUDGET) {
    const candidate = [...buckets].sort((a, b) => b.len() - a.len())[0];
    if (!candidate || candidate.len() <= 0 || !candidate.pop()) break;
    onTrim();
  }
  const probeEst = estimateTokens(JSON.stringify(assemble(9999).output));
  const built = assemble(probeEst);
  const settledEst = estimateTokens(JSON.stringify(built.output));
  return settledEst === probeEst ? built : assemble(settledEst);
}

function packAndTrimBrief(
  scope: BriefScope, weave: ReturnType<typeof computeUnwovenClusters>,
  ground: ReturnType<typeof computeRing2Grounding>, extra: Awaited<ReturnType<typeof collectTelemetryAndAudits>>
): { report: ReflectBriefReport; output: CurateOutput } {
  const clusters = weave.clusters, ungroundedKeys = ground.ungroundedKeys.slice(0, 10);
  const drifted = extra.anchors.slice(0, 8).map((f) => ({ doc_key: f.doc_key, overall_status: f.overall_status }));
  const supPairs = extra.dupes.slice(0, 8).map((d) => ({ primary_key: d.primary_key, duplicate_key: d.duplicate_key, match_kind: d.match_kind, similarity: d.similarity }));
  const zeroHits = [...extra.zeroHits], highDocs: HighExposureDocStat[] = [...extra.blind.high_exposure_zero_inspect_docs];
  const highQueries = [...extra.highExpQueries], gateTop: GateFindingAggregate[] = [...extra.gates.top_findings];
  const dormantKeys = extra.dormantAll.slice(0, 10).map((d) => d.doc_key);
  const rawAffected = [...new Set([...clusters.flatMap((c) => c.doc_keys), ...ungroundedKeys, ...drifted.map((d) => d.doc_key), ...supPairs.map((p) => p.duplicate_key), ...highDocs.map((d) => d.doc_key), ...dormantKeys])].filter((k) => QUALIFIED_ID_RE.test(k));
  const affectedKeys = rawAffected.slice(0, 16);
  let truncated = weave.clipped || extra.clipped || ground.ungroundedKeys.length > ungroundedKeys.length || extra.anchors.length > drifted.length || extra.dupes.length > supPairs.length || extra.dormantAll.length > dormantKeys.length || rawAffected.length > affectedKeys.length;
  const lbl = scope.scopedMountIds.length <= 3 ? scope.scopedMountIds.join(',') : `${scope.scopedMountIds.slice(0, 3).join(',')}+${scope.scopedMountIds.length - 3}`;
  const summary = `Reflect brief (${lbl}): unwoven_ring3=${weave.totalDocs}, ungrounded_ring2=${ground.ungroundedCount}/${ground.total}, drift=${extra.anchors.length}, dupes=${extra.dupes.length}, dormant=${extra.dormantAll.length}`;
  const assemble = (tokenEst: number): { report: ReflectBriefReport; output: CurateOutput } => {
    const report: ReflectBriefReport = {
      scoped_mount_ids: scope.scopedMountIds, sub_mount_view: scope.isSubMountView, truncated, token_estimate: tokenEst,
      unwoven_ring3_clusters: { total_unwoven_ring3_docs: weave.totalDocs, total_clusters: weave.totalClusters, clusters },
      ring2_grounding_coverage: { total_ring2_docs: ground.total, with_cases: ground.withCases, with_asset_refs: ground.withAssetRefs, with_code_anchors: ground.withCodeAnchors, ungrounded: ground.ungroundedCount, grounded_ratio: ground.ratio, ungrounded_doc_keys: ungroundedKeys },
      drift_and_supersede_candidates: { total_drifted_anchors: extra.anchors.length, drifted_anchors: drifted, total_supersede_pairs: extra.dupes.length, supersede_pairs: supPairs },
      telemetry_blindspots: { zero_hit_event_count: extra.blind.zero_hit_event_count, zero_hit_query_count: extra.blind.zero_hit_query_count, zero_hit_queries_redacted: scope.redactZeroHits, zero_hit_queries: zeroHits, high_exposure_zero_inspect_docs: highDocs, high_exposure_zero_inspect_queries: highQueries, gate_summary: { warn_count: extra.gates.warn_count, block_count: extra.gates.block_count, top_findings: gateTop }, dormant_recall_only_count: extra.dormantAll.length, dormant_doc_keys: dormantKeys },
    };
    return { report, output: { action: 'reflect_brief', dry_run: true, summary, affected_keys: affectedKeys, findings: [{ ...report }] } };
  };
  return trimBucketsToBudget([
    { len: () => affectedKeys.length, pop: () => Boolean(affectedKeys.pop()) },
    { len: () => Math.max(0, ...clusters.map((c) => c.doc_keys.length - 1)), pop: () => { const t = clusters.find((c) => c.doc_keys.length > 1); return t ? Boolean(t.doc_keys.pop()) : false; } },
    { len: () => dormantKeys.length, pop: () => Boolean(dormantKeys.pop()) },
    { len: () => ungroundedKeys.length, pop: () => Boolean(ungroundedKeys.pop()) },
    { len: () => supPairs.length, pop: () => Boolean(supPairs.pop()) },
    { len: () => drifted.length, pop: () => Boolean(drifted.pop()) },
    { len: () => highQueries.length, pop: () => Boolean(highQueries.pop()) },
    { len: () => highDocs.length, pop: () => Boolean(highDocs.pop()) },
    { len: () => zeroHits.length, pop: () => Boolean(zeroHits.pop()) },
    { len: () => gateTop.length, pop: () => Boolean(gateTop.pop()) },
    { len: () => clusters.length, pop: () => Boolean(clusters.pop()) },
  ], assemble, () => { truncated = true; });
}

async function buildReflectBriefInternal(ctx: CuratorContext, options?: ReflectBriefOptions) {
  await ctx.index.sync();
  const scope = resolveBriefScope(ctx, options);
  const allDocs = ctx.index.db.sqlite.prepare(
    "SELECT doc_key, mount_id, rel_path, type, title, status, visibility, summary, tags_json, asset_refs_json, ext_json, has_code_anchors, effective_ring FROM documents WHERE status IN ('active', 'draft', 'inbox')"
  ).all() as unknown as BriefDocRow[];
  const edges = ctx.index.db.sqlite.prepare(
    "SELECT src_doc_key, resolved_doc_key FROM edges WHERE edge_type IN ('links', 'caused_by') AND resolved_doc_key IS NOT NULL"
  ).all() as unknown as EdgePairRow[];
  const visByKey = new Map(allDocs.map((d) => [d.doc_key, d.visibility]));
  return packAndTrimBrief(scope, computeUnwovenClusters(ctx, allDocs, edges, scope), computeRing2Grounding(allDocs, edges, scope), await collectTelemetryAndAudits(ctx, scope, visByKey, options));
}

export async function buildReflectBriefReport(ctx: CuratorContext, options?: ReflectBriefOptions): Promise<ReflectBriefReport> {
  return (await buildReflectBriefInternal(ctx, options)).report;
}

export async function runReflectBrief(ctx: CuratorContext, options?: ReflectBriefOptions): Promise<CurateOutput> {
  return (await buildReflectBriefInternal(ctx, options)).output;
}
