import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  buildNodePreflightSnippet,
  isSupportedNodeVersion,
  resolveBundleSubcommand,
  rewriteNpmReadmeLinks,
  runIsolatedBundleSmokeTest,
  stagePalaceKernelBundle,
} from '../../scripts/pack-npm-bundle.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

test('palacekernel standalone npm bundle packs cleanly and passes isolated os.tmpdir() CLI + MCP stdio smoke test', async () => {
  const result = await runIsolatedBundleSmokeTest();
  assert.equal(result.ok, true);
  assert.equal(result.toolsCount, 5);
  assert.equal(result.sizeBytes > 10_000 && result.sizeBytes < 2_000_000, true, `Unexpected bundle size: ${result.sizeBytes}`);
});

test('stagePalaceKernelBundle ships English README only, rewrites relative links, and updates repo metadata', () => {
  const stageDir = fs.mkdtempSync(path.join(os.tmpdir(), 'palacekernel-stage-check-'));
  try {
    const staged = stagePalaceKernelBundle(REPO_ROOT, stageDir);
    assert.equal(fs.existsSync(path.join(stageDir, 'README.md')), true);
    assert.equal(fs.existsSync(path.join(stageDir, 'README.zh-CN.md')), false);
    assert.equal(fs.existsSync(path.join(stageDir, 'LICENSE')), true);
    assert.equal(fs.existsSync(path.join(stageDir, 'examples')), false, 'examples/ must not be staged into npm bundle');

    const pkg = JSON.parse(fs.readFileSync(path.join(stageDir, 'package.json'), 'utf8'));
    assert.equal(pkg.files.includes('README.md'), true);
    assert.equal(pkg.files.includes('README.zh-CN.md'), false);
    assert.equal(pkg.files.includes('examples'), false);
    assert.equal(pkg.homepage, 'https://damonless.github.io/palacekernel/');
    assert.equal(pkg.repository.url, 'https://github.com/damonless/palacekernel.git');
    assert.equal(pkg.bugs.url, 'https://github.com/damonless/palacekernel/issues');
    assert.equal(pkg.description, 'PalaceKernel — One plain-Markdown memory layer across your AI tools that catches stale notes before your agent trusts them. Zero deps, zero API keys, 5-tool MCP.');

    const readme = fs.readFileSync(path.join(stageDir, 'README.md'), 'utf8');
    const htmlUrls = [...readme.matchAll(/\b(?:src|srcset|href)=(["'])([^"']+)\1/gi)].map((m) => m[2]);
    for (const url of htmlUrls) {
      if (url.startsWith('#')) continue;
      assert.match(url, /^https:\/\//, `Expected absolute HTTPS URL in staged README, got: ${url}`);
    }
    assert.equal(readme.includes('](docs/'), false, 'Staged README must not contain relative ](docs/ links');
    assert.equal(readme.includes('](examples/'), false, 'Staged README must not contain relative ](examples/ links');
    assert.equal(readme.includes('](README.zh-CN.md'), false, 'Staged README must not contain relative ](README.zh-CN.md links');
    assert.equal(readme.includes('](LICENSE'), false, 'Staged README must not contain relative ](LICENSE links');
    assert.equal(readme.includes('damonless/Personal-Cognitive-OS'), false, 'Staged README must not reference legacy repo slug');
    assert.equal(readme.includes(`https://raw.githubusercontent.com/damonless/palacekernel/v${staged.version}/docs/assets/`), true);
    assert.equal(readme.includes(`https://github.com/damonless/palacekernel/blob/v${staged.version}/examples/sample-palace/README.md`), true);
    assert.equal(readme.includes(`https://github.com/damonless/palacekernel/blob/v${staged.version}/LICENSE`), true);
    const preflight = buildNodePreflightSnippet();
    for (const binFile of ['palacekernel.mjs', 'pcos.mjs', 'pcos-mcp.mjs', 'pcos-antigravity-hook.mjs']) {
      const content = fs.readFileSync(path.join(stageDir, 'bin', binFile), 'utf8');
      assert.equal(content.startsWith(`#!/usr/bin/env node\n${preflight}\n`), true, `Missing top preflight in ${binFile}`);
      assert.equal(content.includes('node:sqlite'), false, `Bin ${binFile} must not import node:sqlite directly`);
      assert.equal(content.indexOf(preflight) < content.indexOf('import('), true, `Preflight must precede dynamic imports in ${binFile}`);
      if (binFile === 'palacekernel.mjs' || binFile === 'pcos.mjs') {
        assert.equal(content.includes('isTTY: Boolean(process.stdout.isTTY)'), true, `Missing isTTY passthrough in ${binFile}`);
      }
    }
  } finally {
    fs.rmSync(stageDir, { recursive: true, force: true });
  }
});

test('rewriteNpmReadmeLinks preserves fenced/inline code and handles anchors, spaces, fences, and nested image links', () => {
  const input = [
    '<source srcset="docs/a.png#gh-dark-mode-only 1x, docs/b.png 2x" />',
    '[![badge](docs/badge.svg#gh-light-mode-only)](docs/guide.md#intro)',
    '[s](<docs/my file.md>)',
    '[q](docs/guide.md?plain=1#sec)',
    '```code``` [x](docs/INSTALL.md)',
    'Inline `src="docs/keep.png" [x](docs/keep.md)` stays literal.',
    '```md',
    '[fenced](docs/fenced.md)',
    'damonless/Personal-Cognitive-OS',
    '```',
  ].join('\n');
  const out = rewriteNpmReadmeLinks(input, '1.6.0');
  assert.equal(out.includes('srcset="https://raw.githubusercontent.com/damonless/palacekernel/v1.6.0/docs/a.png#gh-dark-mode-only 1x, https://raw.githubusercontent.com/damonless/palacekernel/v1.6.0/docs/b.png 2x"'), true);
  assert.equal(out.includes('[![badge](https://raw.githubusercontent.com/damonless/palacekernel/v1.6.0/docs/badge.svg#gh-light-mode-only)](https://github.com/damonless/palacekernel/blob/v1.6.0/docs/guide.md#intro)'), true);
  assert.equal(out.includes('[s](https://github.com/damonless/palacekernel/blob/v1.6.0/docs/my%20file.md)'), true);
  assert.equal(out.includes('[q](https://github.com/damonless/palacekernel/blob/v1.6.0/docs/guide.md?plain=1#sec)'), true);
  assert.equal(out.includes('```code``` [x](https://github.com/damonless/palacekernel/blob/v1.6.0/docs/INSTALL.md)'), true);
  assert.equal(out.includes('`src="docs/keep.png" [x](docs/keep.md)`'), true);
  assert.equal(out.includes('[fenced](docs/fenced.md)\ndamonless/Personal-Cognitive-OS'), true);
});

test('resolveBundleSubcommand routes mcp and init-assets regardless of flag order', () => {
  assert.deepEqual(resolveBundleSubcommand(['--palace', './p', 'mcp']), { cmd: 'mcp', idx: 2, rest: ['--palace', './p'] });
  assert.deepEqual(resolveBundleSubcommand(['--palace=./p', 'mcp']), { cmd: 'mcp', idx: 1, rest: ['--palace=./p'] });
  assert.deepEqual(resolveBundleSubcommand(['mcp', '--palace', './p']), { cmd: 'mcp', idx: 0, rest: ['--palace', './p'] });
  assert.deepEqual(resolveBundleSubcommand(['--verify', './a', 'init-assets']), { cmd: 'init-assets', idx: 2, rest: ['--verify', './a'] });
  assert.deepEqual(resolveBundleSubcommand(['--json', '--palace', './p', 'mcp']), { cmd: 'mcp', idx: 3, rest: ['--json', '--palace', './p'] });
  assert.deepEqual(resolveBundleSubcommand(['--palace', './p', 'init']), { cmd: 'init', idx: 2, rest: ['--palace', './p'] });
  assert.deepEqual(resolveBundleSubcommand(['--palace', './p', 'mcp', '--help']), { cmd: 'mcp', idx: 2, rest: ['--palace', './p', '--help'] });
  assert.deepEqual(resolveBundleSubcommand(['--palace', './p', '--', 'mcp']), { cmd: '', idx: -1, rest: ['--palace', './p', '--', 'mcp'] });
  assert.deepEqual(resolveBundleSubcommand(['--starter', 'init']), { cmd: 'init', idx: 1, rest: ['--starter'] });
  assert.deepEqual(resolveBundleSubcommand(['init', '--starter', './my-palace']), { cmd: 'init', idx: 0, rest: ['--starter', './my-palace'] });
});

test('isSupportedNodeVersion and preflight snippet enforce Node >= 22.5.0 without env backdoors', () => {
  assert.equal(isSupportedNodeVersion('20.18.0'), false);
  assert.equal(isSupportedNodeVersion('22.4.9'), false);
  assert.equal(isSupportedNodeVersion('22.5.0'), true);
  assert.equal(isSupportedNodeVersion('22.23.3'), true);
  assert.equal(isSupportedNodeVersion('23.0.0'), true);
  assert.equal(isSupportedNodeVersion('v22.5.0'), true);
  assert.equal(isSupportedNodeVersion(''), false);

  const snippet = buildNodePreflightSnippet();
  const harness = `const fn = new Function('process', ${JSON.stringify(snippet)});\nfn({ versions: { node: process.argv[1] }, stderr: process.stderr, exit: process.exit });`;
  for (const [ver, expectedCode] of [['20.18.0', 1], ['22.4.9', 1], ['22.5.0', 0], ['22.23.3', 0]]) {
    const res = spawnSync(process.execPath, ['--input-type=module', '-e', harness, ver], { encoding: 'utf8' });
    assert.equal(res.status, expectedCode, `Unexpected exit code for Node ${ver}: ${res.stderr}`);
    if (expectedCode === 1) {
      assert.equal(res.stderr, `PalaceKernel requires Node.js >= 22.5.0 (detected v${ver}). Upgrade at https://nodejs.org/\n`);
    } else {
      assert.equal(res.stderr, '');
    }
  }
});
