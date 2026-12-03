import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type Sha256 } from '@pcos/contracts';
import { computeSha256 } from '@pcos/palace-fs';

export const MIRROR_MANIFEST_FILENAME = '.pcos-mirror-manifest.json';

export interface MirrorManifestEntry {
  readonly rel_path: string;
  readonly sha256: Sha256;
  readonly size_bytes: number;
}

export interface MirrorManifest {
  readonly schema_version: 1;
  readonly entries: readonly MirrorManifestEntry[];
}

export interface TreeFileInfo {
  readonly fullPath: string;
  readonly hash: Sha256;
  readonly size: number;
}

export interface TreeSnapshot {
  readonly files: Map<string, TreeFileInfo>;
  readonly dirs: Set<string>;
}

export interface MutableDriftAcc {
  drifted: string[];
  missing: string[];
  symlinks: string[];
  extra: string[];
  issues: string[];
}

export function lstatOrNull(targetPath: string): fs.Stats | null {
  try {
    return fs.lstatSync(targetPath);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code === 'ENOENT' || code === 'ENOTDIR') return null;
    throw err;
  }
}

export function removeEntrySafe(targetPath: string): boolean {
  const lst = lstatOrNull(targetPath);
  if (!lst) return false;
  if (lst.isSymbolicLink()) {
    try {
      fs.unlinkSync(targetPath);
    } catch {
      fs.rmdirSync(targetPath);
    }
    return true;
  }
  fs.rmSync(targetPath, { recursive: true, force: true });
  return true;
}

export function assertNoSymlinkBetween(rootDir: string, leafDir: string): string | null {
  const normRoot = path.resolve(rootDir);
  const rel = path.relative(normRoot, path.resolve(leafDir));
  const parts = rel.split(path.sep).filter((p) => p && p !== '.');
  let cursor = normRoot;
  for (const part of parts) {
    cursor = path.join(cursor, part);
    const lst = lstatOrNull(cursor);
    if (lst?.isSymbolicLink()) return cursor;
  }
  return null;
}

export function collectTree(rootDir: string, options: { ignoreManifest: boolean }): TreeSnapshot {
  const files = new Map<string, TreeFileInfo>();
  const dirs = new Set<string>();
  const walk = (dir: string): void => {
    const rootStat = lstatOrNull(dir);
    if (!rootStat) return;
    if (rootStat.isSymbolicLink()) {
      throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Unexpected symlink/junction: ${dir}`, { path: dir });
    }
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name);
      const stat = fs.lstatSync(fullPath);
      if (stat.isSymbolicLink()) {
        throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Unexpected symlink/junction: ${fullPath}`, {
          path: fullPath,
        });
      }
      const rel = path.relative(rootDir, fullPath).replace(/\\/g, '/');
      if (stat.isDirectory()) {
        dirs.add(rel);
        walk(fullPath);
      } else if (stat.isFile()) {
        if (options.ignoreManifest && rel === MIRROR_MANIFEST_FILENAME) continue;
        const hash = computeSha256(fs.readFileSync(fullPath));
        files.set(rel, { fullPath, hash, size: stat.size });
      }
    }
  };
  walk(rootDir);
  return { files, dirs };
}

export function writeMirrorManifest(destDir: string, tree: TreeSnapshot): string {
  const entries: MirrorManifestEntry[] = [...tree.files.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rel, info]) => ({
      rel_path: rel,
      sha256: info.hash,
      size_bytes: info.size,
    }));
  const manifestPath = path.join(destDir, MIRROR_MANIFEST_FILENAME);
  const manifest: MirrorManifest = { schema_version: 1, entries };
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return manifestPath;
}

export function syncDirectoryPair(srcDir: string, dstDir: string): { fileCount: number; manifestPath: string } {
  const srcStat = lstatOrNull(srcDir);
  if (!srcStat) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Source mirror directory not found: ${srcDir}`);
  }
  if (srcStat.isSymbolicLink() || !srcStat.isDirectory()) {
    throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Source must be a real directory: ${srcDir}`);
  }
  const tree = collectTree(srcDir, { ignoreManifest: true });
  if (tree.files.size === 0) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Refusing to mirror empty source directory: ${srcDir}`);
  }
  removeEntrySafe(dstDir);
  fs.mkdirSync(dstDir, { recursive: true });
  for (const relDir of tree.dirs) {
    fs.mkdirSync(path.join(dstDir, relDir), { recursive: true });
  }
  for (const [rel, info] of tree.files.entries()) {
    const outPath = path.join(dstDir, rel);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.copyFileSync(info.fullPath, outPath);
  }
  const manifestPath = writeMirrorManifest(dstDir, tree);
  return { fileCount: tree.files.size, manifestPath };
}

export function verifyManifestParity(dstDir: string, srcTree: TreeSnapshot, acc: MutableDriftAcc, required: boolean): void {
  const manifestPath = path.join(dstDir, MIRROR_MANIFEST_FILENAME);
  const mStat = lstatOrNull(manifestPath);
  if (!mStat) {
    if (required) {
      acc.missing.push(manifestPath);
      acc.issues.push(`Missing mirror manifest: ${manifestPath}`);
    }
    return;
  }
  if (mStat.isSymbolicLink() || !mStat.isFile()) {
    acc.drifted.push(manifestPath);
    if (mStat.isSymbolicLink()) acc.symlinks.push(manifestPath);
    acc.issues.push(`Mirror manifest must be a regular file: ${manifestPath}`);
    return;
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Partial<MirrorManifest>;
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const expected = [...srcTree.files.entries()].sort(([a], [b]) => a.localeCompare(b));
    const matches =
      parsed.schema_version === 1 &&
      entries.length === expected.length &&
      entries.every((e, i) => e.rel_path === expected[i]?.[0] && e.sha256 === expected[i]?.[1].hash);
    if (!matches) {
      acc.drifted.push(manifestPath);
      acc.issues.push(`Mirror manifest drift detected: ${manifestPath}`);
    }
  } catch {
    acc.drifted.push(manifestPath);
    acc.issues.push(`Corrupt mirror manifest: ${manifestPath}`);
  }
}

export function checkDirectoryPair(srcDir: string, dstDir: string, acc: MutableDriftAcc, requireManifest: boolean): void {
  const dstStat = lstatOrNull(dstDir);
  if (!dstStat) {
    acc.missing.push(dstDir);
    acc.issues.push(`Missing mirror directory: ${dstDir}`);
    return;
  }
  if (dstStat.isSymbolicLink() || !dstStat.isDirectory()) {
    acc.drifted.push(dstDir);
    if (dstStat.isSymbolicLink()) acc.symlinks.push(dstDir);
    acc.issues.push(dstStat.isSymbolicLink() ? `Mirror directory must not be symlink/junction: ${dstDir}` : `Not a directory: ${dstDir}`);
    return;
  }
  let srcTree: TreeSnapshot;
  let dstTree: TreeSnapshot;
  try {
    srcTree = collectTree(srcDir, { ignoreManifest: true });
    dstTree = collectTree(dstDir, { ignoreManifest: true });
  } catch (err) {
    const badPath = err instanceof PcosError && typeof err.detail?.['path'] === 'string' ? err.detail['path'] : dstDir;
    acc.drifted.push(badPath);
    acc.symlinks.push(badPath);
    acc.issues.push(err instanceof Error ? err.message : String(err));
    return;
  }
  for (const [rel, sInfo] of srcTree.files.entries()) {
    const dstPath = path.join(dstDir, rel);
    const dInfo = dstTree.files.get(rel);
    if (!dInfo) {
      acc.missing.push(dstPath);
      acc.issues.push(`Missing mirrored file: ${rel}`);
    } else if (dInfo.hash !== sInfo.hash) {
      acc.drifted.push(dstPath);
      acc.issues.push(`SHA-256 drift detected: ${rel}`);
    }
  }
  for (const rel of dstTree.files.keys()) {
    if (!srcTree.files.has(rel)) {
      const extraPath = path.join(dstDir, rel);
      acc.drifted.push(extraPath);
      acc.extra.push(extraPath);
      acc.issues.push(`Extra file in mirror: ${rel}`);
    }
  }
  for (const relDir of dstTree.dirs) {
    if (!srcTree.dirs.has(relDir)) {
      const extraDir = path.join(dstDir, relDir);
      acc.drifted.push(extraDir);
      acc.extra.push(extraDir);
      acc.issues.push(`Extra directory in mirror: ${relDir}`);
    }
  }
  verifyManifestParity(dstDir, srcTree, acc, requireManifest);
}

export function checkFilePair(srcFile: string, dstFile: string, acc: MutableDriftAcc): void {
  const dstStat = lstatOrNull(dstFile);
  if (!dstStat) {
    acc.missing.push(dstFile);
    acc.issues.push(`Missing mirrored file: ${dstFile}`);
    return;
  }
  if (dstStat.isSymbolicLink() || !dstStat.isFile()) {
    acc.drifted.push(dstFile);
    if (dstStat.isSymbolicLink()) acc.symlinks.push(dstFile);
    acc.issues.push(`Mirror file must be regular file (not symlink): ${dstFile}`);
    return;
  }
  if (computeSha256(fs.readFileSync(srcFile)) !== computeSha256(fs.readFileSync(dstFile))) {
    acc.drifted.push(dstFile);
    acc.issues.push(`SHA-256 drift detected: ${dstFile}`);
  }
}
