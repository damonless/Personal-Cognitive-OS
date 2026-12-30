import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_PLACEHOLDER_PATHS,
  MCP_CONFIG_HOSTS,
  buildShowcaseHostConfig,
} from '../../docs/site/mcp-presets.js';
import { I18N_MESSAGES } from '../../docs/site/i18n-data.js';
import { runCli } from '../../packages/cli/dist/dispatcher.js';
import { stagePalaceKernelBundle } from '../../scripts/pack-npm-bundle.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SITE_DIR = path.join(REPO_ROOT, 'docs', 'site');
const README_BUDGET_BYTES = 12_090;
const FORBIDDEN_FONT_EXTS = new Set(['.woff2', '.woff', '.ttf', '.otf']);
const DARK_PALETTE_TOKENS = ['#141311', '#1c1b18', '#24221e', '#d97757'];
const LIGHT_PALETTE_TOKENS = ['#f7f5f0', '#fdfcf9', '#efece4', '#a84828'];

const ABSOLUTE_VECTORS = {
  win32: [
    'D:\\palaces\\Alice Smith\\My 宫殿 Palaces\\main\\', 'D:/palaces//sub/../my-palace/',
    'D:\\', 'D:/', '\\\\fileserver\\share\\My 宫殿\\', '\\\\fileserver\\share\\',
    '\\\\fileserver\\share\\dir\\..', 'D:\\bad&dir\\..\\clean palace',
  ],
  darwin: ['/opt/palaces/alice smith/my 宫殿 palaces/main/', '/opt//palaces/./sub/../main', '/'],
  linux: ['/opt/palaces/alice smith/my 宫殿 palaces/main/', '/opt//palaces/./sub/../main', '/'],
};

const INVALID_CLI_PARITY_VECTORS = {
  win32: ['/opt/palaces/bad\n', '\t', 'D:\\bad"quote\\p', 'D:\\bad&calc\\p', 'D:\\%TEMP%\\p', 'D:\\bad|pipe\\p', '/opt/palaces/p'],
  darwin: ['/opt/palaces/bad\n', '\t', 'D:\\palaces\\p', '\\\\srv\\share\\p'],
  linux: ['/opt/palaces/bad\n', '\t', 'D:\\palaces\\p', '\\\\srv\\share\\p'],
};

const RELATIVE_INPUTS = ['./my-palace', '../palace', 'my-palace'];

function pickParityData(data) {
  return {
    palace_path: data.palace_path,
    config_format: data.config_format,
    config_path_hint: data.config_path_hint,
    mcp_config: data.mcp_config,
    config_text: data.config_text,
    ...(data.toml_config !== undefined ? { toml_config: data.toml_config } : {}),
    cli_command: data.cli_command,
    deeplink: data.deeplink,
    hook: data.hook,
  };
}

function walkSiteFiles(absDir) {
  const out = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const full = path.join(absDir, entry.name);
    if (entry.isDirectory()) out.push(...walkSiteFiles(full));
    else if (entry.isFile()) out.push(full);
  }
  return out.sort();
}

async function runMcpConfigCli(host, platform, rawInput) {
  let stdout = '';
  const code = await runCli(
    ['mcp-config', '--host', host, '--platform', platform, '--palace', rawInput, '--json'],
    { stdout: (s) => { stdout += s; }, stderr: () => {} }
  );
  return { code, stdout };
}

test('mcp-presets matches pcos mcp-config CLI 1:1 across 8 hosts x 3 platforms', async () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const rawInput of ABSOLUTE_VECTORS[platform]) {
      for (const host of MCP_CONFIG_HOSTS) {
        const cli = await runMcpConfigCli(host, platform, rawInput);
        assert.equal(cli.code, 0, `CLI rejected valid ${platform}/${host}: ${rawInput}`);
        const cliData = JSON.parse(cli.stdout).data;
        const web = buildShowcaseHostConfig({ host, platform, rawInput });
        assert.equal(web.ok, true, `web rejected valid ${platform}/${host}: ${rawInput}`);
        assert.deepEqual(
          pickParityData(web.data),
          pickParityData(cliData),
          `mismatch for ${platform}/${host} on "${rawInput}"`
        );
      }
    }
  }
});

test('mcp-presets and CLI consistently reject invalid and cross-OS paths', async () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const rawInput of INVALID_CLI_PARITY_VECTORS[platform]) {
      const cli = await runMcpConfigCli('cursor', platform, rawInput);
      assert.notEqual(cli.code, 0, `CLI accepted invalid ${platform}: ${JSON.stringify(rawInput)}`);
      const web = buildShowcaseHostConfig({ host: 'cursor', platform, rawInput, allowEmptyPlaceholder: false });
      assert.equal(web.ok, false, `web accepted invalid ${platform}: ${JSON.stringify(rawInput)}`);
    }
  }
});

test('browser validator rejects empty/relative paths and guards empty placeholder deeplinks', () => {
  for (const platform of ['win32', 'darwin', 'linux']) {
    for (const rawInput of ['', ...RELATIVE_INPUTS]) {
      const strict = buildShowcaseHostConfig({ host: 'cursor', platform, rawInput, allowEmptyPlaceholder: false });
      assert.equal(strict.ok, false, `expected reject on ${platform}: ${JSON.stringify(rawInput)}`);
    }
    const placeholder = buildShowcaseHostConfig({ host: 'cursor', platform, rawInput: '', allowEmptyPlaceholder: true });
    assert.equal(placeholder.ok, true);
    assert.equal(placeholder.is_placeholder, true);
    assert.equal(placeholder.deeplink_guarded, true);
    assert.equal(placeholder.data.palace_path, DEFAULT_PLACEHOLDER_PATHS[platform]);
  }
});

test('docs/site satisfies strict CSP, zero inline/external assets, zero fonts, and theme tokens', () => {
  const indexHtml = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  const cspMeta = /<meta\b[^>]*http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(indexHtml);
  assert.ok(cspMeta, 'missing Content-Security-Policy meta tag');
  const cspContent = /\bcontent=(["'])([\s\S]*?)\1/i.exec(cspMeta[0])?.[2] ?? '';
  for (const required of ["default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self'", "connect-src 'none'", "font-src 'none'"]) {
    assert.ok(cspContent.includes(required), `CSP missing directive: ${required}`);
  }
  for (const banned of ['unsafe-inline', 'unsafe-eval', 'frame-ancestors', 'report-uri', 'sandbox']) {
    assert.ok(!cspContent.includes(banned), `CSP contains forbidden token: ${banned}`);
  }

  const allFiles = walkSiteFiles(SITE_DIR);
  for (const file of allFiles) {
    const ext = path.extname(file).toLowerCase();
    const rel = path.relative(REPO_ROOT, file).replace(/\\/g, '/');
    assert.ok(!FORBIDDEN_FONT_EXTS.has(ext), `forbidden binary font committed: ${rel}`);
    if (ext === '.html' || ext === '.svg') {
      const text = fs.readFileSync(file, 'utf8');
      for (const m of text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
        const hasSrc = /\bsrc\s*=\s*["'][^"']+["']/i.test(m[1]);
        assert.ok(hasSrc && m[2].trim() === '', `inline script forbidden in ${rel}`);
      }
      assert.doesNotMatch(text, /\sstyle\s*=\s*["']/i, `inline style attribute forbidden in ${rel}`);
      assert.doesNotMatch(text, /\son[a-z]+\s*=\s*["']/i, `inline event handler forbidden in ${rel}`);
      assert.doesNotMatch(text, /\bdata:/i, `data: URI forbidden under strict img-src 'self' CSP in ${rel}`);
      assert.doesNotMatch(
        text,
        /<(?:script|img)\b[^>]*\bsrc\s*=\s*["']https?:\/\//i,
        `external script/img src forbidden in ${rel}`
      );
      assert.doesNotMatch(
        text,
        /<link\b[^>]*\bhref\s*=\s*["']https?:\/\//i,
        `external link href forbidden in ${rel}`
      );
    }
    if (ext === '.js') {
      const js = fs.readFileSync(file, 'utf8');
      assert.doesNotMatch(js, /\.style\b/, `direct .style mutation forbidden in ${rel}`);
      assert.doesNotMatch(js, /setAttribute\(\s*['"]style['"]/, `setAttribute('style') forbidden in ${rel}`);
    }
  }

  const css = fs.readFileSync(path.join(SITE_DIR, 'styles.css'), 'utf8');
  assert.doesNotMatch(css, /filter\s*:\s*[^;]*blur\s*\(/i, 'filter: blur() is forbidden');
  assert.doesNotMatch(css, /url\(\s*['"]?https?:\/\//i, 'external CSS url() is forbidden');
  assert.doesNotMatch(css, /\bdata:/i, 'data: URI in CSS is forbidden under strict img-src self CSP');
  assert.ok(css.includes('prefers-reduced-motion: reduce'), 'missing prefers-reduced-motion rule');
  for (const hex of DARK_PALETTE_TOKENS) {
    assert.ok(css.toLowerCase().includes(hex), `missing Monograph dark token ${hex}`);
  }
  for (const hex of LIGHT_PALETTE_TOKENS) {
    assert.ok(css.toLowerCase().includes(hex), `missing Monograph light token ${hex}`);
  }

  for (const m of indexHtml.matchAll(/\b(?:src|href)\s*=\s*["'](\.\/[^"'#?]+)/gi)) {
    const target = path.resolve(SITE_DIR, m[1]);
    assert.ok(fs.existsSync(target), `missing relative site asset: ${m[1]}`);
  }

  for (const svgName of ['hero-dark.svg', 'hero-light.svg']) {
    const svgText = fs.readFileSync(path.join(SITE_DIR, 'assets', svgName), 'utf8').toLowerCase();
    for (const legacyHex of ['#7e786c', '#7a7467', '#9c6200']) {
      assert.ok(!svgText.includes(legacyHex), `${svgName} contains low-contrast legacy token ${legacyHex}`);
    }
  }

  assert.deepEqual(Object.keys(I18N_MESSAGES.en).sort(), Object.keys(I18N_MESSAGES['zh-CN']).sort());
  const decodeHtml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  for (const m of indexHtml.matchAll(/<([a-z0-9-]+)\b[^>]*\bdata-i18n=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi)) {
    const key = m[2];
    const actual = decodeHtml(m[3]);
    assert.equal(actual, I18N_MESSAGES.en[key], `index.html static default mismatch for data-i18n="${key}"`);
  }
});

test('showcase site and .github are excluded from npm bundle and README byte budget holds', () => {
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-showcase-stage-'));
  try {
    stagePalaceKernelBundle(REPO_ROOT, tmpStage);
    assert.equal(fs.existsSync(path.join(tmpStage, 'docs', 'site')), false);
    assert.equal(fs.existsSync(path.join(tmpStage, '.github')), false);
  } finally {
    fs.rmSync(tmpStage, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  const readmeBytes =
    fs.statSync(path.join(REPO_ROOT, 'README.md')).size +
    fs.statSync(path.join(REPO_ROOT, 'README.zh-CN.md')).size;
  assert.ok(
    readmeBytes <= README_BUDGET_BYTES,
    `README.md + README.zh-CN.md (${readmeBytes} bytes) exceeded budget (${README_BUDGET_BYTES} bytes)`
  );
});
