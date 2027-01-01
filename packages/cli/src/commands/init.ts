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
import { getBoolFlag, getStringFlag, type FlagValue, type ParsedCliArgs } from '../args.js';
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

async function indexInitializedPalace(palaceRoot: string, ring0Root: string): Promise<DocOriginCounts> {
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

const STARTER_CARD_REL_PATH = '80-Domains/starter-welcome-memory.md';
const FIRST_MEMORY_PROMPT = [
  'Ask your AI to write your first memory:',
  '  "Use pcos_propose to save my code review preference in 10-Self/: prefer small diffs and explicit invariants."',
  '  Verify it anytime with pcos search --palace <dir> --level L0.',
].join('\n');

function scaffoldStarterCardIfRequested(ring0Root: string, enabled: boolean): boolean {
  if (!enabled) return false;
  const target = path.join(ring0Root, STARTER_CARD_REL_PATH);
  if (fs.existsSync(target)) return false;
  const today = new Date().toISOString().slice(0, 10);
  const content = [
    '---',
    'id: starter-welcome-memory',
    'type: domain',
    'title: Welcome to PalaceKernel / 欢迎使用 PalaceKernel',
    'status: active',
    `updated: ${today}`,
    'summary: Bilingual starter card showing how to organize Ring 0 Markdown notes and query them via 5-tool MCP.',
    'tags:',
    '  - starter',
    '  - onboarding',
    'visibility: personal',
    'editable: human-owned',
    '---',
    '',
    '# Welcome to PalaceKernel / 欢迎使用 PalaceKernel',
    '',
    'This plain-Markdown card lives in your Ring 0 palace (`80-Domains/`). Edit or delete it anytime.',
    '这张纯 Markdown 卡片位于你的 Ring 0 宫殿（`80-Domains/`），可随时编辑或删除。',
    '',
    '## Organize Ring 0 Notes / 整理 Ring 0 笔记',
    '',
    '- Put stable personal preferences in `10-Self/`. / 将稳定个人偏好放入 `10-Self/`。',
    '- Put project state and code-anchored memories in `70-Projects/<slug>/`. / 将项目状态与代码锚点记忆放入 `70-Projects/<slug>/`。',
    '- Put reusable cross-project domain principles in `80-Domains/`. / 将可复用的跨项目领域原理放入 `80-Domains/`。',
    '- Keep raw drafts and AI-distilled proposals in `05-Inbox/` until reviewed. / 将未审草稿与 AI 提炼提案留在 `05-Inbox/` 待确认。',
    '',
    '## Call the 5-Tool MCP / 调用 5 工具 MCP',
    '',
    '1. `pcos_search` (`L0` / `L1`): list titles and summaries before loading full notes.',
    '2. `pcos_inspect` (`L2`): load one document or heading slice with SHA-256 and anchor checks.',
    '3. `pcos_run`: run sandboxed diagnostic or kit micro-tools with `--self-test`.',
    '4. `pcos_propose`: write validated memories, preferences, or inbox drafts through Gatekeeper.',
    '5. `pcos_curate`: audit health, stale anchors, decay, and undo history.',
    '',
  ].join('\n');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, content, 'utf8');
  return true;
}

function buildInitOutcome(params: {
  readonly palaceRoot: string;
  readonly palaceId: string;
  readonly machineId: string;
  readonly installProfile: string;
  readonly assetsRoot: string;
  readonly createdFilesCount: number;
  readonly docCounts: DocOriginCounts;
  readonly starterEnabled: boolean;
  readonly starterCreated: boolean;
  readonly starterCardRel: string;
}): CliCommandOutcome {
  const { palaceRoot, palaceId, machineId, installProfile, assetsRoot, createdFilesCount, docCounts, starterEnabled, starterCreated, starterCardRel } = params;
  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos init',
    code: 'OK',
    data: {
      palace_root: palaceRoot, palace_id: palaceId, machine_id: machineId, install_profile: installProfile,
      assets_root: assetsRoot, created_files_count: createdFilesCount,
      indexed_docs: docCounts.total_docs, total_docs: docCounts.total_docs,
      palace_docs: docCounts.palace_docs, kit_docs: docCounts.kit_docs,
      ...(starterEnabled ? { starter_card: starterCardRel, starter_created: starterCreated, first_memory_prompt: FIRST_MEMORY_PROMPT } : {}),
    },
    humanLines: [
      `[OK] Initialized palace "${palaceId}" at ${palaceRoot}`,
      ...formatAsciiTable(
        ['Key', 'Value'],
        [
          ['palace_id', palaceId], ['install_profile', installProfile], ['assets_root', assetsRoot],
          ['indexed_docs', String(docCounts.total_docs)], ['palace_docs', String(docCounts.palace_docs)],
          ['kit_docs', String(docCounts.kit_docs)], ...(starterEnabled ? [['starter_card', starterCardRel]] : []),
        ]
      ),
      ...(starterEnabled ? ['', ...FIRST_MEMORY_PROMPT.split('\n')] : []),
    ],
  };
}

/**
 * `pcos init` — initialize a Ring 0 palace from `palace-template/` and `.pcos/local.yaml`.
 */
export async function runInitCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const explicitProfile = parseInstallProfileFlag(args.flags);
  const starterEnabled = getBoolFlag(args.flags, 'starter');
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
  const ring0Root = loadPalaceConfig(palaceRoot).registry.get('ring0').root_path;
  const starterCreated = scaffoldStarterCardIfRequested(ring0Root, starterEnabled);
  const starterCardRel = path.relative(palaceRoot, path.join(ring0Root, STARTER_CARD_REL_PATH)).replace(/\\/g, '/');
  const docCounts = await indexInitializedPalace(palaceRoot, ring0Root);
  return buildInitOutcome({
    palaceRoot, palaceId, machineId, installProfile: localBinding.install_profile ?? 'core', assetsRoot,
    createdFilesCount: createdFiles.length + (starterCreated ? 1 : 0), docCounts, starterEnabled, starterCreated, starterCardRel,
  });
}
