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
const README_BUDGET_BYTES = 14_000;
const CANONICAL_URL = 'https://damonless.github.io/palacekernel/';
const OG_IMAGE_URL = 'https://damonless.github.io/palacekernel/assets/og-card.png';
const OG_IMAGE_MAX_BYTES = 300_000;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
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

function findForbiddenExternalLinks(html, rel) {
  const violations = [];
  const attrRe = /([a-zA-Z_:][\w:.-]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const linkMatch of html.matchAll(/<link(?=[\s/])((?:[^>"']|"[^"]*"|'[^']*')*)>/gi)) {
    const rels = [];
    const hrefs = [];
    for (const attr of linkMatch[1].matchAll(attrRe)) {
      const name = attr[1].toLowerCase();
      const value = attr[2] ?? attr[3] ?? attr[4] ?? '';
      if (name === 'rel') rels.push(value);
      if (name === 'href') hrefs.push(value);
    }
    if (hrefs.length > 1 || rels.length > 1) {
      violations.push(`duplicate rel/href in <link>: ${linkMatch[0]}`);
      continue;
    }
    const href = (hrefs[0] ?? '').trim();
    if (!/^(?:https?:)?\/\//i.test(href)) continue;
    const isAllowedCanonical =
      rel === 'docs/site/index.html' &&
      rels.length === 1 &&
      rels[0].trim().toLowerCase() === 'canonical' &&
      href === CANONICAL_URL;
    if (!isAllowedCanonical) violations.push(`external <link> forbidden in ${rel}: ${linkMatch[0]}`);
  }
  return violations;
}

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
        /<(?:script|img)(?=[\s/])(?:[^>"']|"[^"]*"|'[^']*')*[\s/"']src\s*=\s*(?:"\s*(?:https?:)?\/\/|'\s*(?:https?:)?\/\/|\s*(?:https?:)?\/\/)/i,
        `external script/img src forbidden in ${rel}`
      );
      const linkViolations = findForbiddenExternalLinks(text, rel);
      assert.deepEqual(linkViolations, [], linkViolations.join('; '));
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

  for (const svgDir of [path.join(SITE_DIR, 'assets'), path.join(REPO_ROOT, 'docs', 'assets')]) {
    const relDir = path.relative(REPO_ROOT, svgDir).replace(/\\/g, '/');
    for (const svgName of fs.readdirSync(svgDir).filter((f) => f.endsWith('.svg'))) {
      const svgText = fs.readFileSync(path.join(svgDir, svgName), 'utf8').toLowerCase();
      for (const legacyHex of ['#7e786c', '#7a7467', '#9c6200']) {
        assert.ok(!svgText.includes(legacyHex), `${relDir}/${svgName} contains low-contrast legacy token ${legacyHex}`);
      }
    }
  }

  const canonicalMatch = /<link\b[^>]*\brel=["']canonical["'][^>]*\bhref=["']([^"']+)["'][^>]*>/i.exec(indexHtml);
  assert.equal(canonicalMatch?.[1], CANONICAL_URL, 'missing or invalid canonical link');
  const getMetaContent = (attr, key) => {
    const escaped = key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`<meta\\b[^>]*\\b${attr}=["']${escaped}["'][^>]*\\bcontent=["']([^"']+)["'][^>]*>`, 'i');
    return re.exec(indexHtml)?.[1] ?? '';
  };
  for (const prop of ['og:title', 'og:description', 'og:url', 'og:image']) {
    assert.ok(getMetaContent('property', prop).length > 0, `missing meta property="${prop}"`);
  }
  assert.equal(getMetaContent('property', 'og:url'), CANONICAL_URL);
  assert.equal(getMetaContent('property', 'og:image'), OG_IMAGE_URL);
  assert.equal(getMetaContent('name', 'twitter:card'), 'summary_large_image');
  assert.equal(getMetaContent('name', 'twitter:image'), OG_IMAGE_URL);
  assert.doesNotMatch(indexHtml, /Personal-Cognitive-OS/, 'legacy repo URL must not remain in docs/site/index.html');

  const ogPath = path.join(SITE_DIR, 'assets', 'og-card.png');
  assert.ok(fs.existsSync(ogPath), 'missing docs/site/assets/og-card.png');
  const ogBuf = fs.readFileSync(ogPath);
  assert.ok(ogBuf.length <= OG_IMAGE_MAX_BYTES, `og-card.png (${ogBuf.length} bytes) exceeds ${OG_IMAGE_MAX_BYTES} bytes`);
  assert.ok(ogBuf.length >= 24 && ogBuf.subarray(0, 8).equals(PNG_SIGNATURE), 'og-card.png has invalid PNG signature');
  assert.equal(ogBuf.subarray(12, 16).toString('ascii'), 'IHDR', 'og-card.png missing IHDR chunk');
  assert.equal(ogBuf.readUInt32BE(16), 1200, 'og-card.png width must be 1200');
  assert.equal(ogBuf.readUInt32BE(20), 630, 'og-card.png height must be 630');

  assert.deepEqual(Object.keys(I18N_MESSAGES.en).sort(), Object.keys(I18N_MESSAGES['zh-CN']).sort());
  const decodeHtml = (s) => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const titleMatch = /<title>([\s\S]*?)<\/title>/i.exec(indexHtml);
  assert.equal(decodeHtml(titleMatch?.[1] ?? ''), I18N_MESSAGES.en.pageTitle, 'index.html <title> must match I18N_MESSAGES.en.pageTitle');
  for (const m of indexHtml.matchAll(/<([a-z0-9-]+)\b[^>]*\bdata-i18n=["']([^"']+)["'][^>]*>([\s\S]*?)<\/\1>/gi)) {
    const key = m[2];
    const actual = decodeHtml(m[3]);
    assert.equal(actual, I18N_MESSAGES.en[key], `index.html static default mismatch for data-i18n="${key}"`);
  }
  for (const attr of ['aria', 'title', 'alt', 'label']) {
    const re = new RegExp(`\\bdata-i18n-${attr}=["']([^"']+)["']`, 'gi');
    for (const m of indexHtml.matchAll(re)) {
      assert.ok(I18N_MESSAGES.en[m[1]] !== undefined, `missing I18N key for data-i18n-${attr}="${m[1]}"`);
    }
  }
});

function collectUntranslatedVisibleText(indexHtml) {
  const body = (/<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(indexHtml)?.[1] ?? '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<pre\b[^>]*>[\s\S]*?<\/pre>/gi, '')
    .replace(/<code\b[^>]*>[\s\S]*?<\/code>/gi, '');
  const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon']);
  const stack = [];
  const rawNodes = [];
  for (const tok of body.matchAll(/<\/?[^>]+>|[^<]+/g)) {
    const part = tok[0];
    if (part.startsWith('</')) {
      const tag = /^<\/([a-z0-9-]+)/i.exec(part)?.[1]?.toLowerCase();
      while (stack.length > 0 && stack[stack.length - 1].tag !== tag) stack.pop();
      stack.pop();
    } else if (part.startsWith('<')) {
      const tag = /^<([a-z0-9-]+)/i.exec(part)?.[1]?.toLowerCase() ?? '';
      const selfClose = part.endsWith('/>') || voidTags.has(tag);
      if (!selfClose) {
        const hasI18n = /\bdata-i18n=["'][^"']+["']/i.test(part);
        const isCodeWell = tag === 'div' && /\bclass=["'][^"']*\bcode-well\b[^"']*["']/i.test(part);
        stack.push({ tag, skip: hasI18n || isCodeWell });
      }
    } else if (!stack.some((s) => s.skip)) {
      const text = part.replace(/&amp;|&lt;|&gt;|&quot;/g, ' ').trim();
      if (text) rawNodes.push({ text, parentTag: stack[stack.length - 1]?.tag ?? '' });
    }
  }
  const allowRe = /\b(?:PalaceKernel|GitHub|MIT|JSON|TOML|STDIO|AST|MCP|CLI|IDE|FTS5|SLA-\d+|EXT-\d+|EN|v\d+\.\d+\.\d+|ms|tokens?|Hit@\d+|FPR|ring0:eviction-hot-key-starvation|aurora-cache\/src\/eviction\.ts|paper\.pdf|episode-script\.md|schematic\.dwg|PreInvocation|Stop|PreToolUse|PostToolUseFailure|L\d+|Q\.\s*\d+|CLI\.\s*(?:\d+|H))\b/g;
  return rawNodes.filter(({ text, parentTag }) => {
    if (parentTag === 'text') return !/^[a-z0-9._-]+\.(?:pdf|md|dwg|ts|js|json)$/i.test(text);
    const cleaned = text.replace(allowRe, '').replace(/[\d\s.,:;·—–+\-*/=<>()[\]{}|↗→←↓中文]+/g, '');
    return /[A-Za-z]{2,}/.test(cleaned);
  });
}

function findSub11pxFonts(css) {
  const violations = [];
  for (const m of css.matchAll(/\b(font-size|font)\s*:\s*([^;}]+)/gi)) {
    const prop = m[1].toLowerCase();
    const raw = m[2].trim();
    const scannable = prop === 'font' ? raw.replace(/\/[^\s,;]+/g, ' ') : raw;
    for (const sz of scannable.matchAll(/(?:^|[\s,(])((?:\d+(?:\.\d+)?|\.\d+)(px|rem|em))\b/gi)) {
      const unit = sz[2].toLowerCase();
      const num = Number.parseFloat(sz[1]);
      if ((unit === 'px' && num < 11) || ((unit === 'rem' || unit === 'em') && num < 0.6875)) {
        violations.push(`${prop}: ${raw}`);
      }
    }
  }
  return violations;
}

function findBarePcosCommands(text) {
  return [...text.matchAll(/(?<![a-z0-9_./-])pcos\s+[a-z][a-z0-9-]*\b/gi)].map((m) => m[0]);
}

test('showcase portal enforces 100% i18n coverage, idiomatic zh-CN, raw metrics, >=11px fonts, and npx quickstart', () => {
  const indexHtml = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(SITE_DIR, 'styles.css'), 'utf8');
  const appJs = fs.readFileSync(path.join(SITE_DIR, 'app.js'), 'utf8');
  const i18nRaw = fs.readFileSync(path.join(SITE_DIR, 'i18n-data.js'), 'utf8');

  const untranslated = collectUntranslatedVisibleText(indexHtml);
  assert.deepEqual(untranslated, [], `untranslated visible prose outside data-i18n: ${JSON.stringify(untranslated)}`);

  const zhBlob = JSON.stringify(I18N_MESSAGES['zh-CN']);
  for (const banned of ['建筑专著', '会计账册', '实证账册', '索书表']) {
    assert.equal(zhBlob.includes(banned), false, `I18N zh-CN contains banned stiff literal "${banned}"`);
  }

  const hypeRe = /\b(?:24\.3|18\.0|18|8\.4)\s*[×x]/i;
  assert.doesNotMatch(indexHtml, hypeRe, 'index.html contains self-referential speedup multiplier');
  assert.doesNotMatch(i18nRaw, hypeRe, 'i18n-data.js contains self-referential speedup multiplier');
  const i18nSandboxRaw = fs.readFileSync(path.join(SITE_DIR, 'i18n-sandbox.js'), 'utf8');
  assert.doesNotMatch(i18nSandboxRaw, hypeRe, 'i18n-sandbox.js contains self-referential speedup multiplier');
  assert.deepEqual(findBarePcosCommands(i18nSandboxRaw), [], 'i18n-sandbox.js contains bare pcos command');

  assert.ok(findSub11pxFonts('.a { font-size: .625rem; }').length > 0, 'font ratchet must catch leading-dot rem');
  assert.ok(findSub11pxFonts('.b { font: 500 9px/1.2 monospace; }').length > 0, 'font ratchet must catch font shorthand');
  const fontSizes = findSub11pxFonts(css);
  assert.deepEqual(fontSizes, [], `styles.css contains font-size below 11px: ${fontSizes.join(', ')}`);

  assert.match(appJs, /document\.title\s*=\s*dict\.pageTitle/, 'app.js must localize document.title');
  assert.match(appJs, /=== 'antigravity'/, 'app.js must scope hook CLI pane to antigravity');
  assert.match(I18N_MESSAGES.en.hostGeneric, /stdio/i);
  assert.match(I18N_MESSAGES['zh-CN'].hostGeneric, /stdio/i);
  assert.match(I18N_MESSAGES.en.hookSummary, /Antigravity/);
  assert.match(I18N_MESSAGES['zh-CN'].hookSummary, /Antigravity/);

  assert.ok(findBarePcosCommands('运行pcos search --level L0').length > 0, 'bare pcos ratchet must catch CJK adjacent commands');
  const faqSlice = (/<section id="cli-faq"[\s\S]*?<\/section>/i.exec(indexHtml)?.[0] ?? '');
  assert.ok(faqSlice.includes('npx -y palacekernel'), 'Section 07 (#cli-faq) must use npx -y palacekernel');
  assert.deepEqual(findBarePcosCommands(faqSlice), [], 'Section 07 (#cli-faq) must not contain bare pcos commands');
  for (const lang of ['en', 'zh-CN']) {
    for (const key of ['idx1A', 'idx2A', 'idx3A']) {
      assert.ok(I18N_MESSAGES[lang][key].includes('npx -y palacekernel'), `${lang}.${key} must use npx -y palacekernel`);
    }
    for (const key of Object.keys(I18N_MESSAGES[lang]).filter((k) => /^idx\d+A$/.test(k))) {
      assert.deepEqual(findBarePcosCommands(I18N_MESSAGES[lang][key]), [], `${lang}.${key} contains bare pcos command`);
    }
  }
});

test('canonical external link whitelist blocks bypass payloads and other files', () => {
  const bypasses = [
    '<link data-rel="canonical" data-href="https://damonless.github.io/palacekernel/" rel="stylesheet" href="https://evil.example/x.css">',
    '<link rel="canonical" href="https://damonless.github.io/palacekernel/" href="https://evil.example/x.css">',
    '<link rel="canonical" rel="stylesheet" href="https://damonless.github.io/palacekernel/">',
    '<link rel="stylesheet" href=" https://evil.example/x.css">',
    '<link rel="stylesheet" href="//evil.example/x.css">',
    '<link title="a>b" rel="stylesheet" href="https://evil.example/x.css">',
    '<link rel="canonical stylesheet" href="https://damonless.github.io/palacekernel/">',
    '<link rel="stylesheet"href="https://evil.example/x.css">',
    '<link/rel="stylesheet"/href="https://evil.example/x.css">',
  ];
  for (const payload of bypasses) {
    assert.ok(
      findForbiddenExternalLinks(payload, 'docs/site/index.html').length > 0,
      `expected bypass payload to be blocked: ${payload}`
    );
  }
  const valid = '<link rel="canonical" href="https://damonless.github.io/palacekernel/" />';
  assert.deepEqual(findForbiddenExternalLinks(valid, 'docs/site/index.html'), []);
  assert.ok(findForbiddenExternalLinks(valid, 'docs/site/other.html').length > 0);
});

test('PLATE I exposes 4-act interactive sandbox tabs, matching tabpanels, action buttons, and npx demo', () => {
  const indexHtml = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  const sandboxJs = fs.readFileSync(path.join(SITE_DIR, 'sandbox.js'), 'utf8');
  const views = ['cross-host', 'ast-drift', 'failure-recall', 'gate-exit'];
  assert.match(indexHtml, /id="specimen-tablist"[^>]*role="tablist"/, 'missing #specimen-tablist role=tablist');
  assert.match(indexHtml, /id="copy-demo-btn"[^>]*data-copy-value="npx -y palacekernel demo"/, 'missing npx demo copy action');
  for (const view of views) {
    const tabRe = new RegExp(
      `class="specimen-tab"[^>]*data-specimen="${view}"[^>]*aria-controls="specimen-panel-${view}"`,
      'i'
    );
    const panelRe = new RegExp(
      `id="specimen-panel-${view}"[^>]*role="tabpanel"[^>]*aria-labelledby="specimen-tab-${view}"`,
      'i'
    );
    assert.match(indexHtml, tabRe, `missing specimen tab for "${view}"`);
    assert.match(indexHtml, panelRe, `missing specimen tabpanel for "${view}"`);
  }
  for (const btnId of ['simulate-drift-btn', 'simulate-recall-btn', 'run-gate-btn']) {
    assert.match(indexHtml, new RegExp(`id="${btnId}"`), `missing sandbox action button #${btnId}`);
  }
  for (const selector of ['data-sb-host="cursor"', 'data-sb-host="claude-code"', 'data-sb-host="codex"', 'data-sb-layer="l0"', 'data-sb-layer="l1"', 'data-sb-layer="l2"', 'data-sb-gate-mode="secret"', 'data-sb-gate-mode="exit"']) {
    assert.ok(indexHtml.includes(selector), `missing sandbox toggle ${selector}`);
  }
  assert.match(sandboxJs, /ArrowLeft/, 'sandbox.js must support ArrowLeft tab navigation');
  assert.match(sandboxJs, /ArrowRight/, 'sandbox.js must support ArrowRight tab navigation');
  assert.match(sandboxJs, /Home/, 'sandbox.js must support Home tab navigation');
  assert.match(sandboxJs, /End/, 'sandbox.js must support End tab navigation');
  assert.doesNotMatch(sandboxJs, /\binnerHTML\b/, 'sandbox.js must not use innerHTML');
  assert.doesNotMatch(indexHtml, /sk_live_[A-Za-z0-9]{20,}/, 'index.html must use clearly redacted fake placeholder token');
  const i18nSandbox = fs.readFileSync(path.join(SITE_DIR, 'i18n-sandbox.js'), 'utf8');
  assert.doesNotMatch(i18nSandbox, /sk_live_[A-Za-z0-9]{20,}/, 'i18n-sandbox.js must use clearly redacted fake placeholder token');
  const siteCss = fs.readFileSync(path.join(SITE_DIR, 'styles.css'), 'utf8');
  for (const staleRule of siteCss.matchAll(/#specimen-plate\[data-drift="stale"\][^{]+/g)) {
    assert.match(staleRule[0], /#specimen-panel-ast-drift\b/, `Act 2 stale selector leaks across panels: ${staleRule[0]}`);
  }
  assert.doesNotMatch(i18nSandbox, /PCOS_ERR_SECRET_LEAK/, 'use real Gatekeeper code PCOS_ERR_CONFIDENTIALITY_BLOCK');
  assert.ok(i18nSandbox.includes('PCOS_ERR_CONFIDENTIALITY_BLOCK'), 'missing PCOS_ERR_CONFIDENTIALITY_BLOCK');
  assert.ok(i18nSandbox.includes('target_rel_path'), 'pcos_propose example must use real target_rel_path param');
});

test('obsidian-claude-desktop landing section exposes prereqs, npx quickstart, jump link, cold-asset card, and truth bounds', () => {
  const indexHtml = fs.readFileSync(path.join(SITE_DIR, 'index.html'), 'utf8');
  const appJs = fs.readFileSync(path.join(SITE_DIR, 'app.js'), 'utf8');
  const i18nObsRaw = fs.readFileSync(path.join(SITE_DIR, 'i18n-obsidian.js'), 'utf8');

  const switcherPos = indexHtml.indexOf('<section id="switcher"');
  const obsPos = indexHtml.indexOf('<section id="obsidian-claude-desktop"');
  const faqPos = indexHtml.indexOf('<section id="cli-faq"');
  assert.ok(switcherPos >= 0 && obsPos > switcherPos && faqPos > obsPos, 'section order must be switcher -> obsidian-claude-desktop -> cli-faq');
  assert.match(indexHtml, /<a href="#obsidian-claude-desktop" data-i18n="nav06">06 Obsidian<\/a>/);
  assert.match(indexHtml, /<a href="#cli-faq" data-i18n="nav07">07 FAQ<\/a>/);

  const obsSlice = (/<section id="obsidian-claude-desktop"[\s\S]*?<\/section>/i.exec(indexHtml)?.[0] ?? '');
  assert.ok(obsSlice.length > 0, 'missing #obsidian-claude-desktop section');
  assert.deepEqual(findBarePcosCommands(obsSlice), [], '#obsidian-claude-desktop must not contain bare pcos commands');
  assert.deepEqual(findBarePcosCommands(i18nObsRaw), [], 'i18n-obsidian.js must not contain bare pcos commands');
  assert.doesNotMatch(i18nObsRaw, /\b(?:24\.3|18\.0|18|8\.4)\s*[×x]/i, 'i18n-obsidian.js contains speedup multiplier');

  for (const snippet of [
    'id="copy-obs-init-btn"',
    'data-copy-value="npx -y palacekernel init --palace ./my-palace --profile obsidian --starter"',
    'npx -y palacekernel doctor --palace ./my-palace',
    '0 WARN',
    'pending_first_open',
    '.obsidian/graph.json',
    'id="jump-claude-desktop-btn"',
    'href="#switcher"',
    'data-select-host="claude-desktop"',
    'id="copy-obs-mcp-btn"',
    'data-copy-value="npx -y palacekernel mcp-config --host claude-desktop --palace ./my-palace"',
    'local://${ASSETS_ROOT}/10-Documents/kv-cache-paper.pdf',
    'local://${ASSETS_ROOT}/60-Media/episode-04-notes.md',
    'sha256:',
  ]) {
    assert.ok(obsSlice.includes(snippet), `#obsidian-claude-desktop missing required snippet: ${snippet}`);
  }
  assert.match(appJs, /data-select-host/, 'app.js must wire [data-select-host] jump links');
  assert.match(appJs, /scrollIntoView/, 'app.js jump links must scroll target section into view even on repeat hash clicks');
  assert.match(appJs, /focus\(\{\s*preventScroll:\s*true\s*\}\)/, 'app.js jump links must transfer focus to selected host tab');
  assert.match(appJs, /copy-obs-init-btn/, 'app.js must wire #copy-obs-init-btn');
  assert.match(appJs, /copy-obs-mcp-btn/, 'app.js must wire #copy-obs-mcp-btn');

  for (const lang of ['en', 'zh-CN']) {
    const dict = I18N_MESSAGES[lang];
    assert.match(dict.obsPrereqText, /Node\.js >= 22\.5/, `${lang}.obsPrereqText must note Node.js >= 22.5`);
    assert.match(dict.obsPrereqText, /2/, `${lang}.obsPrereqText must note ~2-min CLI setup`);
    assert.match(dict.obsPrereqText, /GUI/i, `${lang}.obsPrereqText must note no built-in GUI`);
    assert.match(dict.obsTb1Code, /AST/i, `${lang}.obsTb1Code must state non-AST boundary`);
    assert.match(dict.obsTb2Code, /PDF/i, `${lang}.obsTb2Code must state non-PDF boundary`);
    assert.match(dict.obsTb3Code, /vector|向量/i, `${lang}.obsTb3Code must state non-vector boundary`);
    assert.match(dict.obsTb4Code, /GUI/i, `${lang}.obsTb4Code must state no built-in GUI`);
  }
});

test('showcase site, examples, and .github are excluded from npm bundle and README byte budget holds', () => {
  const tmpStage = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-showcase-stage-'));
  try {
    stagePalaceKernelBundle(REPO_ROOT, tmpStage);
    assert.equal(fs.existsSync(path.join(tmpStage, 'docs', 'site')), false);
    assert.equal(fs.existsSync(path.join(tmpStage, 'examples')), false);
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
