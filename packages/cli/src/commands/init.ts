import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PcosError, assertValid, validateLocalBinding, validatePalaceManifest } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { assertPortableManifest, loadPalaceConfig, parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';
import { getStringFlag, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';

function copyTemplateTree(srcDir: string, dstDir: string, created: string[]): void {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstName = entry.name === '_gitignore' ? '.gitignore' : entry.name;
    const dstPath = path.join(dstDir, dstName);
    if (entry.isDirectory()) {
      copyTemplateTree(srcPath, dstPath, created);
      continue;
    }
    if (!fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath);
      created.push(dstPath);
    }
  }
}

function sanitizeId(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function findBundledSubdir(subdir: string, sentinelFile: string): string | null {
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    const envDir = path.resolve(envRoot.trim(), subdir);
    if (fs.existsSync(path.join(envDir, sentinelFile))) return envDir;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    const candidate = path.join(dir, subdir);
    if (fs.existsSync(path.join(candidate, sentinelFile))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function resolveTemplateDir(explicit?: string): string {
  if (explicit) {
    const abs = path.resolve(explicit);
    if (!fs.existsSync(abs)) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Template directory not found: ${abs}`);
    }
    return abs;
  }
  const bundled =
    findBundledSubdir('palace-template', 'palace.yaml') ??
    fileURLToPath(new URL('../../../../palace-template', import.meta.url));
  if (!fs.existsSync(bundled)) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Default palace-template not found: ${bundled}`);
  }
  return bundled;
}

function scaffoldAssetsVaultIfBundled(assetsRoot: string, vaultId: string): void {
  fs.mkdirSync(assetsRoot, { recursive: true });
  const tmplDir = findBundledSubdir('assets-template', 'manifest.yaml');
  if (!tmplDir) return;
  for (const entry of fs.readdirSync(tmplDir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      fs.mkdirSync(path.join(assetsRoot, entry.name), { recursive: true });
    }
  }
  const targetIgnore = path.join(assetsRoot, '.gitignore');
  const srcIgnore = fs.existsSync(path.join(tmplDir, '.gitignore'))
    ? path.join(tmplDir, '.gitignore')
    : path.join(tmplDir, '_gitignore');
  if (!fs.existsSync(targetIgnore) && fs.existsSync(srcIgnore)) {
    fs.copyFileSync(srcIgnore, targetIgnore);
  }
  const targetManifest = path.join(assetsRoot, 'manifest.yaml');
  const srcManifest = path.join(tmplDir, 'manifest.yaml');
  if (!fs.existsSync(targetManifest) && fs.existsSync(srcManifest)) {
    const rendered = fs
      .readFileSync(srcManifest, 'utf8')
      .replace(/^vault_id:.*$/m, `vault_id: ${vaultId}`)
      .replace(/\r\n/g, '\n');
    fs.writeFileSync(targetManifest, rendered, 'utf8');
  }
}

/**
 * `pcos init` — initialize a Ring 0 palace from `palace-template/` and `.pcos/local.yaml`.
 */
export async function runInitCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const rawDir = getStringFlag(args.flags, 'dir', 'palace') ?? args.positionals[0] ?? cwd;
  const palaceRoot = path.resolve(cwd, rawDir);
  const templateDir = resolveTemplateDir(getStringFlag(args.flags, 'template-dir'));
  const palaceId = sanitizeId(getStringFlag(args.flags, 'palace-id') ?? path.basename(palaceRoot), 'my-personal-palace');
  const machineId = sanitizeId(getStringFlag(args.flags, 'machine-id') ?? os.hostname(), 'local-machine');
  const assetsRoot = path.resolve(
    cwd,
    getStringFlag(args.flags, 'assets-root') ?? path.join(palaceRoot, '.pcos', 'assets')
  );

  const createdFiles: string[] = [];
  copyTemplateTree(templateDir, palaceRoot, createdFiles);
  fs.mkdirSync(path.join(palaceRoot, '.pcos', 'trash'), { recursive: true });
  scaffoldAssetsVaultIfBundled(assetsRoot, `${palaceId}-assets`);

  const manifestPath = path.join(palaceRoot, 'palace.yaml');
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const parsedManifest = parsePcosYaml(rawYaml);
  assertPortableManifest(rawYaml, parsedManifest);
  parsedManifest['palace_id'] = palaceId;
  assertValid(validatePalaceManifest(parsedManifest), 'Invalid palace.yaml');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(parsedManifest), 'utf8');

  const localPath = path.join(palaceRoot, '.pcos', 'local.yaml');
  const localBinding = assertValid(
    validateLocalBinding({
      schema_version: 1,
      machine_id: machineId,
      bindings: {
        ASSETS_ROOT: assetsRoot,
      },
    }),
    'Invalid .pcos/local.yaml'
  );
  fs.writeFileSync(localPath, stringifyPcosYaml(localBinding as unknown as Record<string, unknown>), 'utf8');

  const ring0Root = loadPalaceConfig(palaceRoot).registry.get('ring0').root_path;
  fs.mkdirSync(path.join(ring0Root, '05-Inbox', 'incoming'), { recursive: true });

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  let totalDocs = 0;
  try {
    await curator.context.index.sync({ fullScan: true });
    totalDocs = curator.context.index.stats().documents;
  } finally {
    curator.close();
  }

  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos init',
    code: 'OK',
    data: {
      palace_root: palaceRoot,
      palace_id: palaceId,
      machine_id: machineId,
      assets_root: assetsRoot,
      created_files_count: createdFiles.length,
      indexed_docs: totalDocs,
    },
    humanLines: [
      `[OK] Initialized palace "${palaceId}" at ${palaceRoot}`,
      ...formatAsciiTable(
        ['Key', 'Value'],
        [
          ['palace_id', palaceId],
          ['assets_root', assetsRoot],
          ['indexed_docs', String(totalDocs)],
        ]
      ),
    ],
  };
}
