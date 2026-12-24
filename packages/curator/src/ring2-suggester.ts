import path from 'node:path';
import type { CoreFrontmatter, HydratedDocument, SourceChannel, Visibility } from '@pcos/contracts';
import { extractDocumentEdges } from '@pcos/index-engine';
import { jaccardSet, tokenizeSemantic } from './dedup-scoring.js';
import { createCuratorPeerResolver } from './propose-guards.js';
import type { CuratorContext } from './types.js';

const HUB_STEMS = new Set(['home', 'readme', 'index', 'atlas', 'moc']);
const LINK_EXCL = new Set(['moc', 'atlas', 'inbox', 'template']);
const CAND_EXCL = new Set(['moc', 'atlas', 'inbox', 'template', 'preference']);
const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'not', 'but', 'to', 'of', 'in', 'on', 'is', 'at', 'by', 'as', 'or', 'be', 'an',
  'src', 'lib', 'dist', 'test', 'tests', 'ts', 'js', 'mjs', 'cjs', 'md', 'json', 'yaml', 'yml',
]);
const MIN_SCORE = 0.08; const MAX_HINTS = 2;

export interface Ring2WeaveCandidate { readonly doc_key: string; readonly title: string; readonly score: number; }
export interface Ring2WeaveQueryParams {
  readonly sourceChannel: SourceChannel; readonly frontmatter: CoreFrontmatter;
  readonly body: string; readonly mountVisibility: Visibility; readonly docKey?: string;
  readonly allowedMountIds?: ReadonlySet<string>;
}
export interface Ring2WeaveHintParams extends Ring2WeaveQueryParams { readonly existingWarnings: readonly string[]; }
interface Ring2DocRow { readonly doc_key: string; readonly mount_id: string; readonly type: string; readonly rel_path: string; readonly title: string; readonly summary: string; readonly tags_json: string; readonly visibility: Visibility; }
interface EdgeRow { readonly doc_key: string; readonly effective_ring: string; readonly type: string; readonly rel_path: string; readonly status: string; readonly visibility: Visibility; }
const visOk = (s: Visibility, c: Visibility): boolean => (s === 'public' ? c === 'public' : c === 'public' || c === s);
function isEligible(type: string, relPath: string, excl: ReadonlySet<string>): boolean {
  if (excl.has(type)) return false;
  const p = relPath.replace(/\\/g, '/');
  return !HUB_STEMS.has(path.posix.basename(p, path.posix.extname(p)).toLowerCase());
}

function parseTags(raw: string): string[] {
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').map((s) => s.trim().toLowerCase()).filter(Boolean) : [];
  } catch { return []; }
}

function filterTokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const t of tokenizeSemantic(text)) if (!STOP_WORDS.has(t)) out.add(t);
  return out;
}

function collectRefs(fm: CoreFrontmatter, body: string): string[] {
  return extractDocumentEdges({ frontmatter: fm, body } as HydratedDocument)
    .filter((e) => e.edge_type === 'links' || e.edge_type === 'caused_by')
    .map((e) => e.target_ref);
}

function buildVisibleRefSet(byKey: ReadonlyMap<string, Ring2DocRow>, selfKey: string | undefined, vis: Visibility): Set<string> {
  const keys = new Set<string>();
  for (const r of byKey.values()) {
    if (r.doc_key === selfKey || !visOk(vis, r.visibility) || !isEligible(r.type, r.rel_path, LINK_EXCL)) continue;
    const relNoExt = r.rel_path.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '').toLowerCase();
    const mountLower = r.mount_id.toLowerCase();
    const docId = r.doc_key.slice(r.doc_key.indexOf(':') + 1).toLowerCase();
    for (const k of [r.doc_key.toLowerCase(), `${mountLower}:${relNoExt}`, `${mountLower}/${relNoExt}`, relNoExt, docId, path.posix.basename(relNoExt)]) {
      if (k) keys.add(k);
    }
  }
  return keys;
}

function hasExplicitRing2Link(ctx: CuratorContext, p: Ring2WeaveQueryParams, vis: Visibility, byKey: ReadonlyMap<string, Ring2DocRow>): boolean {
  if (p.docKey) {
    const edges = ctx.index.db.sqlite.prepare(
      "SELECT d.doc_key, d.effective_ring, d.type, d.rel_path, d.status, d.visibility FROM edges e JOIN documents d ON d.doc_key = e.resolved_doc_key WHERE e.src_doc_key = ? AND e.edge_type IN ('links', 'caused_by')"
    ).all(p.docKey) as unknown as EdgeRow[];
    if (edges.some((r) => r.doc_key !== p.docKey && r.status === 'active' && r.effective_ring === 'ring-2' && isEligible(r.type, r.rel_path, LINK_EXCL) && visOk(vis, r.visibility))) return true;
  }
  const refs = collectRefs(p.frontmatter, p.body);
  if (refs.length === 0) return false;
  const visibleRefs = buildVisibleRefSet(byKey, p.docKey, vis);
  const resolvePeer = createCuratorPeerResolver(ctx, [], vis);
  return refs.some((ref) => {
    const clean = ref.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '').toLowerCase();
    if (clean && visibleRefs.has(clean)) return true;
    const key = resolvePeer(ref);
    const doc = key && key !== p.docKey ? byKey.get(key) : undefined;
    return Boolean(doc && isEligible(doc.type, doc.rel_path, LINK_EXCL) && visOk(vis, doc.visibility));
  });
}

function scoreCandidate(srcToks: ReadonlySet<string>, srcTags: ReadonlySet<string>, row: Ring2DocRow): number {
  const tags = parseTags(row.tags_json);
  const toks = filterTokens(`${row.title} ${row.summary} ${tags.join(' ')}`);
  let sharedToks = 0; for (const t of toks) if (srcToks.has(t)) sharedToks += 1;
  let sharedTags = 0; for (const t of tags) if (srcTags.has(t)) sharedTags += 1;
  if (sharedToks === 0 && sharedTags === 0) return 0;
  const cov = toks.size > 0 ? sharedToks / toks.size : 0;
  const bonus = sharedTags > 0 ? Math.min(0.4, 0.2 * sharedTags) : 0;
  return Number(Math.min(1, 0.35 * jaccardSet(srcToks, toks) + 0.65 * cov + bonus).toFixed(4));
}

export function suggestRing2Candidates(ctx: CuratorContext, params: Ring2WeaveQueryParams): Ring2WeaveCandidate[] {
  if (params.sourceChannel !== 'verified_code_memory') return [];
  const rows = ctx.index.db.sqlite.prepare(
    "SELECT doc_key, mount_id, type, rel_path, title, summary, tags_json, visibility FROM documents WHERE status = 'active' AND effective_ring = 'ring-2'"
  ).all() as unknown as Ring2DocRow[];
  if (rows.length === 0) return [];
  const vis: Visibility = params.frontmatter.visibility ?? params.mountVisibility;
  if (hasExplicitRing2Link(ctx, params, vis, new Map(rows.map((r) => [r.doc_key, r])))) return [];
  const srcTags = new Set((params.frontmatter.tags ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean));
  const anchors = (params.frontmatter.code_anchors ?? []).map((a) => `${a.symbol} ${a.file}`).join(' ');
  const srcToks = filterTokens(`${params.frontmatter.title} ${params.frontmatter.summary} ${[...srcTags].join(' ')} ${params.body.slice(0, 2000)} ${anchors}`);
  return rows.filter((r) => r.doc_key !== params.docKey && (!params.allowedMountIds || params.allowedMountIds.has(r.mount_id)) && visOk(vis, r.visibility) && isEligible(r.type, r.rel_path, CAND_EXCL))
    .map((r) => ({ doc_key: r.doc_key, title: r.title, score: scoreCandidate(srcToks, srcTags, r) }))
    .filter((c) => c.score >= MIN_SCORE)
    .sort((a, b) => (b.score !== a.score ? b.score - a.score : a.doc_key < b.doc_key ? -1 : a.doc_key > b.doc_key ? 1 : 0))
    .slice(0, MAX_HINTS);
}

export function appendRing2WeaveHints(ctx: CuratorContext, params: Ring2WeaveHintParams): readonly string[] {
  const top = suggestRing2Candidates(ctx, params);
  return top.length === 0 ? params.existingWarnings : [...params.existingWarnings, ...top.map((c) => `ring2_weave_hint: consider linking ring-2 principle [[${c.doc_key}]] ("${c.title}", score=${c.score.toFixed(2)})`)];
}
