import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_PACKAGE_DEPS } from './check-file-limits.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const PACKAGE_NAMES = Object.freeze(Object.keys(ALLOWED_PACKAGE_DEPS));
const SKIP_COPY_NAMES = new Set(['__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'node_modules']);
const PCOS_SPECIFIER_RE = /((?:from|import)\s*\(?['"])@pcos\/([a-z0-9-]+)(['"]\)?)/g;

const SQLITE_WARN_FILTER_SNIPPET = [
  'const origEmitWarning = process.emitWarning.bind(process);',
  'process.emitWarning = (warning, ...args) => {',
  "  const msg = typeof warning === 'string' ? warning : (warning?.message ?? '');",
  '  const first = args[0];',
  "  const type = typeof first === 'string' ? first : (first?.type ?? warning?.name ?? '');",
  "  if (type === 'ExperimentalWarning' && /SQLite/i.test(msg)) return;",
  '  return origEmitWarning(warning, ...args);',
  '};',
].join('\n');

function copyTreeFiltered(srcDir, dstDir, filterFn) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (filterFn && !filterFn(srcPath, entry)) continue;
    if (entry.isDirectory()) {
      copyTreeFiltered(srcPath, dstPath, filterFn);
    } else if (entry.isFile()) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function rewriteInternalImports(filePath, stageDir) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const fromDir = path.dirname(filePath);
  const rewritten = raw.replace(PCOS_SPECIFIER_RE, (_full, prefix, pkgName, suffix) => {
    const targetAbs = path.join(stageDir, 'packages', pkgName, 'dist', 'index.js');
    if (!fs.existsSync(targetAbs)) {
      throw new Error(`Missing bundled target package "@pcos/${pkgName}" at ${targetAbs}`);
    }
    let rel = path.relative(fromDir, targetAbs).replace(/\\/g, '/');
    if (!rel.startsWith('.')) rel = `./${rel}`;
    return `${prefix}${rel}${suffix}`;
  });
  if (/['"]@pcos\/[a-z0-9-]+['"]/.test(rewritten)) {
    throw new Error(`Unrewritten @pcos/* specifier remained in ${filePath}`);
  }
  fs.writeFileSync(filePath, rewritten, 'utf8');
}

function walkJsAndDts(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkJsAndDts(full));
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts'))) out.push(full);
  }
  return out;
}

function buildUnifiedBinScript() {
  return [
    '#!/usr/bin/env node',
    SQLITE_WARN_FILTER_SNIPPET,
    "import path from 'node:path';",
    "import { fileURLToPath } from 'node:url';",
    '',
    'const bundleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
    'process.env.PCOS_PACKAGE_ROOT ??= bundleRoot;',
    'const argv = process.argv.slice(2);',
    '',
    "if (argv[0] === 'mcp') {",
    '  const rest = argv.slice(1);',
    "  if (rest.includes('--help') || rest.includes('-h')) {",
    '    process.stdout.write("Usage: palacekernel mcp [--palace <dir>] [--kits-root <dir>]\\n");',
    '    process.exit(0);',
    '  }',
    "  const { startMcpStdioCli } = await import('../packages/mcp-server/dist/stdio-runner.js');",
    '  startMcpStdioCli(rest);',
    "} else if (argv[0] === 'init-assets') {",
    "  const { initAssetsVault, verifyAssetsVault } = await import('../scripts/init-assets-vault.mjs');",
    '  const rest = argv.slice(1);',
    '  const idx = rest.indexOf("--target");',
    '  const target = idx !== -1 && rest[idx + 1] ? rest[idx + 1] : rest[0];',
    '  if (!target || target.startsWith("--")) {',
    '    process.stderr.write("Usage: palacekernel init-assets --target <dir> [--vault-id <id>] [--verify] [--json]\\n");',
    '    process.exit(1);',
    '  }',
    '  const vIdx = rest.indexOf("--vault-id");',
    '  const vaultId = vIdx !== -1 && rest[vIdx + 1] ? rest[vIdx + 1] : "personal-assets";',
    '  const res = rest.includes("--verify")',
    '    ? await verifyAssetsVault(target)',
    '    : initAssetsVault({ targetDir: target, templateDir: path.join(bundleRoot, "assets-template"), vaultId, dryRun: rest.includes("--dry-run") });',
    '  process.stdout.write(`${JSON.stringify(res)}\\n`);',
    '  process.exit(res.ok ? 0 : 1);',
    '} else {',
    "  const { runCli } = await import('../packages/cli/dist/dispatcher.js');",
    '  const code = await runCli(argv);',
    '  process.exit(code);',
    '}',
    '',
  ].join('\n');
}

function writeExecutableScript(absPath, content) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
  if (process.platform !== 'win32') fs.chmodSync(absPath, 0o755);
}

function buildBundleManifest(version) {
  return {
    name: 'palacekernel',
    version,
    description:
      'PalaceKernel — Local-first Personal Cognitive OS combining an Obsidian plain-text memory palace, AST-anchored code memory, and a zero-dependency 5-tool Meta-MCP microkernel.',
    author: 'damonless <243772047+damonless@users.noreply.github.com>',
    license: 'MIT',
    type: 'module',
    engines: { node: '>=22.5.0' },
    repository: { type: 'git', url: 'https://github.com/damonless/Personal-Cognitive-OS.git' },
    homepage: 'https://github.com/damonless/Personal-Cognitive-OS#readme',
    bugs: { url: 'https://github.com/damonless/Personal-Cognitive-OS/issues' },
    keywords: [
      'palacekernel', 'personal-cognitive-os', 'mcp', 'mcp-server', 'obsidian',
      'memory-palace', 'ai-agent', 'claude-code', 'cursor', 'sqlite-fts5', 'local-first', 'knowledge-graph',
    ],
    bin: {
      palacekernel: './bin/palacekernel.mjs',
      pcos: './bin/pcos.mjs',
      'pcos-mcp': './bin/pcos-mcp.mjs',
      'pcos-antigravity-hook': './bin/pcos-antigravity-hook.mjs',
    },
    main: './packages/mcp-server/dist/index.js',
    types: './packages/mcp-server/dist/index.d.ts',
    exports: {
      '.': { types: './packages/mcp-server/dist/index.d.ts', import: './packages/mcp-server/dist/index.js' },
      './cli': { types: './packages/cli/dist/index.d.ts', import: './packages/cli/dist/index.js' },
      './mcp-server': { types: './packages/mcp-server/dist/index.d.ts', import: './packages/mcp-server/dist/index.js' },
      './curator': { types: './packages/curator/dist/index.d.ts', import: './packages/curator/dist/index.js' },
      './contracts': { types: './packages/contracts/dist/index.d.ts', import: './packages/contracts/dist/index.js' },
    },
    files: [
      'bin', 'packages', 'scripts', 'schemas', 'kits',
      'palace-template', 'assets-template', 'README.md', 'README.zh-CN.md', 'LICENSE',
    ],
  };
}

export function stagePalaceKernelBundle(repoRoot, stageDir) {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const version = String(rootPkg.version);
  fs.mkdirSync(stageDir, { recursive: true });

  for (const pkg of PACKAGE_NAMES) {
    const distSrc = path.join(repoRoot, 'packages', pkg, 'dist');
    if (!fs.existsSync(path.join(distSrc, 'index.js'))) {
      throw new Error(`Missing compiled dist for @pcos/${pkg}. Run "npm run build" first.`);
    }
    const distDst = path.join(stageDir, 'packages', pkg, 'dist');
    copyTreeFiltered(distSrc, distDst, (_p, e) => e.isDirectory() || (
      (e.name.endsWith('.js') || e.name.endsWith('.d.ts')) && !e.name.endsWith('.map')
    ));
  }
  for (const file of walkJsAndDts(path.join(stageDir, 'packages'))) {
    rewriteInternalImports(file, stageDir);
  }

  copyTreeFiltered(path.join(repoRoot, 'schemas'), path.join(stageDir, 'schemas'));
  copyTreeFiltered(path.join(repoRoot, 'kits'), path.join(stageDir, 'kits'), (_p, e) => !e.name.endsWith('.pyc'));
  copyTreeFiltered(path.join(repoRoot, 'palace-template'), path.join(stageDir, 'palace-template'));
  copyTreeFiltered(path.join(repoRoot, 'assets-template'), path.join(stageDir, 'assets-template'));
  for (const tplName of ['palace-template', 'assets-template']) {
    const gi = path.join(stageDir, tplName, '.gitignore');
    if (fs.existsSync(gi)) fs.renameSync(gi, path.join(stageDir, tplName, '_gitignore'));
  }

  fs.mkdirSync(path.join(stageDir, 'scripts'), { recursive: true });
  fs.copyFileSync(
    path.join(repoRoot, 'scripts', 'init-assets-vault.mjs'),
    path.join(stageDir, 'scripts', 'init-assets-vault.mjs')
  );
  for (const docName of ['README.md', 'README.zh-CN.md', 'LICENSE']) {
    const src = path.join(repoRoot, docName);
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(stageDir, docName));
  }

  const unifiedScript = buildUnifiedBinScript();
  writeExecutableScript(path.join(stageDir, 'bin', 'palacekernel.mjs'), unifiedScript);
  writeExecutableScript(path.join(stageDir, 'bin', 'pcos.mjs'), unifiedScript);
  writeExecutableScript(
    path.join(stageDir, 'bin', 'pcos-mcp.mjs'),
    [
      '#!/usr/bin/env node',
      SQLITE_WARN_FILTER_SNIPPET,
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      'process.env.PCOS_PACKAGE_ROOT ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
      "const { startMcpStdioCli } = await import('../packages/mcp-server/dist/stdio-runner.js');",
      'startMcpStdioCli(process.argv.slice(2));',
      '',
    ].join('\n')
  );
  writeExecutableScript(
    path.join(stageDir, 'bin', 'pcos-antigravity-hook.mjs'),
    [
      '#!/usr/bin/env node',
      SQLITE_WARN_FILTER_SNIPPET,
      "import path from 'node:path';",
      "import { fileURLToPath } from 'node:url';",
      'process.env.PCOS_PACKAGE_ROOT ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
      "const { runHookCli } = await import('../packages/host-sync/dist/hook/entry.js');",
      'const code = await runHookCli(process.argv.slice(2));',
      'process.exit(code);',
      '',
    ].join('\n')
  );

  const manifest = buildBundleManifest(version);
  fs.writeFileSync(path.join(stageDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { name: manifest.name, version, stageDir };
}

function runNpmSync(args, cwd) {
  const isWin = process.platform === 'win32';
  const res = isWin
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], { cwd, encoding: 'utf8' })
    : spawnSync('npm', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) {
    throw new Error(`npm ${args.join(' ')} failed (${res.status}): ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

export function packPalaceKernelTarball({ repoRoot = DEFAULT_REPO_ROOT, outDir } = {}) {
  const destDir = path.resolve(outDir ?? path.join(repoRoot, '.pcos', 'dist-npm'));
  fs.mkdirSync(destDir, { recursive: true });
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-stage-'));
  try {
    const { name, version } = stagePalaceKernelBundle(repoRoot, tmpStage);
    const out = runNpmSync(['pack', '--quiet', '--pack-destination', destDir], tmpStage);
    const filename = out.split(/\r?\n/).pop()?.trim() || `${name}-${version}.tgz`;
    const tarballPath = path.join(destDir, filename);
    const sizeBytes = fs.statSync(tarballPath).size;
    return { name, version, tarballPath, sizeBytes };
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true });
  }
}

function runMcpHandshake(binPath, palaceDir, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath, 'mcp', '--palace', palaceDir], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    let parsedLines = null;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ lines: parsedLines, stderr });
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill();
      reject(new Error(`MCP handshake timed out. stderr=${stderr}`));
    }, 10000);
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdout.on('data', (chunk) => {
      if (parsedLines) return;
      stdout += chunk.toString('utf8');
      const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length >= 3) {
        parsedLines = lines.map((l) => JSON.parse(l));
        child.once('close', finish);
        child.stdin.end();
        child.kill();
      }
    });
    child.on('close', () => { if (parsedLines) finish(); });
    child.on('error', (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
    const reqs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1.0.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pcos_search', arguments: { level: 'L0' } } },
    ];
    for (const r of reqs) child.stdin.write(`${JSON.stringify(r)}\n`);
  });
}

export async function runIsolatedBundleSmokeTest(repoRoot = DEFAULT_REPO_ROOT) {
  const packTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-pack-'));
  const consumerTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-consumer-'));
  try {
    const packed = packPalaceKernelTarball({ repoRoot, outDir: packTmp });
    fs.writeFileSync(path.join(consumerTmp, 'package.json'), '{"name":"pk-smoke","private":true}\n', 'utf8');
    runNpmSync(['install', '--no-audit', '--no-fund', '--prefer-offline', packed.tarballPath], consumerTmp);
    fs.rmSync(packTmp, { recursive: true, force: true });

    const pkBin = path.join(consumerTmp, 'node_modules', 'palacekernel', 'bin', 'palacekernel.mjs');
    const pcosBin = path.join(consumerTmp, 'node_modules', 'palacekernel', 'bin', 'pcos.mjs');
    const palaceDir = path.join(consumerTmp, 'my-palace');
    const assetsDir = path.join(consumerTmp, 'my-assets');
    const repoDir = path.join(consumerTmp, 'sample-repo');
    fs.mkdirSync(repoDir, { recursive: true });

    for (const args of [
      [pkBin, 'init', '--dir', palaceDir, '--assets-root', assetsDir, '--palace-id', 'smoke-palace', '--json'],
      [pkBin, 'init-assets', '--target', assetsDir, '--verify', '--json'],
      [pcosBin, 'doctor', '--palace', palaceDir, '--json'],
      [pkBin, 'bootstrap', repoDir, '--palace', palaceDir, '--kit', 'software-engineering', '--no-hooks', '--json'],
    ]) {
      const res = spawnSync(process.execPath, args, { cwd: consumerTmp, encoding: 'utf8' });
      if (res.status !== 0) throw new Error(`Smoke CLI failed (${args.slice(1, 3).join(' ')}): ${res.stderr || res.stdout}`);
      if (res.stderr.trim() !== '') throw new Error(`Unexpected stderr noise: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout.trim());
      if (parsed.ok !== true) throw new Error(`Expected ok=true, got: ${res.stdout}`);
    }
    if (!fs.existsSync(path.join(palaceDir, '.gitignore')) || !fs.existsSync(path.join(assetsDir, '.gitignore'))) {
      throw new Error('Expected .gitignore to be preserved and materialized in initialized palace and assets vault');
    }

    const mcp = await runMcpHandshake(pkBin, palaceDir, consumerTmp);
    if (mcp.stderr.trim() !== '') throw new Error(`Unexpected MCP stderr noise: ${mcp.stderr}`);
    const tools = mcp.lines[1]?.result?.tools ?? [];
    if (tools.length !== 5) throw new Error(`Expected 5 MCP tools, got ${tools.length}`);
    if (mcp.lines[2]?.result?.isError) throw new Error(`MCP pcos_search failed: ${JSON.stringify(mcp.lines[2])}`);
    return { ok: true, version: packed.version, sizeBytes: packed.sizeBytes, toolsCount: tools.length };
  } finally {
    fs.rmSync(packTmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    fs.rmSync(consumerTmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

async function runCliMain() {
  const args = process.argv.slice(2);
  if (args.includes('--smoke-test') || args.includes('--self-test')) {
    const res = await runIsolatedBundleSmokeTest(DEFAULT_REPO_ROOT);
    process.stdout.write(`[pack-npm-bundle] isolated smoke test PASSED (v${res.version}, ${(res.sizeBytes / 1024).toFixed(1)} KB, ${res.toolsCount} MCP tools).\n`);
    return;
  }
  const stageIdx = args.indexOf('--stage-only');
  if (stageIdx !== -1 && args[stageIdx + 1]) {
    const staged = stagePalaceKernelBundle(DEFAULT_REPO_ROOT, path.resolve(args[stageIdx + 1]));
    process.stdout.write(`[pack-npm-bundle] staged ${staged.name}@${staged.version} at ${staged.stageDir}\n`);
    return;
  }
  const outIdx = args.indexOf('--out-dir');
  const outDir = outIdx !== -1 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : undefined;
  const packed = packPalaceKernelTarball({ repoRoot: DEFAULT_REPO_ROOT, outDir });
  process.stdout.write(`[pack-npm-bundle] packed ${packed.name}@${packed.version} -> ${packed.tarballPath} (${(packed.sizeBytes / 1024).toFixed(1)} KB)\n`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) await runCliMain();
