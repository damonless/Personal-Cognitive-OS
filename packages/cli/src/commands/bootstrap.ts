import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PcosError } from '@pcos/contracts';
import { checkRing3Workspace, syncRing3Workspace } from '@pcos/host-sync';
import { formatMarkdownDocument, getMountSubdirs, loadPalaceConfig, resolveMountForRepoId, splitFrontmatter } from '@pcos/palace-fs';
import { getBoolFlag, getListFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

function resolveKitDir(kitId: string, explicitRoot?: string): string {
  const candidates: string[] = [
    ...(explicitRoot ? [path.resolve(explicitRoot, kitId), path.resolve(explicitRoot)] : []),
  ];
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    candidates.push(path.resolve(envRoot.trim(), 'kits', kitId));
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    candidates.push(path.join(dir, 'kits', kitId));
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  candidates.push(fileURLToPath(new URL(`../../../../kits/${kitId}`, import.meta.url)));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  throw new PcosError('PCOS_ERR_NOT_FOUND', `Ring 1 kit directory not found for "${kitId}"`);
}

function ensureRepoHooks(repoDir: string): { installed: string[]; hooksPathConfigured: boolean } {
  const gitDir = path.join(repoDir, '.git');
  if (!fs.existsSync(gitDir)) return { installed: [], hooksPathConfigured: false };
  const hooksDir = path.join(repoDir, '.githooks');
  fs.mkdirSync(hooksDir, { recursive: true });
  const installed: string[] = [];
  for (const hookName of ['commit-msg', 'pre-push']) {
    const target = path.join(hooksDir, hookName);
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, '#!/bin/sh\n# PCOS managed hook stub\nexit 0\n', 'utf8');
      installed.push(hookName);
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(target, 0o755);
    }
  }

  let hooksPathConfigured = false;
  const revParse = spawnSync('git', ['rev-parse', '--git-dir'], { cwd: repoDir, encoding: 'utf8' });
  if (revParse.status === 0) {
    const existing = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
      cwd: repoDir,
      encoding: 'utf8',
    });
    if (existing.status !== 0 || existing.stdout.trim().length === 0) {
      const setRes = spawnSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], {
        cwd: repoDir,
        encoding: 'utf8',
      });
      hooksPathConfigured = setRes.status === 0;
    }
  }
  return { installed, hooksPathConfigured };
}

function loadKitTemplateBody(
  kitDirs: readonly string[],
  templateRelPath: string,
  vars: Readonly<Record<string, string>>
): string | null {
  for (const dir of kitDirs) {
    const abs = path.join(dir, templateRelPath);
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) continue;
    const { body } = splitFrontmatter(fs.readFileSync(abs, 'utf8'));
    let rendered = body.trimStart();
    for (const [key, val] of Object.entries(vars)) {
      rendered = rendered.replaceAll(`{{${key}}}`, val);
    }
    return rendered;
  }
  return null;
}

/**
 * `pcos bootstrap` — C3 5-step repository onboarding (PROFILE, physical Ring 3 mirror, PROJECT_STATE, hooks).
 */
export async function runBootstrapCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const repoDir = path.resolve(cwd, getStringFlag(args.flags, 'repo') ?? args.positionals[0] ?? cwd);
  if (!fs.existsSync(repoDir)) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Target repository not found: ${repoDir}`);
  }
  const kits = getListFlag(args.flags, 'kit', 'kits');
  const kitList = kits.length > 0 ? kits : ['software-engineering'];
  const kitsRoot = getStringFlag(args.flags, 'kits-root');
  const slug =
    getStringFlag(args.flags, 'slug') ??
    (path.basename(repoDir).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'workspace');
  const updated = new Date().toISOString().slice(0, 10);
  const templateVars = { slug, kits: kitList.join(', '), updated };
  const kitDirs = kitList.map((kitId) => resolveKitDir(kitId, kitsRoot));

  const forceProfile = getBoolFlag(args.flags, 'force-profile');
  const noHooks = getBoolFlag(args.flags, 'no-hooks');

  const agentsDir = path.join(repoDir, '.agents');
  fs.mkdirSync(agentsDir, { recursive: true });
  const profilePath = path.join(agentsDir, 'PROFILE.md');
  const profileExisted = fs.existsSync(profilePath);
  const profilePreserved = profileExisted && !forceProfile;
  if (!profilePreserved) {
    const profileBody =
      loadKitTemplateBody(kitDirs, 'templates/repo-profile.md', templateVars) ??
      `# Project Profile: ${slug}\n\n- Bound Kits: ${kitList.join(', ')}\n- Mirror Mode: physical-copy (--check verified)\n`;
    fs.writeFileSync(profilePath, profileBody, 'utf8');
  }

  let mirroredFiles = 0;
  for (let i = 0; i < kitList.length; i += 1) {
    const kitId = kitList[i]!;
    const kitDir = kitDirs[i]!;
    const syncRes = await syncRing3Workspace({
      sourceDir: kitDir,
      workspaceRoot: repoDir,
      targetSubdir: `kits/${kitId}`,
    });
    mirroredFiles += syncRes.fileCount;
    const drift = checkRing3Workspace({
      sourceDir: kitDir,
      workspaceRoot: repoDir,
      targetSubdir: `kits/${kitId}`,
    });
    if (!drift.clean) {
      throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Ring 3 mirror verification failed for ${kitId}`, {
        issues: drift.issues,
      });
    }
  }

  let projectStatePath: string | undefined;
  let targetMountId: string | undefined;
  const explicitMount = getStringFlag(args.flags, 'mount');
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  if (fs.existsSync(path.join(palaceRoot, 'palace.yaml'))) {
    const config = loadPalaceConfig(palaceRoot);
    const targetMount = explicitMount
      ? config.registry.get(explicitMount)
      : (resolveMountForRepoId(config.registry, slug) ?? config.registry.get('ring0'));
    if (targetMount.id !== 'ring0' && targetMount.mode === 'ro') {
      throw new PcosError(
        'PCOS_ERR_MOUNT_READONLY',
        `Cannot write PROJECT_STATE.md to read-only mount "${targetMount.id}"`
      );
    }
    targetMountId = targetMount.id;
    const subdirs = getMountSubdirs(targetMount);
    const projectDir = path.join(targetMount.root_path, subdirs.projectsDir, slug);
    fs.mkdirSync(projectDir, { recursive: true });
    projectStatePath = path.join(projectDir, 'PROJECT_STATE.md');
    if (!fs.existsSync(projectStatePath)) {
      const stateBody = loadKitTemplateBody(kitDirs, 'templates/project-state.md', templateVars);
      const stateContent = stateBody
        ? formatMarkdownDocument(
            {
              id: `project-state-${slug}`,
              type: 'project-state',
              title: `${slug} — PROJECT_STATE`,
              status: 'active',
              updated,
              summary: `Live project state hub for ${slug}.`,
              tags: ['project-state', slug],
              visibility: targetMount.visibility,
              editable: 'human-owned',
            },
            stateBody
          )
        : `# ${slug} — PROJECT_STATE\n\n- Repo: ${slug}\n- Kits: ${kitList.join(', ')}\n`;
      fs.writeFileSync(projectStatePath, stateContent, 'utf8');
    }
  }

  const hookOutcome = noHooks ? { installed: [], hooksPathConfigured: false } : ensureRepoHooks(repoDir);

  return {
    ok: true,
    exitCode: CLI_EXIT_CODES.OK,
    command: 'pcos bootstrap',
    code: 'OK',
    data: {
      repo_root: repoDir,
      slug,
      kits: kitList,
      profile_path: profilePath,
      profile_preserved: profilePreserved,
      mirrored_files: mirroredFiles,
      hooks_installed: hookOutcome.installed,
      hooks_path_configured: hookOutcome.hooksPathConfigured,
      ...(targetMountId !== undefined ? { target_mount: targetMountId } : {}),
      ...(projectStatePath !== undefined ? { project_state_path: projectStatePath } : {}),
    },
    humanLines: [
      `[OK] Bootstrapped "${slug}" (kits=${kitList.join(',')}, mirrored_files=${mirroredFiles}, hooks=${hookOutcome.installed.length}, profile=${profilePreserved ? 'preserved' : 'written'})`,
    ],
  };
}
