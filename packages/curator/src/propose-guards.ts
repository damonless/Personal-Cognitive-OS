import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type SourceChannel, type Visibility } from '@pcos/contracts';
import { getMountSubdirs, isPathInMountInbox, type ResolvedMount } from '@pcos/palace-fs';
import type { CuratorContext } from './types.js';

const HUB_BASENAMES = new Set(['home', 'readme', 'index', 'atlas', 'moc']);

export interface BatchPeerEntry {
  readonly docKey: string;
  readonly mountId: string;
  readonly docId: string;
  readonly relPath: string;
  readonly type: string;
  readonly status: string;
  readonly visibility: Visibility;
}

export interface BatchCollisionTarget {
  readonly docKey: string;
  readonly absPath: string;
  readonly createOnly: boolean;
  readonly supersededTarget?: { readonly absPath: string; readonly doc: { readonly doc_key: string } };
}

interface PeerRow {
  readonly doc_key: string;
  readonly mount_id: string;
  readonly doc_id: string;
  readonly rel_path: string;
  readonly type: string;
  readonly status: string;
  readonly visibility: Visibility;
}

function normFsPath(absPath: string): string {
  const resolved = path.resolve(absPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isHubDoc(type: string, relPath: string): boolean {
  if (type === 'moc' || type === 'atlas') return true;
  const posix = relPath.replace(/\\/g, '/');
  const stem = path.posix.basename(posix, path.posix.extname(posix)).toLowerCase();
  return HUB_BASENAMES.has(stem);
}

export function readExtString(fm: Record<string, unknown> | undefined, ns: string, key: string): string | undefined {
  const ext = fm?.['ext'];
  if (!ext || typeof ext !== 'object' || Array.isArray(ext)) return undefined;
  const bucket = (ext as Record<string, unknown>)[ns];
  if (!bucket || typeof bucket !== 'object' || Array.isArray(bucket)) return undefined;
  const val = (bucket as Record<string, unknown>)[key];
  return typeof val === 'string' && val.trim() ? val.trim() : undefined;
}

export function assertAiDistilledTargetInInbox(
  sourceChannel: SourceChannel,
  mount: ResolvedMount,
  relPath: string,
  opLabel: string
): void {
  if (sourceChannel !== 'ai_distilled' || isPathInMountInbox(mount, relPath)) return;
  const expectedInbox = `${getMountSubdirs(mount).inboxDir}/`;
  throw new PcosError(
    'PCOS_ERR_GATED_RW_DENIED',
    `AI-distilled ${opLabel} cannot modify non-inbox document "${mount.id}:${relPath}" (must reside in ${expectedInbox})`
  );
}

function registerPeerEntry(
  entry: BatchPeerEntry, byQualified: Map<string, string>, byRelPath: Map<string, string>, byIdOrStem: Map<string, string>
): void {
  const relNoExt = entry.relPath.replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '').toLowerCase();
  const mountLower = entry.mountId.toLowerCase();
  const stem = path.posix.basename(relNoExt);
  byQualified.set(entry.docKey.toLowerCase(), entry.docKey);
  byQualified.set(`${mountLower}:${relNoExt}`, entry.docKey);
  byQualified.set(`${mountLower}/${relNoExt}`, entry.docKey);
  if (!byRelPath.has(relNoExt)) byRelPath.set(relNoExt, entry.docKey);
  if (!byIdOrStem.has(entry.docId.toLowerCase())) byIdOrStem.set(entry.docId.toLowerCase(), entry.docKey);
  if (stem && !byIdOrStem.has(stem)) byIdOrStem.set(stem, entry.docKey);
}

/**
 * Build a peer-link resolver backed by active non-hub documents in `palace.db` plus optional same-batch peers.
 */
export function createCuratorPeerResolver(
  ctx: CuratorContext,
  extraBatchPeers: readonly BatchPeerEntry[] = [],
  targetVisibility: Visibility = 'personal'
): (rawRef: string) => string | null {
  const allowEmployer = targetVisibility === 'employer';
  const activeDocs = new Map<string, BatchPeerEntry>();
  const rows = ctx.index.db.sqlite
    .prepare("SELECT doc_key, mount_id, doc_id, rel_path, type, status, visibility FROM documents WHERE status = 'active'")
    .all() as unknown as PeerRow[];
  for (const r of rows) {
    if (!allowEmployer && r.visibility === 'employer') continue;
    if (!isHubDoc(r.type, r.rel_path)) {
      activeDocs.set(r.doc_key, {
        docKey: r.doc_key, mountId: r.mount_id, docId: r.doc_id, relPath: r.rel_path,
        type: r.type, status: r.status, visibility: r.visibility,
      });
    }
  }
  for (const peer of extraBatchPeers) {
    if ((!allowEmployer && peer.visibility === 'employer') || peer.status !== 'active' || isHubDoc(peer.type, peer.relPath)) {
      activeDocs.delete(peer.docKey);
    } else {
      activeDocs.set(peer.docKey, peer);
    }
  }
  const byQualified = new Map<string, string>();
  const byRelPath = new Map<string, string>();
  const byIdOrStem = new Map<string, string>();
  for (const entry of activeDocs.values()) registerPeerEntry(entry, byQualified, byRelPath, byIdOrStem);

  return (rawRef: string): string | null => {
    const clean = rawRef.split('#')[0]?.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\.md$/i, '').toLowerCase() ?? '';
    if (!clean) return null;
    const qualified = byQualified.get(clean);
    if (qualified) return qualified;
    return clean.includes(':') ? null : (byRelPath.get(clean) ?? byIdOrStem.get(clean) ?? null);
  };
}

/**
 * Reject intra-batch docKey collisions, path collisions, supersede target overlaps, and existing create targets.
 */
export function assertNoBatchCollisions(prepared: readonly BatchCollisionTarget[]): void {
  const seenKeys = new Set<string>();
  const seenPaths = new Set<string>();
  const supersededPaths = new Map<string, string>();
  for (const p of prepared) {
    if (!p.supersededTarget) continue;
    const supPath = normFsPath(p.supersededTarget.absPath);
    if (supersededPaths.has(supPath)) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Duplicate supersede target in batch: ${p.supersededTarget.doc.doc_key}`);
    }
    supersededPaths.set(supPath, p.supersededTarget.doc.doc_key);
  }
  for (const p of prepared) {
    if (seenKeys.has(p.docKey)) throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Duplicate doc_key in batch: ${p.docKey}`);
    seenKeys.add(p.docKey);
    const np = normFsPath(p.absPath);
    if (seenPaths.has(np)) throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Duplicate target path in batch: ${p.absPath}`);
    seenPaths.add(np);
    if (supersededPaths.has(np)) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Batch target collides with superseded document: ${supersededPaths.get(np)}`);
    }
    if (p.createOnly && fs.existsSync(p.absPath)) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Create target already exists on disk: ${p.docKey}`);
    }
  }
}

export function findDeepestExistingDir(absPath: string, stopRoot: string): string {
  const normStop = normFsPath(stopRoot);
  let dir = path.dirname(path.resolve(absPath));
  while (normFsPath(dir) !== normStop && !fs.existsSync(dir)) {
    const parent = path.dirname(dir);
    if (normFsPath(parent) === normFsPath(dir)) break;
    dir = parent;
  }
  return dir;
}

export function removeCreatedEmptyDirs(absPath: string, ancestorDir: string, stopRoot: string): void {
  const normAncestor = normFsPath(ancestorDir);
  const normStop = normFsPath(stopRoot);
  let dir = path.dirname(path.resolve(absPath));
  while (normFsPath(dir) !== normAncestor && normFsPath(dir) !== normStop) {
    try {
      if (!fs.existsSync(dir) || fs.readdirSync(dir).length > 0) break;
      fs.rmdirSync(dir);
    } catch {
      break;
    }
    const parent = path.dirname(dir);
    if (normFsPath(parent) === normFsPath(dir)) break;
    dir = parent;
  }
}
