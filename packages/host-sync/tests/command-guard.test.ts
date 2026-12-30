import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  evaluatePreToolUseCommandGuard,
  extractShellCommandFromPayload,
  handleHookInvocation,
} from '@pcos/host-sync';

const ENTRY_JS = path.resolve(import.meta.dirname, '../dist/hook/entry.js');
const tempDirs: string[] = [];
const savedAllowPush = process.env['PCOS_ALLOW_GIT_PUSH'];

function makeTempGitRepo(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  execFileSync('git', ['init', '-q'], { cwd: dir });
  fs.mkdirSync(path.join(dir, 'packages', 'cli', 'src'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'packages', 'cli', 'src', 'a.ts'), 'export const a = 1;\n', 'utf8');
  execFileSync('git', ['add', 'packages/cli/src/a.ts'], { cwd: dir });
  return dir;
}

function runGuard(command: string, extraPayload: Record<string, unknown> = {}, options?: { cwd?: string; allowGitPush?: boolean }) {
  return evaluatePreToolUseCommandGuard(
    { tool_name: 'bash', tool_input: { command }, ...extraPayload },
    options
  );
}

afterEach(() => {
  if (savedAllowPush === undefined) delete process.env['PCOS_ALLOW_GIT_PUSH'];
  else process.env['PCOS_ALLOW_GIT_PUSH'] = savedAllowPush;
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('PreToolUse command guard', () => {
  it('ignores non-shell tools and preserves empty string array elements without swallowing flags', () => {
    for (const tool of ['write_file', 'Edit', 'Read', 'pcos_propose']) {
      const payload = { tool_name: tool, tool_input: { command: 'git commit --no-verify && git push', content: 'git push' } };
      assert.equal(extractShellCommandFromPayload(payload), null);
      assert.deepEqual(evaluatePreToolUseCommandGuard(payload), { blocked: false });
    }
    assert.equal(extractShellCommandFromPayload({ tool_name: 'run_command', tool_input: { CommandLine: 'git status' } }), 'git status');
    const emptyMsgArr = { tool_name: 'exec', cmd: ['git', 'commit', '--allow-empty-message', '-m', '', '--no-verify'] };
    const verdict = evaluatePreToolUseCommandGuard(emptyMsgArr);
    assert.equal(verdict.blocked, true);
    if (verdict.blocked) assert.equal(verdict.rule, 'git-no-verify');
  });

  it('blocks git --no-verify and commit/merge -n while allowing -uno, -Skey, and flag arguments', () => {
    const blockedCmds = [
      'git commit --no-verify -m "x"',
      'git commit -n -m "x"',
      'git commit -an -m "x"',
      'git commit -s --no-verify -m "x"',
      'git commit -sn -m "x"',
      'git commit -nm "x"',
      'git commit -u --no-verify -m "x"',
      'git commit -S --no-verify -m "x"',
      'git --no-advice commit --no-verify -m "x"',
      'git merge --no-verify main',
      'git merge -n main',
      'git push --no-verify origin main',
      'git push -o ci.skip --no-verify origin main',
      'git commit -m "hi" 2>&1 --no-verify',
    ];
    for (const cmd of blockedCmds) {
      const verdict = runGuard(cmd, {}, { allowGitPush: true });
      assert.equal(verdict.blocked, true, `Expected block for: ${cmd}`);
      if (verdict.blocked) assert.equal(verdict.rule, 'git-no-verify');
    }

    const allowedCmds = [
      'git commit -am "fix --no-verify"',
      'git commit -m --no-verify',
      'git commit -mnote -m "ok"',
      'git commit -uno -m "ok"',
      'git commit -Ssigningkey -m "ok"',
      'git commit -- -n',
      'git merge -s recursive main',
      'git merge -s --no-verify',
      'git push -n origin main',
      'git clean -n',
      'git rm -n foo.txt',
      'git fetch -n',
    ];
    for (const cmd of allowedCmds) {
      assert.deepEqual(runGuard(cmd), { blocked: false }, `Expected allow for: ${cmd}`);
    }
  });

  it('blocks Windows backslash separators, subshells, command substitutions, and nested shell wrappers', () => {
    const bypassVectors: Array<[string, string]> = [
      ['/usr/bin/git commit --no-verify -m "x"', 'bash'],
      ['"C:\\Program Files\\Git\\cmd\\git.exe" commit --no-verify -m "x"', 'powershell'],
      ['& "C:\\Program Files\\Git\\cmd\\git.exe" commit -n -m "x"', 'pwsh'],
      ['FOO=1 env -i -u BAR BAR=2 command -p git commit --no-verify -m "x"', 'bash'],
      ['bash -lc "git commit --no-verify -m \'x\'"', 'bash'],
      ['powershell -NoProfile -Command "git commit --no-verify -m \'x\'"', 'powershell'],
      ['cmd /d /s /c "git commit --no-verify -m x"', 'cmd'],
      ['bash -c "sh -c \'git commit --no-verify -m x\'"', 'bash'],
      ['cd .\\; git commit --no-verify -m x', 'powershell'],
      ['cd .\\; git commit --no-verify -m x', 'bash'],
      ['cd .\\& git commit --no-verify -m x', 'cmd'],
      ['cd "packages\\cli\\" ; git commit --no-verify -m x', 'powershell'],
      ['cd "packages\\cli\\" ; git commit --no-verify -m x', 'bash'],
      ['(git commit --no-verify -m x)', 'bash'],
      ['$(git commit --no-verify -m x)', 'bash'],
      ['echo "$(git commit --no-verify -m x)"', 'bash'],
      ['`git commit -n -m x`', 'bash'],
    ];
    for (const [cmd, toolName] of bypassVectors) {
      const verdict = evaluatePreToolUseCommandGuard({ tool_name: toolName, tool_input: { command: cmd } });
      assert.equal(verdict.blocked, true, `Expected block for [${toolName}]: ${cmd}`);
      if (verdict.blocked) assert.equal(verdict.rule, 'git-no-verify');
    }
    assert.deepEqual(runGuard("echo '$(git commit --no-verify -m x)'"), { blocked: false });
  });

  it('scopes dirty git add checks across subtrees, nested scratch/, absolute paths, magic pathspecs, and -f ignored files', () => {
    const repo = makeTempGitRepo('pcos-cmd-guard-repo-');
    fs.writeFileSync(path.join(repo, '.gitignore'), '.pcos/\n', 'utf8');
    fs.mkdirSync(path.join(repo, '.pcos'), { recursive: true });
    fs.writeFileSync(path.join(repo, '.pcos', 'palace.db'), 'sqlite', 'utf8');
    fs.mkdirSync(path.join(repo, 'scratch'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'scratch', 'x.md'), '# scratch\n', 'utf8');
    fs.writeFileSync(path.join(repo, 'packages', 'cli', 'src', 'new-clean.ts'), 'export const b = 2;\n', 'utf8');
    const cliDir = path.join(repo, 'packages', 'cli');

    for (const [cmd, cwd] of [
      ['git add .', repo],
      ['git add ./', repo],
      ['git add *', repo],
      ['git add -A', repo],
      ['git add ../..', cliDir],
      ['git add -A', cliDir],
      ['git add :/', cliDir],
      ['git add :/scratch', cliDir],
      ['git add ":(top)"', cliDir],
      ['git add ":!README.md"', repo],
      [`git add "${repo}"`, cliDir],
      ['git add scratch', repo],
      ['git add scratch\\ && echo ok', repo],
      ['git add packages/cli/scratch/', repo],
      ['git add scratch/x.md', repo],
      ['git add foo.db', repo],
      ['git add -u scratch/x.md', repo],
    ] as const) {
      const verdict = runGuard(cmd, {}, { cwd });
      assert.equal(verdict.blocked, true, `Expected block for "${cmd}" in ${cwd}`);
      if (verdict.blocked) assert.equal(verdict.rule, 'dirty-unscoped-git-add');
    }

    for (const [cmd, cwd] of [
      ['git add .', cliDir],
      ['(cd packages/cli && git add .) && pwd', repo],
      ['git -C packages/cli add .', repo],
      ['cd packages/cli && git add .', repo],
      ['Set-Location packages/cli; git add .', repo],
      ['git add -u', repo],
      ['git add -n .', repo],
      ['git add --dry-run -A', repo],
      ['git add packages/cli/src/a.ts', repo],
      ['git add packages/cli/src/new-clean.ts', repo],
    ] as const) {
      assert.deepEqual(runGuard(cmd, {}, { cwd }), { blocked: false }, `Expected allow for "${cmd}" in ${cwd}`);
    }

    // Subshell cwd pop: after (cd packages/cli && git add .), outer cwd is still dirty repo root
    const subshellPop = runGuard('(cd packages/cli && git add .) && git add .', {}, { cwd: repo });
    assert.equal(subshellPop.blocked, true);

    // Once scratch/ is removed, normal git add . passes, while git add -f . is blocked by gitignored .pcos/palace.db
    fs.rmSync(path.join(repo, 'scratch'), { recursive: true, force: true });
    assert.deepEqual(runGuard('git add .', {}, { cwd: repo }), { blocked: false });
    assert.deepEqual(runGuard('git add -A', {}, { cwd: repo }), { blocked: false });
    const forceIgnored = runGuard('git add -f .', {}, { cwd: repo });
    assert.equal(forceIgnored.blocked, true);
    if (forceIgnored.blocked) assert.equal(forceIgnored.rule, 'dirty-unscoped-git-add');

    const nonGit = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cmd-guard-nongit-'));
    tempDirs.push(nonGit);
    assert.deepEqual(runGuard('git add .', {}, { cwd: nonGit }), { blocked: false });
  });

  it('blocks unauthorized git push including -onoci and unknown global flags while honoring allow switches', () => {
    delete process.env['PCOS_ALLOW_GIT_PUSH'];
    for (const cmd of [
      'git push origin main',
      'git push -o -n origin main',
      'git push -onoci origin main',
      'git --no-lazy-fetch push origin main',
      'cd "packages\\cli\\" ; git push origin main',
    ]) {
      const verdict = runGuard(cmd);
      assert.equal(verdict.blocked, true, `Expected push block for: ${cmd}`);
      if (verdict.blocked) assert.equal(verdict.rule, 'unauthorized-git-push');
    }
    assert.deepEqual(runGuard('git push --dry-run origin main'), { blocked: false });
    assert.deepEqual(runGuard('git push -n origin main'), { blocked: false });
    assert.deepEqual(runGuard('git push -o foo -n origin main'), { blocked: false });
    assert.deepEqual(runGuard('git push origin main', {}, { allowGitPush: true }), { blocked: false });
    assert.deepEqual(runGuard('git push origin main', { allowGitPush: true }), { blocked: false });
    assert.deepEqual(runGuard('git push origin main', { allow_git_push: true }), { blocked: false });
    process.env['PCOS_ALLOW_GIT_PUSH'] = '1';
    assert.deepEqual(runGuard('git push origin main'), { blocked: false });
  });

  it('short-circuits PreToolUse and PostToolUseFailure in runner without writing state files', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-hook-state-'));
    tempDirs.push(tmp);
    const statePath = path.join(tmp, 'state.json');
    const block = await handleHookInvocation('PreToolUse', { tool_name: 'bash', tool_input: { command: 'git commit --no-verify -m x' } }, { statePath });
    assert.equal('decision' in block && block.decision === 'block', true);
    assert.deepEqual(await handleHookInvocation('PreToolUse', { tool_name: 'bash', tool_input: { command: 'git status' } }, { statePath }), {});
    assert.deepEqual(await handleHookInvocation('PostToolUseFailure', { tool_name: 'bash' }, { statePath }), {});
    assert.equal(fs.existsSync(statePath), false);
  });

  it('resolves hook event from stdin payload and ignores --palace flag values via CLI entry', () => {
    const invoke = (args: string[], body: Record<string, unknown>) => {
      const res = spawnSync(process.execPath, [ENTRY_JS, ...args], { input: JSON.stringify(body), encoding: 'utf8' });
      assert.equal(res.status, 0, res.stderr);
      return JSON.parse(res.stdout.trim()) as Record<string, unknown>;
    };

    const viaStdin = invoke([], { hook_event_name: 'PreToolUse', tool_name: 'run_command', tool_input: { CommandLine: 'git commit --no-verify -m x' } });
    assert.equal(viaStdin['decision'], 'block');

    const palaceStop = invoke(['--palace', 'Stop'], { hook_event_name: 'PreToolUse', tool_name: 'bash', tool_input: { command: 'git commit -n' } });
    assert.equal(palaceStop['decision'], 'block');

    const pushAllowed = invoke(['PreToolUse', '--allow-git-push'], { tool_name: 'bash', tool_input: { command: 'git push origin main' } });
    assert.deepEqual(pushAllowed, {});

    const postFail = invoke([], { hook_event_name: 'PostToolUseFailure', tool_name: 'bash' });
    assert.deepEqual(postFail, {});
  });
});
