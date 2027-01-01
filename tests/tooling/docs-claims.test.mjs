import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { runCli } from '../../packages/cli/dist/dispatcher.js';
import { MCP_TOOL_NAMES, validateCoreFrontmatter } from '../../packages/contracts/dist/index.js';
import { PCOS_MCP_TOOLS } from '../../packages/mcp-server/dist/index.js';
import { splitFrontmatter } from '../../packages/palace-fs/dist/index.js';
import { checkAdrBackflow } from '../../kits/software-engineering/tools/adr-backflow-check.mjs';
import { countPhysicalLines } from '../../scripts/check-file-limits.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SKIP_DIRS = new Set(['.git', 'node_modules', '.pcos', '.venv', 'venv', 'dist', 'build', 'scratch']);
const SKIP_REL_PREFIXES = ['tests/.tmp/', 'benchmarks/results/'];
const TEMPLATE_SCRIPT_RE = /^palace-template\/95-Templates\/tpl-[^/]+\.md$/;
const EXTERNAL_SCHEME_RE = /^(?:https?|mailto|file|cursor|vscode|local|conversation|data):/i;
const SHELL_FENCE_LANG_RE = /^(?:bash|sh|shell|pwsh|powershell|console|zsh|cmd)?$/i;
const CLI_CMD_RE = /^\s*(?:npx(?:\s+-y)?\s+palacekernel|pcos|node\s+packages\/cli\/dist\/bin\.js)\s+([a-z][a-z0-9-]*)/;
const EXPECTED_MCP_TOOLS = ['pcos_search', 'pcos_inspect', 'pcos_run', 'pcos_propose', 'pcos_curate'];
const VALID_MATURITY_RE = /\b(?:Available|Optional|Experimental|Planned|In Progress)\b/;
const DAY_MS = 86_400_000;

function toRel(absPath) { return path.relative(REPO_ROOT, absPath).replace(/\\/g, '/'); }
function shouldSkipRel(rel) { return SKIP_REL_PREFIXES.some((p) => rel.startsWith(p)) || TEMPLATE_SCRIPT_RE.test(rel); }
function safeDecode(value) { try { return decodeURIComponent(value); } catch { return value; } }

export function stripInlineCode(line) {
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') { out += line[i]; i += 1; continue; }
    let run = 0;
    while (i + run < line.length && line[i + run] === '`') run += 1;
    let j = i + run;
    let closed = -1;
    while (j < line.length) {
      if (line[j] !== '`') { j += 1; continue; }
      let cRun = 0;
      while (j + cRun < line.length && line[j + cRun] === '`') cRun += 1;
      if (cRun === run) { closed = j + cRun; break; }
      j += cRun;
    }
    if (closed !== -1) i = closed;
    else { out += line.slice(i, i + run); i += run; }
  }
  return out;
}

function walkMarkdown(absDir) {
  if (!fs.existsSync(absDir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
    const full = path.join(absDir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      results.push(...walkMarkdown(full));
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      const rel = toRel(full);
      if (!shouldSkipRel(rel)) results.push(full);
    }
  }
  return results.sort();
}

function collectPublicMarkdownFiles() {
  const files = new Set();
  for (const entry of fs.readdirSync(REPO_ROOT, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith('.md')) files.add(path.join(REPO_ROOT, entry.name));
  }
  for (const dir of ['docs', 'schemas', 'kits', 'integrations', 'palace-template', 'assets-template', 'benchmarks', 'examples']) {
    for (const file of walkMarkdown(path.join(REPO_ROOT, dir))) files.add(file);
  }
  const pkgsDir = path.join(REPO_ROOT, 'packages');
  if (fs.existsSync(pkgsDir)) {
    const pkgsRootReadme = path.join(pkgsDir, 'README.md');
    if (fs.existsSync(pkgsRootReadme)) files.add(pkgsRootReadme);
    for (const entry of fs.readdirSync(pkgsDir, { withFileTypes: true })) {
      const readme = path.join(pkgsDir, entry.name, 'README.md');
      if (entry.isDirectory() && fs.existsSync(readme)) files.add(readme);
    }
  }
  return [...files].sort();
}

function stripFencedBlocks(markdown) {
  const out = [];
  let fence = null;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    const m = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      if (m && m[1][0] === fence.char && m[1].length >= fence.len && /^\s*$/.test(trimmed.slice(m[1].length))) fence = null;
      continue;
    }
    if (m) { fence = { char: m[1][0], len: m[1].length }; continue; }
    out.push(line);
  }
  return out;
}

function githubSlug(rawHeading) {
  return rawHeading
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N} -]/gu, '')
    .trim()
    .replace(/ /g, '-');
}

function extractAnchorsForFile(absPath, cache) {
  if (cache.has(absPath)) return cache.get(absPath);
  const anchors = new Set();
  const seen = new Map();
  const lines = stripFencedBlocks(fs.readFileSync(absPath, 'utf8'));
  for (const line of lines) {
    for (const m of line.matchAll(/<a\s+(?:id|name)=["']([^"']+)["'][^>]*>/gi)) {
      if (m[1]) anchors.add(m[1].toLowerCase());
    }
    const h = /^#{1,6}\s+(.+)$/.exec(line.trim());
    if (!h?.[1]) continue;
    const base = githubSlug(h[1]);
    if (base) {
      const count = seen.get(base) ?? 0;
      const slug = count === 0 ? base : `${base}-${count}`;
      seen.set(base, count + 1);
      anchors.add(slug);
    }
    const cleanH = h[1].trim().replace(/^[*_`~]+/, '').trim();
    const sec = /^(\d+(?:\.\d+)*)(?:\.(?!\d)|\s|$|[、：:])/.exec(cleanH);
    if (sec?.[1]) anchors.add(sec[1].toLowerCase());
  }
  cache.set(absPath, anchors);
  return anchors;
}

function cleanMarkdownTarget(raw) {
  const s = raw.trim();
  if (s.startsWith('<')) {
    const end = s.indexOf('>');
    if (end !== -1) return s.slice(1, end).trim();
  }
  const m = /^(\S+)(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?$/.exec(s);
  return m?.[1] ?? s;
}

function extractLinkTargets(absPath) {
  const targets = [];
  for (const rawLine of stripFencedBlocks(fs.readFileSync(absPath, 'utf8'))) {
    const line = stripInlineCode(rawLine);
    for (const m of line.matchAll(/!?\[[^\]]*\]\(([^)\n]+)\)/g)) {
      if (m[1]) targets.push(cleanMarkdownTarget(m[1]));
    }
    for (const m of line.matchAll(/<(?:img\b[^>]*\bsrc|a\b[^>]*\bhref)=["']([^"']+)["']/gi)) {
      if (m[1]) targets.push(m[1].trim());
    }
    for (const m of line.matchAll(/<source\b[^>]*\bsrcset=["']([^"']+)["']/gi)) {
      for (const candidate of (m[1] ?? '').split(',')) {
        const url = candidate.trim().split(/\s+/)[0];
        if (url) targets.push(url);
      }
    }
  }
  return targets;
}

function splitTableRow(line) {
  const cells = [];
  let cur = '';
  for (let i = 0; i < line.length; i += 1) {
    if (line[i] === '\\' && line[i + 1] === '|') { cur += '|'; i += 1; }
    else if (line[i] === '|') { cells.push(cur.trim()); cur = ''; }
    else cur += line[i];
  }
  cells.push(cur.trim());
  return cells.slice(1, -1);
}

export function auditRoadmapAgenda(markdown, nowMs = Date.now()) {
  const todayUtcMs = Math.floor(nowMs / DAY_MS) * DAY_MS;
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inBand2 = false;
  let sawSep = false;
  let checkedRows = 0;
  const violations = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^##\s+3\./.test(line)) { inBand2 = true; continue; }
    if (inBand2 && /^##\s+/.test(line)) break;
    if (!inBand2 || !line.startsWith('|')) continue;
    const cols = splitTableRow(line);
    if (cols.length < 5) continue;
    if (!sawSep) { if (/^:?-+:?$/.test(cols[0])) sawSep = true; continue; }
    checkedRows += 1;
    const maturity = cols[2];
    const dateMatch = /(\d{4}-\d{2}-\d{2})/.exec(cols[4]);
    if (!VALID_MATURITY_RE.test(maturity)) violations.push(`Row ${checkedRows}: invalid maturity "${maturity}"`);
    if (!dateMatch?.[1]) { violations.push(`Row ${checkedRows}: missing YYYY-MM-DD in "${cols[4]}"`); continue; }
    const stampMs = Date.parse(`${dateMatch[1]}T00:00:00Z`);
    if (Number.isNaN(stampMs) || new Date(stampMs).toISOString().slice(0, 10) !== dateMatch[1]) {
      violations.push(`Row ${checkedRows}: invalid date "${dateMatch[1]}"`);
      continue;
    }
    if (/\b(?:Experimental|In Progress)\b/.test(maturity)) {
      const ageDays = (todayUtcMs - stampMs) / DAY_MS;
      if (ageDays > 14 || ageDays < -1) {
        violations.push(`Row ${checkedRows}: active item "${dateMatch[1]}" is ${ageDays.toFixed(1)}d from now`);
      }
    }
  }
  if (checkedRows === 0) violations.push('No Band 2 rows found in ROADMAP.md §3');
  return { ok: violations.length === 0, checkedRows, violations };
}

function parseUxShippedSubcommands(markdown) {
  const lines = markdown.replace(/\r\n/g, '\n').split('\n');
  let inSection = false;
  const cmds = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (/^###\s+5\.1\b/.test(line)) { inSection = true; continue; }
    if (!inSection) continue;
    if (/^#{1,3}\s+/.test(line) || (line.startsWith('> **') && line.includes('v1.6.0'))) break;
    if (!line.startsWith('|')) continue;
    const col1 = splitTableRow(line)[0] ?? '';
    if (!col1 || /^:?-+:?$/.test(col1) || col1 === '子命令') continue;
    for (const m of col1.matchAll(/`([^`]+)`/g)) {
      const tok = m[1].trim();
      const pcosMatch = /^pcos\s+([a-z][a-z0-9-]*)/.exec(tok);
      if (pcosMatch?.[1]) cmds.push(pcosMatch[1]);
      else if (/^[a-z][a-z0-9-]*$/.test(tok)) cmds.push(tok);
    }
  }
  return cmds;
}

function extractShellCommands(markdown) {
  const found = [];
  let fence = null;
  let inspect = false;
  for (const line of markdown.replace(/\r\n/g, '\n').split('\n')) {
    const trimmed = line.trim();
    const m = /^(`{3,}|~{3,})(.*)$/.exec(trimmed);
    if (fence) {
      if (m && m[1][0] === fence.char && m[1].length >= fence.len && /^\s*$/.test(m[2])) { fence = null; inspect = false; }
      else if (inspect && !trimmed.startsWith('#')) { const cmd = CLI_CMD_RE.exec(line); if (cmd?.[1]) found.push(cmd[1]); }
      continue;
    }
    if (m) {
      fence = { char: m[1][0], len: m[1].length };
      inspect = SHELL_FENCE_LANG_RE.test(m[2].trim().split(/\s+/)[0] ?? '');
    }
  }
  return found;
}

test('docs links, <source srcset>, CommonMark code spans, and GitHub heading anchors have 0 dead refs', () => {
  assert.equal(stripInlineCode('``a ` b`` [link](dead.md) `c`'), ' [link](dead.md) ');
  const files = collectPublicMarkdownFiles();
  assert.ok(files.length > 0, 'Expected public Markdown files to scan');
  const anchorCache = new Map();
  const errors = [];
  for (const absFile of files) {
    const rel = toRel(absFile);
    for (const target of extractLinkTargets(absFile)) {
      if (!target || EXTERNAL_SCHEME_RE.test(target)) continue;
      const hashIdx = target.indexOf('#');
      const rawPath = (hashIdx === -1 ? target : target.slice(0, hashIdx)).split('?')[0];
      const rawFrag = hashIdx === -1 ? '' : target.slice(hashIdx + 1);
      const targetAbs = rawPath ? path.resolve(path.dirname(absFile), safeDecode(rawPath)) : absFile;
      if (!fs.existsSync(targetAbs)) {
        errors.push(`${rel}: dead link target "${target}"`);
        continue;
      }
      if (rawFrag && targetAbs.endsWith('.md')) {
        const frag = safeDecode(rawFrag).toLowerCase();
        const anchors = extractAnchorsForFile(targetAbs, anchorCache);
        if (!anchors.has(frag)) errors.push(`${rel}: missing anchor "#${rawFrag}" in ${toRel(targetAbs)}`);
      }
    }
  }
  assert.deepEqual(errors, []);
});

test('root AGENTS.md stays within 45 physical lines', () => {
  const lines = countPhysicalLines(fs.readFileSync(path.join(REPO_ROOT, 'AGENTS.md'), 'utf8'));
  assert.ok(lines >= 1 && lines <= 45, `AGENTS.md physical lines (${lines}) must be 1..45`);
});

test('CLI subcommands and 5-tool Meta-MCP docs match runtime 1:1', async () => {
  let out = '';
  const code = await runCli(['--help', '--json'], { stdout: (s) => { out += s; }, stderr: () => {} });
  assert.equal(code, 0);
  const runtime = JSON.parse(out).data.subcommands;
  assert.equal(runtime.length, 17, `Expected 17 runtime subcommands, got ${runtime.length}`);

  const uxDoc = fs.readFileSync(path.join(REPO_ROOT, 'docs/03-UX-INTERACTION.md'), 'utf8');
  const col1Cmds = parseUxShippedSubcommands(uxDoc);
  assert.deepEqual([...new Set(col1Cmds)].sort(), [...new Set(runtime)].sort());

  const allowedShellCmds = new Set([...runtime, 'mcp', 'init-assets', 'help']);
  for (const rel of ['README.md', 'README.zh-CN.md', 'docs/INSTALL.md']) {
    const md = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    for (const cmd of extractShellCommands(md)) {
      assert.ok(allowedShellCmds.has(cmd), `${rel}: unknown CLI subcommand "${cmd}"`);
    }
  }

  assert.deepEqual([...MCP_TOOL_NAMES].sort(), [...EXPECTED_MCP_TOOLS].sort());
  assert.deepEqual(PCOS_MCP_TOOLS.map((t) => t.name).sort(), [...EXPECTED_MCP_TOOLS].sort());
  const seenTools = new Set();
  const knownTools = new Set(EXPECTED_MCP_TOOLS);
  for (const rel of ['README.md', 'README.zh-CN.md', 'docs/02-ARCHITECTURE.md', 'docs/03-UX-INTERACTION.md']) {
    const md = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    for (const m of md.matchAll(/\bpcos_[a-z0-9_]+\b/g)) {
      assert.ok(knownTools.has(m[0]), `${rel}: unknown MCP tool name "${m[0]}"`);
      seenTools.add(m[0]);
    }
  }
  assert.deepEqual([...seenTools].sort(), [...EXPECTED_MCP_TOOLS].sort());
});

test('Core 6 frontmatter contract and public visibility pass across governed docs', () => {
  const targets = [
    path.join(REPO_ROOT, 'ROADMAP.md'),
    ...walkMarkdown(path.join(REPO_ROOT, 'docs/adr')).filter((f) => /^ADR-.*\.md$/.test(path.basename(f))),
    ...walkMarkdown(path.join(REPO_ROOT, 'docs/plans')).filter((f) => /^(?:0001-|PLAN-).*\.md$/.test(path.basename(f))),
    ...walkMarkdown(path.join(REPO_ROOT, 'kits')).filter((f) => !/^kits\/(?:[^/]+\/)?README\.md$/.test(toRel(f))),
    ...walkMarkdown(path.join(REPO_ROOT, 'palace-template')),
    ...walkMarkdown(path.join(REPO_ROOT, 'examples/sample-palace')),
  ];
  const errors = [];
  for (const absPath of targets) {
    const rel = toRel(absPath);
    const { frontmatter } = splitFrontmatter(fs.readFileSync(absPath, 'utf8'));
    const fm = frontmatter ? { ...frontmatter } : frontmatter;
    const isLegacyPlan = /^docs\/plans\/(?:0001-|PLAN-000[2-9]-|PLAN-0010-)/.test(rel);
    if (isLegacyPlan && fm && (fm.status === 'completed' || fm.status === 'closed')) fm.status = 'archived';
    const check = validateCoreFrontmatter(fm);
    if (!check.ok) errors.push(`${rel}: ${check.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`);
    const adrMatch = /^docs\/adr\/ADR-(\d{4})-/.exec(rel);
    const planMatch = /^docs\/plans\/PLAN-(\d{4})-/.exec(rel);
    const needPublic = rel === 'ROADMAP.md' || (adrMatch && Number(adrMatch[1]) >= 3) || (planMatch && Number(planMatch[1]) >= 11);
    if (needPublic && fm?.visibility !== 'public') errors.push(`${rel}: expected visibility "public"`);
  }
  assert.deepEqual(errors, []);
});

test('ROADMAP 14-day stagnation rule and Optional Layer B/C boundaries hold', () => {
  const roadmap = fs.readFileSync(path.join(REPO_ROOT, 'ROADMAP.md'), 'utf8');
  assert.deepEqual(auditRoadmapAgenda(roadmap).violations, []);

  const synth = (date) => `## 3. Band 2\n| P | W | M | T | U |\n| :-: | :-- | :-: | :-- | :-- |\n| P0 | Item | \`Experimental\` | Scope | Plan · \`${date}\` |\n`;
  const anchorLateDayMs = Date.parse('2026-12-30T23:45:00Z');
  assert.equal(auditRoadmapAgenda(synth('2026-12-16'), anchorLateDayMs).ok, true);
  assert.equal(auditRoadmapAgenda(synth('2026-12-15'), anchorLateDayMs).ok, false);

  for (const rel of ['ROADMAP.md', 'README.md', 'docs/INSTALL.md']) {
    const md = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.match(md, /integrations\/obsidian/i, `${rel}: missing Layer B path mention`);
    assert.match(md, /integrations\/cataloging-workbench/i, `${rel}: missing Layer C path mention`);
    assert.match(md, /optional|可选/i, `${rel}: missing explicit optional boundary declaration`);
  }
});

test('full-repo ADR backflow check passes with 0 violations', () => {
  const res = checkAdrBackflow({ root_dir: REPO_ROOT });
  assert.equal(res.ok, true, res.summary);
  assert.equal(res.violations.length, 0, JSON.stringify(res.violations));
});

test('claims SSOT matches package version and anchors public docs and SVG parity', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const ssot = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/claims-ssot.json'), 'utf8'));
  assert.equal(ssot.schema_version, 1);
  assert.equal(ssot.release_version, pkg.version);

  const linuxSla4 = ssot.linux_ci.sla4_display;
  const linuxSla4Raw = `${ssot.linux_ci.sla4_search_p95_ms} ms`;
  const winSla4 = ssot.windows_local.sla4_display;
  const coldTokens = String(ssot.linux_ci.sla5_cold_start_tokens);
  const retiredRe = /2\.19\s*ms|\b649t\b|\b649\s+tokens\b|18\.0[×x]|0\.33\s*ms|1\.40\s*ms|7\.31\s*ms/i;
  const metricDocs = ['README.md', 'README.zh-CN.md', 'docs/site/index.html', 'docs/COMPARISONS.md', 'benchmarks/README.md'];

  for (const rel of [...metricDocs, 'docs/site/i18n-data.js', 'docs/site/i18n-sandbox.js']) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    if (metricDocs.includes(rel)) {
      assert.ok(text.includes(linuxSla4) || text.includes(linuxSla4Raw), `${rel}: missing SSOT Linux SLA-4`);
      assert.ok(text.includes(winSla4), `${rel}: missing SSOT Windows SLA-4 (${winSla4})`);
      assert.ok(text.includes(coldTokens), `${rel}: missing SSOT cold-start tokens (${coldTokens})`);
    }
    assert.doesNotMatch(text, retiredRe, `${rel}: contains retired metric claim`);
  }

  for (const relDir of ['docs/assets', 'docs/site/assets']) {
    for (const name of fs.readdirSync(path.join(REPO_ROOT, relDir)).filter((f) => f.endsWith('.svg'))) {
      const svg = fs.readFileSync(path.join(REPO_ROOT, relDir, name), 'utf8');
      assert.doesNotMatch(svg, /v\d+\.\d+\.\d+/i, `${relDir}/${name}: hardcoded version forbidden`);
      assert.doesNotMatch(svg, /\d+\.\d+\s*ms/i, `${relDir}/${name}: volatile ms decimal forbidden`);
    }
  }
  for (const hero of ['hero-dark.svg', 'hero-light.svg']) {
    const a = fs.readFileSync(path.join(REPO_ROOT, 'docs/assets', hero));
    const b = fs.readFileSync(path.join(REPO_ROOT, 'docs/site/assets', hero));
    assert.equal(a.equals(b), true, `${hero}: docs/assets and docs/site/assets must match byte-for-byte`);
  }
});

test('Wave 3 Architecture C narrative, transparency boundaries, and estimate labels hold', () => {
  const ssot = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/claims-ssot.json'), 'utf8'));
  const extDocsRe = new RegExp(`\\b${ssot.ext003_accuracy.corpus_docs}\\b`);
  const bucketTokens = Object.values(ssot.ext003_accuracy.buckets).map((b) => `n=${b.n}`);
  const winCiRecall = `${ssot.proactive_recall.win_ci_p95_ms} ms`;
  const winLocalRecall = `${ssot.proactive_recall.win_local_p95_ms} ms`;
  const metricDocs = ['README.md', 'README.zh-CN.md', 'docs/site/index.html', 'docs/COMPARISONS.md', 'benchmarks/README.md'];
  const hypeRe = /(?:24\.3|8\.4|18(?:\.0)?)\s*[×x]/i;

  for (const rel of metricDocs) {
    const text = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.ok(text.includes(winCiRecall), `${rel}: missing SSOT proactive recall Win CI (${winCiRecall})`);
    assert.ok(text.includes(winLocalRecall), `${rel}: missing SSOT proactive recall Win local (${winLocalRecall})`);
    assert.match(text, extDocsRe, `${rel}: missing SSOT EXT-003 corpus_docs (${ssot.ext003_accuracy.corpus_docs})`);
    for (const token of bucketTokens) {
      assert.match(text, new RegExp(`\\b${token}\\b`), `${rel}: missing SSOT EXT-003 sample size "${token}"`);
    }
  }
  for (const rel of ['README.md', 'README.zh-CN.md']) {
    const md = fs.readFileSync(path.join(REPO_ROOT, rel), 'utf8');
    assert.doesNotMatch(md, hypeRe, `${rel}: self-referential speedup multiplier forbidden`);
    for (const token of ['PalaceKernel', 'pcos_*', '--accuracy-only', '22.5', 'Linux CI']) {
      assert.ok(md.includes(token), `${rel}: missing required transparency token "${token}"`);
    }
    assert.match(md, /no vector|无向量|不做向量/i, `${rel}: missing explicit non-vector boundary`);
  }

  const comparisons = fs.readFileSync(path.join(REPO_ROOT, 'docs/COMPARISONS.md'), 'utf8');
  assert.doesNotMatch(comparisons, hypeRe, 'docs/COMPARISONS.md: speedup hype multiplier forbidden');
  assert.match(comparisons, /estimated\s*\(not benchmarked\)/i, 'docs/COMPARISONS.md: missing competitor estimate disclaimer');
  assert.match(comparisons, /estimated,\s*not benchmarked/i, 'docs/COMPARISONS.md: missing cell-level estimate labels');

  const benchReadme = fs.readFileSync(path.join(REPO_ROOT, 'benchmarks/README.md'), 'utf8');
  assert.doesNotMatch(benchReadme, hypeRe, 'benchmarks/README.md: speedup hype multiplier forbidden');
  assert.ok(benchReadme.includes('39.275 ms') && benchReadme.includes('53.75 ms'), 'benchmarks/README.md: keep raw v1.4.1 baseline refs');

  const contrib = fs.readFileSync(path.join(REPO_ROOT, 'CONTRIBUTING.md'), 'utf8');
  assert.ok(contrib.startsWith('# Contributing to PalaceKernel'), 'CONTRIBUTING.md: must use PalaceKernel title');
});
