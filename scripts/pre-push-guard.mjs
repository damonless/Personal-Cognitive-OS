import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SECRET_PATTERNS,
  findPublicPiiMatch,
  resolvePrivateGuardConfig,
} from './guard-patterns.mjs';

const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_BYTES = 50 * 1024 * 1024;
const SCRIPT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export const FORBIDDEN_EXTS = new Set([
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
  '.ps1', '.sh', '.bat', '.cmd', '.cfg', '.ini', '.txt', '.css', '.html', '.svg', '.py',
]);
const TEXT_BASENAMES = new Set(['.gitmessage', '.gitignore', '.gitattributes', 'commit-msg', 'pre-push']);
const ASSETS_TEMPLATE_ALLOWED_NAMES = new Set(['.gitkeep', '.gitignore']);
const ASSETS_TEMPLATE_ALLOWED_EXTS = new Set(['.md', '.yaml', '.yml', '.json', '.txt']);
const FORBIDDEN_OBSIDIAN_FILES = new Set([
  '.obsidian/workspace.json',
  '.obsidian/workspace-mobile.json',
  '.obsidian/graph.json',
]);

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

export function isForbiddenRuntimePath(rel) {
  const norm = rel.replace(/\\/g, '/').toLowerCase();
  const base = path.posix.basename(norm);
  if (
    hasPathSegment(norm, '.pcos') ||
    hasPathSegment(norm, 'scratch') ||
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
  try {
    if (fs.statSync(path.join(absRoot, 'palace.yaml')).isFile()) return false;
  } catch {
    // Fall through to fail-closed public-repo mode.
  }
  return true;
}

function validateTextContent(rel, abs, errors, publicRepo, guardCfg) {
  const content = fs.readFileSync(abs, 'utf8');
  for (const { label, re } of SECRET_PATTERNS) {
    if (re.test(content)) errors.push(`Potential secret (${label}) in: ${rel}`);
  }
  if (!publicRepo) return;
  const piiHit = findPublicPiiMatch(content);
  if (piiHit) errors.push(`Public PII (${piiHit.label}) in: ${rel}`);
  if (guardCfg.pathRegexes.some((re) => re.test(content))) {
    errors.push(`Hardcoded user/employer path in ${rel}`);
  }
  for (const { label, re } of guardCfg.privacyRules) {
    if (re.test(content)) errors.push(`Privacy regression (${label}) in: ${rel}`);
  }
}

export function validateFiles(entries, options = {}) {
  const publicRepo = options.publicRepo ?? true;
  const guardCfg = resolvePrivateGuardConfig(options.privateGuard);
  const errors = [];
  let totalBytes = 0;
  for (const { rel, abs } of entries) {
    const st = fs.statSync(abs);
    totalBytes += st.size;
    const normLower = rel.replace(/\\/g, '/').toLowerCase();
    const ext = path.posix.extname(normLower);
    if (isForbiddenRuntimePath(normLower)) errors.push(`Forbidden local/runtime path: ${rel}`);
    if (normLower.startsWith('assets-template/') && !isAllowedAssetsTemplateFile(normLower)) {
      errors.push(`Forbidden non-skeleton asset file in assets-template/: ${rel}`);
    }
    if (FORBIDDEN_EXTS.has(ext)) errors.push(`Forbidden binary/db extension (${ext}): ${rel}`);
    if (publicRepo) {
      for (const { label, re } of guardCfg.privacyRules) {
        if (re.test(rel)) errors.push(`Privacy regression in filename (${label}): ${rel}`);
      }
    }
    if (st.size > MAX_FILE_BYTES) {
      errors.push(`File exceeds 2MB (${(st.size / (1024 * 1024)).toFixed(2)} MB): ${rel}`);
    }
    if (isTextCandidate(normLower, ext) && st.size <= MAX_FILE_BYTES) {
      validateTextContent(rel, abs, errors, publicRepo, guardCfg);
    }
  }
  if (totalBytes > MAX_TOTAL_BYTES) {
    errors.push(`Total tracked size exceeds 50MB (${(totalBytes / (1024 * 1024)).toFixed(2)} MB)`);
  }
  return errors;
}

function assertFileCase(tmpDir, rel, body, expectNeedle, opts) {
  const abs = path.join(tmpDir, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, body, 'utf8');
  const errs = validateFiles([{ rel, abs }], opts);
  if (expectNeedle === null) {
    if (errs.length !== 0) throw new Error(`Expected pass for ${rel}, got: ${errs.join('; ')}`);
    return;
  }
  if (!errs.some((e) => e.includes(expectNeedle))) {
    throw new Error(`Expected "${expectNeedle}" for ${rel}, got: ${errs.join('; ') || 'PASS'}`);
  }
}

function runCoreSelfTestVectors(tmpDir) {
  const syntheticGuard = {
    includeDefaultFile: false,
    env: {},
    extraPathPatterns: ['[A-Za-z]:[\\\\/]+AcmePrivateVault'],
    extraRules: [
      { label: 'synthetic private codename', pattern: '\\b(?:acme-private-kb|ACME_TICKET_\\d+)\\b', flags: 'i' },
    ],
  };
  const cases = [
    ['packages/demo/src/ok.ts', 'export const ok = true;\n', null],
    ['packages/demo/src/leak.ts', `export const t = '${'gho'}_1234567890abcdefghij1234';\n`, 'Potential secret'],
    ['packages/demo/src/hardcoded.ts', `export const p = 'E:/AcmePrivateVault';\n`, 'Hardcoded user/employer path'],
    ['palace.db', 'sqlite', 'Forbidden binary/db extension'],
    ['integrations/obsidian/README.md', '# Obsidian preset\n', null],
    ['integrations/cataloging-workbench/pyproject.toml', `path = "${'C:/Us' + 'ers/demo/palace'}"\n`, 'Hardcoded user/employer path'],
    ['integrations/obsidian/.obsidian/graph.json', '{}\n', 'Forbidden local/runtime path'],
    ['integrations/cataloging-workbench/.venv/pyvenv.cfg', 'home = /usr/bin\n', 'Forbidden local/runtime path'],
    ['integrations/obsidian/preset.json', `{"vault":"${'C:\\\\Us' + 'ers\\\\demo\\\\palace'}"}\n`, 'Hardcoded user/employer path'],
    ['assets-template/60-Media/sample.png', 'not-a-real-png', 'Forbidden non-skeleton asset file'],
    ['docs/sample.md', `root: ${'C:/Us' + 'ers/demo/palace'}\n`, 'Hardcoded user/employer path'],
    ['docs/diagram.svg', `<svg><text>${'/Us' + 'ers/demo/secret'}</text></svg>\n`, 'Hardcoded user/employer path'],
    ['docs/sample-priv.md', 'legacy: acme-private-kb\n', 'Privacy regression'],
    ['palace-template/palace.yaml', 'ticket: ACME_TICKET_42\n', 'Privacy regression'],
    ['palace-template/80-Domains/README.md', `dir: ${'C:/Us' + 'ers/alice/vault'}\n`, 'Hardcoded user/employer path'],
    ['docs/acme-private-kb-notes.md', '# clean body\n', 'Privacy regression in filename'],
    ['palace-template/palace.yaml', 'id: my-personal-palace\nrefs: [employer-kb-example, employer_kb_path, legacy-kb-v1]\n', null],
    ['scratch/notes.md', '# scratch\n', 'Forbidden local/runtime path'],
    ['packages/cli/scratch/tmp.txt', 'tmp\n', 'Forbidden local/runtime path'],
  ];
  for (const [rel, body, expected] of cases) {
    assertFileCase(tmpDir, rel, body, expected, { privateGuard: syntheticGuard });
  }
  assertFileCase(tmpDir, 'docs/sample-priv.md', 'legacy: acme-private-kb\n', null, {
    publicRepo: false,
    privateGuard: syntheticGuard,
  });

  const palaceDir = path.join(tmpDir, 'ext-palace');
  fs.mkdirSync(palaceDir, { recursive: true });
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), 'schema_version: 1\n', 'utf8');
  if (detectPublicRepoMode(palaceDir) !== false) throw new Error('Expected standalone palace dir to use private-palace mode');
  fs.mkdirSync(path.join(palaceDir, 'packages'), { recursive: true });
  if (detectPublicRepoMode(palaceDir) !== true) throw new Error('Expected packages/ + palace.yaml dir to fail-closed to public-repo');
  return cases.length + 3;
}

function runSecretAndPiiSelfTestVectors(tmpDir) {
  const newSecrets = [
    ['Google API key', `${'AI' + 'za'}${'a'.repeat(35)}`],
    ['Slack token', `${'xox' + 'b'}-1234567890-abcdef1234`],
    ['Feishu webhook URL', `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/11111111-2222-3333-4444-555555555555`],
    ['GitLab PAT', `${'gl' + 'pat-'}${'A1b2C3d4E5f6G7h8I9j0'}`],
    ['HuggingFace token', `${'h' + 'f_'}${'a1b2c3d4e5f6g7h8i9j0'}`],
    ['npm token', `${'np' + 'm_'}${'A1b2C3d4E5'.repeat(3)}`],
    ['PyPI token', `${'pyp' + 'i-AgE'}${'A1b2C3d4E5f6G7h8I9j0'}`],
    ['Stripe live key', `${'sk_li' + 've_'}${'A1b2C3d4E5f6G7h8I9j0'}`],
    ['SendGrid API key', `${'S' + 'G.'}${'a1b2c3d4e5f6g7h8'}.${'z9y8x7w6v5u4t3s2'}`],
    ['DigitalOcean token', `${'dop' + '_v1_'}${'a1b2c3d4'.repeat(8)}`],
    ['AWS Access Key', `${'AS' + 'IA'}0123456789ABCDEF`],
  ];
  for (const [label, tok] of newSecrets) {
    assertFileCase(tmpDir, 'docs/secret-vec.md', `val=${tok}\n`, label);
    assertFileCase(tmpDir, 'docs/secret-vec.md', `val=${tok}\n`, label, { publicRepo: false });
  }
  const email = `${'alice'}@${'acme-corp'}.${'io'}`;
  const phone = `${'138'}${'00138000'}`;
  const ipv4 = `${'192'}.168.10.25`;
  const cnId0 = `${'110105'}${'19900101'}${'0010'}`;
  const cnIdX = `${'110105'}${'19491231'}${'002x'}`;
  const cnIdBadChk = `${'110105'}${'19900101'}${'0011'}`;
  assertFileCase(tmpDir, 'docs/pii.md', `contact ${email}\n`, 'Public PII (Email address)');
  assertFileCase(tmpDir, 'docs/pii.md', `tel +86-${phone}\n`, 'Public PII (CN mobile number)');
  assertFileCase(tmpDir, 'docs/pii.md', `host ${ipv4}\n`, 'Public PII (RFC1918 private IPv4)');
  assertFileCase(tmpDir, 'docs/pii.md', `id ${cnId0}\n`, 'Public PII (CN 18-digit resident ID)');
  assertFileCase(tmpDir, 'docs/pii.md', `id ${cnIdX}\n`, 'Public PII (CN 18-digit resident ID)');
  assertFileCase(tmpDir, 'docs/pii.md', `${email} ${phone} ${ipv4} ${cnId0} ${cnIdX}\n`, null, { publicRepo: false });
  const benign = [
    `${'bob'}@example.com`,
    `${'ci'}@users.noreply.github.com`,
    `${'bench'}@pcos.local`,
    '127.0.0.1 8.8.8.8 172.15.0.1 172.32.0.1',
    cnIdBadChk,
    `sha=${'a1b2c3d4'.repeat(8)}`,
    `${'sk_test_'}${'A1b2C3d4E5f6G7h8I9j0'}`,
  ].join('\n');
  assertFileCase(tmpDir, 'docs/pii-ok.md', `${benign}\n`, null);
  return 2 * newSecrets.length + 7;
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-guard-test-'));
  try {
    const coreCount = runCoreSelfTestVectors(tmpDir);
    const piiCount = runSecretAndPiiSelfTestVectors(tmpDir);
    process.stdout.write(`pre-push-guard --self-test passed (${coreCount + piiCount} vectors).\n`);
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

if (isMainModule(import.meta.url)) runCli();
