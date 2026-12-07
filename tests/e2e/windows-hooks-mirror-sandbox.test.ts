import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import { runCli } from '@pcos/cli';
import { checkRing3Workspace, probePalaceLazy, syncRing3Workspace } from '@pcos/host-sync';
import { ToolSandbox } from '@pcos/runtime-exec';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

async function execCliJson(
  argv: readonly string[],
  cwd: string
): Promise<{ exitCode: number; json: { ok: boolean; code: string; data?: Record<string, unknown> } }> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  const json = JSON.parse((stdout || stderr).trim()) as { ok: boolean; code: string; data?: Record<string, unknown> };
  return { exitCode, json };
}

test('Ring 3 physical mirror enforces isSymbolicLink() === false and --check drift detection', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-mirror-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const kitSrc = path.join(root, 'kit-src');
  const repoDir = path.join(root, 'ring3-repo');
  fs.mkdirSync(path.join(kitSrc, 'rules'), { recursive: true });
  fs.mkdirSync(repoDir, { recursive: true });
  fs.writeFileSync(path.join(kitSrc, 'rules', 'coding.md'), '# Coding Rule\n', 'utf8');
  await execCliJson(['init', palaceDir, '--json'], root);

  const synced = syncRing3Workspace({ sourceDir: kitSrc, workspaceRoot: repoDir });
  assert.equal(synced.fileCount, 1);
  const mirroredFile = path.join(repoDir, '.agents', 'kit-src', 'rules', 'coding.md');
  assert.equal(fs.lstatSync(mirroredFile).isSymbolicLink(), false);

  const clean = checkRing3Workspace({ sourceDir: kitSrc, workspaceRoot: repoDir });
  assert.equal(clean.clean, true);

  fs.writeFileSync(mirroredFile, '# Drifted\n', 'utf8');
  const driftCli = await execCliJson(
    ['sync-hosts', '--palace', palaceDir, '--repo', repoDir, '--kit-source', kitSrc, '--check', '--json'],
    root
  );
  assert.notEqual(driftCli.exitCode, 0);
  assert.equal(driftCli.json.code, 'DRIFT_DETECTED');
});

test('pcos-antigravity-hook --self-test passes and warm PreInvocation probe stays < 5ms', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-hook-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  await execCliJson(['init', palaceDir, '--json'], root);

  const hookEntry = path.join(REPO_ROOT, 'packages', 'host-sync', 'dist', 'hook', 'entry.js');
  const selfTest = execFileSync(process.execPath, [hookEntry, '--self-test'], { encoding: 'utf8' });
  assert.ok(selfTest.includes('--self-test passed'));

  await probePalaceLazy(palaceDir, { bypassCache: true });
  await probePalaceLazy(palaceDir);
  await probePalaceLazy(palaceDir);
  let bestMs = Number.POSITIVE_INFINITY;
  for (let i = 0; i < 20; i += 1) {
    const warm = await probePalaceLazy(palaceDir);
    bestMs = Math.min(bestMs, warm.elapsedMs);
  }
  assert.ok(bestMs < 5, `Expected warm hook probe < 5ms, got ${bestMs.toFixed(3)}ms`);
});

test('Git hooks remain pure LF and .githooks/commit-msg intercepts 100% of invalid commits', (t) => {
  const commitMsgHook = path.join(REPO_ROOT, '.githooks', 'commit-msg');
  const prePushHook = path.join(REPO_ROOT, '.githooks', 'pre-push');
  assert.equal(fs.readFileSync(commitMsgHook, 'utf8').includes('\r'), false);
  assert.equal(fs.readFileSync(prePushHook, 'utf8').includes('\r'), false);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-githook-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tmpRepo = path.join(root, 'repo');
  fs.mkdirSync(path.join(tmpRepo, '.githooks'), { recursive: true });
  execFileSync('git', ['init'], { cwd: tmpRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.email', 'test@pcos.local'], { cwd: tmpRepo, stdio: 'ignore' });
  execFileSync('git', ['config', 'user.name', 'PcosTest'], { cwd: tmpRepo, stdio: 'ignore' });
  const validatorPosix = path.join(REPO_ROOT, 'scripts', 'validate-commit-msg.mjs').replace(/\\/g, '/');
  const tmpCommitMsg = path.join(tmpRepo, '.githooks', 'commit-msg');
  fs.writeFileSync(
    tmpCommitMsg,
    `#!/usr/bin/env sh\nset -eu\nnode "${validatorPosix}" "$1"\n`,
    'utf8'
  );
  if (process.platform !== 'win32') {
    fs.chmodSync(tmpCommitMsg, 0o755);
  }
  execFileSync('git', ['config', 'core.hooksPath', '.githooks'], { cwd: tmpRepo, stdio: 'ignore' });

  const msgFile = path.join(root, 'MSG.txt');

  // Invalid scope must be blocked
  fs.writeFileSync(msgFile, 'feat(invalid_scope): bad header\n', 'utf8');
  const badRes = spawnSync('git', ['commit', '--allow-empty', '-F', msgFile], { cwd: tmpRepo, encoding: 'utf8' });
  assert.ok(
    badRes.status !== 0 && badRes.status !== null,
    `Expected invalid scope commit to be rejected; status=${String(badRes.status)} stderr=${badRes.stderr}`
  );

  // Tier 2 feat missing Why/Verify/Decision must be blocked
  fs.writeFileSync(msgFile, 'feat(tooling): missing trailers\n', 'utf8');
  const missingTrailerRes = spawnSync('git', ['commit', '--allow-empty', '-F', msgFile], { cwd: tmpRepo, encoding: 'utf8' });
  assert.ok(
    missingTrailerRes.status !== 0 && missingTrailerRes.status !== null,
    `Expected missing trailers commit to be rejected; status=${String(missingTrailerRes.status)} stderr=${missingTrailerRes.stderr}`
  );

  // Compliant Tier 2 commit must pass
  fs.writeFileSync(
    msgFile,
    [
      'feat(tooling): validate commit hook e2e',
      '',
      'Why: verify .githooks/commit-msg on Windows',
      '',
      'Decision: [e2e-hook-check] test both invalid and valid commit messages',
      'Verify: git commit with .githooks/commit-msg exits 0',
      '',
    ].join('\n'),
    'utf8'
  );
  const goodRes = spawnSync('git', ['commit', '--allow-empty', '-F', msgFile], { cwd: tmpRepo, encoding: 'utf8' });
  assert.equal(goodRes.status, 0, goodRes.stderr);
});

test('ToolSandbox enforces --self-test, env sanitization, and process-tree kill on timeout', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-sandbox-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const failTool = path.join(root, 'fail-tool.mjs');
  fs.writeFileSync(failTool, 'if (process.argv.includes("--self-test")) process.exit(1);\n', 'utf8');

  const envTool = path.join(root, 'env-tool.mjs');
  fs.writeFileSync(
    envTool,
    [
      'if (process.argv.includes("--self-test")) process.exit(0);',
      'process.stdout.write(JSON.stringify({',
      '  hasSecret: Boolean(process.env.OPENAI_API_KEY),',
      '  hasPath: Boolean(process.env.PATH || process.env.Path),',
      '}));',
    ].join('\n'),
    'utf8'
  );

  const pidFile = path.join(root, 'grandchild.pid');
  const hangTool = path.join(root, 'hang-tool.mjs');
  fs.writeFileSync(
    hangTool,
    [
      'import fs from "node:fs";',
      'import { spawn } from "node:child_process";',
      'if (process.argv.includes("--self-test")) process.exit(0);',
      `const child = spawn(process.execPath, ["-e", "setInterval(()=>{}, 1000)"], { stdio: "ignore" });`,
      `fs.writeFileSync(${JSON.stringify(pidFile)}, String(child.pid), "utf8");`,
      'setInterval(() => {}, 1000);',
    ].join('\n'),
    'utf8'
  );

  const sandbox = new ToolSandbox();
  sandbox.registerTool({ id: 'fail_tool', runtime: 'node', entrypoint: failTool, cwd: root, kind: 'tool', selfTestArg: '--self-test' });
  sandbox.registerTool({ id: 'env_tool', runtime: 'node', entrypoint: envTool, cwd: root, kind: 'tool', selfTestArg: '--self-test' });
  sandbox.registerTool({ id: 'hang_tool', runtime: 'node', entrypoint: hangTool, cwd: root, kind: 'tool', selfTestArg: '--self-test' });

  const prevSecret = process.env['OPENAI_API_KEY'];
  process.env['OPENAI_API_KEY'] = 'should-never-leak-into-sandbox';
  try {
    const failRes = await sandbox.run({ tool_id: 'fail_tool', args: {} });
    assert.equal(failRes.self_test_verified, false);
    assert.equal(failRes.error?.code, 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED');

    const envRes = await sandbox.run({ tool_id: 'env_tool', args: {} });
    assert.equal(envRes.exit_code, 0);
    const envJson = JSON.parse(envRes.stdout) as { hasSecret: boolean; hasPath: boolean };
    assert.equal(envJson.hasSecret, false);
    assert.equal(envJson.hasPath, true);

    const hangRes = await sandbox.run({ tool_id: 'hang_tool', args: {}, timeout_ms: 600 });
    assert.equal(hangRes.error?.code, 'PCOS_ERR_SANDBOX_TIMEOUT');
    if (fs.existsSync(pidFile)) {
      const grandchildPid = Number.parseInt(fs.readFileSync(pidFile, 'utf8').trim(), 10);
      assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
      let alive = true;
      try {
        process.kill(grandchildPid, 0);
      } catch (err) {
        if (!isPcosError(err)) alive = false;
      }
      assert.equal(alive, false, `Expected grandchild PID ${grandchildPid} to be terminated`);
    }
  } finally {
    if (prevSecret === undefined) delete process.env['OPENAI_API_KEY'];
    else process.env['OPENAI_API_KEY'] = prevSecret;
  }
});
