import fs from 'node:fs';
import path from 'node:path';
import { PcosError, assertValid, validateLocalBinding, validatePalaceManifest } from '@pcos/contracts';
import { IndexEngine } from '@pcos/index-engine';
import { assertPortableManifest, parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';
import { getListFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

/**
 * `pcos mount` — bind a Ring 1–3 logical pack slot in `palace.yaml` and physical path in `.pcos/local.yaml`.
 */
export async function runMountCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const mountId = getStringFlag(args.flags, 'id') ?? args.positionals[0];
  const mountDirRaw = getStringFlag(args.flags, 'path') ?? args.positionals[1];
  if (!mountId || !mountDirRaw) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos mount requires --id <mount_id> and --path <dir>');
  }
  const mountDir = path.resolve(cwd, mountDirRaw);
  if (!fs.existsSync(mountDir) || !fs.statSync(mountDir).isDirectory()) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Mount target directory not found: ${mountDir}`);
  }

  const ring = getStringFlag(args.flags, 'ring') ?? 'ring-2';
  const mode = getStringFlag(args.flags, 'mode') ?? 'ro';
  const visibility = getStringFlag(args.flags, 'visibility') ?? 'employer';
  const adapter = getStringFlag(args.flags, 'adapter');
  const whitelist = getListFlag(args.flags, 'whitelist');
  const validator = getStringFlag(args.flags, 'validator');
  if (mode === 'gated-rw' && (whitelist.length === 0 || !validator)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      'gated-rw mount requires both --whitelist <globs> and --validator <id>'
    );
  }

  const bindingKey = `${mountId.replace(/[^a-z0-9_]+/gi, '_').toLowerCase()}_path`;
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
    local_binding_key: bindingKey,
    visibility,
    ...(adapter ? { schema_adapter_ref: adapter } : {}),
    ...(whitelist.length > 0 ? { write_whitelist: whitelist } : {}),
    ...(validator ? { write_schema_validator: validator } : {}),
  };
  filtered.push(entry);
  manifest['mounts'] = filtered;
  assertValid(validatePalaceManifest(manifest), 'Invalid palace.yaml after mount');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');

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
  assertValid(validateLocalBinding(localObj), 'Invalid .pcos/local.yaml after mount');
  fs.writeFileSync(localPath, stringifyPcosYaml(localObj), 'utf8');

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
      binding_key: bindingKey,
      root_path: mountDir,
      indexed_docs: indexedCount,
    },
    humanLines: [`[OK] Mounted ${mountId} (${ring}, ${mode}) -> ${mountDir} (${indexedCount} docs)`],
  };
}
