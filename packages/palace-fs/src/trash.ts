import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type Sha256 } from '@pcos/contracts';
import { atomicWriteFile, computeSha256, resolveContainedPath } from './atomic-io.js';
import type { MountRegistry } from './manifest-loader.js';

const MS_PER_DAY = 86_400_000;

export interface TrashMetadata {
  readonly trash_id: string;
  readonly mount_id: string;
  readonly rel_path: string;
  readonly sha256: Sha256;
  readonly trashed_at: string;
  readonly expires_at: string;
  readonly trash_file_rel: string;
}

function formatDayStamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}${m}${d}`;
}

function moveFileSyncCrossDevice(srcPath: string, destPath: string): void {
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err) {
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code !== 'EXDEV') throw err;
    fs.copyFileSync(srcPath, destPath);
    fs.rmSync(srcPath, { force: true });
  }
}

/**
 * Soft-delete a file into `.pcos/trash/<YYYYMMDD>/<uuid>__<basename>` with 30-day retention metadata.
 */
export async function moveToTrash(
  palaceRoot: string,
  registry: MountRegistry,
  mountId: string,
  relPath: string,
  options?: { expectedSha256?: Sha256; retentionDays?: number; now?: Date }
): Promise<TrashMetadata> {
  const mount = registry.get(mountId);
  const { absPath, posixRelPath } = resolveContainedPath(mount.root_path, relPath);
  registry.assertMountWritable(mount, posixRelPath, {
    isUpdate: true,
    ...(options?.expectedSha256 !== undefined ? { expectedSha256: options.expectedSha256 } : {}),
  });
  if (!fs.existsSync(absPath)) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Cannot trash missing file: ${mountId}:${posixRelPath}`);
  }
  const actualSha = computeSha256(fs.readFileSync(absPath));
  if (options?.expectedSha256 !== undefined && actualSha !== options.expectedSha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `expected_sha256 mismatch before trash`, {
      expected_sha256: options.expectedSha256,
      actual_sha256: actualSha,
    });
  }

  const now = options?.now ?? new Date();
  const retentionDays = options?.retentionDays ?? 30;
  const trashId = randomUUID();
  const dayDir = formatDayStamp(now);
  const trashFileRel = path.posix.join(dayDir, `${trashId}__${path.posix.basename(posixRelPath)}`);
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  const destFile = path.join(trashRoot, trashFileRel);
  const metaFile = path.join(trashRoot, dayDir, `${trashId}.meta.json`);

  moveFileSyncCrossDevice(absPath, destFile);
  const meta: TrashMetadata = {
    trash_id: trashId,
    mount_id: mountId,
    rel_path: posixRelPath,
    sha256: actualSha,
    trashed_at: now.toISOString(),
    expires_at: new Date(now.getTime() + retentionDays * MS_PER_DAY).toISOString(),
    trash_file_rel: trashFileRel,
  };
  await atomicWriteFile(metaFile, `${JSON.stringify(meta, null, 2)}\n`, { createOnly: true });
  return meta;
}

function findTrashMetaFile(palaceRoot: string, trashId: string): { metaPath: string; meta: TrashMetadata } | null {
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  if (!fs.existsSync(trashRoot)) return null;
  for (const entry of fs.readdirSync(trashRoot, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const candidate = path.join(trashRoot, entry.name, `${trashId}.meta.json`);
    if (fs.existsSync(candidate)) {
      const meta = JSON.parse(fs.readFileSync(candidate, 'utf8')) as TrashMetadata;
      return { metaPath: candidate, meta };
    }
  }
  return null;
}

export function listTrashEntries(palaceRoot: string): TrashMetadata[] {
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  if (!fs.existsSync(trashRoot)) return [];
  const entries: TrashMetadata[] = [];
  for (const dayDir of fs.readdirSync(trashRoot, { withFileTypes: true })) {
    if (!dayDir.isDirectory()) continue;
    const fullDir = path.join(trashRoot, dayDir.name);
    for (const file of fs.readdirSync(fullDir, { withFileTypes: true })) {
      if (file.isFile() && file.name.endsWith('.meta.json')) {
        entries.push(JSON.parse(fs.readFileSync(path.join(fullDir, file.name), 'utf8')) as TrashMetadata);
      }
    }
  }
  return entries;
}

/**
 * Restore a soft-deleted file from `.pcos/trash/` back to its original mount location.
 */
export async function restoreFromTrash(
  palaceRoot: string,
  registry: MountRegistry,
  trashId: string
): Promise<{ mount_id: string; rel_path: string; sha256: Sha256 }> {
  const located = findTrashMetaFile(palaceRoot, trashId);
  if (!located) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Trash entry "${trashId}" not found`);
  }
  const { metaPath, meta } = located;
  const mount = registry.get(meta.mount_id);
  const { absPath, posixRelPath } = resolveContainedPath(mount.root_path, meta.rel_path);
  registry.assertMountWritable(mount, posixRelPath, { isUpdate: false });
  if (fs.existsSync(absPath)) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Restore target already exists: ${meta.mount_id}:${posixRelPath}`);
  }
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  const trashPayloadPath = path.join(trashRoot, meta.trash_file_rel);
  if (!fs.existsSync(trashPayloadPath)) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Trash payload missing for "${trashId}"`);
  }
  const content = fs.readFileSync(trashPayloadPath);
  const actualSha = computeSha256(content);
  if (actualSha !== meta.sha256) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Trash payload checksum mismatch for "${trashId}"`);
  }
  await atomicWriteFile(absPath, content, { createOnly: true });
  fs.rmSync(trashPayloadPath, { force: true });
  fs.rmSync(metaPath, { force: true });
  return { mount_id: meta.mount_id, rel_path: posixRelPath, sha256: actualSha };
}

/**
 * Lazily purge expired entries from `.pcos/trash/`.
 */
export function purgeExpiredTrash(palaceRoot: string, now = new Date()): string[] {
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  if (!fs.existsSync(trashRoot)) return [];
  const purgedIds: string[] = [];
  for (const meta of listTrashEntries(palaceRoot)) {
    if (Date.parse(meta.expires_at) <= now.getTime()) {
      const payloadPath = path.join(trashRoot, meta.trash_file_rel);
      const dayDir = path.dirname(payloadPath);
      const metaPath = path.join(dayDir, `${meta.trash_id}.meta.json`);
      if (fs.existsSync(payloadPath)) fs.rmSync(payloadPath, { force: true });
      if (fs.existsSync(metaPath)) fs.rmSync(metaPath, { force: true });
      purgedIds.push(meta.trash_id);
    }
  }
  return purgedIds;
}

/**
 * Purge all trash entries belonging to `mountId` under `.pcos/trash/` and prune empty day directories.
 */
export function purgeMountTrash(
  palaceRoot: string,
  mountId: string
): { removed: number; removed_files: string[] } {
  const trashRoot = path.join(path.resolve(palaceRoot), '.pcos', 'trash');
  if (!fs.existsSync(trashRoot)) return { removed: 0, removed_files: [] };

  let removed = 0;
  const removedFiles: string[] = [];

  for (const dayDir of fs.readdirSync(trashRoot, { withFileTypes: true })) {
    if (!dayDir.isDirectory()) continue;
    const fullDayDir = path.join(trashRoot, dayDir.name);
    for (const file of fs.readdirSync(fullDayDir, { withFileTypes: true })) {
      if (!file.isFile() || !file.name.endsWith('.meta.json')) continue;
      const { absPath: metaPath } = resolveContainedPath(trashRoot, path.posix.join(dayDir.name, file.name));
      const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')) as TrashMetadata;
      if (meta.mount_id !== mountId) continue;

      if (meta.trash_file_rel) {
        const { absPath: payloadPath, posixRelPath } = resolveContainedPath(trashRoot, meta.trash_file_rel);
        if (fs.existsSync(payloadPath)) {
          fs.rmSync(payloadPath, { force: true });
          removedFiles.push(posixRelPath);
        }
      }
      if (fs.existsSync(metaPath)) {
        fs.rmSync(metaPath, { force: true });
      }
      removed += 1;
    }
    if (fs.existsSync(fullDayDir) && fs.readdirSync(fullDayDir).length === 0) {
      fs.rmdirSync(fullDayDir);
    }
  }

  return { removed, removed_files: removedFiles };
}
