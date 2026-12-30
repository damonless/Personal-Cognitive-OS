import fs from 'node:fs';
import path from 'node:path';
import { PcosError, assertValid, validateLocalBinding, validatePalaceManifest } from '@pcos/contracts';
import { IndexEngine } from '@pcos/index-engine';
import { assertPortableManifest, normalizePortableRelPath, parsePcosYaml, resolveContainedPath, stringifyPcosYaml } from '@pcos/palace-fs';
import { getListFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

function stripEmptyOptionalMaps(localObj: Record<string, unknown>): void {
  for (const key of ['host_targets', 'repo_roots'] as const) {
    const val = localObj[key];
    if (val !== null && typeof val === 'object' && !Array.isArray(val) && Object.keys(val).length === 0) {
      delete localObj[key];
    }
  }
}

function normalizeOptionalSubdir(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const norm = normalizePortableRelPath(raw);
  if (!norm) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid mount subdirectory path: "${raw}"`);
  return norm;
}

/**
 * `pcos mount` — bind a Ring 1–3 logical pack slot in `palace.yaml` (via `--rel-path` or `.pcos/local.yaml` `--path`).
 */
export async function runMountCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const mountId = getStringFlag(args.flags, 'id') ?? args.positionals[0];
  const mountDirRaw = getStringFlag(args.flags, 'path') ?? args.positionals[1];
  const relPathRaw = getStringFlag(args.flags, 'rel-path');
  if (mountDirRaw && relPathRaw) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos mount cannot specify both --path and --rel-path');
  }
  if (!mountId || (!mountDirRaw && !relPathRaw)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos mount requires --id <mount_id> and --path <dir> or --rel-path <rel>');
  }

  let normalizedRelPath: string | undefined;
  let mountDir: string;
  if (relPathRaw) {
    normalizedRelPath = normalizePortableRelPath(relPathRaw);
    if (!normalizedRelPath) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `pcos mount --rel-path must be a non-empty relative path: "${relPathRaw}"`);
    }
    mountDir = resolveContainedPath(palaceRoot, normalizedRelPath).absPath;
  } else {
    mountDir = path.resolve(cwd, mountDirRaw!);
  }
  if (!fs.existsSync(mountDir) || !fs.statSync(mountDir).isDirectory()) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Mount target directory not found: ${mountDir}`);
  }

  const ring = getStringFlag(args.flags, 'ring') ?? 'ring-2';
  const mode = getStringFlag(args.flags, 'mode') ?? 'ro';
  const visibility = getStringFlag(args.flags, 'visibility') ?? 'employer';
  const adapter = getStringFlag(args.flags, 'adapter');
  const whitelist = getListFlag(args.flags, 'whitelist');
  const validator = getStringFlag(args.flags, 'validator');
  const repoIds = getListFlag(args.flags, 'repo-ids');
  const assetRootId = getStringFlag(args.flags, 'asset-root-id');
  const toolsDir = normalizeOptionalSubdir(getStringFlag(args.flags, 'tools-dir'));
  const projectsDir = normalizeOptionalSubdir(getStringFlag(args.flags, 'projects-dir'));
  const archiveDir = normalizeOptionalSubdir(getStringFlag(args.flags, 'archive-dir'));
  const inboxDir = normalizeOptionalSubdir(getStringFlag(args.flags, 'inbox-dir'));
  const excludePaths = getListFlag(args.flags, 'exclude-paths')
    .map((p) => normalizePortableRelPath(p))
    .filter((p) => p.length > 0);
  if (mode === 'gated-rw' && (whitelist.length === 0 || !validator)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      'gated-rw mount requires both --whitelist <globs> and --validator <id>'
    );
  }

  const bindingKey = normalizedRelPath ? undefined : `${mountId.replace(/[^a-z0-9_]+/gi, '_').toLowerCase()}_path`;
  const manifestPath = path.join(palaceRoot, 'palace.yaml');
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const manifest = parsePcosYaml(rawYaml);
  assertPortableManifest(rawYaml, manifest);

  const mounts = Array.isArray(manifest['mounts']) ? [...(manifest['mounts'] as Record<string, unknown>[])] : [];
  const filtered = mounts.filter((m) => m['id'] !== mountId);
  const entry: Record<string, unknown> = {
    id: mountId,
    ring,
    mode,
    enabled: true,
    ...(normalizedRelPath ? { rel_path: normalizedRelPath } : { local_binding_key: bindingKey }),
    visibility,
    ...(assetRootId ? { asset_root_id: assetRootId } : {}),
    ...(repoIds.length > 0 ? { repo_ids: repoIds } : {}),
    ...(toolsDir ? { tools_dir: toolsDir } : {}),
    ...(projectsDir ? { projects_dir: projectsDir } : {}),
    ...(archiveDir ? { archive_dir: archiveDir } : {}),
    ...(inboxDir ? { inbox_dir: inboxDir } : {}),
    ...(excludePaths.length > 0 ? { exclude_paths: excludePaths } : {}),
    ...(adapter ? { schema_adapter_ref: adapter } : {}),
    ...(whitelist.length > 0 ? { write_whitelist: whitelist } : {}),
    ...(validator ? { write_schema_validator: validator } : {}),
  };
  filtered.push(entry);
  manifest['mounts'] = filtered;
  assertValid(validatePalaceManifest(manifest), 'Invalid palace.yaml after mount');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');

  if (bindingKey) {
    const localPath = path.join(palaceRoot, '.pcos', 'local.yaml');
    const localObj = fs.existsSync(localPath)
      ? parsePcosYaml(fs.readFileSync(localPath, 'utf8'))
      : { schema_version: 1, machine_id: 'local-machine', bindings: {} };
    const bindings =
      localObj['bindings'] && typeof localObj['bindings'] === 'object' && !Array.isArray(localObj['bindings'])
        ? { ...(localObj['bindings'] as Record<string, string>) }
        : {};
    bindings['ASSETS_ROOT'] = bindings['ASSETS_ROOT'] ?? path.join(palaceRoot, '.pcos', 'assets');
    bindings[bindingKey] = mountDir;
    localObj['bindings'] = bindings;
    stripEmptyOptionalMaps(localObj);
    assertValid(validateLocalBinding(localObj), 'Invalid .pcos/local.yaml after mount');
    fs.writeFileSync(localPath, stringifyPcosYaml(localObj), 'utf8');
  }

  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  let indexedCount = 0;
  try {
    await engine.sync({ fullScan: true });
    const row = engine.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?').get(mountId) as { c: number };
    indexedCount = row.c;
  } finally {
    engine.close();
  }

  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos mount',
    code: 'OK',
    data: {
      mount_id: mountId,
      ring,
      mode,
      visibility,
      ...(normalizedRelPath ? { rel_path: normalizedRelPath } : { binding_key: bindingKey }),
      root_path: mountDir,
      indexed_docs: indexedCount,
    },
    humanLines: [`[OK] Mounted ${mountId} (${ring}, ${mode}) -> ${mountDir} (${indexedCount} docs)`],
  };
}
