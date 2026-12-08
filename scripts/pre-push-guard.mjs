import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;

const FORBIDDEN_EXTS = new Set([
  '.db', '.db-wal', '.db-shm', '.sqlite', '.sqlite3',
  '.pem', '.key', '.p12', '.pfx',
  '.exe', '.dll', '.zip', '.7z', '.rar',
  '.pdf', '.xlsx', '.xls', '.docx', '.pptx',
  '.pcbdoc', '.schdoc', '.dwg', '.bin', '.hex', '.dat',
  '.pyc', '.pyo',
]);

const TEXT_EXTS = new Set([
  '.md', '.yaml', '.yml', '.json', '.toml', '.lock', '.base', '.canvas',
  '.mjs', '.cjs', '.js', '.ts', '.mts', '.cts',
  '.ps1', '.sh', '.bat', '.cmd', '.cfg', '.ini', '.txt', '.css', '.html', '.py',
]);

const ASSETS_TEMPLATE_ALLOWED_NAMES = new Set(['.gitkeep', '.gitignore']);
const ASSETS_TEMPLATE_ALLOWED_EXTS = new Set(['.md', '.yaml', '.yml', '.json', '.txt']);
const FORBIDDEN_OBSIDIAN_FILES = new Set([
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
  '.obsidian/graph.json',
]);

// Build secret regexes dynamically so this script does not self-match literal prefixes.
const SECRET_PATTERNS = [
  { label: 'GitHub OAuth token', re: new RegExp(`gho${'_'}[A-Za-z0-9]{20,}`) },
  { label: 'GitHub PAT', re: new RegExp(`github${'_pat_'}[A-Za-z0-9_]{20,}`) },
  { label: 'OpenAI/API sk token', re: new RegExp(`\\bsk${'-'}[A-Za-z0-9]{24,}\\b`) },
  { label: 'AWS Access Key', re: new RegExp(`\\bAKIA${''}[0-9A-Z]{16}\\b`) },
  { label: 'Private key block', re: new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----`) },
  { label: 'Feishu App Secret', re: new RegExp(`app_?secret\\s*[:=]\\s*['"]?[A-Za-z0-9]{16,}`, 'i') },
  { label: 'Feishu CLI secret', re: new RegExp(`cli${'_'}[a-z0-9]{12,}['"]?\\s*[,:]\\s*['"]?[A-Za-z0-9]{20,}`) },
];

const HARDCODED_USER_PATH_RE = /(?:[A-Za-z]:[\\/]+(?:LegacyVault|Users[\\/]+|Doc[\\/]+)|(?<![A-Za-z0-9_.-])\/(?:Users|home)\/[A-Za-z0-9._-]+(?:\/|['"`\s]|$))/i;

function runGitNullList(cwd, args) {
  try {
    const out = execFileSync('git', args, { cwd, encoding: 'buffer', maxBuffer: 32 * 1024 * 1024 });
    return out
      .toString('utf8')
      .split('\0')
      .filter((rel) => rel.length > 0)
      .map((rel) => rel.replace(/\\/g, '/'));
  } catch {
    return [];
  }
}

export function gatherCandidateFiles(root, includeUntracked = false) {
  const relSet = new Set([
    ...runGitNullList(root, ['ls-files', '-z']),
    ...runGitNullList(root, ['diff', '--cached', '--name-only', '-z']),
  ]);
  if (includeUntracked) {
    for (const rel of runGitNullList(root, ['ls-files', '--others', '--exclude-standard', '-z'])) {
      relSet.add(rel);
    }
  }
  return [...relSet]
    .sort()
    .map((rel) => ({ rel, abs: path.join(root, rel) }))
    .filter((entry) => {
      try {
        return fs.statSync(entry.abs).isFile();
      } catch {
        return false;
      }
    });
}

function hasPathSegment(normRel, segment) {
  return normRel === segment || normRel.startsWith(`${segment}/`) || normRel.includes(`/${segment}/`);
}

function isForbiddenRuntimePath(rel) {
  const norm = rel.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (
    hasPathSegment(norm, '.pcos') ||
    hasPathSegment(norm, '.venv') ||
    hasPathSegment(norm, 'venv') ||
    hasPathSegment(norm, '__pycache__') ||
    hasPathSegment(norm, '.pytest_cache') ||
    hasPathSegment(norm, '.mypy_cache') ||
    hasPathSegment(norm, '.ruff_cache') ||
    hasPathSegment(norm, 'node_modules') ||
    base === 'local.yaml' ||
    base === 'local.json' ||
    base === '.env' ||
    (base.startsWith('.env.') && base !== '.env.example')
  ) {
    return true;
  }
  for (const suffix of FORBIDDEN_OBSIDIAN_FILES) {
    if (norm === suffix || norm.endsWith(`/${suffix}`)) return true;
  }
  return false;
}

function isAllowedAssetsTemplateFile(normRel) {
  const base = path.posix.basename(normRel).toLowerCase();
  if (ASSETS_TEMPLATE_ALLOWED_NAMES.has(base)) return true;
  const ext = path.posix.extname(base);
  return ext.length > 0 && ASSETS_TEMPLATE_ALLOWED_EXTS.has(ext);
}

function isHardcodedPathChecked(normRelLower) {
  return (
    (normRelLower.startsWith('packages/') && normRelLower.includes('/src/')) ||
    (normRelLower.startsWith('kits/') && !normRelLower.endsWith('.md')) ||
    normRelLower.startsWith('integrations/') ||
    normRelLower.startsWith('assets-template/')
  );
}

export function validateFiles(entries) {
  const errors = [];
  let totalBytes = 0;

  for (const { rel, abs } of entries) {
    const st = fs.statSync(abs);
    totalBytes += st.size;
    const normLower = rel.replace(/\\/g, '/').toLowerCase();
    const ext = path.posix.extname(normLower);

    if (isForbiddenRuntimePath(normLower)) {
      errors.push(`Forbidden local/runtime path: ${rel}`);
    }
    if (normLower.startsWith('assets-template/') && !isAllowedAssetsTemplateFile(normLower)) {
      errors.push(`Forbidden non-skeleton asset file in assets-template/: ${rel}`);
    }
    if (FORBIDDEN_EXTS.has(ext)) {
      errors.push(`Forbidden binary/db extension (${ext}): ${rel}`);
    }
    if (st.size > MAX_FILE_BYTES) {
      errors.push(`File exceeds 2MB (${(st.size / (1024 * 1024)).toFixed(2)} MB): ${rel}`);
    }
    if (TEXT_EXTS.has(ext) && st.size <= MAX_FILE_BYTES) {
      const content = fs.readFileSync(abs, 'utf8');
      for (const { label, re } of SECRET_PATTERNS) {
        if (re.test(content)) {
          errors.push(`Potential secret (${label}) in: ${rel}`);
        }
      }
      if (isHardcodedPathChecked(normLower) && HARDCODED_USER_PATH_RE.test(content)) {
        errors.push(`Hardcoded user/employer path in ${rel}`);
      }
    }
  }

  if (totalBytes > MAX_TOTAL_BYTES) {
    errors.push(`Total tracked size exceeds 50MB (${(totalBytes / (1024 * 1024)).toFixed(2)} MB)`);
  }
  return errors;
}

function runEcosystemSelfTestVectors(tmpDir) {
  const obsDir = path.join(tmpDir, 'integrations', 'obsidian');
  const wbDir = path.join(tmpDir, 'integrations', 'cataloging-workbench');
  const assetsDir = path.join(tmpDir, 'assets-template');
  fs.mkdirSync(path.join(obsDir, '.obsidian'), { recursive: true });
  fs.mkdirSync(path.join(wbDir, '.venv'), { recursive: true });
  fs.mkdirSync(path.join(assetsDir, '60-Media'), { recursive: true });

  const cleanObs = path.join(obsDir, 'README.md');
  fs.writeFileSync(cleanObs, '# Obsidian preset\n', 'utf8');
  if (validateFiles([{ rel: 'integrations/obsidian/README.md', abs: cleanObs }]).length !== 0) {
    throw new Error('Expected clean integrations doc to pass');
  }

  const leakToml = path.join(wbDir, 'pyproject.toml');
  fs.writeFileSync(leakToml, `path = "${'C:/Users/' + 'demo/palace'}"\n`, 'utf8');
  if (!validateFiles([{ rel: 'integrations/cataloging-workbench/pyproject.toml', abs: leakToml }]).some((e) => e.includes('Hardcoded user/employer path'))) {
    throw new Error('Expected hardcoded path in integrations pyproject.toml to be blocked');
  }

  const graphFile = path.join(obsDir, '.obsidian', 'graph.json');
  fs.writeFileSync(graphFile, '{}\n', 'utf8');
  if (!validateFiles([{ rel: 'integrations/obsidian/.obsidian/graph.json', abs: graphFile }]).some((e) => e.includes('Forbidden local/runtime path'))) {
    throw new Error('Expected .obsidian/graph.json to be blocked');
  }

  const venvFile = path.join(wbDir, '.venv', 'pyvenv.cfg');
  fs.writeFileSync(venvFile, 'home = /usr/bin\n', 'utf8');
  if (!validateFiles([{ rel: 'integrations/cataloging-workbench/.venv/pyvenv.cfg', abs: venvFile }]).some((e) => e.includes('Forbidden local/runtime path'))) {
    throw new Error('Expected .venv artifact to be blocked');
  }

  const jsonLeak = path.join(obsDir, 'preset.json');
  fs.writeFileSync(jsonLeak, `{"vault":"${'C:\\\\Users\\\\' + 'demo\\\\palace'}"}\n`, 'utf8');
  if (!validateFiles([{ rel: 'integrations/obsidian/preset.json', abs: jsonLeak }]).some((e) => e.includes('Hardcoded user/employer path'))) {
    throw new Error('Expected JSON double-backslash hardcoded path to be blocked');
  }

  const realImg = path.join(assetsDir, '60-Media', 'sample.png');
  fs.writeFileSync(realImg, 'not-a-real-png', 'utf8');
  if (!validateFiles([{ rel: 'assets-template/60-Media/sample.png', abs: realImg }]).some((e) => e.includes('Forbidden non-skeleton asset file'))) {
    throw new Error('Expected real asset drop in assets-template to be blocked');
  }
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-guard-test-'));
  try {
    const srcDir = path.join(tmpDir, 'packages', 'demo', 'src');
    fs.mkdirSync(srcDir, { recursive: true });
    const cleanFile = path.join(srcDir, 'ok.ts');
    fs.writeFileSync(cleanFile, 'export const ok = true;\n', 'utf8');
    if (validateFiles([{ rel: 'packages/demo/src/ok.ts', abs: cleanFile }]).length !== 0) {
      throw new Error('Expected clean file to pass');
    }

    const secretFile = path.join(srcDir, 'leak.ts');
    fs.writeFileSync(secretFile, `export const tok = '${'gho'}_1234567890abcdefghij1234';\n`, 'utf8');
    const secretErrors = validateFiles([{ rel: 'packages/demo/src/leak.ts', abs: secretFile }]);
    if (!secretErrors.some((e) => e.includes('Potential secret'))) {
      throw new Error('Expected secret leak to be blocked');
    }

    const pathFile = path.join(srcDir, 'hardcoded.ts');
    fs.writeFileSync(pathFile, `export const p = '${'C:/Us' + 'ers/alice/vault'}';\n`, 'utf8');
    const pathErrors = validateFiles([{ rel: 'packages/demo/src/hardcoded.ts', abs: pathFile }]);
    if (!pathErrors.some((e) => e.includes('Hardcoded user/employer path'))) {
      throw new Error('Expected hardcoded path to be blocked');
    }

    const dbFile = path.join(tmpDir, 'palace.db');
    fs.writeFileSync(dbFile, 'sqlite', 'utf8');
    const dbErrors = validateFiles([{ rel: 'palace.db', abs: dbFile }]);
    if (!dbErrors.some((e) => e.includes('Forbidden binary/db extension'))) {
      throw new Error('Expected .db file to be blocked');
    }
    runEcosystemSelfTestVectors(tmpDir);
    process.stdout.write('pre-push-guard --self-test passed (10/10 vectors).\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function isMainModule(metaUrl) {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  const rootIdx = args.indexOf('--root');
  const root = rootIdx !== -1 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : process.cwd();
  const includeUntracked = args.includes('--include-untracked');
  const files = gatherCandidateFiles(root, includeUntracked);
  const errors = validateFiles(files);
  if (errors.length > 0) {
    process.stderr.write(`[pre-push-guard] BLOCKED:\n${errors.map((e) => `  - ${e}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`[pre-push-guard] OK (${files.length} files checked)\n`);
}

if (isMainModule(import.meta.url)) {
  runCli();
}
