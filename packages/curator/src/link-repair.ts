import path from 'node:path';
import type { CoreFrontmatter, DocStatus, HydratedDocument } from '@pcos/contracts';
import { resolveContainedPath, type ResolvedMount } from '@pcos/palace-fs';
import { extractBareId, todayIsoDate } from './context.js';
import type { CuratorContext } from './types.js';

export interface PlannedLinkRewrite {
  readonly doc: HydratedDocument;
  readonly absPath: string;
  readonly nextFm: CoreFrontmatter;
  readonly nextBody: string;
}

export interface MovePlan {
  readonly nextFrontmatter: CoreFrontmatter;
  readonly destAbsPath: string;
  readonly rewrites: readonly PlannedLinkRewrite[];
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function rewriteBodyLinks(
  body: string,
  referrerRelPath: string,
  oldRelPath: string,
  newRelPath: string
): { readonly body: string; readonly changed: boolean } {
  const refDir = path.posix.dirname(referrerRelPath);
  const oldRelFromRef = path.posix.relative(refDir === '.' ? '' : refDir, oldRelPath);
  const newRelFromRef = path.posix.relative(refDir === '.' ? '' : refDir, newRelPath);
  const oldNoExt = oldRelPath.replace(/\.md$/i, '');
  const newNoExt = newRelPath.replace(/\.md$/i, '');

  let next = body;
  const mdCandidates = new Set([oldRelPath, `./${oldRelPath}`, oldRelFromRef, `./${oldRelFromRef}`]);
  for (const cand of mdCandidates) {
    if (!cand) continue;
    const re = new RegExp(`(\\]\\()${escapeRegExp(cand)}(#[^)]*)?(\\))`, 'g');
    next = next.replace(re, (_m, p1: string, anchor: string | undefined, p3: string) => {
      return `${p1}${newRelFromRef}${anchor ?? ''}${p3}`;
    });
  }

  for (const [oldWiki, newWiki] of [
    [oldRelPath, newRelPath],
    [oldNoExt, newNoExt],
  ] as const) {
    const wikiRe = new RegExp(`(\\[\\[)${escapeRegExp(oldWiki)}((?:#[^\\]|]+)?(?:\\|[^\\]]+)?\\]\\])`, 'g');
    next = next.replace(wikiRe, `$1${newWiki}$2`);
  }

  return { body: next, changed: next !== body };
}

export function rewriteFrontmatterRefs(
  fm: CoreFrontmatter,
  oldRelPath: string,
  newRelPath: string
): { readonly frontmatter: CoreFrontmatter; readonly changed: boolean } {
  const oldNoExt = oldRelPath.replace(/\.md$/i, '');
  const newNoExt = newRelPath.replace(/\.md$/i, '');
  const mapList = (list: readonly string[] | undefined): { next?: readonly string[]; dirty: boolean } => {
    if (!list) return { dirty: false };
    let dirty = false;
    const next = list.map((item) => {
      const [base, frag] = item.split('#');
      if (base === oldRelPath) {
        dirty = true;
        return frag ? `${newRelPath}#${frag}` : newRelPath;
      }
      if (base === oldNoExt) {
        dirty = true;
        return frag ? `${newNoExt}#${frag}` : newNoExt;
      }
      return item;
    });
    return { next, dirty };
  };

  const linksRes = mapList(fm.links);
  const causedRes = mapList(fm.caused_by);
  const supRes = mapList(fm.supersedes);
  const changed = linksRes.dirty || causedRes.dirty || supRes.dirty;
  if (!changed) return { frontmatter: fm, changed: false };
  return {
    changed: true,
    frontmatter: {
      ...fm,
      ...(linksRes.next ? { links: linksRes.next } : {}),
      ...(causedRes.next ? { caused_by: causedRes.next } : {}),
      ...(supRes.next ? { supersedes: supRes.next } : {}),
    },
  };
}

function findReferencingDocs(
  ctx: CuratorContext,
  targetDoc: HydratedDocument,
  oldRelPath: string
): HydratedDocument[] {
  const mount = ctx.index.palace.config.registry.get(targetDoc.mount_id);
  if (mount.mode === 'ro') return [];

  const candidateKeys = new Set<string>();
  for (const edge of ctx.index.getInboundEdges(targetDoc.doc_key)) {
    candidateKeys.add(edge.src_doc_key);
  }
  const rows = ctx.index.db.sqlite
    .prepare('SELECT doc_key, mount_id, rel_path FROM documents WHERE mount_id = ?')
    .all(targetDoc.mount_id) as { doc_key: string; mount_id: string; rel_path: string }[];

  const oldNoExt = oldRelPath.replace(/\.md$/i, '');
  const bareId = extractBareId(targetDoc.doc_key);
  const docsToInspect: HydratedDocument[] = [];
  for (const row of rows) {
    if (row.doc_key === targetDoc.doc_key) continue;
    try {
      const loaded = ctx.index.palace.readDocument(row.mount_id, row.rel_path);
      const hasBodyHint =
        loaded.body.includes(oldRelPath) ||
        loaded.body.includes(oldNoExt) ||
        loaded.body.includes(bareId);
      if (candidateKeys.has(row.doc_key) || hasBodyHint) {
        docsToInspect.push(loaded);
      }
    } catch {
      // skip unreadable document during scan
    }
  }
  return docsToInspect;
}

export function buildMovePlan(
  ctx: CuratorContext,
  targetDoc: HydratedDocument,
  mount: ResolvedMount,
  newRelPath: string,
  newStatus?: DocStatus
): MovePlan {
  const { absPath: destAbsPath } = resolveContainedPath(mount.root_path, newRelPath);
  const nextStatus =
    newStatus ??
    (targetDoc.zone === '05-Inbox' && !newRelPath.startsWith('05-Inbox/')
      ? 'active'
      : targetDoc.frontmatter.status);
  const nextFrontmatter: CoreFrontmatter = {
    ...targetDoc.frontmatter,
    status: nextStatus,
    updated: todayIsoDate(ctx.now()),
  };
  const candidates = findReferencingDocs(ctx, targetDoc, targetDoc.rel_path);
  const rewrites: PlannedLinkRewrite[] = [];

  for (const refDoc of candidates) {
    const bodyRes = rewriteBodyLinks(refDoc.body, refDoc.rel_path, targetDoc.rel_path, newRelPath);
    const fmRes = rewriteFrontmatterRefs(refDoc.frontmatter, targetDoc.rel_path, newRelPath);
    if (bodyRes.changed || fmRes.changed) {
      const refMount = ctx.index.palace.config.registry.get(refDoc.mount_id);
      const { absPath } = resolveContainedPath(refMount.root_path, refDoc.rel_path);
      rewrites.push({
        doc: refDoc,
        absPath,
        nextFm: fmRes.frontmatter,
        nextBody: bodyRes.body,
      });
    }
  }
  return { nextFrontmatter, destAbsPath, rewrites };
}
