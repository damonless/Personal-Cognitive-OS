import type { HydratedDocument } from '@pcos/contracts';
import { buildCjkIndexAugmentation } from './cjk-tokenizer.js';
import { splitCompoundIdentifier } from './lexicon.js';

export interface SectionRecord {
  readonly heading: string;
  readonly level: number;
  readonly line_start: number;
  readonly line_end: number;
}

export interface EdgeRecord {
  readonly edge_type: 'links' | 'caused_by' | 'supersedes';
  readonly target_ref: string;
}

const HEADING_RE = /^(#{1,6})\s+(.+?)\s*$/;
const WIKI_LINK_RE = /\[\[([^\]|#]+)(?:#[^\]|]+)?(?:\|[^\]]+)?\]\]/g;
const FENCE_RE = /^(`{3,}|~{3,})/;

/**
 * Extract Markdown heading hierarchy with 1-based inclusive line ranges, skipping code fences.
 */
export function extractMarkdownSections(body: string): SectionRecord[] {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const open: { heading: string; level: number; line_start: number; line_end: number }[] = [];
  const stack: number[] = [];
  let inFence = false;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = line.match(HEADING_RE);
    if (!match || !match[1] || !match[2]) continue;
    const level = match[1].length;
    const lineNo = i + 1;
    while (stack.length > 0) {
      const topIdx = stack[stack.length - 1]!;
      if (open[topIdx]!.level < level) break;
      open[topIdx]!.line_end = lineNo - 1;
      stack.pop();
    }
    const nextIdx = open.length;
    open.push({ heading: match[2].trim(), level, line_start: lineNo, line_end: lines.length });
    stack.push(nextIdx);
  }
  return open;
}

/**
 * Slice Markdown body by heading substring and/or 1-based line range.
 */
export function sliceMarkdownSection(
  body: string,
  sectionQuery?: string,
  lineRange?: { readonly start: number; readonly end: number }
): { content: string; startLine: number; endLine: number } {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  let start = 1;
  let end = lines.length;

  if (sectionQuery) {
    const needle = sectionQuery.trim().toLowerCase();
    const hit = extractMarkdownSections(body).find((s) => s.heading.toLowerCase().includes(needle));
    if (hit) {
      start = hit.line_start;
      end = hit.line_end;
    }
  }
  if (lineRange) {
    const relStart = Math.max(1, lineRange.start);
    const relEnd = Math.max(relStart, lineRange.end);
    const slicedStart = start + relStart - 1;
    const slicedEnd = Math.min(end, start + relEnd - 1);
    start = Math.min(slicedStart, Math.max(start, end));
    end = Math.max(start, slicedEnd);
  }

  const sliced = lines.slice(start - 1, end).join('\n');
  return { content: sliced, startLine: start, endLine: end };
}

function collectWikiLinks(body: string): string[] {
  const out: string[] = [];
  let inFence = false;
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    if (FENCE_RE.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    WIKI_LINK_RE.lastIndex = 0;
    for (const m of line.matchAll(WIKI_LINK_RE)) {
      const target = m[1]?.trim();
      if (target) out.push(target);
    }
  }
  return out;
}

function normalizeFrontmatterEdgeRef(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('[[') && s.endsWith(']]')) {
    s = s.slice(2, -2).trim();
  }
  const pipeIdx = s.indexOf('|');
  if (pipeIdx !== -1) s = s.slice(0, pipeIdx);
  const hashIdx = s.indexOf('#');
  if (hashIdx !== -1) s = s.slice(0, hashIdx);
  return s.trim();
}

/**
 * Extract deduplicated graph edges from frontmatter links/caused_by/supersedes and wiki-links.
 */
export function extractDocumentEdges(doc: HydratedDocument): EdgeRecord[] {
  const seen = new Set<string>();
  const edges: EdgeRecord[] = [];
  const pushEdge = (edgeType: EdgeRecord['edge_type'], rawRef: string): void => {
    const ref = rawRef.trim();
    if (!ref) return;
    const key = `${edgeType}\0${ref}`;
    if (seen.has(key)) return;
    seen.add(key);
    edges.push({ edge_type: edgeType, target_ref: ref });
  };

  for (const r of doc.frontmatter.links ?? []) pushEdge('links', normalizeFrontmatterEdgeRef(r));
  for (const r of collectWikiLinks(doc.body)) pushEdge('links', r);
  for (const r of doc.frontmatter.caused_by ?? []) pushEdge('caused_by', normalizeFrontmatterEdgeRef(r));
  for (const r of doc.frontmatter.supersedes ?? []) pushEdge('supersedes', normalizeFrontmatterEdgeRef(r));
  return edges;
}

function flattenExtStrings(ext: HydratedDocument['frontmatter']['ext']): string[] {
  if (!ext) return [];
  const out: string[] = [];
  for (const bucket of Object.values(ext)) {
    for (const val of Object.values(bucket)) {
      if (Array.isArray(val)) {
        for (const item of val) {
          if (item !== null && item !== undefined) out.push(String(item));
        }
      } else if (val !== null && val !== undefined) {
        out.push(String(val));
      }
    }
  }
  return out;
}

/**
 * Build searchable metadata text for `docs_fts_u61.tags_text` and `docs_fts_tri`.
 * Includes tags, ext fields, code anchor symbols, and split camelCase/snake_case tokens.
 */
export function buildSearchableTagsText(doc: HydratedDocument): string {
  const rawTokens: string[] = [
    doc.frontmatter.id,
    doc.rel_path,
    ...(doc.frontmatter.tags ?? []),
    ...flattenExtStrings(doc.frontmatter.ext),
    ...(doc.frontmatter.code_anchors?.map((a) => a.symbol) ?? []),
  ];
  const expanded = new Set<string>();
  for (const item of rawTokens) {
    const trimmed = item.trim();
    if (!trimmed) continue;
    expanded.add(trimmed);
    for (const sub of splitCompoundIdentifier(trimmed)) expanded.add(sub);
  }
  for (const sub of splitCompoundIdentifier(doc.frontmatter.title)) expanded.add(sub);
  const base = [...expanded].join(' ');
  const cjkAug = buildCjkIndexAugmentation(`${doc.frontmatter.title} ${doc.frontmatter.summary} ${(doc.frontmatter.tags ?? []).join(' ')}`);
  return cjkAug ? `${base} ${cjkAug}` : base;
}
