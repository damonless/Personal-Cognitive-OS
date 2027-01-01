import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ALLOWED_PACKAGE_DEPS } from './check-file-limits.mjs';
import { rewriteMarkdownUrls } from './markdown-links.mjs';
import { FORBIDDEN_EXTS, gatherCandidateFiles, isForbiddenRuntimePath } from './pre-push-guard.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const PACKAGE_NAMES = Object.freeze(Object.keys(ALLOWED_PACKAGE_DEPS));
const PACKAGE_SET = new Set(PACKAGE_NAMES);
const BUNDLE_SOURCE_DIRS = ['schemas', 'kits', 'palace-template', 'assets-template'];
const SKIP_COPY_NAMES = new Set(['__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', 'node_modules']);
const PCOS_SPECIFIER_RE = /((?:from|import)\s*\(?['"])@pcos\/([a-z0-9-]+)(['"]\)?)/g;

export function rewriteNpmReadmeLinks(markdown, version, repoSlug = 'damonless/palacekernel') {
  return rewriteMarkdownUrls(markdown, { version, repoSlug });
}

const BUNDLE_BOOL_FLAGS = new Set([
  '--help', '-h', '--json', '--verify', '--dry-run', '--force',
  '--self-test', '--deeplink', '--hints', '--fix', '--full',
  '--rebuild', '--include-ro', '--issue-report', '--auto',
  '--check', '--apply', '--purge', '--delete-files', '--federated', '--starter',
]);

export function isSupportedNodeVersion(ver) {
  const m = /^v?(\d+)\.(\d+)(?:\.\d+)?(?:[-+].*)?$/.exec(String(ver ?? ''));
  return Boolean(m) && (Number(m[1]) > 22 || (Number(m[1]) === 22 && Number(m[2]) >= 5));
}

export function buildNodePreflightSnippet() {
  return [
    `const _pkOk=(${isSupportedNodeVersion.toString()})(process.versions.node);`,
    'if(!_pkOk){process.stderr.write(`PalaceKernel requires Node.js >= 22.5.0 (detected v${process.versions.node}). Upgrade at https://nodejs.org/\\n`);process.exit(1);}',
  ].join('\n');
}

export function resolveBundleSubcommand(argv, boolFlags = BUNDLE_BOOL_FLAGS) {
  let sawVerify = false;
  let first = null;
  for (let i = 0; i < argv.length; i += 1) {
    const tok = argv[i];
    if (tok === '--') break;
    if (tok === '--verify') sawVerify = true;
    if (boolFlags.has(tok)) continue;
    if (tok.startsWith('--')) {
      if (!tok.includes('=') && i + 1 < argv.length && !argv[i + 1].startsWith('-')) i += 1;
      continue;
    }
    if (tok.startsWith('-')) continue;
    const hit = { cmd: tok, idx: i, rest: [...argv.slice(0, i), ...argv.slice(i + 1)] };
    if (!sawVerify || tok === 'init-assets') return hit;
    first ??= hit;
  }
  return first ?? { cmd: '', idx: -1, rest: [...argv] };
}

const SQLITE_WARN_FILTER_SNIPPET = [
  'const origEmitWarning = process.emitWarning.bind(process);',
  'process.emitWarning = (warning, ...args) => {',
  "  const msg = typeof warning === 'string' ? warning : (warning?.message ?? '');",
  "  const first = args[0]; const type = typeof first === 'string' ? first : (first?.type ?? warning?.name ?? '');",
  "  if (type === 'ExperimentalWarning' && /SQLite/i.test(msg)) return;",
  '  return origEmitWarning(warning, ...args);',
  '};',
].join('\n');

function isForbiddenBundleFile(rel) {
  return isForbiddenRuntimePath(rel) || FORBIDDEN_EXTS.has(path.posix.extname(rel.toLowerCase()));
}

function scanDirtyBundleSourceDir(repoRoot, absDir, hits) {
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const absPath = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      scanDirtyBundleSourceDir(repoRoot, absPath, hits);
    } else if (entry.isFile()) {
      const rel = path.relative(repoRoot, absPath).replace(/\\/g, '/');
      if (isForbiddenBundleFile(rel)) hits.push(rel);
    }
  }
}

export function assertCleanBundleSourceTree(repoRoot) {
  const hits = [];
  if (fs.existsSync(path.join(repoRoot, 'scratch'))) hits.push('scratch/');
  if (fs.existsSync(path.join(repoRoot, '.git'))) {
    for (const { rel } of gatherCandidateFiles(repoRoot, true)) {
      if (isForbiddenBundleFile(rel)) hits.push(rel);
    }
  }
  for (const dirName of BUNDLE_SOURCE_DIRS) {
    const absDir = path.join(repoRoot, dirName);
    if (fs.existsSync(absDir)) scanDirtyBundleSourceDir(repoRoot, absDir, hits);
  }
  if (hits.length > 0) {
    const unique = [...new Set(hits)].sort();
    throw new Error(`[pack-npm-bundle] Dirty bundle source tree blocked: ${unique.slice(0, 12).join(', ')}`);
  }
}

function copyTreeFiltered(srcDir, dstDir, filterFn) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (filterFn && !filterFn(srcPath, entry)) continue;
    if (entry.isDirectory()) copyTreeFiltered(srcPath, dstPath, filterFn);
    else if (entry.isFile()) fs.copyFileSync(srcPath, dstPath);
  }
}

function rewriteDistContent(raw, dstFilePath, stageDir) {
  const fromDir = path.dirname(dstFilePath);
  const rewritten = raw.replace(PCOS_SPECIFIER_RE, (_full, prefix, pkgName, suffix) => {
    if (!PACKAGE_SET.has(pkgName)) throw new Error(`Unknown bundled target package "@pcos/${pkgName}" referenced in ${dstFilePath}`);
    let rel = path.relative(fromDir, path.join(stageDir, 'packages', pkgName, 'dist', 'index.js')).replace(/\\/g, '/');
    return `${prefix}${rel.startsWith('.') ? rel : `./${rel}`}${suffix}`;
  });
  if (/['"]@pcos\/[a-z0-9-]+(?:\/[^'"]*)?['"]/.test(rewritten)) throw new Error(`Unrewritten @pcos/* specifier remained in ${dstFilePath}`);
  return rewritten;
}

function stagePackageDistTree(srcDir, dstDir, stageDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (SKIP_COPY_NAMES.has(entry.name)) continue;
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) stagePackageDistTree(srcPath, dstPath, stageDir);
    else if (entry.isFile() && (entry.name.endsWith('.js') || entry.name.endsWith('.d.ts')) && !entry.name.endsWith('.map')) {
      fs.writeFileSync(dstPath, rewriteDistContent(fs.readFileSync(srcPath, 'utf8'), dstPath, stageDir), 'utf8');
    }
  }
}

function buildUnifiedBinScript() {
  return [
    '#!/usr/bin/env node', buildNodePreflightSnippet(), SQLITE_WARN_FILTER_SNIPPET,
    "import path from 'node:path';", "import { fileURLToPath } from 'node:url';",
    `const BUNDLE_BOOL_FLAGS = new Set(${JSON.stringify([...BUNDLE_BOOL_FLAGS])});`,
    resolveBundleSubcommand.toString(),
    'const bundleRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
    'process.env.PCOS_PACKAGE_ROOT ??= bundleRoot;', 'const argv = process.argv.slice(2);',
    'const { cmd, rest } = resolveBundleSubcommand(argv);',
    "if (cmd === 'mcp') {",
    "  if (rest.includes('--help') || rest.includes('-h')) { process.stdout.write(\"Usage: palacekernel mcp [--palace <dir>] [--kits-root <dir>]\\n\"); process.exit(0); }",
    "  const { startMcpStdioCli } = await import('../packages/mcp-server/dist/stdio-runner.js');", '  startMcpStdioCli(rest);',
    "} else if (cmd === 'init-assets') {",
    "  const { runAssetsVaultCli } = await import('../scripts/init-assets-vault.mjs');",
    '  process.exit(await runAssetsVaultCli(rest, path.join(bundleRoot, "assets-template")));',
    '} else {',
    "  const [{ runCli }, { getBoolFlag, parseCliArgs }] = await Promise.all([import('../packages/cli/dist/dispatcher.js'), import('../packages/cli/dist/args.js')]);",
    '  const parsed = parseCliArgs(argv);',
    "  const isHelp = !parsed.subcommand || parsed.subcommand === 'help' || getBoolFlag(parsed.flags, 'help');",
    "  const isJson = getBoolFlag(parsed.flags, 'json');",
    '  const code = await runCli(argv, {',
    '    stdout: (s) => {',
    '      if (!isHelp) { process.stdout.write(s); return; }',
    "      if (isJson) { const env = JSON.parse(s); if (Array.isArray(env?.data?.subcommands)) env.data.subcommands.push('mcp', 'init-assets'); process.stdout.write(`${JSON.stringify(env)}\\n`); return; }",
    "      process.stdout.write(s.replace(/(\\r?\\n\\r?\\nGlobal Flags:)/, ' | mcp | init-assets$1'));",
    '    },',
    '    stderr: (s) => process.stderr.write(s), cwd: process.cwd(), isTTY: Boolean(process.stdout.isTTY),',
    '  });', '  process.exit(code);', '}', '',
  ].join('\n');
}

function writeExecutableScript(absPath, content) {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(absPath, content, 'utf8');
  if (process.platform !== 'win32') fs.chmodSync(absPath, 0o755);
}

function buildBundleManifest(version) {
  const pkgExport = (pkg) => ({ types: `./packages/${pkg}/dist/index.d.ts`, import: `./packages/${pkg}/dist/index.js` });
  return {
    name: 'palacekernel', version,
    description: 'PalaceKernel — One plain-Markdown memory layer across your AI tools that catches stale notes before your agent trusts them. Zero deps, zero API keys, 5-tool MCP.',
    author: 'damonless <243772047+damonless@users.noreply.github.com>',
    license: 'MIT', type: 'module', engines: { node: '>=22.5.0' },
    repository: { type: 'git', url: 'https://github.com/damonless/palacekernel.git' },
    homepage: 'https://damonless.github.io/palacekernel/',
    bugs: { url: 'https://github.com/damonless/palacekernel/issues' },
    keywords: ['palacekernel', 'personal-cognitive-os', 'mcp', 'mcp-server', 'obsidian', 'memory-palace', 'ai-agent', 'claude-code', 'cursor', 'sqlite-fts5', 'local-first', 'knowledge-graph'],
    bin: { palacekernel: './bin/palacekernel.mjs', pcos: './bin/pcos.mjs', 'pcos-mcp': './bin/pcos-mcp.mjs', 'pcos-antigravity-hook': './bin/pcos-antigravity-hook.mjs' },
    main: './packages/mcp-server/dist/index.js', types: './packages/mcp-server/dist/index.d.ts',
    exports: { '.': pkgExport('mcp-server'), './cli': pkgExport('cli'), './mcp-server': pkgExport('mcp-server'), './curator': pkgExport('curator'), './contracts': pkgExport('contracts') },
    files: ['bin', 'packages', 'scripts', 'schemas', 'kits', 'palace-template', 'assets-template', 'README.md', 'LICENSE'],
  };
}

function writeBundleBins(stageDir) {
  const unifiedScript = buildUnifiedBinScript();
  writeExecutableScript(path.join(stageDir, 'bin', 'palacekernel.mjs'), unifiedScript);
  writeExecutableScript(path.join(stageDir, 'bin', 'pcos.mjs'), unifiedScript);
  const binHeader = [
    '#!/usr/bin/env node', buildNodePreflightSnippet(), SQLITE_WARN_FILTER_SNIPPET,
    "import path from 'node:path';", "import { fileURLToPath } from 'node:url';",
    'process.env.PCOS_PACKAGE_ROOT ??= path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");',
  ];
  writeExecutableScript(path.join(stageDir, 'bin', 'pcos-mcp.mjs'), [...binHeader, "const { startMcpStdioCli } = await import('../packages/mcp-server/dist/stdio-runner.js');", 'startMcpStdioCli(process.argv.slice(2));', ''].join('\n'));
  writeExecutableScript(path.join(stageDir, 'bin', 'pcos-antigravity-hook.mjs'), [
    ...binHeader, "const { runHookCli } = await import('../packages/host-sync/dist/hook/runner.js');", 'const argv = process.argv.slice(2);',
    "runHookCli(argv).then((c) => process.exit(c)).catch((e) => { if (argv.includes('--self-test')) { process.stderr.write(`${e?.message ?? e}\\n`); process.exit(1); } process.stdout.write('{}\\n'); process.exit(0); });", '',
  ].join('\n'));
}

export function stagePalaceKernelBundle(repoRoot, stageDir) {
  assertCleanBundleSourceTree(repoRoot);
  const rootPkg = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8'));
  const version = String(rootPkg.version);
  fs.mkdirSync(stageDir, { recursive: true });
  for (const pkg of PACKAGE_NAMES) {
    const distSrc = path.join(repoRoot, 'packages', pkg, 'dist');
    if (!fs.existsSync(path.join(distSrc, 'index.js'))) throw new Error(`Missing compiled dist for @pcos/${pkg}. Run "npm run build" first.`);
    stagePackageDistTree(distSrc, path.join(stageDir, 'packages', pkg, 'dist'), stageDir);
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
  fs.copyFileSync(path.join(repoRoot, 'scripts', 'init-assets-vault.mjs'), path.join(stageDir, 'scripts', 'init-assets-vault.mjs'));
  for (const docName of ['README.md', 'LICENSE']) {
    const src = path.join(repoRoot, docName);
    if (!fs.existsSync(src)) continue;
    if (docName === 'README.md') fs.writeFileSync(path.join(stageDir, docName), rewriteNpmReadmeLinks(fs.readFileSync(src, 'utf8'), version), 'utf8');
    else fs.copyFileSync(src, path.join(stageDir, docName));
  }
  writeBundleBins(stageDir);
  const manifest = buildBundleManifest(version);
  fs.writeFileSync(path.join(stageDir, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  return { name: manifest.name, version, stageDir };
}

function runNpmSync(args, cwd) {
  const res = process.platform === 'win32'
    ? spawnSync('cmd.exe', ['/d', '/s', '/c', 'npm.cmd', ...args], { cwd, encoding: 'utf8' })
    : spawnSync('npm', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`npm ${args.join(' ')} failed (${res.status}): ${res.stderr || res.stdout}`);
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
    return { name, version, tarballPath, sizeBytes: fs.statSync(tarballPath).size };
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
}

function runMcpHandshake(binPath, mcpArgs, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [binPath, ...mcpArgs], { cwd, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = ''; let stderr = ''; let settled = false; let parsedLines = null;
    const finish = (code) => { if (!settled) { settled = true; clearTimeout(timer); resolve({ lines: parsedLines, stderr, exitCode: code }); } };
    const timer = setTimeout(() => { if (!settled) { settled = true; child.kill(); reject(new Error(`MCP handshake timed out. stderr=${stderr}`)); } }, 10000);
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdout.on('data', (chunk) => {
      if (parsedLines) return;
      stdout += chunk.toString('utf8');
      if (!stdout.endsWith('\n')) return;
      const lines = stdout.split(/\r?\n/).filter((l) => l.trim().length > 0);
      if (lines.length >= 4) { parsedLines = lines.map((l) => JSON.parse(l)); child.stdin.end(); }
    });
    child.on('close', (code) => { if (parsedLines) finish(code); else if (!settled) { settled = true; clearTimeout(timer); reject(new Error(`MCP exited early (${code}). stderr=${stderr}`)); } });
    child.on('error', (err) => { if (!settled) { settled = true; clearTimeout(timer); reject(err); } });
    const reqs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke', version: '1.0.0' } } },
      { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
      { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'pcos_search', arguments: { level: 'L0' } } },
      { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'pcos_run', arguments: { tool_id: 'adr-backflow-check', args: { 'self-test': true } } } },
    ];
    for (const r of reqs) child.stdin.write(`${JSON.stringify(r)}\n`);
  });
}

function assertSmokeCliUx(pkBin, mcpBin, hookBin, consumerTmp) {
  for (const args of [[pkBin, '--help'], [pkBin, 'init-assets', '--help'], [pkBin, 'init-assets', '--self-test'], [mcpBin, '--help'], [hookBin, '--self-test']]) {
    const res = spawnSync(process.execPath, args, { cwd: consumerTmp, encoding: 'utf8' });
    if (res.status !== 0 || res.stderr.trim() !== '') throw new Error(`Smoke UX failed (${args.join(' ')}): ${res.stderr || res.stdout}`);
    if (args[1] === '--help' && args[0] === pkBin && !res.stdout.includes('mcp | init-assets')) throw new Error(`Missing mcp | init-assets in --help: ${res.stdout}`);
  }
  const bareJson = spawnSync(process.execPath, [pkBin, '--json'], { cwd: consumerTmp, encoding: 'utf8' });
  const subs = JSON.parse(bareJson.stdout.trim())?.data?.subcommands ?? [];
  if (bareJson.status !== 0 || bareJson.stderr.trim() !== '' || !subs.includes('mcp') || !subs.includes('init-assets')) throw new Error(`Expected bare --json help to include mcp & init-assets: ${bareJson.stdout}`);
  const badMcp = spawnSync(process.execPath, [pkBin, 'mcp', '--palace', path.join(consumerTmp, 'missing-palace')], { cwd: consumerTmp, encoding: 'utf8' });
  const errLines = badMcp.stderr.trim().split(/\r?\n/);
  if (badMcp.status !== 1 || errLines.length !== 1 || !errLines[0].startsWith('[BLOCK] PCOS_ERR_NOT_FOUND:')) throw new Error(`Expected single-line MCP missing-palace block (exit 1), got (${badMcp.status}): ${badMcp.stderr}`);
  const envNoRoot = { ...process.env }; delete envNoRoot.PCOS_PACKAGE_ROOT;
  const esmScript = "const [root, cli, mcp, cur, con] = await Promise.all([import('palacekernel'), import('palacekernel/cli'), import('palacekernel/mcp-server'), import('palacekernel/curator'), import('palacekernel/contracts')]); if (!root.PcosMcpServer || !cli.runCli || !mcp.PCOS_MCP_TOOLS || !cur.CuratorEngine || !con.loadFrozenSchema('coreFrontmatter')) process.exit(1);";
  const esmRes = spawnSync(process.execPath, ['--input-type=module', '-e', esmScript], { cwd: consumerTmp, env: envNoRoot, encoding: 'utf8' });
  if (esmRes.status !== 0) throw new Error(`Programmatic palacekernel ESM exports failed: ${esmRes.stderr || esmRes.stdout}`);
}

export async function runIsolatedBundleSmokeTest(repoRoot = DEFAULT_REPO_ROOT) {
  const packTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-pack-'));
  const consumerTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-consumer-'));
  try {
    const packed = packPalaceKernelTarball({ repoRoot, outDir: packTmp });
    fs.writeFileSync(path.join(consumerTmp, 'package.json'), '{"name":"pk-smoke","private":true}\n', 'utf8');
    runNpmSync(['install', '--no-audit', '--no-fund', '--prefer-offline', packed.tarballPath], consumerTmp);
    fs.rmSync(packTmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    const binDir = path.join(consumerTmp, 'node_modules', 'palacekernel', 'bin');
    const [pkBin, pcosBin, mcpBin, hookBin] = ['palacekernel.mjs', 'pcos.mjs', 'pcos-mcp.mjs', 'pcos-antigravity-hook.mjs'].map((f) => path.join(binDir, f));
    assertSmokeCliUx(pkBin, mcpBin, hookBin, consumerTmp);
    const [palaceDir, assetsDir, repoDir] = [path.join(consumerTmp, 'my 宫殿 palace'), path.join(consumerTmp, 'my 原件 assets'), path.join(consumerTmp, 'sample 工程 repo')];
    fs.mkdirSync(repoDir, { recursive: true }); spawnSync('git', ['init', '-q'], { cwd: repoDir, encoding: 'utf8' });
    for (const args of [
      [pkBin, 'init', '--dir', palaceDir, '--assets-root', assetsDir, '--palace-id', 'smoke-palace', '--json'],
      [pkBin, 'init-assets', '--verify', assetsDir, '--json'],
      [pcosBin, 'doctor', '--palace', palaceDir, '--json'],
      [pkBin, 'bootstrap', repoDir, '--palace', palaceDir, '--kit', 'software-engineering', '--json'],
      [pkBin, 'mcp-config', '--host', 'cursor', '--palace', palaceDir, '--deeplink', '--json'],
    ]) {
      const res = spawnSync(process.execPath, args, { cwd: consumerTmp, encoding: 'utf8' });
      if (res.status !== 0) throw new Error(`Smoke CLI failed (${args.slice(1, 3).join(' ')}): ${res.stderr || res.stdout}`);
      if (res.stderr.trim() !== '') throw new Error(`Unexpected stderr noise: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout.trim());
      if (parsed.ok !== true) throw new Error(`Expected ok=true, got: ${res.stdout}`);
      if (args[1] === 'mcp-config' && !String(parsed.data?.deeplink ?? '').startsWith('cursor://')) throw new Error(`Expected cursor:// deeplink, got: ${res.stdout}`);
    }
    if (!fs.existsSync(path.join(palaceDir, '.gitignore')) || !fs.existsSync(path.join(assetsDir, '.gitignore'))) throw new Error('Expected .gitignore to be preserved and materialized in initialized palace and assets vault');
    const mcpHelp = spawnSync(process.execPath, [pkBin, '--palace', palaceDir, 'mcp', '--help'], { cwd: consumerTmp, encoding: 'utf8' });
    if (mcpHelp.status !== 0 || mcpHelp.stderr.trim() !== '' || !mcpHelp.stdout.includes('Usage: palacekernel mcp')) throw new Error(`Reverse mcp --help failed (${mcpHelp.status}): ${mcpHelp.stderr || mcpHelp.stdout}`);
    let tools = [];
    for (const mcpArgs of [['mcp', '--palace', palaceDir], ['--palace', palaceDir, 'mcp']]) {
      const mcp = await runMcpHandshake(pkBin, mcpArgs, consumerTmp);
      if (mcp.exitCode !== 0) throw new Error(`Expected MCP graceful EOF exit 0 for ${mcpArgs.join(' ')}, got ${mcp.exitCode}`);
      if (mcp.stderr.trim() !== '') throw new Error(`Unexpected MCP stderr noise: ${mcp.stderr}`);
      tools = mcp.lines[1]?.result?.tools ?? [];
      if (tools.length !== 5) throw new Error(`Expected 5 MCP tools, got ${tools.length}`);
      if (mcp.lines[2]?.result?.isError) throw new Error(`MCP pcos_search failed: ${JSON.stringify(mcp.lines[2])}`);
      if (mcp.lines[3]?.result?.isError || mcp.lines[3]?.result?.structuredContent?.self_test_verified !== true) throw new Error(`MCP pcos_run kit tool failed: ${JSON.stringify(mcp.lines[3])}`);
    }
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
  const packed = packPalaceKernelTarball({ repoRoot: DEFAULT_REPO_ROOT, outDir: outIdx !== -1 && args[outIdx + 1] ? path.resolve(args[outIdx + 1]) : undefined });
  process.stdout.write(`[pack-npm-bundle] packed ${packed.name}@${packed.version} -> ${packed.tarballPath} (${(packed.sizeBytes / 1024).toFixed(1)} KB)\n`);
}

const realOrAbs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const [argvMain, selfMain] = [process.argv[1] ? realOrAbs(process.argv[1]) : '', realOrAbs(fileURLToPath(import.meta.url))];
if (argvMain && (process.platform === 'win32' ? argvMain.toLowerCase() === selfMain.toLowerCase() : argvMain === selfMain)) await runCliMain();
