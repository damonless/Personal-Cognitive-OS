import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';
import { computeSha256 } from '@pcos/palace-fs';

async function execCliJson(argv: readonly string[], cwd: string) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  return {
    code,
    stderr,
    json: JSON.parse(stdout.trim()) as { ok: boolean; code: string; data: Record<string, unknown> },
  };
}

describe('pcos bootstrap profile protection and git hooks activation (D-08b, D-11)', () => {
  it('preserves existing .agents/PROFILE.md by default, overwrites with --force-profile, and supports --no-hooks', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-boot-safe-'));
    try {
      const palaceDir = path.join(tmp, 'palace');
      const repoDir = path.join(tmp, 'repo');
      const kitsRoot = path.join(tmp, 'kits');
      const kitDir = path.join(kitsRoot, 'demo-kit');
      fs.mkdirSync(kitDir, { recursive: true });
      fs.writeFileSync(path.join(kitDir, 'rule.md'), '# Rule\n', 'utf8');
      fs.mkdirSync(path.join(repoDir, '.agents'), { recursive: true });
      execFileSync('git', ['init'], { cwd: repoDir, stdio: 'ignore' });

      const profilePath = path.join(repoDir, '.agents', 'PROFILE.md');
      const customContent = '# Custom Hardware Profile\nDo not overwrite me.\n';
      fs.writeFileSync(profilePath, customContent, 'utf8');
      const origHash = computeSha256(fs.readFileSync(profilePath));

      await execCliJson(['init', '--dir', palaceDir, '--json'], tmp);

      // 1. Default preserves existing PROFILE.md, and --no-hooks skips .githooks
      const resNoHooks = await execCliJson(
        [
          'bootstrap',
          '--repo',
          repoDir,
          '--kit',
          'demo-kit',
          '--kits-root',
          kitsRoot,
          '--palace',
          palaceDir,
          '--no-hooks',
          '--json',
        ],
        tmp
      );
      assert.equal(resNoHooks.code, CLI_EXIT_CODES.OK);
      assert.equal(resNoHooks.json.data['profile_preserved'], true);
      assert.equal(computeSha256(fs.readFileSync(profilePath)), origHash);
      assert.equal(fs.existsSync(path.join(repoDir, '.githooks')), false);

      // 2. Without --no-hooks installs hooks and configures local core.hooksPath
      const resHooks = await execCliJson(
        [
          'bootstrap',
          '--repo',
          repoDir,
          '--kit',
          'demo-kit',
          '--kits-root',
          kitsRoot,
          '--palace',
          palaceDir,
          '--json',
        ],
        tmp
      );
      assert.equal(resHooks.code, CLI_EXIT_CODES.OK);
      assert.equal(resHooks.json.data['profile_preserved'], true);
      assert.equal(resHooks.json.data['hooks_path_configured'], true);
      assert.equal(computeSha256(fs.readFileSync(profilePath)), origHash);
      const hooksPath = execFileSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
        cwd: repoDir,
        encoding: 'utf8',
      }).trim();
      assert.equal(hooksPath, '.githooks');
      if (process.platform !== 'win32') {
        const mode = fs.statSync(path.join(repoDir, '.githooks', 'commit-msg')).mode & 0o111;
        assert.notEqual(mode, 0, 'commit-msg must have executable bits on POSIX');
      }

      // 3. Re-running does not overwrite custom core.hooksPath, and --force-profile overwrites PROFILE.md
      execFileSync('git', ['config', '--local', 'core.hooksPath', '.custom-hooks'], { cwd: repoDir, stdio: 'ignore' });
      const resForce = await execCliJson(
        [
          'bootstrap',
          '--repo',
          repoDir,
          '--kit',
          'demo-kit',
          '--kits-root',
          kitsRoot,
          '--palace',
          palaceDir,
          '--force-profile',
          '--json',
        ],
        tmp
      );
      assert.equal(resForce.code, CLI_EXIT_CODES.OK);
      assert.equal(resForce.json.data['profile_preserved'], false);
      assert.equal(resForce.json.data['hooks_path_configured'], false);
      assert.notEqual(computeSha256(fs.readFileSync(profilePath)), origHash);
      const preservedHooksPath = execFileSync('git', ['config', '--local', '--get', 'core.hooksPath'], {
        cwd: repoDir,
        encoding: 'utf8',
      }).trim();
      assert.equal(preservedHooksPath, '.custom-hooks');
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('does not fail on stub .git directory fixtures when configuring hooks', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-boot-stub-'));
    try {
      const palaceDir = path.join(tmp, 'palace');
      const repoDir = path.join(tmp, 'stub-repo');
      const kitsRoot = path.join(tmp, 'kits');
      const kitDir = path.join(kitsRoot, 'demo-kit');
      fs.mkdirSync(kitDir, { recursive: true });
      fs.writeFileSync(path.join(kitDir, 'rule.md'), '# Rule\n', 'utf8');
      fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

      await execCliJson(['init', '--dir', palaceDir, '--json'], tmp);
      const res = await execCliJson(
        [
          'bootstrap',
          '--repo',
          repoDir,
          '--kit',
          'demo-kit',
          '--kits-root',
          kitsRoot,
          '--palace',
          palaceDir,
          '--json',
        ],
        tmp
      );
      assert.equal(res.code, CLI_EXIT_CODES.OK);
      assert.equal(res.json.data['hooks_path_configured'], false);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
