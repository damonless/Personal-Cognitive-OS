import fs from 'node:fs';
import path from 'node:path';
import type { CuratorContext } from './types.js';

const ATTACHMENT_EXTS = new Set([
  '.pdf', '.xlsx', '.xls', '.docx', '.docm', '.pptx',
  '.png', '.jpg', '.jpeg', '.gif', '.svg', '.webp',
  '.zip', '.7z', '.rar', '.pcbdoc', '.schdoc', '.prjpcb',
  '.dwg', '.bin', '.hex', '.dat', '.csv',
]);

const SKIP_WALK_DIRS = new Set([
  '.git', 'node_modules', '.pcos', '.obsidian', '.kb', '__pycache__',
  'dist', 'build', 'obj', 'bin', 'target', '.vs', 'Debug', 'Release', 'coverage',
]);
const EXTERNAL_SCHEME_RE = /^(?:https?:\/\/|mailto:|feishu:\/\/|gdrive:\/\/)/i;
const MAX_ASSET_WALK_DEPTH = 6;
const MAX_ASSET_WALK_FILES = 25_000;

function safeDecodeRef(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

interface IndexedDocRefRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly title: string;
  readonly ext_json: string;
}

interface EdgeQueryRow {
  readonly src_doc_key: string;
  readonly target_ref: string;
  readonly src_mount_id: string;
  readonly src_rel_path: string;
}

export interface BrokenLinkEntry {
  readonly src_doc_key: string;
  readonly target_ref: string;
  readonly src_mount_id: string;
}

function addDocumentAliases(targetSet: Set<string>, doc: IndexedDocRefRow): void {
  const relLower = doc.rel_path.replace(/\\/g, '/').toLowerCase();
  const stem = path.posix.basename(relLower, '.md');
  targetSet.add(doc.doc_key.toLowerCase());
  targetSet.add(doc.doc_id.toLowerCase());
  targetSet.add(relLower);
  if (relLower.endsWith('.md')) targetSet.add(relLower.slice(0, -3));
  if (stem) {
    targetSet.add(stem);
    const stripped = stem.replace(/^\d+-/, '');
    if (stripped) targetSet.add(stripped);
  }
  const normTitle = doc.title.trim().toLowerCase();
  if (normTitle) targetSet.add(normTitle);

  if (doc.ext_json && doc.ext_json.includes('aliases')) {
    try {
      const ext = JSON.parse(doc.ext_json) as Record<string, Record<string, unknown>>;
      for (const bucket of Object.values(ext)) {
        const aliases = bucket?.['aliases'];
        if (typeof aliases === 'string' && aliases.trim()) {
          targetSet.add(aliases.trim().toLowerCase());
        } else if (Array.isArray(aliases)) {
          for (const a of aliases) {
            if (typeof a === 'string' && a.trim()) targetSet.add(a.trim().toLowerCase());
          }
        }
      }
    } catch {
      // ignore malformed ext_json
    }
  }
}

function buildAssetFilenameIndex(bindings: Readonly<Record<string, string>> | undefined): Set<string> {
  const files = new Set<string>();
  if (!bindings) return files;
  let scanned = 0;

  const walk = (dir: string, depth: number): void => {
    if (depth > MAX_ASSET_WALK_DEPTH || scanned >= MAX_ASSET_WALK_FILES) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries) {
      if (scanned >= MAX_ASSET_WALK_FILES) break;
      if (SKIP_WALK_DIRS.has(ent.name) || ent.name.startsWith('.')) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) {
        walk(full, depth + 1);
      } else if (ent.isFile()) {
        scanned += 1;
        files.add(ent.name.toLowerCase());
      }
    }
  };

  for (const rawRoot of Object.values(bindings)) {
    if (typeof rawRoot === 'string' && rawRoot.trim() && fs.existsSync(rawRoot)) {
      try {
        if (fs.statSync(rawRoot).isDirectory()) walk(rawRoot, 0);
      } catch {
        // ignore unreadable root
      }
    }
  }
  return files;
}

function isAttachmentReference(baseRef: string): boolean {
  const ext = path.posix.extname(baseRef.trim()).toLowerCase();
  return ext.length > 1 && ATTACHMENT_EXTS.has(ext);
}

function resolveAttachmentOnDisk(
  ctx: CuratorContext,
  edge: EdgeQueryRow,
  baseRef: string,
  lazyAssetNames: () => Set<string>
): boolean {
  const rawRel = baseRef.replace(/\\/g, '/').replace(/^\/+/, '');
  const decodedRel = safeDecodeRef(rawRel);
  const candidates = rawRel === decodedRel ? [rawRel] : [rawRel, decodedRel];
  try {
    const mount = ctx.index.palace.config.registry.get(edge.src_mount_id);
    const srcDir = path.posix.dirname(edge.src_rel_path);
    for (const cleanRel of candidates) {
      const relCandidate = path.posix.normalize(path.posix.join(srcDir === '.' ? '' : srcDir, cleanRel));
      if (!relCandidate.startsWith('..') && fs.existsSync(path.join(mount.root_path, relCandidate))) {
        return true;
      }
      if (!cleanRel.startsWith('..') && fs.existsSync(path.join(mount.root_path, cleanRel))) {
        return true;
      }
    }
  } catch {
    // ignore unmounted lookup
  }
  const assetNames = lazyAssetNames();
  for (const cleanRel of candidates) {
    const baseName = path.posix.basename(cleanRel).toLowerCase();
    if (baseName.length > 0 && assetNames.has(baseName)) return true;
  }
  return false;
}

/**
 * Find broken internal document/attachment links with Obsidian short-name indexing and ASSETS_ROOT fallback.
 */
export function findBrokenLinksWithIndex(
  ctx: CuratorContext,
  allowedMountIds?: ReadonlySet<string>
): BrokenLinkEntry[] {
  const docs = ctx.index.db.sqlite
    .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title, ext_json FROM documents')
    .all() as unknown as IndexedDocRefRow[];

  const byMount = new Map<string, Set<string>>();
  const globalSet = new Set<string>();
  for (const d of docs) {
    let set = byMount.get(d.mount_id);
    if (!set) {
      set = new Set<string>();
      byMount.set(d.mount_id, set);
    }
    addDocumentAliases(set, d);
    addDocumentAliases(globalSet, d);
  }

  const edges = ctx.index.db.sqlite
    .prepare(
      'SELECT e.src_doc_key, e.target_ref, d.mount_id AS src_mount_id, d.rel_path AS src_rel_path FROM edges e JOIN documents d ON d.doc_key = e.src_doc_key'
    )
    .all() as unknown as EdgeQueryRow[];

  let assetNamesCache: Set<string> | null = null;
  const getAssetNames = (): Set<string> => {
    if (!assetNamesCache) {
      assetNamesCache = buildAssetFilenameIndex(ctx.index.palace.config.localBinding?.bindings);
    }
    return assetNamesCache;
  };

  const broken: BrokenLinkEntry[] = [];
  for (const edge of edges) {
    if (allowedMountIds && !allowedMountIds.has(edge.src_mount_id)) continue;
    const rawTarget = edge.target_ref.trim();
    if (!rawTarget || EXTERNAL_SCHEME_RE.test(rawTarget)) continue;

    if (rawTarget.toLowerCase().startsWith('local://')) {
      try {
        if (ctx.index.palace.locateAsset(rawTarget, edge.src_mount_id, false).status === 'resolved') continue;
      } catch {
        // fall through to broken
      }
      broken.push({ src_doc_key: edge.src_doc_key, target_ref: edge.target_ref, src_mount_id: edge.src_mount_id });
      continue;
    }

    const baseRef = (rawTarget.split('#')[0] ?? rawTarget).trim();
    if (!baseRef) continue;
    if (ctx.index.getDocument(baseRef)) continue;

    const normRef = baseRef.replace(/\\/g, '/');
    const decodedRef = safeDecodeRef(normRef);
    const refVariants = normRef === decodedRef ? [normRef] : [normRef, decodedRef];
    const srcDir = path.posix.dirname(edge.src_rel_path);
    const mountIndex = byMount.get(edge.src_mount_id);

    let resolvedDoc = false;
    for (const variant of refVariants) {
      const baseLower = variant.toLowerCase();
      const baseNoMd = baseLower.endsWith('.md') ? baseLower.slice(0, -3) : baseLower;
      const resolvedRel = path.posix.normalize(path.posix.join(srcDir === '.' ? '' : srcDir, variant)).toLowerCase();
      const resolvedNoMd = resolvedRel.endsWith('.md') ? resolvedRel.slice(0, -3) : resolvedRel;
      if (
        mountIndex?.has(baseLower) ||
        mountIndex?.has(baseNoMd) ||
        mountIndex?.has(resolvedRel) ||
        mountIndex?.has(resolvedNoMd) ||
        globalSet.has(baseLower) ||
        globalSet.has(baseNoMd)
      ) {
        resolvedDoc = true;
        break;
      }
    }
    if (resolvedDoc) continue;

    if (isAttachmentReference(decodedRef) && resolveAttachmentOnDisk(ctx, edge, baseRef, getAssetNames)) {
      continue;
    }

    broken.push({ src_doc_key: edge.src_doc_key, target_ref: edge.target_ref, src_mount_id: edge.src_mount_id });
  }
  return broken;
}
