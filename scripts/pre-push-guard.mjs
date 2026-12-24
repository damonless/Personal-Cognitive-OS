import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const SCRIPT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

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
const TEXT_BASENAMES = new Set(['.gitmessage', '.gitignore', '.gitattributes', 'commit-msg', 'pre-push']);

const ASSETS_TEMPLATE_ALLOWED_NAMES = new Set(['.gitkeep', '.gitignore']);
const ASSETS_TEMPLATE_ALLOWED_EXTS = new Set(['.md', '.yaml', '.yml', '.json', '.txt']);
const FORBIDDEN_OBSIDIAN_FILES = new Set([
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
  '.obsidian/graph.json',
]);

// Build secret regexes dynamically so this script does not self-match literal prefixes.
const SECRET_PATTERNS = [
  { label: 'GitHub token', re: new RegExp(`\\bgh${'[pousr]'}_[A-Za-z0-9_]{20,}`) },
  { label: 'GitHub PAT', re: new RegExp(`github${'_pat_'}[A-Za-z0-9_]{20,}`) },
  { label: 'OpenAI/API sk token', re: new RegExp(`\\bsk${'-'}(?:proj-|ant-|svcacct-)?[A-Za-z0-9_-]{20,}`) },
  { label: 'AWS Access Key', re: new RegExp(`\\bAKIA${''}[0-9A-Z]{16}\\b`) },
  { label: 'Private key block', re: new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----`) },
  { label: 'Feishu App Secret', re: new RegExp(`app_?secret\\s*[:=]\\s*['"]?[A-Za-z0-9]{16,}`, 'i') },
  { label: 'Feishu CLI secret', re: new RegExp(`cli${'_'}[a-z0-9]{12,}['"]?\\s*[,:]\\s*['"]?[A-Za-z0-9]{20,}`) },
];

// Build path and privacy regexes dynamically so this script does not self-match literal tokens.
const HARDCODED_USER_PATH_RE = new RegExp(
  `(?:[A-Za-z]:[\\\\/]+(?:${'Legacy'}${'Vault'}|${'Us'}${'ers'}[\\\\/]+|${'D'}${'oc'}[\\\\/]+|${'Desk'}${'top'}[\\\\/]+|${'Work'}${'space'}[\\\\/]+${'Sam'}${'pleFw'}[\\\\/]|${'Cold'}${'Vault'})|(?<![A-Za-z0-9_.-])/(?:${'Us'}${'ers'}|${'ho'}${'me'})/[A-Za-z0-9._-]+(?:/|['"\`\\s]|$)|~[\\\\/]\\.e${'vo'}[\\\\/])`,
  'i'
);

const PRIVACY_REGRESSION_PATTERNS = [
  {
    label: 'legacy employer KB codename',
    re: new RegExp(
      `\\b(?:${'leg'}${'acykb'}(?:-v1|_kb_path|_root)?|${'legacy'}${'handle'}|${'damon'}${'less'}(?!\\/Personal-Cognitive-OS(?:\\.git)?(?=$|[^A-Za-z0-9_-]))|${'emp'}-k${'b'}|${'emp'}_k${'b'}|pcos_live_${'leg'}${'acykb'}_root|${'Legacy'}${'Vault'})\\b`,
      'i'
    ),
  },
  {
    label: 'employer tenant or ticket identifier',
    re: new RegExp(`\\b(?:${'ac'}${'mecorp'}|${'TK'}${'ACME'}\\d*)\\b`, 'i'),
  },
  {
    label: 'private business repo codename',
    re: new RegExp(
      `\\b(?:${'sample'}-${'agt'}-assistant|${'SampleHost'}_${'Companion'}|${'Bus'}_Protocol_${'Simulator'})\\b`,
      'i'
    ),
  },
  {
    label: 'private palace codename',
    re: new RegExp(`(?<![A-Za-z0-9-])${'Sample'}-${'Palace'}\\b`),
  },
  {
    label: 'concrete customer or employer model codename',
    re: new RegExp(
      `\\b(?:${'Mod'}_${'Alpha'}|cust-${'al'}${'pha'}-dev-${'al'}${'pha'}|${'MD'}${'3A'}${'X'}|${'3A'}${'X'}|${'6A'}${'X'}|${'INVS'}-${'5KWX'}|${'V10'}${'00'}(?:_20260917)?|${'DSP990'}${'X1000'}|${'MCU99'}${'X40'}[34]|${'cBus'}${'AuxFail'}|${'ven'}${'dorB'}|${'ven'}${'dorC'})\\b|(?:${'客'}${'户甲'}|${'厂'}${'商乙'})`,
      'i'
    ),
  },
];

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

function isTextCandidate(normLower, ext) {
  return TEXT_EXTS.has(ext) || TEXT_BASENAMES.has(path.posix.basename(normLower));
}

export function detectPublicRepoMode(root, forcePublic = false) {
  if (forcePublic) return true;
  const absRoot = path.resolve(root);
  if (absRoot === SCRIPT_REPO_ROOT) return true;
  if (fs.existsSync(path.join(absRoot, 'packages')) || fs.existsSync(path.join(absRoot, 'palace-template'))) {
    return true;
  }
  const palaceManifest = path.join(absRoot, 'palace.yaml');
  try {
    if (fs.statSync(palaceManifest).isFile()) return false;
  } catch {
    // Fall through to fail-closed public-repo mode.
  }
  return true;
}

function validateTextContent(rel, abs, errors, publicRepo) {
  const content = fs.readFileSync(abs, 'utf8');
  for (const { label, re } of SECRET_PATTERNS) {
    if (re.test(content)) {
      errors.push(`Potential secret (${label}) in: ${rel}`);
    }
  }
  if (!publicRepo) return;
  if (HARDCODED_USER_PATH_RE.test(content)) {
    errors.push(`Hardcoded user/employer path in ${rel}`);
  }
  for (const { label, re } of PRIVACY_REGRESSION_PATTERNS) {
    if (re.test(content)) {
      errors.push(`Privacy regression (${label}) in: ${rel}`);
    }
  }
}

export function validateFiles(entries, options = {}) {
  const publicRepo = options.publicRepo ?? true;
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
    if (publicRepo) {
      for (const { label, re } of PRIVACY_REGRESSION_PATTERNS) {
        if (re.test(rel)) {
          errors.push(`Privacy regression in filename (${label}): ${rel}`);
        }
      }
    }
    if (st.size > MAX_FILE_BYTES) {
      errors.push(`File exceeds 2MB (${(st.size / (1024 * 1024)).toFixed(2)} MB): ${rel}`);
    }
    if (isTextCandidate(normLower, ext) && st.size <= MAX_FILE_BYTES) {
      validateTextContent(rel, abs, errors, publicRepo);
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
  fs.writeFileSync(leakToml, `path = "${'C:/Us' + 'ers/demo/palace'}"\n`, 'utf8');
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
  fs.writeFileSync(jsonLeak, `{"vault":"${'C:\\\\Us' + 'ers\\\\demo\\\\palace'}"}\n`, 'utf8');
  if (!validateFiles([{ rel: 'integrations/obsidian/preset.json', abs: jsonLeak }]).some((e) => e.includes('Hardcoded user/employer path'))) {
    throw new Error('Expected JSON double-backslash hardcoded path to be blocked');
  }

  const realImg = path.join(assetsDir, '60-Media', 'sample.png');
  fs.writeFileSync(realImg, 'not-a-real-png', 'utf8');
  if (!validateFiles([{ rel: 'assets-template/60-Media/sample.png', abs: realImg }]).some((e) => e.includes('Forbidden non-skeleton asset file'))) {
    throw new Error('Expected real asset drop in assets-template to be blocked');
  }
}

function runDocsAndTemplateGuardSelfTests(tmpDir) {
  const docsDir = path.join(tmpDir, 'docs');
  const tplDir = path.join(tmpDir, 'palace-template', '80-Domains');
  fs.mkdirSync(docsDir, { recursive: true });
  fs.mkdirSync(tplDir, { recursive: true });

  const docPathLeak = path.join(docsDir, 'sample.md');
  fs.writeFileSync(docPathLeak, `root: ${'C:/Us' + 'ers/demo/palace'}\n`, 'utf8');
  if (!validateFiles([{ rel: 'docs/sample.md', abs: docPathLeak }]).some((e) => e.includes('Hardcoded user/employer path'))) {
    throw new Error('Expected hardcoded path in docs/sample.md to be blocked');
  }

  const docPrivLeak = path.join(docsDir, 'sample-priv.md');
  fs.writeFileSync(docPrivLeak, `legacy: ${'leg' + 'acykb'}-v1\n`, 'utf8');
  if (!validateFiles([{ rel: 'docs/sample-priv.md', abs: docPrivLeak }]).some((e) => e.includes('Privacy regression'))) {
    throw new Error('Expected legacy codename in docs/sample-priv.md to be blocked');
  }

  const tplPrivLeak = path.join(tmpDir, 'palace-template', 'palace.yaml');
  fs.writeFileSync(tplPrivLeak, `id: ${'emp' + '-kb'}\n`, 'utf8');
  if (!validateFiles([{ rel: 'palace-template/palace.yaml', abs: tplPrivLeak }]).some((e) => e.includes('Privacy regression'))) {
    throw new Error('Expected legacy codename in palace-template/palace.yaml to be blocked');
  }

  const tplPathLeak = path.join(tplDir, 'README.md');
  fs.writeFileSync(tplPathLeak, `dir: ${'C:/Us' + 'ers/alice/vault'}\n`, 'utf8');
  if (!validateFiles([{ rel: 'palace-template/80-Domains/README.md', abs: tplPathLeak }]).some((e) => e.includes('Hardcoded user/employer path'))) {
    throw new Error('Expected hardcoded path in palace-template/80-Domains/README.md to be blocked');
  }

  const sensName = `${'leg' + 'acykb'}-notes.md`;
  const sensFile = path.join(docsDir, sensName);
  fs.writeFileSync(sensFile, '# clean body\n', 'utf8');
  if (!validateFiles([{ rel: `docs/${sensName}`, abs: sensFile }]).some((e) => e.includes('Privacy regression in filename'))) {
    throw new Error('Expected sensitive filename to be blocked');
  }

  fs.writeFileSync(tplPrivLeak, 'id: my-personal-palace\nrefs: [employer-kb-example, employer_kb_path, legacy-kb-v1]\n', 'utf8');
  if (validateFiles([{ rel: 'palace-template/palace.yaml', abs: tplPrivLeak }]).length !== 0) {
    throw new Error('Expected clean palace-template/palace.yaml to pass');
  }

  const palaceDir = path.join(tmpDir, 'ext-palace');
  fs.mkdirSync(palaceDir, { recursive: true });
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), 'schema_version: 1\n', 'utf8');
  if (detectPublicRepoMode(palaceDir) !== false) throw new Error('Expected standalone palace dir to use private-palace mode');
  if (validateFiles([{ rel: 'docs/sample-priv.md', abs: docPrivLeak }], { publicRepo: false }).length !== 0) {
    throw new Error('Expected private-palace mode to allow personal codenames');
  }
  fs.mkdirSync(path.join(palaceDir, 'packages'), { recursive: true });
  if (detectPublicRepoMode(palaceDir) !== true) throw new Error('Expected packages/ + palace.yaml dir to fail-closed to public-repo');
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
    runDocsAndTemplateGuardSelfTests(tmpDir);
    process.stdout.write('pre-push-guard --self-test passed (18/18 vectors).\n');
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
  const publicRepo = detectPublicRepoMode(root, args.includes('--public-repo'));
  const files = gatherCandidateFiles(root, includeUntracked);
  const errors = validateFiles(files, { publicRepo });
  if (errors.length > 0) {
    process.stderr.write(`[pre-push-guard] BLOCKED:\n${errors.map((e) => `  - ${e}`).join('\n')}\n`);
    process.exit(1);
  }
  process.stdout.write(`[pre-push-guard] OK (${files.length} files checked, mode=${publicRepo ? 'public-repo' : 'private-palace'})\n`);
}

if (isMainModule(import.meta.url)) {
  runCli();
}
