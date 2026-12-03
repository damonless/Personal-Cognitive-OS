import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type DriftReport, type MirrorPair } from '@pcos/contracts';
import { atomicWriteFile } from '@pcos/palace-fs';
import {
  MIRROR_MANIFEST_FILENAME,
  assertNoSymlinkBetween,
  checkDirectoryPair,
  checkFilePair,
  lstatOrNull,
  removeEntrySafe,
  syncDirectoryPair,
  type MirrorManifest,
  type MirrorManifestEntry,
  type MutableDriftAcc,
} from './mirror-tree.js';

export { MIRROR_MANIFEST_FILENAME, type MirrorManifest, type MirrorManifestEntry };

export interface WorkspaceMirrorOptions {
  readonly sourceDir: string;
  readonly workspaceRoot: string;
  readonly targetSubdir?: string;
}

export interface DetailedDriftReport extends DriftReport {
  readonly symlink_paths: readonly string[];
  readonly extra_paths: readonly string[];
  readonly issues: readonly string[];
}

/**
 * Synchronize physical file or directory mirror pairs without symlinks or NTFS junctions.
 */
export async function syncMirrorPairs(
  pairs: readonly MirrorPair[]
): Promise<{ readonly synced_files: number; readonly manifests_written: readonly string[] }> {
  let syncedFiles = 0;
  const manifests: string[] = [];
  for (const pair of pairs) {
    const srcAbs = path.resolve(pair.source_path);
    const dstAbs = path.resolve(pair.mirror_path);
    const srcStat = lstatOrNull(srcAbs);
    if (!srcStat) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Mirror source not found: ${srcAbs}`);
    }
    if (srcStat.isSymbolicLink()) {
      throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Mirror source cannot be symlink: ${srcAbs}`);
    }
    if (srcStat.isDirectory()) {
      const res = syncDirectoryPair(srcAbs, dstAbs);
      syncedFiles += res.fileCount;
      manifests.push(res.manifestPath);
    } else {
      removeEntrySafe(dstAbs);
      await atomicWriteFile(dstAbs, fs.readFileSync(srcAbs));
      syncedFiles += 1;
    }
  }
  return { synced_files: syncedFiles, manifests_written: manifests };
}

/**
 * Verify SHA-256 parity and zero-symlink compliance across mirror pairs.
 */
export function checkMirrorDrift(
  pairs: readonly MirrorPair[],
  options?: { readonly requireManifest?: boolean }
): DetailedDriftReport {
  const acc: MutableDriftAcc = { drifted: [], missing: [], symlinks: [], extra: [], issues: [] };
  for (const pair of pairs) {
    const srcAbs = path.resolve(pair.source_path);
    const dstAbs = path.resolve(pair.mirror_path);
    const srcStat = lstatOrNull(srcAbs);
    if (!srcStat) {
      acc.missing.push(srcAbs);
      acc.issues.push(`Missing mirror source: ${srcAbs}`);
      continue;
    }
    if (srcStat.isSymbolicLink()) {
      acc.drifted.push(srcAbs);
      acc.symlinks.push(srcAbs);
      acc.issues.push(`Mirror source cannot be symlink: ${srcAbs}`);
      continue;
    }
    if (srcStat.isDirectory()) {
      checkDirectoryPair(srcAbs, dstAbs, acc, Boolean(options?.requireManifest));
    } else {
      checkFilePair(srcAbs, dstAbs, acc);
    }
  }
  return {
    clean: acc.drifted.length === 0 && acc.missing.length === 0 && acc.symlinks.length === 0,
    drifted_paths: acc.drifted,
    missing_paths: acc.missing,
    symlink_paths: acc.symlinks,
    extra_paths: acc.extra,
    issues: acc.issues,
  };
}

function isStaleOutOfWorkspacePluginsJson(pluginsJsonPath: string, workspaceRoot: string): boolean {
  const stat = lstatOrNull(pluginsJsonPath);
  if (!stat || !stat.isFile()) return false;
  try {
    const parsed = JSON.parse(fs.readFileSync(pluginsJsonPath, 'utf8')) as { entries?: Array<{ path?: unknown }> };
    const entries = Array.isArray(parsed.entries) ? parsed.entries : [];
    const normRoot = path.resolve(workspaceRoot).toLowerCase();
    return entries.some((entry) => {
      if (typeof entry.path !== 'string') return false;
      const p = entry.path.replace(/\\/g, '/');
      if (p.includes('.shared-agents/') || p.startsWith('..') || p.startsWith('~/')) return true;
      if (path.isAbsolute(entry.path)) {
        return !path.resolve(entry.path).toLowerCase().startsWith(normRoot);
      }
      return false;
    });
  } catch {
    return false;
  }
}

/**
 * Mirror Ring 1 kit assets into a Ring 3 workspace `.agents/` directory as physical files.
 */
export function syncRing3Workspace(opts: WorkspaceMirrorOptions): {
  readonly destDir: string;
  readonly fileCount: number;
  readonly manifestPath: string;
  readonly removedStalePluginsJson: boolean;
} {
  const wsRoot = path.resolve(opts.workspaceRoot);
  const srcDir = path.resolve(opts.sourceDir);
  const targetSubdir = opts.targetSubdir ?? path.basename(srcDir);
  const agentsDir = path.join(wsRoot, '.agents');
  const destDir = path.join(agentsDir, targetSubdir);
  const symAncestor = assertNoSymlinkBetween(wsRoot, agentsDir);
  if (symAncestor) removeEntrySafe(symAncestor);

  fs.mkdirSync(path.dirname(destDir), { recursive: true });
  const pluginsJsonPath = path.join(agentsDir, 'plugins.json');
  let removedStalePluginsJson = false;
  if (isStaleOutOfWorkspacePluginsJson(pluginsJsonPath, wsRoot)) {
    fs.unlinkSync(pluginsJsonPath);
    removedStalePluginsJson = true;
  }
  const res = syncDirectoryPair(srcDir, destDir);
  return {
    destDir,
    fileCount: res.fileCount,
    manifestPath: res.manifestPath,
    removedStalePluginsJson,
  };
}

/**
 * Check Ring 3 workspace `.agents/` mirror for drift, symlinks/junctions, or stale plugins.json.
 */
export function checkRing3Workspace(opts: WorkspaceMirrorOptions): DetailedDriftReport {
  const wsRoot = path.resolve(opts.workspaceRoot);
  const srcDir = path.resolve(opts.sourceDir);
  const targetSubdir = opts.targetSubdir ?? path.basename(srcDir);
  const agentsDir = path.join(wsRoot, '.agents');
  const destDir = path.join(agentsDir, targetSubdir);
  const symAncestor = assertNoSymlinkBetween(wsRoot, path.dirname(destDir));
  if (symAncestor) {
    return {
      clean: false,
      drifted_paths: [symAncestor],
      missing_paths: [],
      symlink_paths: [symAncestor],
      extra_paths: [],
      issues: [`Ancestor directory must not be symlink/junction: ${symAncestor}`],
    };
  }
  const report = checkMirrorDrift([{ source_path: srcDir, mirror_path: destDir }], { requireManifest: true });
  const pluginsJsonPath = path.join(agentsDir, 'plugins.json');
  if (isStaleOutOfWorkspacePluginsJson(pluginsJsonPath, wsRoot)) {
    return {
      clean: false,
      drifted_paths: [...report.drifted_paths, pluginsJsonPath],
      missing_paths: report.missing_paths,
      symlink_paths: report.symlink_paths,
      extra_paths: [...report.extra_paths, pluginsJsonPath],
      issues: [...report.issues, `Stale out-of-workspace plugins.json present: ${pluginsJsonPath}`],
    };
  }
  return report;
}

/**
 * Execute `--sync` and/or `--check` flags across target Ring 3 workspaces.
 */
export function runMirrorFlags(
  argv: readonly string[],
  config: { readonly sourceDir: string; readonly workspaceRoots: readonly string[]; readonly targetSubdir?: string }
): {
  readonly syncedCount: number;
  readonly clean: boolean;
  readonly reports: ReadonlyMap<string, DetailedDriftReport>;
} {
  const known = new Set(['--sync', '--check']);
  const unknown = argv.filter((arg) => !known.has(arg));
  if (unknown.length > 0) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unknown mirror flag(s): ${unknown.join(', ')}`);
  }
  const doSync = argv.includes('--sync') || argv.length === 0;
  const doCheck = argv.includes('--check');
  let syncedCount = 0;
  if (doSync) {
    for (const workspaceRoot of config.workspaceRoots) {
      syncRing3Workspace({
        sourceDir: config.sourceDir,
        workspaceRoot,
        ...(config.targetSubdir !== undefined ? { targetSubdir: config.targetSubdir } : {}),
      });
      syncedCount += 1;
    }
  }
  const reports = new Map<string, DetailedDriftReport>();
  let clean = true;
  if (doCheck) {
    for (const workspaceRoot of config.workspaceRoots) {
      const report = checkRing3Workspace({
        sourceDir: config.sourceDir,
        workspaceRoot,
        ...(config.targetSubdir !== undefined ? { targetSubdir: config.targetSubdir } : {}),
      });
      reports.set(workspaceRoot, report);
      if (!report.clean) clean = false;
    }
  }
  return { syncedCount, clean, reports };
}
