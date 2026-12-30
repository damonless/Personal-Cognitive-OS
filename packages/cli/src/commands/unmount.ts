import fs from 'node:fs';
import path from 'node:path';
import { PcosError, assertValid, validateLocalBinding, validatePalaceManifest } from '@pcos/contracts';
import { CuratorEngine, syncPreferencesToHosts } from '@pcos/curator';
import { IndexEngine, PalaceDb, listDocKeysForMount, purgeMount, resolvePalaceDbPath } from '@pcos/index-engine';
import {
  assertPortableManifest,
  parsePcosYaml,
  purgeMountTrash,
  resolveOwnerRing0Root,
  stringifyPcosYaml,
} from '@pcos/palace-fs';
import {
  TelemetryDb,
  purgeMountTelemetry,
  resolveTelemetryDbPath,
  type PurgeMountTelemetryResult,
} from '@pcos/telemetry';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

function normComparePath(target: string): string {
  const resolved = path.resolve(target);
  const root = path.parse(resolved).root;
  const trimmed = resolved.length > root.length ? resolved.replace(/[\\/]+$/, '') : resolved;
  return process.platform === 'win32' ? trimmed.toLowerCase() : trimmed;
}

function isStrictlyInside(parentAbs: string, childAbs: string): boolean {
  const p = normComparePath(parentAbs);
  const c = normComparePath(childAbs);
  if (p === c) return false;
  const prefix = p.endsWith(path.sep) ? p : `${p}${path.sep}`;
  return c.startsWith(prefix);
}

function isSameOrAncestor(candidateAbs: string, targetAbs: string): boolean {
  const c = normComparePath(candidateAbs);
  const t = normComparePath(targetAbs);
  if (c === t) return true;
  const prefix = c.endsWith(path.sep) ? c : `${c}${path.sep}`;
  return t.startsWith(prefix);
}

function removeLocalBinding(palaceRoot: string, bindingKey?: string): Record<string, string> {
  const localPath = path.join(palaceRoot, '.pcos', 'local.yaml');
  if (!fs.existsSync(localPath)) return {};
  const localObj = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
  const bindings =
    localObj['bindings'] && typeof localObj['bindings'] === 'object' && !Array.isArray(localObj['bindings'])
      ? { ...(localObj['bindings'] as Record<string, string>) }
      : {};
  const prevBindings = { ...bindings };
  if (bindingKey && bindingKey in bindings) {
    delete bindings[bindingKey];
    if (Object.keys(bindings).length === 0) {
      bindings['ASSETS_ROOT'] = path.join(palaceRoot, '.pcos', 'assets');
    }
    localObj['bindings'] = bindings;
    for (const key of ['host_targets', 'repo_roots'] as const) {
      const val = localObj[key];
      if (val !== null && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0) {
        delete localObj[key];
      }
    }
    assertValid(validateLocalBinding(localObj), 'Invalid .pcos/local.yaml after unmount');
    fs.writeFileSync(localPath, stringifyPcosYaml(localObj), 'utf8');
  }
  return prevBindings;
}

function findResidualRing0Refs(db: PalaceDb, mountId: string, docKeys: readonly string[]): number {
  const prefixRows = db.sqlite
    .prepare("SELECT COUNT(*) AS c FROM edges WHERE src_doc_key LIKE 'ring0:%' AND target_ref LIKE ?")
    .get(`${mountId}:%`) as { c: number };
  if (docKeys.length === 0) return prefixRows.c;
  const placeholders = docKeys.map(() => '?').join(', ');
  const exactRows = db.sqlite
    .prepare(
      `SELECT COUNT(*) AS c FROM edges WHERE src_doc_key LIKE 'ring0:%' AND target_ref NOT LIKE ? AND target_ref IN (${placeholders})`
    )
    .get(`${mountId}:%`, ...docKeys) as { c: number };
  return prefixRows.c + exactRows.c;
}

async function runPurgeUnmount(
  palaceRoot: string,
  mountId: string,
  manifestPath: string,
  manifest: Record<string, unknown>,
  mounts: Record<string, unknown>[],
  target: Record<string, unknown>,
  deleteFiles: boolean
): Promise<CliCommandOutcome> {
  const bindingKey = typeof target['local_binding_key'] === 'string' ? target['local_binding_key'] : undefined;
  const relPathRaw = typeof target['rel_path'] === 'string' ? target['rel_path'].trim() : undefined;
  const ownerRel = typeof manifest['owner_root_rel_path'] === 'string' ? manifest['owner_root_rel_path'] : undefined;
  const ring0RootPath = resolveOwnerRing0Root(palaceRoot, ownerRel).rootPath;

  const localPath = path.join(palaceRoot, '.pcos', 'local.yaml');
  const localBindings = fs.existsSync(localPath)
    ? ((parsePcosYaml(fs.readFileSync(localPath, 'utf8'))['bindings'] as Record<string, string> | undefined) ?? {})
    : {};
  const mountRootPath = relPathRaw
    ? path.resolve(palaceRoot, relPathRaw)
    : bindingKey && typeof localBindings[bindingKey] === 'string' && localBindings[bindingKey].trim().length > 0
      ? path.resolve(palaceRoot, localBindings[bindingKey])
      : undefined;

  const palaceDbPath = resolvePalaceDbPath(palaceRoot);
  let docKeys: string[] = [];
  if (fs.existsSync(palaceDbPath)) {
    const db = PalaceDb.open(palaceRoot);
    try {
      docKeys = listDocKeysForMount(db, mountId);
    } finally {
      db.close();
    }
  }

  manifest['mounts'] = mounts.filter((m) => m['id'] !== mountId);
  assertValid(validatePalaceManifest(manifest), 'Invalid palace.yaml after purge unmount');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');
  removeLocalBinding(palaceRoot, bindingKey);

  let purgedDocs = 0;
  let remainingDocs = 0;
  let residualRefs = 0;
  if (fs.existsSync(palaceDbPath)) {
    const db = PalaceDb.open(palaceRoot);
    try {
      purgedDocs = purgeMount(db, mountId).deletedDocs;
      remainingDocs = (
        db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?').get(mountId) as { c: number }
      ).c;
      residualRefs = findResidualRing0Refs(db, mountId, docKeys);
    } finally {
      db.close();
    }
  }

  let telemetryResult: PurgeMountTelemetryResult = {
    pref_history_deleted: 0,
    write_snapshots_deleted: 0,
    gate_events_deleted: 0,
    recall_hits_deleted: 0,
  };
  const telemetryDbPath = resolveTelemetryDbPath(palaceRoot);
  if (fs.existsSync(telemetryDbPath)) {
    const tdb = TelemetryDb.open(palaceRoot);
    try {
      telemetryResult = purgeMountTelemetry(tdb, {
        mountId,
        ...(mountRootPath ? { mountRootPath } : {}),
        docKeys,
      });
    } finally {
      tdb.close();
    }
  }

  const trashResult = purgeMountTrash(palaceRoot, mountId);

  let hostSyncCount = 0;
  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    hostSyncCount = await syncPreferencesToHosts(curator.context);
  } finally {
    curator.close();
  }

  let deletedFiles = false;
  if (deleteFiles && mountRootPath && fs.existsSync(mountRootPath)) {
    if (isSameOrAncestor(mountRootPath, palaceRoot) || isSameOrAncestor(mountRootPath, ring0RootPath)) {
      throw new PcosError(
        'PCOS_ERR_PORTABILITY_VIOLATION',
        `Refusing to delete protected palace/ring0 path: ${mountRootPath}`
      );
    }
    if (relPathRaw && !isStrictlyInside(palaceRoot, mountRootPath)) {
      throw new PcosError(
        'PCOS_ERR_PORTABILITY_VIOLATION',
        `Refusing to delete rel_path mount outside palaceRoot: ${mountRootPath}`
      );
    }
    fs.rmSync(mountRootPath, { recursive: true, force: true });
    deletedFiles = true;
  }

  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos unmount',
    code: 'OK',
    data: {
      mount_id: mountId,
      purged: true,
      removed_slot: true,
      purged_docs: purgedDocs,
      remaining_docs_for_mount: remainingDocs,
      residual_ring0_refs: residualRefs,
      telemetry: telemetryResult,
      trash_removed: trashResult.removed,
      host_sync_count: hostSyncCount,
      deleted_files: deletedFiles,
    },
    ...(residualRefs > 0 ? { warnings: [`Found ${residualRefs} Ring 0 edge(s) referencing ${mountId}:*`] } : {}),
    humanLines: [
      `[OK] Purged ${mountId} (docs=${purgedDocs}, snapshots=${telemetryResult.write_snapshots_deleted}, recall_hits=${telemetryResult.recall_hits_deleted}, trash=${trashResult.removed}, deleted_files=${deletedFiles}, residual_ring0_refs=${residualRefs})`,
    ],
  };
}

/**
 * `pcos unmount` — disable, remove, or 7-step zero-ghost purge a mounted pack.
 */
export async function runUnmountCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const mountId = getStringFlag(args.flags, 'id') ?? args.positionals[0];
  if (!mountId) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos unmount requires --id <mount_id>');
  }
  if (mountId === 'ring0') {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'Cannot unmount reserved mount "ring0"');
  }

  const purge = getBoolFlag(args.flags, 'purge');
  const deleteFiles = getBoolFlag(args.flags, 'delete-files');
  if (deleteFiles && !purge) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos unmount --delete-files requires --purge');
  }

  const manifestPath = path.join(palaceRoot, 'palace.yaml');
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const manifest = parsePcosYaml(rawYaml);
  assertPortableManifest(rawYaml, manifest);

  const mounts = Array.isArray(manifest['mounts']) ? [...(manifest['mounts'] as Record<string, unknown>[])] : [];
  const target = mounts.find((m) => m['id'] === mountId);
  if (!target) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Mount "${mountId}" not found in palace.yaml`);
  }

  if (purge) {
    return runPurgeUnmount(palaceRoot, mountId, manifestPath, manifest, mounts, target, deleteFiles);
  }

  const removeSlot = getBoolFlag(args.flags, 'remove-slot');
  const bindingKey = typeof target['local_binding_key'] === 'string' ? target['local_binding_key'] : undefined;
  manifest['mounts'] = removeSlot
    ? mounts.filter((m) => m['id'] !== mountId)
    : mounts.map((m) => (m['id'] === mountId ? { ...m, enabled: false } : m));
  assertValid(validatePalaceManifest(manifest), 'Invalid palace.yaml after unmount');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');
  removeLocalBinding(palaceRoot, bindingKey);

  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  let remainingDocs = 0;
  let residualRefs: { src_doc_key: string; target_ref: string }[] = [];
  try {
    await engine.rebuild();
    const row = engine.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?').get(mountId) as { c: number };
    remainingDocs = row.c;
    residualRefs = engine.db.sqlite
      .prepare("SELECT src_doc_key, target_ref FROM edges WHERE target_ref LIKE ? AND src_doc_key LIKE 'ring0:%'")
      .all(`${mountId}:%`) as { src_doc_key: string; target_ref: string }[];
  } finally {
    engine.close();
  }

  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos unmount',
    code: 'OK',
    data: {
      mount_id: mountId,
      removed_slot: removeSlot,
      remaining_docs_for_mount: remainingDocs,
      residual_ring0_refs: residualRefs.length,
    },
    ...(residualRefs.length > 0 ? { warnings: [`Found ${residualRefs.length} Ring 0 edge(s) referencing ${mountId}:*`] } : {}),
    humanLines: [`[OK] Unmounted ${mountId} (remaining_docs=${remainingDocs}, residual_ring0_refs=${residualRefs.length})`],
  };
}
