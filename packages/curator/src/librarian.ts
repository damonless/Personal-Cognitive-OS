import fs from 'node:fs';
import path from 'node:path';
import {
  type CatalogCard4Line,
  type DocStatus,
  type DocType,
  type QualifiedId,
} from '@pcos/contracts';
import { computeSha256, getMountSubdirs, splitFrontmatter } from '@pcos/palace-fs';
import {
  assertRing0DirSafe,
  defaultZoneForType,
  makeFallbackSummary,
  makeFallbackTitle,
  normalizePosixRelPath,
  resolveSafeZone,
  sanitizeSlugId,
} from './context.js';
import type {
  AuthorityRouteInput,
  AuthorityRouteResult,
  CuratorContext,
  DedupMatch,
  IngestProbeInput,
  IngestProbeResult,
} from './types.js';

interface IndexedCandidateRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly type: string;
  readonly title: string;
  readonly status: string;
  readonly summary: string;
  readonly sha256: string;
  readonly ext_json: string;
}

function normalizeTextTokens(text: string): Set<string> {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9\u4e00-\u9fff]+/u)
    .filter((t) => t.length >= 2);
  return new Set(tokens);
}

function jaccardSimilarity(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const t of a) {
    if (b.has(t)) inter += 1;
  }
  return inter / (a.size + b.size - inter);
}

function extractBodyShaFromDisk(ctx: CuratorContext, row: IndexedCandidateRow): string | null {
  try {
    const mount = ctx.index.palace.config.registry.get(row.mount_id);
    const full = path.join(mount.root_path, row.rel_path);
    if (!fs.existsSync(full)) return null;
    const { body } = splitFrontmatter(fs.readFileSync(full, 'utf8'));
    return computeSha256(body.trim());
  } catch {
    return null;
  }
}

function extractExtSourceHashes(extJson: string): string[] {
  try {
    const parsed = JSON.parse(extJson) as Record<string, Record<string, unknown>>;
    const hashes: string[] = [];
    for (const bucket of Object.values(parsed)) {
      if (bucket && typeof bucket['source_hash'] === 'string') {
        hashes.push(bucket['source_hash']);
      }
    }
    return hashes;
  } catch {
    return [];
  }
}

export function renderCatalogCard4Line(card: CatalogCard4Line): string {
  return [
    `1. Path: ${card.target_rel_path}`,
    `2. Type & Tags: ${card.type_and_tags}`,
    `3. Summary: ${card.summary}`,
    `4. Links & Dedup: ${card.links_and_dedup}`,
  ].join('\n');
}

function findExactDuplicateMatch(
  ctx: CuratorContext,
  rows: readonly IndexedCandidateRow[],
  bodySha: string,
  normTitle: string
): DedupMatch | undefined {
  for (const row of rows) {
    const extHashes = extractExtSourceHashes(row.ext_json);
    const exactMeta = row.sha256 === bodySha || extHashes.includes(bodySha);
    const sameTitle = normTitle.length > 0 && row.title.trim().toLowerCase() === normTitle;
    const exactBody = exactMeta || (sameTitle && extractBodyShaFromDisk(ctx, row) === bodySha);
    if (exactBody) {
      return {
        doc_key: row.doc_key,
        rel_path: row.rel_path,
        title: row.title,
        status: row.status as DocStatus,
        match_kind: 'exact_sha256',
        score: 1.0,
        sha256: row.sha256,
      };
    }
  }
  return undefined;
}

function collectSimilarMatches(
  rows: readonly IndexedCandidateRow[],
  ftsKeys: ReadonlySet<string>,
  probeTokens: Set<string>,
  normTitle: string,
  exactKey?: QualifiedId
): DedupMatch[] {
  const matches: DedupMatch[] = [];
  for (const row of rows) {
    if (row.doc_key === exactKey) continue;
    const rowNormTitle = row.title.trim().toLowerCase();
    const titleHit = normTitle.length > 0 && rowNormTitle === normTitle;
    const docTokens = normalizeTextTokens(`${row.title} ${row.summary}`);
    const jaccard = jaccardSimilarity(probeTokens, docTokens);
    const ftsHit = ftsKeys.has(row.doc_key);
    const score = titleHit ? 0.92 : Math.max(jaccard, ftsHit ? 0.55 : 0);
    if (titleHit || jaccard >= 0.35 || (ftsHit && jaccard >= 0.15)) {
      matches.push({
        doc_key: row.doc_key,
        rel_path: row.rel_path,
        title: row.title,
        status: row.status as DocStatus,
        match_kind: titleHit ? 'title_match' : 'semantic_overlap',
        score: Number(score.toFixed(3)),
        sha256: row.sha256,
      });
    }
  }
  matches.sort((a, b) => b.score - a.score);
  return matches.slice(0, 5);
}

/**
 * Dual-Brain Librarian left-brain probe: computes SHA-256 fingerprint, scans index for
 * exact/approximate duplicates, recommends create/update/supersede, and renders the 4-line catalog card.
 */
export async function probeIngest(ctx: CuratorContext, input: IngestProbeInput): Promise<IngestProbeResult> {
  await ctx.index.sync();
  const contentSha = computeSha256(input.body.trim());
  const title = input.title?.trim() || makeFallbackTitle(input.body, 'Untitled Entry');
  const summary = (input.summary?.trim() || makeFallbackSummary(input.body, title)).slice(0, 120);
  const docType: DocType = input.type ?? 'research';
  const tags = input.tags ?? [];
  const zone = input.target_zone ? resolveSafeZone(input.target_zone) : defaultZoneForType(docType);
  const slug = sanitizeSlugId(title, contentSha);
  const targetRelPath = input.target_rel_path
    ? assertRing0DirSafe(input.target_rel_path)
    : `${zone}/${slug}.md`;

  const searchQuery = [title, summary, ...tags].filter(Boolean).join(' ').slice(0, 200);
  const ftsRes = searchQuery
    ? await ctx.index.search({ level: 'L1', query: searchQuery, limit: 8 })
    : { results: [] };
  const ftsKeys = new Set<string>(
    ftsRes.results.map((r) => String(r['doc_key'] ?? '')).filter(Boolean)
  );

  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_key, mount_id, doc_id, rel_path, type, title, status, summary, sha256, ext_json FROM documents WHERE status != 'archived'"
    )
    .all() as unknown as IndexedCandidateRow[];

  const normTitle = title.toLowerCase();
  const exactMatch = findExactDuplicateMatch(ctx, rows, contentSha, normTitle);
  const probeTokens = normalizeTextTokens(`${title} ${summary} ${tags.join(' ')}`);
  const similarMatches = collectSimilarMatches(rows, ftsKeys, probeTokens, normTitle, exactMatch?.doc_key);

  const topSimilar = similarMatches[0];
  const recommendedOp: 'create' | 'update' | 'supersede' = exactMatch
    ? 'update'
    : topSimilar && (topSimilar.match_kind === 'title_match' || topSimilar.score >= 0.68)
      ? 'supersede'
      : 'create';

  const dedupNote = exactMatch
    ? `exact_dup=${exactMatch.doc_key}`
    : topSimilar
      ? `similar=${topSimilar.doc_key}(${topSimilar.score})`
      : 'no_duplicates';
  const linkNote = input.links && input.links.length > 0 ? input.links.join(', ') : 'none';

  const catalogCard: CatalogCard4Line = {
    target_rel_path: targetRelPath,
    type_and_tags: `${docType} | ${tags.length > 0 ? tags.join(', ') : 'untagged'}`,
    summary,
    links_and_dedup: `links=[${linkNote}] | ${dedupNote} | op=${recommendedOp}`,
  };

  return {
    content_sha256: contentSha,
    recommended_op: recommendedOp,
    duplicate_found: Boolean(exactMatch) || (topSimilar !== undefined && topSimilar.score >= 0.68),
    ...(exactMatch !== undefined ? { exact_match: exactMatch } : {}),
    similar_matches: similarMatches,
    catalog_card: catalogCard,
    rendered_4line: renderCatalogCard4Line(catalogCard),
  };
}

function resolveProjectSlug(input: AuthorityRouteInput): string {
  if (input.project_slug) return sanitizeSlugId(input.project_slug, input.doc_id);
  const anchors = input.frontmatter['code_anchors'];
  if (Array.isArray(anchors) && anchors.length > 0) {
    const first = anchors[0] as Record<string, unknown> | undefined;
    if (first && typeof first['repo_id'] === 'string' && first['repo_id'].trim()) {
      return sanitizeSlugId(first['repo_id'], input.doc_id);
    }
  }
  return 'default';
}

/**
 * Deterministic 4-channel authority router (H2-A / Q4-A / Q5-A).
 */
export function routeAuthority(input: AuthorityRouteInput): AuthorityRouteResult {
  const mountId = input.mount?.id ?? input.target_mount ?? 'ring0';
  const subdirs = input.mount
    ? getMountSubdirs(input.mount)
    : mountId === 'ring0'
      ? { toolsDir: '90-Capabilities/tools', projectsDir: '70-Projects', archiveDir: '99-Archive', inboxDir: '05-Inbox' }
      : { toolsDir: 'tools', projectsDir: 'projects', archiveDir: 'archive', inboxDir: 'inbox' };
  const docId = sanitizeSlugId(input.doc_id, JSON.stringify(input.frontmatter));
  const rawType = typeof input.frontmatter['type'] === 'string' ? (input.frontmatter['type'] as DocType) : 'note';

  if (input.source_channel === 'explicit_preference') {
    const defaultPrefRel = mountId !== 'ring0' ? `capabilities/preferences/${docId}.md` : `10-Self/${docId}.md`;
    const rel = input.requested_rel_path ? normalizePosixRelPath(input.requested_rel_path) : defaultPrefRel;
    const zone = rel.split('/')[0] ?? (mountId !== 'ring0' ? 'capabilities' : '10-Self');
    return {
      source_channel: 'explicit_preference',
      target_mount: mountId,
      target_rel_path: rel,
      target_zone: zone,
      effective_status: 'active',
      requires_confirmation: false,
      quarantined_inbox: false,
    };
  }

  if (input.source_channel === 'ai_distilled') {
    const inboxDir = subdirs.inboxDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const reqPath = input.requested_rel_path ? normalizePosixRelPath(input.requested_rel_path) : undefined;
    const reqZone = input.requested_zone ? resolveSafeZone(input.requested_zone) : undefined;
    const isInInboxPath = (p: string) =>
      p === inboxDir || p.startsWith(`${inboxDir}/`) || p === '05-Inbox' || p.startsWith('05-Inbox/');
    const requestedOutsideInbox =
      (reqPath !== undefined && !isInInboxPath(reqPath)) ||
      (reqZone !== undefined && reqZone !== inboxDir && reqZone !== '05-Inbox');
    if (requestedOutsideInbox) {
      const attemptedRel = reqPath ?? `${reqZone}/${docId}.md`;
      return {
        source_channel: 'ai_distilled',
        target_mount: mountId,
        target_rel_path: attemptedRel,
        target_zone: attemptedRel.split('/')[0] ?? '80-Domains',
        effective_status: 'active',
        requires_confirmation: false,
        quarantined_inbox: false,
        bypass_violation_reason: `AI-distilled content must target ${inboxDir}/, cannot bypass to "${attemptedRel}"`,
      };
    }
    const targetRel = reqPath ?? `${inboxDir}/${docId}.md`;
    return {
      source_channel: 'ai_distilled',
      target_mount: mountId,
      target_rel_path: targetRel,
      target_zone: targetRel.split('/')[0] ?? inboxDir,
      effective_status: 'inbox',
      requires_confirmation: false,
      quarantined_inbox: true,
    };
  }

  if (input.source_channel === 'verified_code_memory') {
    const slug = resolveProjectSlug(input);
    const projectsDir = subdirs.projectsDir.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const defaultRel = `${projectsDir}/${slug}/memories/${docId}.md`;
    const rel = input.requested_rel_path ? normalizePosixRelPath(input.requested_rel_path) : defaultRel;
    return {
      source_channel: 'verified_code_memory',
      target_mount: mountId,
      target_rel_path: rel,
      target_zone: rel.split('/')[0] ?? projectsDir,
      effective_status: 'active',
      requires_confirmation: false,
      quarantined_inbox: false,
    };
  }

  // Channel: human_fed
  const zone = input.requested_zone ? resolveSafeZone(input.requested_zone) : defaultZoneForType(rawType);
  const rel = input.requested_rel_path
    ? normalizePosixRelPath(input.requested_rel_path)
    : `${zone}/${docId}.md`;
  return {
    source_channel: 'human_fed',
    target_mount: mountId,
    target_rel_path: rel,
    target_zone: rel.split('/')[0] ?? zone,
    effective_status: 'active',
    requires_confirmation: input.auto_confirm !== true,
    quarantined_inbox: false,
  };
}

/**
 * List files staged inside Ring 0 `05-Inbox/incoming/` dropbox.
 */
export function listIncomingInboxFiles(ctx: CuratorContext): string[] {
  const ring0Root = ctx.index.palace.config.registry.get('ring0').root_path;
  const incomingDir = path.join(ring0Root, '05-Inbox', 'incoming');
  if (!fs.existsSync(incomingDir)) return [];
  const files: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (entry.isFile()) files.push(path.relative(ring0Root, full).replace(/\\/g, '/'));
    }
  };
  walk(incomingDir);
  files.sort();
  return files;
}
