import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  INSTALL_PROFILES,
  PcosError,
  assertValid,
  isInstallProfile,
  validateLocalBinding,
  validatePalaceManifest,
  type InstallProfile,
  type LocalBinding,
} from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { assertPortableManifest, loadPalaceConfig, parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';
import { getStringFlag, type FlagValue, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';
import { countDocsByOrigin, syncCliVirtualKits, type DocOriginCounts } from './index.js';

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

function parseInstallProfileFlag(flags: Readonly<Record<string, FlagValue>>): InstallProfile | undefined {
  if (!('profile' in flags)) return undefined;
  const raw = flags['profile'];
  if (typeof raw !== 'string') {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `--profile must be one of: ${INSTALL_PROFILES.join(', ')}`);
  }
  const trimmed = raw.trim();
  if (!isInstallProfile(trimmed)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Invalid --profile "${trimmed}". Expected one of: ${INSTALL_PROFILES.join(', ')}`
    );
  }
  return trimmed;
}

function upsertInitLocalBinding(
  localPath: string,
  machineId: string,
  assetsRoot: string,
  explicitProfile?: InstallProfile
): LocalBinding {
  const existing = fs.existsSync(localPath) ? parsePcosYaml(fs.readFileSync(localPath, 'utf8')) : {};
  const existingBindings =
    existing['bindings'] && typeof existing['bindings'] === 'object' && !Array.isArray(existing['bindings'])
      ? (existing['bindings'] as Record<string, string>)
      : {};
  const hostTargets = existing['host_targets'];
  const repoRoots = existing['repo_roots'];
  const watchers = existing['enabled_optional_watchers'];
  const hasHostTargets =
    hostTargets !== null && typeof hostTargets === 'object' && !Array.isArray(hostTargets) && Object.keys(hostTargets).length > 0;
  const hasRepoRoots =
    repoRoots !== null && typeof repoRoots === 'object' && !Array.isArray(repoRoots) && Object.keys(repoRoots).length > 0;
  const hasWatchers = Array.isArray(watchers) && watchers.length > 0;
  const installProfile = explicitProfile ?? (existing['install_profile'] !== undefined ? existing['install_profile'] : 'core');
  const candidate: Record<string, unknown> = {
    schema_version: 1,
    machine_id: machineId,
    install_profile: installProfile,
    bindings: { ...existingBindings, ASSETS_ROOT: assetsRoot },
    ...(hasHostTargets ? { host_targets: hostTargets } : {}),
    ...(hasRepoRoots ? { repo_roots: repoRoots } : {}),
    ...(hasWatchers ? { enabled_optional_watchers: watchers } : {}),
  };
  const validated = assertValid(validateLocalBinding(candidate), 'Invalid .pcos/local.yaml');
  fs.writeFileSync(localPath, stringifyPcosYaml(validated as unknown as Record<string, unknown>), 'utf8');
  return validated;
}

async function indexInitializedPalace(palaceRoot: string): Promise<DocOriginCounts> {
  const ring0Root = loadPalaceConfig(palaceRoot).registry.get('ring0').root_path;
  fs.mkdirSync(path.join(ring0Root, '05-Inbox', 'incoming'), { recursive: true });
  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    await curator.context.index.sync({ fullScan: true });
    syncCliVirtualKits(curator.context.index);
    return countDocsByOrigin(curator.context.index);
  } finally {
    curator.close();
  }
}

function writeManifestPalaceId(manifestPath: string, palaceId: string): void {
  const rawYaml = fs.readFileSync(manifestPath, 'utf8');
  const parsedManifest = parsePcosYaml(rawYaml);
  assertPortableManifest(rawYaml, parsedManifest);
  parsedManifest['palace_id'] = palaceId;
  assertValid(validatePalaceManifest(parsedManifest), 'Invalid palace.yaml');
  fs.writeFileSync(manifestPath, stringifyPcosYaml(parsedManifest), 'utf8');
}

/**
 * `pcos init` — initialize a Ring 0 palace from `palace-template/` and `.pcos/local.yaml`.
 */
export async function runInitCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const explicitProfile = parseInstallProfileFlag(args.flags);
  const palaceRoot = path.resolve(cwd, getStringFlag(args.flags, 'dir', 'palace') ?? args.positionals[0] ?? cwd);
  const templateDir = resolveTemplateDir(getStringFlag(args.flags, 'template-dir'));
  const palaceId = sanitizeId(getStringFlag(args.flags, 'palace-id') ?? path.basename(palaceRoot), 'my-personal-palace');
  const machineId = sanitizeId(getStringFlag(args.flags, 'machine-id') ?? os.hostname(), 'local-machine');
  const assetsRoot = path.resolve(cwd, getStringFlag(args.flags, 'assets-root') ?? path.join(palaceRoot, '.pcos', 'assets'));
  const createdFiles: string[] = [];
  copyTemplateTree(templateDir, palaceRoot, createdFiles);
  fs.mkdirSync(path.join(palaceRoot, '.pcos', 'trash'), { recursive: true });
  scaffoldAssetsVaultIfBundled(assetsRoot, `${palaceId}-assets`);
  writeManifestPalaceId(path.join(palaceRoot, 'palace.yaml'), palaceId);
  const localBinding = upsertInitLocalBinding(path.join(palaceRoot, '.pcos', 'local.yaml'), machineId, assetsRoot, explicitProfile);
  const installProfile = localBinding.install_profile ?? 'core';
  const docCounts = await indexInitializedPalace(palaceRoot);
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos init',
    code: 'OK',
    data: {
      palace_root: palaceRoot,
      palace_id: palaceId,
      machine_id: machineId,
      install_profile: installProfile,
      assets_root: assetsRoot,
      created_files_count: createdFiles.length,
      indexed_docs: docCounts.total_docs,
      total_docs: docCounts.total_docs,
      palace_docs: docCounts.palace_docs,
      kit_docs: docCounts.kit_docs,
    },
    humanLines: [
      `[OK] Initialized palace "${palaceId}" at ${palaceRoot}`,
      ...formatAsciiTable(
        ['Key', 'Value'],
        [
          ['palace_id', palaceId],
          ['install_profile', installProfile],
          ['assets_root', assetsRoot],
          ['indexed_docs', String(docCounts.total_docs)],
          ['palace_docs', String(docCounts.palace_docs)],
          ['kit_docs', String(docCounts.kit_docs)],
        ]
      ),
    ],
  };
}
