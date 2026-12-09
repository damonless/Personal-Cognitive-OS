import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_MANIFEST = path.resolve(SCRIPT_DIR, '..', 'skills-manifest.json');
const HEX_SHA_RE = /^[0-9a-f]{40}$/;

function resolveDefaultTarget() {
  return process.env.PCOS_SKILLS_DIR || path.join(os.homedir(), '.gemini', 'config', 'skills');
}

function parseSourceMap(raw) {
  if (!raw) return {};
  if (typeof raw === 'object' && !Array.isArray(raw)) return raw;
  if (typeof raw !== 'string') throw new Error('Invalid --source-map value');
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) return JSON.parse(trimmed);
  return JSON.parse(fs.readFileSync(path.resolve(trimmed), 'utf8'));
}

function loadAndValidateManifest(manifestPath, packFilter) {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  if (manifest.schema_version !== 1 || !Array.isArray(manifest.packs)) {
    throw new Error(`Invalid skills manifest: ${manifestPath}`);
  }
  const byId = new Map(manifest.packs.map((pack) => [pack.id, pack]));
  const selected =
    Array.isArray(packFilter) && packFilter.length > 0
      ? packFilter.map((id) => {
          if (!byId.has(id)) throw new Error(`Unknown pack id: ${id}`);
          return byId.get(id);
        })
      : manifest.packs;

  const seenSkills = new Set();
  for (const pack of selected) {
    if (!HEX_SHA_RE.test(String(pack.ref || ''))) {
      throw new Error(`Pack "${pack.id}" must pin a 40-char lowercase hex commit SHA`);
    }
    if (!Array.isArray(pack.skills) || pack.skills.length === 0) {
      throw new Error(`Pack "${pack.id}" has no skills declared`);
    }
    for (const skill of pack.skills) {
      if (seenSkills.has(skill)) {
        throw new Error(`Duplicate skill "${skill}" across selected packs`);
      }
      seenSkills.add(skill);
    }
  }
  return { manifest, selected };
}

function resolveRepoUrl(pack, sourceMap, mirrorPrefix) {
  if (sourceMap[pack.id]) return path.resolve(sourceMap[pack.id]);
  if (mirrorPrefix && /^https?:\/\//i.test(pack.repo)) {
    return mirrorPrefix.endsWith('/') ? `${mirrorPrefix}${pack.repo}` : `${mirrorPrefix}/${pack.repo}`;
  }
  return pack.repo;
}

function runGit(cwd, args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function copyPhysicalDir(srcDir, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.isSymbolicLink()) continue;
    const srcPath = path.join(srcDir, entry.name);
    const destPath = path.join(destDir, entry.name);
    if (entry.isDirectory()) {
      copyPhysicalDir(srcPath, destPath);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, destPath);
    }
  }
}

function installSinglePack(pack, repoUrl, tmpRoot, targetDir) {
  const packTmp = path.join(tmpRoot, pack.id);
  fs.mkdirSync(packTmp, { recursive: true });
  runGit(packTmp, ['init']);
  runGit(packTmp, ['remote', 'add', 'origin', repoUrl]);
  runGit(packTmp, ['fetch', '--depth', '1', 'origin', pack.ref]);
  runGit(packTmp, ['checkout', '--detach', 'FETCH_HEAD']);

  const actualHead = runGit(packTmp, ['rev-parse', 'HEAD']);
  if (actualHead !== pack.ref) {
    throw new Error(`Ref mismatch for "${pack.id}": expected ${pack.ref}, got ${actualHead}`);
  }

  const installed = [];
  for (const skill of pack.skills) {
    const srcSkillDir = path.resolve(packTmp, pack.source_subdir || '.', skill);
    const skillMd = path.join(srcSkillDir, 'SKILL.md');
    if (!fs.existsSync(skillMd) || !fs.statSync(skillMd).isFile()) {
      throw new Error(`Missing SKILL.md for "${skill}" in pack "${pack.id}"`);
    }
    const destSkillDir = path.join(targetDir, skill);
    fs.rmSync(destSkillDir, { recursive: true, force: true });
    copyPhysicalDir(srcSkillDir, destSkillDir);
    installed.push(skill);
  }
  return { id: pack.id, repo: repoUrl, ref: actualHead, skills: installed };
}

export function installObsidianSkills(options = {}) {
  const manifestPath = path.resolve(options.manifest || DEFAULT_MANIFEST);
  const targetDir = path.resolve(options.target || resolveDefaultTarget());
  const dryRun = Boolean(options.dryRun);
  const mirrorPrefix = options.mirrorPrefix ? String(options.mirrorPrefix) : '';
  const sourceMap = parseSourceMap(options.sourceMap);
  const { selected } = loadAndValidateManifest(manifestPath, options.packs);

  if (dryRun) {
    return {
      dryRun: true,
      targetDir,
      manifestPath,
      packs: selected.map((pack) => ({
        id: pack.id,
        repo: resolveRepoUrl(pack, sourceMap, mirrorPrefix),
        ref: pack.ref,
        skills: pack.skills,
      })),
    };
  }

  fs.mkdirSync(targetDir, { recursive: true });
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-obs-skills-'));
  const installedPacks = [];
  try {
    for (const pack of selected) {
      const repoUrl = resolveRepoUrl(pack, sourceMap, mirrorPrefix);
      installedPacks.push(installSinglePack(pack, repoUrl, tmpRoot, targetDir));
    }
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  const lockFile = path.join(targetDir, '.pcos-obsidian-skills-lock.json');
  const lockData = {
    schema_version: 1,
    installed_at: new Date().toISOString(),
    packs: installedPacks,
  };
  fs.writeFileSync(lockFile, `${JSON.stringify(lockData, null, 2)}\n`, 'utf8');

  return {
    dryRun: false,
    targetDir,
    manifestPath,
    lockFile,
    packs: installedPacks,
    installedSkills: installedPacks.flatMap((pack) => pack.skills),
  };
}

function parseCliArgs(argv) {
  const opts = { target: '', manifest: '', packs: [], mirrorPrefix: '', sourceMap: '', dryRun: false, json: false };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--target') opts.target = argv[++i] ?? '';
    else if (arg === '--manifest') opts.manifest = argv[++i] ?? '';
    else if (arg === '--pack') opts.packs.push(argv[++i] ?? '');
    else if (arg === '--mirror-prefix') opts.mirrorPrefix = argv[++i] ?? '';
    else if (arg === '--source-map') opts.sourceMap = argv[++i] ?? '';
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--json') opts.json = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

const isMain = process.argv[1] && path.resolve(fileURLToPath(import.meta.url)) === path.resolve(process.argv[1]);
if (isMain) {
  try {
    const opts = parseCliArgs(process.argv.slice(2));
    const result = installObsidianSkills(opts);
    if (opts.json) {
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    } else {
      process.stdout.write(`Obsidian skills target: ${result.targetDir} (dryRun=${result.dryRun})\n`);
      for (const pack of result.packs) {
        process.stdout.write(`- ${pack.id} @ ${pack.ref.slice(0, 8)}: ${pack.skills.join(', ')}\n`);
      }
    }
  } catch (err) {
    process.stderr.write(`Error: ${err.message}\n`);
    process.exit(1);
  }
}
