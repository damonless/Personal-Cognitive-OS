import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  PcosError,
  validateMcpToolOutput,
  type KitManifest,
} from '@pcos/contracts';
import { TelemetryDb, listGateEvents } from '@pcos/telemetry';
import {
  MAX_STDOUT_BYTES,
  ToolSandbox,
  executeMcpRun,
  extractPalaceToolSpecs,
} from '@pcos/runtime-exec';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'pcos-exec-test-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function isPidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    return code === 'EPERM';
  }
}

async function waitForPidExit(pid: number, maxWaitMs = 1_000): Promise<boolean> {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    if (!isPidAlive(pid)) return true;
    await new Promise((r) => setTimeout(r, 50));
  }
  return !isPidAlive(pid);
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/runtime-exec ToolSandbox', () => {
  it('rejects unregistered tool_id with PCOS_ERR_NOT_FOUND and valid RunOutput schema', async () => {
    const dir = makeTempDir();
    const db = TelemetryDb.open(dir);
    try {
      const sandbox = new ToolSandbox({ telemetryDb: db });
      const res = await sandbox.run({ tool_id: 'missing-tool', args: { x: 1 } });
      assert.equal(res.error?.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(res.self_test_verified, false);
      assert.equal(res.exit_code, 127);
      assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);

      const events = listGateEvents(db, { verdict: 'block' });
      assert.equal(events.length, 1);
      assert.equal(events[0]?.reason_code, 'PCOS_ERR_NOT_FOUND');

      await assert.rejects(
        () => sandbox.runOrThrow({ tool_id: 'missing-tool', args: {} }),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_NOT_FOUND'
      );
    } finally {
      db.close();
    }
  });

  it('blocks entrypoint escaping rootDir with PCOS_ERR_GATED_RW_DENIED', async () => {
    const base = makeTempDir();
    const kitRoot = path.join(base, 'kit');
    fs.mkdirSync(kitRoot, { recursive: true });
    const outsideScript = path.join(base, 'outside.mjs');
    fs.writeFileSync(outsideScript, 'process.exit(0);\n', 'utf8');

    const sandbox = new ToolSandbox();
    sandbox.registerTool({
      id: 'escape-tool',
      entrypoint: '../outside.mjs',
      rootDir: kitRoot,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    const res = await sandbox.run({ tool_id: 'escape-tool', args: {} });
    assert.equal(res.error?.code, 'PCOS_ERR_GATED_RW_DENIED');
    assert.equal(res.self_test_verified, false);
    assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);
  });

  it('caches --self-test by sha256 and invalidates when script changes', async () => {
    const dir = makeTempDir();
    const counterFile = path.join(dir, 'self-test-count.txt');
    const scriptPath = path.join(dir, 'echo-tool.mjs');
    const buildScript = (tag: string) => `
      import fs from 'node:fs';
      const counterFile = ${JSON.stringify(counterFile)};
      if (process.argv.includes('--self-test')) {
        const cur = fs.existsSync(counterFile) ? Number(fs.readFileSync(counterFile, 'utf8')) : 0;
        fs.writeFileSync(counterFile, String(cur + 1), 'utf8');
        process.exit(0);
      }
      process.stdout.write(JSON.stringify({ tag: ${JSON.stringify(tag)}, args: JSON.parse(process.env.PCOS_ARGS_JSON || '{}') }));
    `;
    fs.writeFileSync(scriptPath, buildScript('v1'), 'utf8');

    const sandbox = new ToolSandbox({ defaultCwd: dir });
    sandbox.registerTool({
      id: 'echo-tool',
      entrypoint: 'echo-tool.mjs',
      rootDir: dir,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    const first = await sandbox.run({ tool_id: 'echo-tool', args: { hello: 'world' } });
    assert.equal(first.exit_code, 0);
    assert.equal(first.self_test_verified, true);
    assert.equal(fs.readFileSync(counterFile, 'utf8'), '1');
    assert.deepEqual(JSON.parse(first.stdout), { tag: 'v1', args: { hello: 'world' } });

    const second = await sandbox.run({ tool_id: 'echo-tool', args: { second: true } });
    assert.equal(second.exit_code, 0);
    assert.equal(fs.readFileSync(counterFile, 'utf8'), '1');

    fs.writeFileSync(scriptPath, buildScript('v2'), 'utf8');
    const third = await sandbox.run({ tool_id: 'echo-tool', args: { third: true } });
    assert.equal(third.exit_code, 0);
    assert.equal(fs.readFileSync(counterFile, 'utf8'), '2');
    assert.deepEqual(JSON.parse(third.stdout), { tag: 'v2', args: { third: true } });
  });

  it('blocks execution when --self-test fails without running tool payload', async () => {
    const dir = makeTempDir();
    const db = TelemetryDb.open(dir);
    const payloadMarker = path.join(dir, 'payload-ran.txt');
    const scriptPath = path.join(dir, 'broken-tool.mjs');
    fs.writeFileSync(
      scriptPath,
      `
      import fs from 'node:fs';
      if (process.argv.includes('--self-test')) {
        process.stderr.write('self-test assertion failed\\n');
        process.exit(3);
      }
      fs.writeFileSync(${JSON.stringify(payloadMarker)}, 'executed', 'utf8');
      `,
      'utf8'
    );

    try {
      const sandbox = new ToolSandbox({ telemetryDb: db, defaultCwd: dir });
      sandbox.registerTool({
        id: 'broken-tool',
        entrypoint: scriptPath,
        runtime: 'node',
        selfTestArg: '--self-test',
      });

      const res = await sandbox.run({ tool_id: 'broken-tool', args: {} });
      assert.equal(res.error?.code, 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED');
      assert.equal(res.self_test_verified, false);
      assert.equal(fs.existsSync(payloadMarker), false);
      assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);

      const blocks = listGateEvents(db, { verdict: 'block' });
      assert.equal(blocks.some((b) => b.reason_code === 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED'), true);
    } finally {
      db.close();
    }
  });

  it('strips sensitive and non-whitelisted host environment variables', async () => {
    const dir = makeTempDir();
    const scriptPath = path.join(dir, 'env-probe.mjs');
    fs.writeFileSync(
      scriptPath,
      `
      if (process.argv.includes('--self-test')) process.exit(0);
      process.stdout.write(JSON.stringify(process.env));
      `,
      'utf8'
    );

    const syntheticEnv: NodeJS.ProcessEnv = {
      PATH: process.env['PATH'] ?? '',
      SYSTEMROOT: process.env['SYSTEMROOT'] ?? 'C:\\Windows',
      TEMP: dir,
      OPENAI_API_KEY: `dummy-openai-${'val'}`,
      GITHUB_TOKEN: `dummy-gh-${'val'}`,
      AWS_SECRET_ACCESS_KEY: `dummy-aws-${'val'}`,
      FEISHU_APP_SECRET: `dummy-feishu-${'val'}`,
      DB_PASSWORD: `dummy-db-${'val'}`,
      SESSION_COOKIE: `dummy-cookie-${'val'}`,
      UNLISTED_HOST_VAR: 'should-not-leak',
    };

    const sandbox = new ToolSandbox({ defaultCwd: dir, envSource: syntheticEnv });
    sandbox.registerTool({
      id: 'env-probe',
      entrypoint: scriptPath,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    const res = await sandbox.run({ tool_id: 'env-probe', args: { probe: 1 } });
    assert.equal(res.exit_code, 0);
    const childEnv = JSON.parse(res.stdout) as Record<string, string | undefined>;
    assert.equal(childEnv['OPENAI_API_KEY'], undefined);
    assert.equal(childEnv['GITHUB_TOKEN'], undefined);
    assert.equal(childEnv['AWS_SECRET_ACCESS_KEY'], undefined);
    assert.equal(childEnv['FEISHU_APP_SECRET'], undefined);
    assert.equal(childEnv['DB_PASSWORD'], undefined);
    assert.equal(childEnv['SESSION_COOKIE'], undefined);
    assert.equal(childEnv['UNLISTED_HOST_VAR'], undefined);
    assert.equal(childEnv['PCOS_SANDBOX'], '1');
    assert.equal(childEnv['PCOS_TOOL_ID'], 'env-probe');
    assert.equal(childEnv['PCOS_ARGS_JSON'], '{"probe":1}');
    assert.ok(typeof childEnv['PATH'] === 'string');
  });

  it('enforces 64KB stdout truncation safely across UTF-8 multi-byte boundaries', async () => {
    const dir = makeTempDir();
    const db = TelemetryDb.open(dir);
    const scriptPath = path.join(dir, 'big-out.mjs');
    fs.writeFileSync(
      scriptPath,
      `
      if (process.argv.includes('--self-test')) process.exit(0);
      const args = JSON.parse(process.env.PCOS_ARGS_JSON || '{}');
      process.stdout.write(String(args.char).repeat(Number(args.count)));
      `,
      'utf8'
    );

    try {
      const sandbox = new ToolSandbox({ telemetryDb: db, defaultCwd: dir });
      sandbox.registerTool({
        id: 'big-out',
        entrypoint: scriptPath,
        runtime: 'node',
        selfTestArg: '--self-test',
      });

      const exact = await sandbox.run({ tool_id: 'big-out', args: { char: 'a', count: MAX_STDOUT_BYTES } });
      assert.equal(exact.truncated, false);
      assert.equal(Buffer.byteLength(exact.stdout, 'utf8'), MAX_STDOUT_BYTES);

      const over = await sandbox.run({ tool_id: 'big-out', args: { char: 'b', count: 130_000 } });
      assert.equal(over.truncated, true);
      assert.equal(Buffer.byteLength(over.stdout, 'utf8'), MAX_STDOUT_BYTES);

      const cjk = await sandbox.run({ tool_id: 'big-out', args: { char: '中', count: 25_000 } });
      assert.equal(cjk.truncated, true);
      assert.equal(Buffer.byteLength(cjk.stdout, 'utf8') <= MAX_STDOUT_BYTES, true);
      assert.equal(Buffer.byteLength(cjk.stdout, 'utf8'), 65_535);
      assert.equal(cjk.stdout.includes('\uFFFD'), false);

      const warns = listGateEvents(db, { verdict: 'warn' });
      assert.equal(warns.some((w) => w.reason_code === 'STDOUT_TRUNCATED'), true);
    } finally {
      db.close();
    }
  });

  it('kills timed-out process tree with zero orphan grandchild processes on Windows', async () => {
    const dir = makeTempDir();
    const pidFile = path.join(dir, 'grandchild.pid');
    const scriptPath = path.join(dir, 'hang-tree.mjs');
    fs.writeFileSync(
      scriptPath,
      `
      import { spawn } from 'node:child_process';
      import fs from 'node:fs';
      if (process.argv.includes('--self-test')) process.exit(0);
      const args = JSON.parse(process.env.PCOS_ARGS_JSON || '{}');
      const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], {
        stdio: 'ignore',
        windowsHide: true,
      });
      fs.writeFileSync(args.pidFile, String(child.pid), 'utf8');
      setInterval(() => {}, 1000);
      `,
      'utf8'
    );

    const sandbox = new ToolSandbox({ defaultCwd: dir });
    sandbox.registerTool({
      id: 'hang-tree',
      entrypoint: scriptPath,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    const res = await sandbox.run({
      tool_id: 'hang-tree',
      args: { pidFile },
      timeout_ms: 800,
    });
    assert.equal(res.error?.code, 'PCOS_ERR_SANDBOX_TIMEOUT');
    assert.equal(res.exit_code, 124);
    assert.equal(res.self_test_verified, true);
    assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);

    const grandchildPid = Number(fs.readFileSync(pidFile, 'utf8').trim());
    assert.ok(Number.isInteger(grandchildPid) && grandchildPid > 0);
    const exited = await waitForPidExit(grandchildPid, 1_000);
    assert.equal(exited, true, `Grandchild PID ${grandchildPid} remained alive after sandbox timeout`);
  });

  it('registers KitManifest tools/extractors and enforces MCP RunInput boundaries', async () => {
    const dir = makeTempDir();
    const toolPath = path.join(dir, 'tool.mjs');
    fs.writeFileSync(
      toolPath,
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('ok');\n`,
      'utf8'
    );

    const manifest: KitManifest = {
      schema_version: 1,
      id: 'demo-kit',
      version: '0.1.0',
      ring: 'ring-1',
      title: 'Demo Kit',
      description: 'Demo kit manifest for sandbox test',
      tools: [
        {
          id: 'quick-tool',
          entrypoint: 'tool.mjs',
          runtime: 'node',
          self_test_arg: '--self-test',
          timeout_ms: 5_000,
        },
      ],
      extractors: [
        {
          id: 'doc-extractor',
          entrypoint: 'tool.mjs',
          runtime: 'node',
          self_test_arg: '--self-test',
          extensions: ['.txt'],
        },
      ],
    };

    const sandbox = new ToolSandbox({ defaultCwd: dir });
    const ids = sandbox.registerKitManifest(dir, manifest);
    assert.deepEqual(ids, ['demo-kit/quick-tool', 'demo-kit/doc-extractor']);

    const badMcpLow = await executeMcpRun(sandbox, {
      tool_id: 'demo-kit/quick-tool',
      args: {},
      timeout_ms: 100,
    });
    assert.equal(badMcpLow.error?.code, 'PCOS_ERR_SCHEMA_INVALID');

    const badMcpHigh = await executeMcpRun(sandbox, {
      tool_id: 'demo-kit/quick-tool',
      args: {},
      timeout_ms: 99_000,
    });
    assert.equal(badMcpHigh.error?.code, 'PCOS_ERR_SCHEMA_INVALID');

    const goodMcp = await executeMcpRun(sandbox, {
      tool_id: 'demo-kit/doc-extractor',
      args: { file: 'sample.txt' },
    });
    assert.equal(goodMcp.exit_code, 0);
    assert.equal(goodMcp.stdout, 'ok');
    assert.equal(validateMcpToolOutput('pcos_run', goodMcp).ok, true);
  });

  it('auto-loads valid palace 90-Capabilities manifests, skips invalid ones, and enforces containment and precedence', async () => {
    const palaceRoot = makeTempDir();
    const toolsDir = path.join(palaceRoot, '90-Capabilities', 'tools');

    // 1. Valid tool using entry_script + l0_summary + implicit --self-test
    const demoDir = path.join(toolsDir, 'demo-tool');
    fs.mkdirSync(demoDir, { recursive: true });
    fs.writeFileSync(
      path.join(demoDir, 'manifest.json'),
      JSON.stringify({
        id: 'demo-tool',
        l0_summary: 'Demo palace capability tool',
        runtime: 'node',
        entry_script: 'run.mjs',
        timeout_ms: 5000,
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(demoDir, 'run.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write(process.argv[2] || 'empty');\n`,
      'utf8'
    );

    // 2. Valid tool using entrypoint + description
    const altDir = path.join(toolsDir, 'alt-tool');
    fs.mkdirSync(altDir, { recursive: true });
    fs.writeFileSync(
      path.join(altDir, 'manifest.json'),
      JSON.stringify({
        id: 'alt-tool',
        description: 'Alternative entrypoint tool',
        runtime: 'node',
        entrypoint: 'main.mjs',
        self_test_arg: '--self-test',
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(altDir, 'main.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('alt-ok');\n`,
      'utf8'
    );

    // 3. Invalid manifests (malformed JSON, unsupported runtime, bad self_test_arg, bad timeout)
    for (const [dirName, body] of [
      ['bad-json', '{not-json'],
      ['bad-runtime', JSON.stringify({ id: 'bad-runtime', runtime: 'ruby', entry_script: 'run.rb' })],
      ['bad-selftest', JSON.stringify({ id: 'bad-selftest', runtime: 'node', entry_script: 'run.mjs', self_test_arg: '--no-test' })],
      ['bad-timeout', JSON.stringify({ id: 'bad-timeout', runtime: 'node', entry_script: 'run.mjs', timeout_ms: 999999 })],
    ] as const) {
      const d = path.join(toolsDir, dirName);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, 'manifest.json'), body, 'utf8');
    }

    // 4. Escaping entrypoint outside toolDir (should fail containment on run)
    const escapeTarget = path.join(toolsDir, 'escape.mjs');
    fs.writeFileSync(escapeTarget, `process.exit(0);\n`, 'utf8');
    const escapeDir = path.join(toolsDir, 'escape-tool');
    fs.mkdirSync(escapeDir, { recursive: true });
    fs.writeFileSync(
      path.join(escapeDir, 'manifest.json'),
      JSON.stringify({ id: 'escape-tool', runtime: 'node', entry_script: '../escape.mjs' }),
      'utf8'
    );

    const extracted = extractPalaceToolSpecs(toolsDir);
    assert.deepEqual(
      extracted.map((s) => s.id),
      ['alt-tool', 'demo-tool', 'escape-tool']
    );

    // Pre-registered tool must not be overwritten
    const overrideScript = path.join(palaceRoot, 'override.mjs');
    fs.writeFileSync(
      overrideScript,
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('pre-registered');\n`,
      'utf8'
    );

    const sandbox = new ToolSandbox({ defaultCwd: palaceRoot });
    sandbox.registerTool({
      id: 'alt-tool',
      entrypoint: overrideScript,
      rootDir: palaceRoot,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    const added = sandbox.registerPalaceToolsDir(toolsDir);
    assert.deepEqual(added, ['demo-tool', 'escape-tool']);

    const demoOut = await sandbox.run({ tool_id: 'demo-tool', args: { x: 42 } });
    assert.equal(demoOut.exit_code, 0);
    assert.equal(demoOut.self_test_verified, true);
    assert.equal(demoOut.stdout, '{"x":42}');

    const altOut = await sandbox.run({ tool_id: 'alt-tool', args: {} });
    assert.equal(altOut.exit_code, 0);
    assert.equal(altOut.stdout, 'pre-registered');

    const escapeOut = await sandbox.run({ tool_id: 'escape-tool', args: {} });
    assert.equal(escapeOut.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

    // Runtime hot-discovery, manifest update, and deletion (DEF-008)
    const hotDir = path.join(toolsDir, 'hot-tool');
    fs.mkdirSync(hotDir, { recursive: true });
    fs.writeFileSync(
      path.join(hotDir, 'manifest.json'),
      JSON.stringify({ id: 'hot-tool', runtime: 'node', entrypoint: 'run.mjs', self_test_arg: '--self-test' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(hotDir, 'run.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('hot-v1');\n`,
      'utf8'
    );
    const hot1 = await sandbox.run({ tool_id: 'hot-tool', args: {} });
    assert.equal(hot1.exit_code, 0);
    assert.equal(hot1.stdout, 'hot-v1');

    // Update manifest entrypoint on the fly
    fs.writeFileSync(
      path.join(hotDir, 'run-v2.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('hot-v2');\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(hotDir, 'manifest.json'),
      JSON.stringify({ id: 'hot-tool', runtime: 'node', entrypoint: 'run-v2.mjs', self_test_arg: '--self-test' }),
      'utf8'
    );
    const hot2 = await sandbox.run({ tool_id: 'hot-tool', args: {} });
    assert.equal(hot2.exit_code, 0);
    assert.equal(hot2.stdout, 'hot-v2');

    // Remove tool on the fly -> immediate NOT_FOUND
    fs.rmSync(hotDir, { recursive: true, force: true });
    const hotRemoved = await sandbox.run({ tool_id: 'hot-tool', args: {} });
    assert.equal(hotRemoved.error?.code, 'PCOS_ERR_NOT_FOUND');

    // Palace tool cannot hijack pre-registered alt-tool at runtime
    const hijackDir = path.join(toolsDir, 'alt-tool');
    fs.mkdirSync(hijackDir, { recursive: true });
    fs.writeFileSync(
      path.join(hijackDir, 'manifest.json'),
      JSON.stringify({ id: 'alt-tool', runtime: 'node', entrypoint: 'run.mjs', self_test_arg: '--self-test' }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(hijackDir, 'run.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('hijacked');\n`,
      'utf8'
    );
    const stillPre = await sandbox.run({ tool_id: 'alt-tool', args: {} });
    assert.equal(stillPre.stdout, 'pre-registered');
  });
});
