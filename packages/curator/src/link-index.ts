import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Ring } from '@pcos/contracts';
import type { CrossRingDependencyFinding, CuratorContext } from './types.js';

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
const MAX_ASSET_WALK_DEPTH = 8;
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
  readonly asset_refs_json: string;
}

interface EdgeQueryRow {
  readonly src_doc_key: string;
  readonly target_ref: string;
  readonly src_mount_id: string;
  readonly src_rel_path: string;
}

export type BrokenLinkSource = 'edge' | 'asset_ref';

export interface BrokenLinkEntry {
  readonly src_doc_key: string;
  readonly target_ref: string;
  readonly src_mount_id: string;
  readonly src_rel_path: string;
  readonly source: BrokenLinkSource;
}

function isLocalAssetRefResolved(ctx: CuratorContext, mountId: string, rawRef: string): boolean {
  try {
    return rawRef.toLowerCase().startsWith('file://') ? fs.existsSync(fileURLToPath(rawRef)) : ctx.index.palace.locateAsset(rawRef, mountId, false).status === 'resolved';
  } catch { return false; }
}

function scanBrokenAssetRefs(ctx: CuratorContext, docs: readonly IndexedDocRefRow[], allowedMountIds: ReadonlySet<string> | undefined, recordBroken: (e: BrokenLinkEntry) => void): void {
  for (const d of docs) {
    if ((allowedMountIds && !allowedMountIds.has(d.mount_id)) || !d.asset_refs_json || d.asset_refs_json === '[]') continue;
    let refs: unknown;
    try { refs = JSON.parse(d.asset_refs_json); } catch { continue; }
    for (const item of Array.isArray(refs) ? refs : []) {
      const r = typeof item === 'string' ? item.trim() : '';
      if (r && !EXTERNAL_SCHEME_RE.test(r) && !isLocalAssetRefResolved(ctx, d.mount_id, r)) recordBroken({ src_doc_key: d.doc_key, target_ref: r, src_mount_id: d.mount_id, src_rel_path: d.rel_path, source: 'asset_ref' });
    }
  }
}

function addDocumentAliases(targetSet: Set<string>, doc: IndexedDocRefRow, mountRelPath?: string): void {
  const relLower = doc.rel_path.replace(/\\/g, '/').toLowerCase();
  const stem = path.posix.basename(relLower, '.md');
  targetSet.add(doc.doc_key.toLowerCase());
  targetSet.add(doc.doc_id.toLowerCase());
  targetSet.add(relLower);
  if (relLower.endsWith('.md')) targetSet.add(relLower.slice(0, -3));
  if (mountRelPath) {
    const cleanPrefix = mountRelPath.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '').toLowerCase();
    if (cleanPrefix) {
      const prefixed = `${cleanPrefix}/${relLower}`;
      targetSet.add(prefixed);
      if (prefixed.endsWith('.md')) targetSet.add(prefixed.slice(0, -3));
    }
  }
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
      const palaceCandidate = path.resolve(ctx.palaceRoot, cleanRel);
      const relToPalace = path.relative(ctx.palaceRoot, palaceCandidate);
      if (!relToPalace.startsWith('..') && !path.isAbsolute(relToPalace) && fs.existsSync(palaceCandidate)) {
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
    .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title, ext_json, asset_refs_json FROM documents')
    .all() as unknown as IndexedDocRefRow[];

  const mountRelById = new Map<string, string>();
  for (const m of ctx.index.palace.config.registry.list()) {
    if (m.rel_path) mountRelById.set(m.id, m.rel_path);
  }
  const byMount = new Map<string, Set<string>>();
  const globalSet = new Set<string>();
  for (const d of docs) {
    let set = byMount.get(d.mount_id);
    if (!set) {
      set = new Set<string>();
      byMount.set(d.mount_id, set);
    }
    const mRel = mountRelById.get(d.mount_id);
    addDocumentAliases(set, d, mRel);
    addDocumentAliases(globalSet, d, mRel);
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
  const seenBroken = new Set<string>();
  const recordBroken = (e: BrokenLinkEntry): void => { const k = `${e.src_doc_key}\0${e.target_ref}`; if (!seenBroken.has(k)) { seenBroken.add(k); broken.push(e); } };
  for (const edge of edges) {
    if (allowedMountIds && !allowedMountIds.has(edge.src_mount_id)) continue;
    if (!isEdgeTargetResolved(ctx, edge, byMount, globalSet, getAssetNames)) recordBroken({ src_doc_key: edge.src_doc_key, target_ref: edge.target_ref, src_mount_id: edge.src_mount_id, src_rel_path: edge.src_rel_path, source: 'edge' });
  }
  scanBrokenAssetRefs(ctx, docs, allowedMountIds, recordBroken);
  return broken;
}

function isEdgeTargetResolved(ctx: CuratorContext, edge: EdgeQueryRow, byMount: ReadonlyMap<string, ReadonlySet<string>>, globalSet: ReadonlySet<string>, getAssetNames: () => Set<string>): boolean {
  const rawTarget = edge.target_ref.trim();
  if (!rawTarget || EXTERNAL_SCHEME_RE.test(rawTarget)) return true;
  if (rawTarget.toLowerCase().startsWith('local://') || rawTarget.toLowerCase().startsWith('file://')) return isLocalAssetRefResolved(ctx, edge.src_mount_id, rawTarget);
  const baseRef = (rawTarget.split('#')[0] ?? rawTarget).trim();
  if (!baseRef || ctx.index.getDocument(baseRef)) return true;
  const normRef = baseRef.replace(/\\/g, '/'), decodedRef = safeDecodeRef(normRef), srcDir = path.posix.dirname(edge.src_rel_path), mountIndex = byMount.get(edge.src_mount_id);
  for (const v of normRef === decodedRef ? [normRef] : [normRef, decodedRef]) {
    const baseLower = v.toLowerCase(), baseNoMd = baseLower.endsWith('.md') ? baseLower.slice(0, -3) : baseLower;
    const resolvedRel = path.posix.normalize(path.posix.join(srcDir === '.' ? '' : srcDir, v)).toLowerCase(), resolvedNoMd = resolvedRel.endsWith('.md') ? resolvedRel.slice(0, -3) : resolvedRel;
    if (mountIndex?.has(baseLower) || mountIndex?.has(baseNoMd) || mountIndex?.has(resolvedRel) || mountIndex?.has(resolvedNoMd) || globalSet.has(baseLower) || globalSet.has(baseNoMd)) return true;
  }
  return isAttachmentReference(decodedRef) && resolveAttachmentOnDisk(ctx, edge, baseRef, getAssetNames);
}

/**
 * Detect forbidden static links from Ring 0/1 documents into Ring 2/3 mounts (`[one-way-cross-ring-links]`).
 */
export function findCrossRingDependencies(ctx: CuratorContext): CrossRingDependencyFinding[] {
  const mountRing = new Map<string, Ring>();
  const mountRelById = new Map<string, string>();
  for (const m of ctx.index.palace.config.registry.list()) {
    mountRing.set(m.id, m.ring);
    if (m.rel_path) mountRelById.set(m.id, m.rel_path);
  }
  const docs = ctx.index.db.sqlite
    .prepare('SELECT doc_key, mount_id, doc_id, rel_path, title, ext_json, asset_refs_json FROM documents')
    .all() as unknown as IndexedDocRefRow[];
  const aliasTargets = new Map<string, { readonly mount_id: string; readonly ring: Ring }[]>();
  for (const d of docs) {
    const ring = mountRing.get(d.mount_id);
    if (!ring) continue;
    const keys = new Set<string>();
    addDocumentAliases(keys, d, mountRelById.get(d.mount_id));
    for (const k of keys) {
      const list = aliasTargets.get(k);
      if (list) list.push({ mount_id: d.mount_id, ring });
      else aliasTargets.set(k, [{ mount_id: d.mount_id, ring }]);
    }
  }
  const edges = ctx.index.db.sqlite
    .prepare(
      'SELECT e.src_doc_key, e.target_ref, d.mount_id AS src_mount_id, d.rel_path AS src_rel_path FROM edges e JOIN documents d ON d.doc_key = e.src_doc_key'
    )
    .all() as unknown as EdgeQueryRow[];
  const findings: CrossRingDependencyFinding[] = [];
  for (const edge of edges) {
    const srcRing = mountRing.get(edge.src_mount_id);
    if (srcRing !== 'ring-0' && srcRing !== 'ring-1') continue;
    const raw = edge.target_ref.trim();
    if (!raw || EXTERNAL_SCHEME_RE.test(raw) || /^(?:local|file):\/\//i.test(raw)) continue;
    const baseRef = (raw.split('#')[0] ?? raw).trim();
    if (!baseRef) continue;
    const direct = ctx.index.getDocument(baseRef);
    let hit: { readonly mount_id: string; readonly ring: Ring } | undefined = direct
      ? { mount_id: direct.mount_id, ring: mountRing.get(direct.mount_id) ?? 'ring-0' }
      : undefined;
    if (!hit) {
      const norm = safeDecodeRef(baseRef.replace(/\\/g, '/')).toLowerCase();
      const noMd = norm.endsWith('.md') ? norm.slice(0, -3) : norm;
      const cands = [...(aliasTargets.get(norm) ?? []), ...(aliasTargets.get(noMd) ?? [])];
      if (!cands.some((c) => c.ring === 'ring-0' || c.ring === 'ring-1')) {
        hit = cands.find((c) => c.ring === 'ring-2' || c.ring === 'ring-3');
      }
    }
    if (hit && (hit.ring === 'ring-2' || hit.ring === 'ring-3')) {
      findings.push({
        src_doc_key: edge.src_doc_key,
        src_ring: srcRing,
        target_ref: edge.target_ref,
        target_mount_id: hit.mount_id,
        target_ring: hit.ring,
      });
    }
  }
  return findings;
}
