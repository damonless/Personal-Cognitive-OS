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
]);

const TEXT_EXTS = new Set([
  '.md', '.yaml', '.yml', '.json', '.mjs', '.js', '.ts', '.mts', '.cts',
  '.ps1', '.sh', '.txt', '.css', '.html', '.py',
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

const HARDCODED_USER_PATH_RE = /(?:[A-Za-z]:[\\/](?:LegacyVault|Users[\\/])|\/Users\/[A-Za-z0-9._-]+\/)/i;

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

function isForbiddenRuntimePath(rel) {
  return (
    rel.startsWith('.pcos/') ||
    rel.includes('/.pcos/') ||
    path.posix.basename(rel) === 'local.yaml' ||
    path.posix.basename(rel) === 'local.json'
  );
}

function isCodeOrKitPath(rel) {
  return (rel.startsWith('packages/') && rel.includes('/src/')) || (rel.startsWith('kits/') && !rel.endsWith('.md'));
}

export function validateFiles(entries) {
  const errors = [];
  let totalBytes = 0;

  for (const { rel, abs } of entries) {
    const st = fs.statSync(abs);
    totalBytes += st.size;
    const ext = path.posix.extname(rel).toLowerCase();

    if (isForbiddenRuntimePath(rel)) {
      errors.push(`Forbidden local/runtime path: ${rel}`);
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
      if (isCodeOrKitPath(rel) && HARDCODED_USER_PATH_RE.test(content)) {
        errors.push(`Hardcoded user/employer path in ${rel}`);
      }
    }
  }

  if (totalBytes > MAX_TOTAL_BYTES) {
    errors.push(`Total tracked size exceeds 50MB (${(totalBytes / (1024 * 1024)).toFixed(2)} MB)`);
  }
  return errors;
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
    process.stdout.write('pre-push-guard --self-test passed (4/4 vectors).\n');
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
