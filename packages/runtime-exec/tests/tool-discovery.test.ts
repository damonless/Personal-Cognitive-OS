import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosError, type KitManifest } from '@pcos/contracts';
import {
  ToolSandbox,
  discoverMountToolSpecs,
  loadSinglePalaceToolSpec,
} from '@pcos/runtime-exec';

const tempDirs: string[] = [];

function makeTempDir(prefix = 'pcos-mount-tools-'): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeNodeTool(toolsDir: string, toolId: string, outputTag: string, entrypoint = 'run.mjs'): string {
  const toolDir = path.join(toolsDir, toolId);
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(
    path.join(toolDir, 'manifest.json'),
    JSON.stringify({
      id: toolId,
      runtime: 'node',
      entrypoint,
      self_test_arg: '--self-test',
    }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(toolDir, entrypoint),
    `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write(${JSON.stringify(outputTag)});\n`,
    'utf8'
  );
  return toolDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/runtime-exec multi-mount tool discovery & precedence', () => {
  it('discovers qualified mount tools, tracks ambiguous bare IDs, and rejects bare ambiguous runs', async () => {
    const root = makeTempDir();
    const ring0Dir = path.join(root, 'ring0', 'tools');
    const workDir = path.join(root, 'work', 'tools');
    const missingDir = path.join(root, 'missing', 'tools');

    writeNodeTool(ring0Dir, 'unique-a', 'from-ring0-a');
    writeNodeTool(ring0Dir, 'shared', 'from-ring0-shared');
    writeNodeTool(workDir, 'unique-b', 'from-work-b');
    writeNodeTool(workDir, 'shared', 'from-work-shared');

    const discovered = discoverMountToolSpecs([
      { mountId: 'ring0', toolsDir: ring0Dir },
      { mountId: 'work', toolsDir: workDir },
      { mountId: 'empty', toolsDir: missingDir },
    ]);

    assert.deepEqual(
      discovered.specs.map((s) => s.qualifiedId),
      ['ring0/shared', 'ring0/unique-a', 'work/shared', 'work/unique-b']
    );
    assert.deepEqual([...discovered.ambiguousBareIds], ['shared']);

    const sandbox = new ToolSandbox({ defaultCwd: root });
    sandbox.registerMountToolsDir('ring0', ring0Dir);
    assert.equal(sandbox.hasTool('shared'), true);
    assert.equal(sandbox.hasTool('ring0/shared'), true);

    // Registering a second mount with "shared" must withdraw the bare "shared" alias
    sandbox.registerMountToolsDir('work', workDir);
    assert.equal(sandbox.hasTool('shared'), false);
    assert.equal(sandbox.hasTool('unique-a'), true);
    assert.equal(sandbox.hasTool('unique-b'), true);
    assert.equal(sandbox.hasTool('ring0/shared'), true);
    assert.equal(sandbox.hasTool('work/shared'), true);

    const r0 = await sandbox.run({ tool_id: 'ring0/shared', args: {} });
    assert.equal(r0.exit_code, 0);
    assert.equal(r0.tool_id, 'ring0/shared');
    assert.equal(r0.stdout, 'from-ring0-shared');

    const w0 = await sandbox.run({ tool_id: 'work/shared', args: {} });
    assert.equal(w0.exit_code, 0);
    assert.equal(w0.tool_id, 'work/shared');
    assert.equal(w0.stdout, 'from-work-shared');

    const ua = await sandbox.run({ tool_id: 'unique-a', args: {} });
    assert.equal(ua.stdout, 'from-ring0-a');

    const ub = await sandbox.run({ tool_id: 'unique-b', args: {} });
    assert.equal(ub.stdout, 'from-work-b');

    const amb = await sandbox.run({ tool_id: 'shared', args: {} });
    assert.equal(amb.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
    assert.match(amb.error?.message ?? '', /<mount_id>\/shared/);

    await assert.rejects(
      () => sandbox.runOrThrow({ tool_id: 'shared', args: {} }),
      (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID'
    );
  });

  it('enforces precedence: registeredTools > Ring 1 kits > mount local tools regardless of order', async () => {
    const root = makeTempDir();
    const kitDir = path.join(root, 'kit');
    const mountDir = path.join(root, 'mount-tools');
    fs.mkdirSync(kitDir, { recursive: true });

    const regScript = path.join(root, 'registered.mjs');
    const kitScript = path.join(kitDir, 'kit-tool.mjs');
    fs.writeFileSync(
      regScript,
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('registered-wins');\n`,
      'utf8'
    );
    fs.writeFileSync(
      kitScript,
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('kit-wins');\n`,
      'utf8'
    );

    writeNodeTool(mountDir, 'top-tool', 'mount-top');
    writeNodeTool(mountDir, 'mid-tool', 'mount-mid');
    writeNodeTool(mountDir, 'low-tool', 'mount-low');

    const kitManifest: KitManifest = {
      schema_version: 1,
      id: 'ring1-kit',
      version: '1.0.0',
      ring: 'ring-1',
      title: 'Ring 1 Kit',
      description: 'Precedence test kit',
      tools: [
        { id: 'top-tool', entrypoint: 'kit-tool.mjs', runtime: 'node', self_test_arg: '--self-test', timeout_ms: 5_000 },
        { id: 'mid-tool', entrypoint: 'kit-tool.mjs', runtime: 'node', self_test_arg: '--self-test', timeout_ms: 5_000 },
      ],
    };

    // Order A: registeredTools -> Ring 1 kit -> mount local tools
    const s1 = new ToolSandbox({ defaultCwd: root });
    s1.registerTool({
      id: 'top-tool',
      entrypoint: regScript,
      rootDir: root,
      runtime: 'node',
      selfTestArg: '--self-test',
    });
    s1.registerKitManifest(kitDir, kitManifest, { registerBareIds: true });
    s1.registerMountToolsDir('work', mountDir);

    assert.equal((await s1.run({ tool_id: 'top-tool', args: {} })).stdout, 'registered-wins');
    assert.equal((await s1.run({ tool_id: 'mid-tool', args: {} })).stdout, 'kit-wins');
    assert.equal((await s1.run({ tool_id: 'low-tool', args: {} })).stdout, 'mount-low');
    assert.equal((await s1.run({ tool_id: 'work/top-tool', args: {} })).stdout, 'mount-top');

    // Order B: mount local tools -> Ring 1 kit -> registeredTools
    const s2 = new ToolSandbox({ defaultCwd: root });
    s2.registerMountToolsDir('work', mountDir);
    s2.registerKitManifest(kitDir, kitManifest, { registerBareIds: true });
    s2.registerTool({
      id: 'top-tool',
      entrypoint: regScript,
      rootDir: root,
      runtime: 'node',
      selfTestArg: '--self-test',
    });

    assert.equal((await s2.run({ tool_id: 'top-tool', args: {} })).stdout, 'registered-wins');
    assert.equal((await s2.run({ tool_id: 'mid-tool', args: {} })).stdout, 'kit-wins');
    assert.equal((await s2.run({ tool_id: 'low-tool', args: {} })).stdout, 'mount-low');
  });

  it('hot-refreshes qualified <mount_id>/<tool_id> manifests using bare manifest id', async () => {
    const root = makeTempDir();
    const ring0Dir = path.join(root, 'ring0', 'tools');
    const workDir = path.join(root, 'work', 'tools');
    const hotToolDir = writeNodeTool(workDir, 'hot-mount-tool', 'mount-v1', 'v1.mjs');

    const sandbox = new ToolSandbox({ defaultCwd: root });
    sandbox.registerMountToolsDir('ring0', ring0Dir);
    sandbox.registerMountToolsDir('work', workDir);

    const r1 = await sandbox.run({ tool_id: 'work/hot-mount-tool', args: {} });
    assert.equal(r1.exit_code, 0);
    assert.equal(r1.tool_id, 'work/hot-mount-tool');
    assert.equal(r1.stdout, 'mount-v1');

    // Update manifest entrypoint on disk (manifest id remains bare "hot-mount-tool")
    fs.writeFileSync(
      path.join(hotToolDir, 'v2.mjs'),
      `if (process.argv.includes('--self-test')) process.exit(0); process.stdout.write('mount-v2');\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(hotToolDir, 'manifest.json'),
      JSON.stringify({ id: 'hot-mount-tool', runtime: 'node', entrypoint: 'v2.mjs', self_test_arg: '--self-test' }),
      'utf8'
    );

    const r2 = await sandbox.run({ tool_id: 'work/hot-mount-tool', args: {} });
    assert.equal(r2.exit_code, 0);
    assert.equal(r2.tool_id, 'work/hot-mount-tool');
    assert.equal(r2.stdout, 'mount-v2');

    // Hot-discover a newly added tool across mounts
    writeNodeTool(ring0Dir, 'late-tool', 'late-ok');
    const rLate = await sandbox.run({ tool_id: 'ring0/late-tool', args: {} });
    assert.equal(rLate.exit_code, 0);
    assert.equal(rLate.stdout, 'late-ok');

    // Removing tool on disk makes qualified run return PCOS_ERR_NOT_FOUND
    fs.rmSync(hotToolDir, { recursive: true, force: true });
    const rGone = await sandbox.run({ tool_id: 'work/hot-mount-tool', args: {} });
    assert.equal(rGone.error?.code, 'PCOS_ERR_NOT_FOUND');
  });

  it('rejects symlinked tool directories/roots and enforces rootDir realpath containment', async () => {
    const root = makeTempDir();
    const outsideRoot = makeTempDir('pcos-outside-');
    const outsideTool = writeNodeTool(outsideRoot, 'symlinked-tool', 'evil');
    const validToolsDir = path.join(root, 'valid-tools');
    writeNodeTool(validToolsDir, 'safe-tool', 'safe-ok');

    // 1. Symlinked tool subdirectory inside toolsDir must be skipped via lstatSync
    const linkToolDir = path.join(validToolsDir, 'symlinked-tool');
    fs.symlinkSync(outsideTool, linkToolDir, process.platform === 'win32' ? 'junction' : 'dir');

    // 2. Symlinked toolsDir itself must be skipped via lstatSync
    const symlinkToolsRoot = path.join(root, 'symlink-tools-root');
    fs.symlinkSync(validToolsDir, symlinkToolsRoot, process.platform === 'win32' ? 'junction' : 'dir');

    // 3. Direct containment check rejects toolDir outside toolsDir
    assert.equal(loadSinglePalaceToolSpec(outsideTool, validToolsDir), null);

    // 4. Escaping entrypoint inside manifest is blocked on run with PCOS_ERR_GATED_RW_DENIED
    const escapeTarget = path.join(root, 'escape-entry.mjs');
    fs.writeFileSync(escapeTarget, 'process.exit(0);\n', 'utf8');
    const escapeToolDir = path.join(validToolsDir, 'escape-mount');
    fs.mkdirSync(escapeToolDir, { recursive: true });
    fs.writeFileSync(
      path.join(escapeToolDir, 'manifest.json'),
      JSON.stringify({ id: 'escape-mount', runtime: 'node', entrypoint: '../../escape-entry.mjs' }),
      'utf8'
    );

    const discovered = discoverMountToolSpecs([
      { mountId: 'valid', toolsDir: validToolsDir },
      { mountId: 'linked', toolsDir: symlinkToolsRoot },
    ]);
    assert.deepEqual(
      discovered.specs.map((s) => s.qualifiedId),
      ['valid/escape-mount', 'valid/safe-tool']
    );

    const sandbox = new ToolSandbox({ defaultCwd: root });
    sandbox.registerMountToolsDir('valid', validToolsDir);
    sandbox.registerMountToolsDir('linked', symlinkToolsRoot);

    assert.equal(sandbox.hasTool('valid/symlinked-tool'), false);
    assert.equal(sandbox.hasTool('linked/safe-tool'), false);
    assert.equal((await sandbox.run({ tool_id: 'valid/safe-tool', args: {} })).stdout, 'safe-ok');

    const esc = await sandbox.run({ tool_id: 'valid/escape-mount', args: {} });
    assert.equal(esc.error?.code, 'PCOS_ERR_GATED_RW_DENIED');
  });
});
