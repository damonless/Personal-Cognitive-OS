import fs from 'node:fs';
import path from 'node:path';
import { PcosError, assertValid, validateLocalBinding, validatePalaceManifest } from '@pcos/contracts';
import { IndexEngine } from '@pcos/index-engine';
import { assertPortableManifest, parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

/**
 * `pcos unmount` — disable or remove a mounted pack and verify zero residual references in Ring 0.
 */
export async function runUnmountCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const mountId = getStringFlag(args.flags, 'id') ?? args.positionals[0];
  if (!mountId) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos unmount requires --id <mount_id>');
  }
  const removeSlot = getBoolFlag(args.flags, 'remove-slot');

  const manifestPath = path.join(palaceRoot, 'palace.yaml');
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const manifest = parsePcosYaml(rawYaml);
  assertPortableManifest(rawYaml, manifest);

  const mounts = Array.isArray(manifest['mounts']) ? [...(manifest['mounts'] as Record<string, unknown>[])] : [];
  const target = mounts.find((m) => m['id'] === mountId);
  if (!target) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Mount "${mountId}" not found in palace.yaml`);
  }
  const bindingKey = typeof target['local_binding_key'] === 'string' ? target['local_binding_key'] : undefined;

  manifest['mounts'] = removeSlot
    ? mounts.filter((m) => m['id'] !== mountId)
    : mounts.map((m) => (m['id'] === mountId ? { ...m, enabled: false } : m));
  assertValid(validatePalaceManifest(manifest), 'Invalid palace.yaml after unmount');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');

  const localPath = path.join(palaceRoot, '.pcos', 'local.yaml');
  if (fs.existsSync(localPath) && bindingKey) {
    const localObj = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
    const bindings =
      localObj['bindings'] && typeof localObj['bindings'] === 'object' && !Array.isArray(localObj['bindings'])
        ? { ...(localObj['bindings'] as Record<string, string>) }
        : {};
    delete bindings[bindingKey];
    if (Object.keys(bindings).length === 0) {
      bindings['ASSETS_ROOT'] = path.join(palaceRoot, '.pcos', 'assets');
    }
    localObj['bindings'] = bindings;
    assertValid(validateLocalBinding(localObj), 'Invalid .pcos/local.yaml after unmount');
    fs.writeFileSync(localPath, stringifyPcosYaml(localObj), 'utf8');
  }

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
    ...(residualRefs.length > 0
      ? { warnings: [`Found ${residualRefs.length} Ring 0 edge(s) referencing ${mountId}:*`] }
      : {}),
    humanLines: [
      `[OK] Unmounted ${mountId} (remaining_docs=${remainingDocs}, residual_ring0_refs=${residualRefs.length})`,
    ],
  };
}
