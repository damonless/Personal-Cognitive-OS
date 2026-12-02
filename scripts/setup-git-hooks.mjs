import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HOOK_FILES = ['.githooks/commit-msg', '.githooks/pre-push'];

function verifyHookFiles(cwd) {
  const errors = [];
  for (const rel of HOOK_FILES) {
    const abs = path.join(cwd, rel);
    if (!fs.existsSync(abs)) {
      errors.push(`Missing hook file: ${rel}`);
      continue;
    }
    const buf = fs.readFileSync(abs);
    if (buf.includes(0x0d)) {
      errors.push(`CRLF detected in ${rel}; must be pure LF.`);
      continue;
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(abs, 0o755);
    }
  }
  return errors;
}

export function setupGitHooks(cwd = process.cwd()) {
  const gitDir = path.join(cwd, '.git');
  if (!fs.existsSync(gitDir)) {
    return { skipped: true, reason: 'No .git directory found.' };
  }
  const errors = verifyHookFiles(cwd);
  if (errors.length > 0) {
    throw new Error(errors.join('\n'));
  }
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd, stdio: 'pipe' });
  execFileSync('git', ['config', 'commit.template', '.gitmessage'], { cwd, stdio: 'pipe' });
  return { skipped: false, hooksPath: '.githooks', commitTemplate: '.gitmessage' };
}

function isMainModule(metaUrl) {
  return Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(metaUrl));
}

if (isMainModule(import.meta.url)) {
  const result = setupGitHooks(process.cwd());
  if (result.skipped) {
    process.stdout.write(`[setup-git-hooks] Skipped: ${result.reason}\n`);
  } else {
    process.stdout.write(`[setup-git-hooks] Configured core.hooksPath=${result.hooksPath} and commit.template=${result.commitTemplate}\n`);
  }
}
