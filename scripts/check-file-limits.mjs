import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ALLOWED_PACKAGE_DEPS = Object.freeze({
  contracts: [],
  'palace-fs': ['contracts'],
  telemetry: ['contracts'],
  'index-engine': ['contracts', 'palace-fs'],
  'anchor-ast': ['contracts'],
  gatekeeper: ['contracts', 'palace-fs', 'telemetry'],
  'runtime-exec': ['contracts', 'telemetry'],
  'host-sync': ['contracts', 'palace-fs', 'telemetry'],
  curator: ['contracts', 'palace-fs', 'telemetry', 'index-engine', 'anchor-ast', 'gatekeeper', 'host-sync'],
  'mcp-server': ['contracts', 'palace-fs', 'telemetry', 'index-engine', 'anchor-ast', 'runtime-exec', 'host-sync', 'curator'],
  cli: ['contracts', 'palace-fs', 'telemetry', 'index-engine', 'gatekeeper', 'host-sync', 'curator'],
});

const TRASH_BASENAMES = new Set(['utils', 'helpers', 'common', 'misc', 'shared']);
const SKIP_WALK_DIRS = new Set([
  '.git', 'node_modules', '.venv', 'venv', '__pycache__',
  '.pytest_cache', '.mypy_cache', '.ruff_cache', '.pcos', 'dist', 'build',
]);
const INTEGRATION_CODE_EXTS = new Set(['.mjs', '.cjs', '.js', '.ts', '.mts', '.cts', '.py', '.sh', '.ps1']);
const JS_TS_EXTS = new Set(['.mjs', '.cjs', '.js', '.ts', '.mts', '.cts']);
const EXEMPT_HEADER_RE = /^(?:\/\/|#)\s*pcos-limit-exempt:\s*(docs\/adr\/\d{4}-[a-z0-9-]+\.md)\s+(?:—|--)\s+(.+)$/;
const IMPORT_SPEC_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;
const INTEGRATION_IMPORT_RE = /(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|(?:import|require)\(\s*['"]([^'"]+)['"]\s*\)/g;

function walkFiles(dir, exts) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_WALK_DIRS.has(entry.name.toLowerCase())) continue;
      results.push(...walkFiles(full, exts));
    } else if (entry.isFile() && exts.has(path.extname(entry.name).toLowerCase())) {
      results.push(full);
    }
  }
  return results;
}

export function countPhysicalLines(content) {
  if (content.length === 0) return 0;
  return content.replace(/\r?\n$/, '').split(/\r?\n/).length;
}

function checkSingleFileLimit(absPath, root, warnings, blocks) {
  const rel = path.relative(root, absPath).replace(/\\/g, '/');
  const stem = path.basename(absPath, path.extname(absPath)).toLowerCase();
  if (TRASH_BASENAMES.has(stem)) {
    blocks.push(`Forbidden trash-can filename: ${rel}`);
  }
  const content = fs.readFileSync(absPath, 'utf8');
  const lines = countPhysicalLines(content);
  if (lines <= 400) return;
  if (lines <= 600) {
    warnings.push(`${rel}: ${lines} physical lines (> 400 soft target)`);
    return;
  }
  const rawLines = content.split(/\r?\n/, 2);
  const headerCandidate = (rawLines[0]?.startsWith('#!') ? rawLines[1] : rawLines[0]) ?? '';
  const match = headerCandidate.trim().match(EXEMPT_HEADER_RE);
  if (!match) {
    blocks.push(`${rel}: ${lines} physical lines (> 600 hard ceiling without ADR exemption)`);
    return;
  }
  const adrRel = match[1];
  if (!fs.existsSync(path.join(root, adrRel))) {
    blocks.push(`${rel}: ADR exemption references missing file "${adrRel}"`);
  }
}

function checkPackageManifestDeps(pkgName, pkgDir, allowedSet, blocks, edges) {
  const pkgJsonPath = path.join(pkgDir, 'package.json');
  if (!fs.existsSync(pkgJsonPath)) return;
  const manifest = JSON.parse(fs.readFileSync(pkgJsonPath, 'utf8'));
  const deps = manifest.dependencies ?? {};
  for (const depName of Object.keys(deps)) {
    if (!depName.startsWith('@pcos/')) {
      blocks.push(`packages/${pkgName}/package.json: forbidden third-party runtime dependency "${depName}"`);
      continue;
    }
    const target = depName.slice('@pcos/'.length);
    edges.add(target);
    if (!allowedSet.has(target)) {
      blocks.push(`packages/${pkgName}/package.json: forbidden DAG dependency "${depName}"`);
    }
  }
}

function inspectImportSpecifier(pkgName, relFile, spec, allowedSet, blocks, edges) {
  if (spec.startsWith('node:')) return;
  if (spec.startsWith('.')) {
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), spec));
    if (!resolved.startsWith(`packages/${pkgName}/`)) {
      blocks.push(`${relFile}: cross-package relative import "${spec}"`);
    }
    return;
  }
  if (spec.startsWith('@pcos/')) {
    const rest = spec.slice('@pcos/'.length);
    if (rest.includes('/')) {
      blocks.push(`${relFile}: deep package import "${spec}" (import package root only)`);
      return;
    }
    edges.add(rest);
    if (!allowedSet.has(rest)) {
      blocks.push(`${relFile}: forbidden DAG import "${spec}"`);
    }
    return;
  }
  blocks.push(`${relFile}: forbidden third-party runtime import "${spec}"`);
}

function detectCycles(graph, blocks) {
  const state = new Map();
  const visit = (node, stack) => {
    const cur = state.get(node);
    if (cur === 2) return;
    if (cur === 1) {
      blocks.push(`Circular package dependency detected: ${[...stack, node].join(' -> ')}`);
      return;
    }
    state.set(node, 1);
    for (const next of graph.get(node) ?? []) {
      visit(next, [...stack, node]);
    }
    state.set(node, 2);
  };
  for (const node of graph.keys()) visit(node, []);
}

function checkIntegrationBoundaryImports(relFile, content, blocks) {
  INTEGRATION_IMPORT_RE.lastIndex = 0;
  for (const m of content.matchAll(INTEGRATION_IMPORT_RE)) {
    const rawSpec = m[1] ?? m[2];
    if (!rawSpec) continue;
    const spec = rawSpec.replace(/\\/g, '/');
    if (spec.startsWith('@pcos/') && spec.slice('@pcos/'.length).includes('/')) {
      blocks.push(`${relFile}: deep package import "${rawSpec}" (import package root only)`);
      continue;
    }
    if (!spec.startsWith('.')) continue;
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), spec));
    if (resolved === 'packages' || resolved.startsWith('packages/')) {
      blocks.push(`${relFile}: forbidden relative import into microkernel "${rawSpec}"`);
    }
  }
}

function checkShowcaseSiteImports(relFile, content, blocks) {
  INTEGRATION_IMPORT_RE.lastIndex = 0;
  for (const m of content.matchAll(INTEGRATION_IMPORT_RE)) {
    const rawSpec = m[1] ?? m[2];
    if (!rawSpec) continue;
    const spec = rawSpec.replace(/\\/g, '/');
    if (!(spec.startsWith('./') || spec.startsWith('../'))) {
      blocks.push(`${relFile}: forbidden non-relative showcase site import "${rawSpec}"`);
      continue;
    }
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relFile), spec));
    if (!resolved.startsWith('docs/site/')) {
      blocks.push(`${relFile}: forbidden showcase site import escaping docs/site/ "${rawSpec}"`);
    }
  }
}

function checkEcosystemDirs(root, warnings, blocks) {
  for (const topDir of ['integrations', 'assets-template']) {
    for (const file of walkFiles(path.join(root, topDir), INTEGRATION_CODE_EXTS)) {
      checkSingleFileLimit(file, root, warnings, blocks);
      if (JS_TS_EXTS.has(path.extname(file).toLowerCase())) {
        const relFile = path.relative(root, file).replace(/\\/g, '/');
        checkIntegrationBoundaryImports(relFile, fs.readFileSync(file, 'utf8'), blocks);
      }
    }
  }
  for (const file of walkFiles(path.join(root, 'docs', 'site'), JS_TS_EXTS)) {
    checkSingleFileLimit(file, root, warnings, blocks);
    const relFile = path.relative(root, file).replace(/\\/g, '/');
    checkShowcaseSiteImports(relFile, fs.readFileSync(file, 'utf8'), blocks);
  }
}

export function runLimitsAndDagCheck(root) {
  const warnings = [];
  const blocks = [];
  const scriptsDir = path.join(root, 'scripts');
  for (const file of walkFiles(scriptsDir, new Set(['.mjs', '.ts']))) {
    checkSingleFileLimit(file, root, warnings, blocks);
  }
  const kitsDir = path.join(root, 'kits');
  for (const file of walkFiles(kitsDir, new Set(['.mjs', '.ts', '.py']))) {
    checkSingleFileLimit(file, root, warnings, blocks);
  }
  checkEcosystemDirs(root, warnings, blocks);

  const packagesDir = path.join(root, 'packages');
  const graph = new Map();
  if (fs.existsSync(packagesDir)) {
    for (const entry of fs.readdirSync(packagesDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const pkgName = entry.name;
      const allowed = ALLOWED_PACKAGE_DEPS[pkgName];
      if (!allowed) {
        blocks.push(`Unknown package directory "packages/${pkgName}" not in 11-package DAG`);
        continue;
      }
      const allowedSet = new Set(allowed);
      const edges = new Set();
      graph.set(pkgName, edges);
      const pkgDir = path.join(packagesDir, pkgName);
      checkPackageManifestDeps(pkgName, pkgDir, allowedSet, blocks, edges);

      for (const file of walkFiles(path.join(pkgDir, 'src'), new Set(['.ts']))) {
        checkSingleFileLimit(file, root, warnings, blocks);
        const relFile = path.relative(root, file).replace(/\\/g, '/');
        const content = fs.readFileSync(file, 'utf8');
        IMPORT_SPEC_RE.lastIndex = 0;
        for (const m of content.matchAll(IMPORT_SPEC_RE)) {
          const spec = m[1] ?? m[2];
          if (spec) inspectImportSpecifier(pkgName, relFile, spec, allowedSet, blocks, edges);
        }
      }
    }
  }
  detectCycles(graph, blocks);
  return { ok: blocks.length === 0, warnings, blocks };
}

function runIntegrationSelfTestVectors(tmp) {
  const wbDir = path.join(tmp, 'integrations', 'cataloging-workbench');
  const obsDir = path.join(tmp, 'integrations', 'obsidian');
  const venvDir = path.join(wbDir, '.venv', 'lib');
  const assetsDir = path.join(tmp, 'assets-template');
  fs.mkdirSync(venvDir, { recursive: true });
  fs.mkdirSync(obsDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });

  fs.writeFileSync(path.join(wbDir, 'big.py'), `${'x = 1\n'.repeat(601)}`, 'utf8');
  if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('integrations/cataloging-workbench/big.py'))) {
    throw new Error('Expected >600L integration python file to block');
  }
  fs.writeFileSync(
    path.join(wbDir, 'big.py'),
    `#!/usr/bin/env python3\n# pcos-limit-exempt: docs/adr/0001-lexicon.md -- static table\n${'x = 1\n'.repeat(601)}`,
    'utf8'
  );
  if (runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('big.py'))) {
    throw new Error('Expected shebang + # ADR-exempt integration python file to pass');
  }
  fs.writeFileSync(path.join(venvDir, 'ignored.py'), `${'x = 1\n'.repeat(700)}`, 'utf8');
  if (runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('ignored.py'))) {
    throw new Error('Expected .venv directory inside integrations to be skipped');
  }
  fs.writeFileSync(
    path.join(obsDir, 'leak.mjs'),
    "import { x } from '../../packages/palace-fs/src/yaml.js';\nexport const y = x;\n",
    'utf8'
  );
  if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('forbidden relative import into microkernel'))) {
    throw new Error('Expected relative import from integrations into packages to block');
  }
  fs.writeFileSync(path.join(obsDir, 'LEAK.CJS'), "const x = require('..\\\\..\\\\packages\\\\palace-fs\\\\src\\\\yaml.js');\n", 'utf8');
  if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('LEAK.CJS') && b.includes('forbidden relative import into microkernel'))) {
    throw new Error('Expected uppercase .CJS require with backslashes into packages to block');
  }
  fs.writeFileSync(path.join(assetsDir, 'helpers.mjs'), 'export const h = 1;\n', 'utf8');
  if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('assets-template/helpers.mjs'))) {
    throw new Error('Expected trash-can script in assets-template to block');
  }
}

function runShowcaseSiteSelfTestVectors(tmp) {
  const siteDir = path.join(tmp, 'docs', 'site');
  fs.mkdirSync(siteDir, { recursive: true });
  fs.writeFileSync(path.join(siteDir, 'diagram.js'), 'export const ok = true;\n', 'utf8');
  fs.writeFileSync(path.join(siteDir, 'app.js'), `${'export const n = 1;\n'.repeat(601)}`, 'utf8');
  if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('docs/site/app.js') && b.includes('hard ceiling'))) {
    throw new Error('Expected >600L docs/site/app.js to block');
  }
  const cases = [
    ["import { x } from '@pcos/contracts';\n", 'non-relative showcase site import'],
    ["import 'https://cdn.example.com/lib.js';\n", 'non-relative showcase site import'],
    ["import { y } from '../../packages/contracts/dist/index.js';\n", 'escaping docs/site/'],
  ];
  for (const [code, needle] of cases) {
    fs.writeFileSync(path.join(siteDir, 'app.js'), code, 'utf8');
    if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('docs/site/app.js') && b.includes(needle))) {
      throw new Error(`Expected docs/site/app.js import "${code.trim()}" to block with "${needle}"`);
    }
  }
  fs.writeFileSync(path.join(siteDir, 'app.js'), "import { ok } from './diagram.js';\nexport { ok };\n", 'utf8');
  if (runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('docs/site/'))) {
    throw new Error('Expected valid ./diagram.js import inside docs/site/ to pass');
  }
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-limits-test-'));
  try {
    const makePkg = (name, files) => {
      const src = path.join(tmp, 'packages', name, 'src');
      fs.mkdirSync(src, { recursive: true });
      for (const [f, body] of Object.entries(files)) fs.writeFileSync(path.join(src, f), body, 'utf8');
    };
    makePkg('contracts', { 'index.ts': 'export const ok = 1;\n' });
    if (!runLimitsAndDagCheck(tmp).ok) throw new Error('Expected clean contracts pkg to pass');

    makePkg('contracts', { 'big.ts': `${'export const a = 1;\n'.repeat(601)}` });
    if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('hard ceiling'))) {
      throw new Error('Expected >600L file to block');
    }

    fs.mkdirSync(path.join(tmp, 'docs', 'adr'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'docs', 'adr', '0001-lexicon.md'), '# ADR\n', 'utf8');
    makePkg('contracts', {
      'big.ts': `// pcos-limit-exempt: docs/adr/0001-lexicon.md -- static table\n${'export const a = 1;\n'.repeat(601)}`,
    });
    if (!runLimitsAndDagCheck(tmp).ok) throw new Error('Expected ADR-exempt >600L file to pass');

    makePkg('contracts', { 'big.ts': 'export const x = 1;\n', 'utils.ts': 'export const u = 1;\n' });
    if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('trash-can'))) {
      throw new Error('Expected utils.ts to block');
    }
    fs.rmSync(path.join(tmp, 'packages', 'contracts', 'src', 'utils.ts'));

    makePkg('palace-fs', {
      'bad.ts': "import { x } from '@pcos/curator';\nimport { y } from '@pcos/contracts/src/errors.js';\nimport z from 'lodash';\n",
    });
    const res = runLimitsAndDagCheck(tmp);
    for (const needle of ['forbidden DAG import', 'deep package import', 'third-party runtime import']) {
      if (!res.blocks.some((b) => b.includes(needle))) throw new Error(`Expected block containing "${needle}"`);
    }

    const kitToolsDir = path.join(tmp, 'kits', 'demo', 'tools');
    fs.mkdirSync(kitToolsDir, { recursive: true });
    fs.writeFileSync(path.join(kitToolsDir, 'big.mjs'), `${'export const k = 1;\n'.repeat(601)}`, 'utf8');
    if (!runLimitsAndDagCheck(tmp).blocks.some((b) => b.includes('kits/demo/tools/big.mjs'))) {
      throw new Error('Expected >600L kit tool file to block');
    }
    runIntegrationSelfTestVectors(tmp);
    runShowcaseSiteSelfTestVectors(tmp);

    process.stdout.write('check-file-limits --self-test passed (19/19 vectors).\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  const rootIdx = args.indexOf('--root');
  const root = rootIdx !== -1 && args[rootIdx + 1] ? path.resolve(args[rootIdx + 1]) : process.cwd();
  const result = runLimitsAndDagCheck(root);
  if (args.includes('--json')) {
    process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
    process.exit(result.ok ? 0 : 1);
  }
  for (const w of result.warnings) process.stdout.write(`[WARN] ${w}\n`);
  for (const b of result.blocks) process.stderr.write(`[BLOCK] ${b}\n`);
  if (!result.ok) process.exit(1);
  process.stdout.write(`[check-file-limits] OK (${result.warnings.length} warnings, 0 blocks)\n`);
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) runCli();
