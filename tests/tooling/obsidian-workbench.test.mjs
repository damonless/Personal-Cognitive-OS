import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCoreFrontmatter } from '@pcos/contracts';
import { splitFrontmatter } from '@pcos/palace-fs';
import { applyObsidianPreset } from '../../integrations/obsidian/scripts/apply-obsidian-preset.mjs';
import { installObsidianSkills } from '../../integrations/obsidian/scripts/install-obsidian-skills.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const OBS_ROOT = path.join(REPO_ROOT, 'integrations', 'obsidian');
const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
const writeJson = (p, d) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, `${JSON.stringify(d, null, 2)}\n`, 'utf8'); };
const runGit = (cwd, args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const withTempDir = (prefix, fn) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), prefix)); try { return fn(d); } finally { fs.rmSync(d, { recursive: true, force: true }); } };
const assertCoreFlags = (core) => {
  for (const k of ['templates', 'sync', 'daily-notes']) assert.equal(core[k], false);
  for (const k of ['bases', 'canvas', 'properties', 'bookmarks']) assert.equal(core[k], true);
};
function parseScalar(raw) {
  const s = raw.trim();
  if ((s.startsWith("'") && s.endsWith("'")) || (s.startsWith('"') && s.endsWith('"'))) return s.slice(1, -1);
  return s === 'true' || s === 'false' ? s === 'true' : s === 'null' ? null : /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : s;
}
function parseBlockYaml(text) {
  const rows = text.replace(/\r\n/g, '\n').split('\n').map((l) => l.replace(/\s+#.*$/, ''))
    .filter((l) => l.trim() && !l.trim().startsWith('#'))
    .map((l) => { if (l.startsWith('\t')) throw new Error('YAML tabs not allowed'); return { indent: l.length - l.trimStart().length, text: l.trimStart() }; });
  let i = 0;
  const parseMap = (obj, base, min) => {
    while (i < rows.length && rows[i].indent >= min && !rows[i].text.startsWith('- ')) {
      const m = /^([^:]+):(?:\s+(.*))?$/.exec(rows[i].text);
      if (!m) throw new Error(`Invalid YAML line: ${rows[i].text}`);
      const cur = rows[i++].indent;
      obj[m[1].trim()] = m[2]?.trim() ? parseScalar(m[2]) : parseNode(cur + 1);
      if (base !== null && cur !== base) break;
    }
    return obj;
  };
  function parseNode(min) {
    if (i >= rows.length || rows[i].indent < min) return null;
    if (!rows[i].text.startsWith('- ')) return parseMap({}, rows[i].indent, rows[i].indent);
    const arr = [], base = rows[i].indent;
    while (i < rows.length && rows[i].indent === base && rows[i].text.startsWith('- ')) {
      const rest = rows[i++].text.slice(2).trim();
      const kv = !/^['"]/.test(rest) && /^([^:]+):(?:\s+(.*))?$/.exec(rest);
      arr.push(kv ? parseMap({ [kv[1].trim()]: kv[2]?.trim() ? parseScalar(kv[2]) : parseNode(base + 3) }, null, base + 2) : (rest ? parseScalar(rest) : parseNode(base + 1)));
    }
    return arr;
  }
  const res = parseNode(0);
  assert.equal(i, rows.length, 'Unparsed trailing YAML rows');
  return res;
}
async function renderTemplater(src, tp) {
  let code = 'let __out = "";\n', pos = 0;
  for (const m of src.matchAll(/<%([*=]?)([\s\S]*?)([-_]?)%>/g)) {
    if (m.index > pos) code += `__out += ${JSON.stringify(src.slice(pos, m.index))};\n`;
    code += m[1] === '*' ? `${m[2]}\n` : `__out += String(${m[2].trim()});\n`;
    pos = m.index + m[0].length;
    if (m[3] === '-') { if (src[pos] === '\r') pos += 1; if (src[pos] === '\n') pos += 1; }
  }
  if (pos < src.length) code += `__out += ${JSON.stringify(src.slice(pos))};\n`;
  return new AsyncFn('tp', `${code}return __out;`)(tp);
}

test('obsidian presets, canvas, base view, and template gitignore integrity', () => {
  assert.deepEqual(readJson(path.join(OBS_ROOT, 'presets', 'community-plugins.json')), ['dataview', 'obsidian-git', 'omnisearch', 'templater-obsidian']);
  assertCoreFlags(readJson(path.join(OBS_ROOT, 'presets', 'core-plugins.json')));
  const canvas = readJson(path.join(OBS_ROOT, 'bases', 'palace-overview.canvas'));
  assert.equal(Array.isArray(canvas.nodes) && canvas.nodes.length > 0 && Array.isArray(canvas.edges) && canvas.edges.length > 0, true);
  const ids = new Set(), nodeIds = new Set();
  for (const n of canvas.nodes) { assert.match(n.id, /^[0-9a-f]{16}$/); assert.equal(ids.has(n.id), false); ids.add(n.id); nodeIds.add(n.id); }
  for (const e of canvas.edges) { assert.match(e.id, /^[0-9a-f]{16}$/); assert.equal(ids.has(e.id), false); ids.add(e.id); assert.equal(nodeIds.has(e.fromNode) && nodeIds.has(e.toNode), true); }
  const base = parseBlockYaml(fs.readFileSync(path.join(OBS_ROOT, 'bases', 'palace-dashboard.base'), 'utf8'));
  assert.equal(Boolean(base.filters && base.properties) && Array.isArray(base.views) && base.views.length === 4, true);
  assert.equal(fs.readFileSync(path.join(REPO_ROOT, 'palace-template', '.gitignore'), 'utf8').split(/\r?\n/).map((l) => l.trim()).includes('.obsidian/graph.json'), true);
});

test('applyObsidianPreset supports dry-run, safe live merge, and graph idempotency', () => {
  withTempDir('pcos-obs-preset-', (vault) => {
    const dry = applyObsidianPreset({ palace: vault, dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.changes.length > 0, true);
    assert.deepEqual(fs.readdirSync(vault), []);
    writeJson(path.join(vault, '.obsidian', 'core-plugins.json'), { templates: true, sync: true, 'daily-notes': true, bases: false });
    writeJson(path.join(vault, '.obsidian', 'appearance.json'), { theme: 'obsidian', cssTheme: 'Minimal', enabledCssSnippets: ['user-custom'] });
    applyObsidianPreset({ palace: vault });
    assertCoreFlags(readJson(path.join(vault, '.obsidian', 'core-plugins.json')));
    assert.deepEqual(readJson(path.join(vault, '.obsidian', 'community-plugins.json')), ['dataview', 'obsidian-git', 'omnisearch', 'templater-obsidian']);
    const appear = readJson(path.join(vault, '.obsidian', 'appearance.json'));
    assert.equal(appear.cssTheme, 'Minimal');
    assert.deepEqual(appear.enabledCssSnippets, ['user-custom', 'pcos-palace-workbench']);
    for (const rel of ['.obsidian/snippets/pcos-palace-workbench.css', '00-Atlas/palace-dashboard.base', '00-Atlas/palace-overview.canvas']) assert.equal(fs.existsSync(path.join(vault, rel)), true);
    assert.equal(fs.readFileSync(path.join(vault, '.gitignore'), 'utf8').split('\n').map((l) => l.trim()).includes('.obsidian/graph.json'), true);
    const graphPath = path.join(vault, '.obsidian', 'graph.json');
    const presetGraph = readJson(path.join(OBS_ROOT, 'presets', 'graph-preset.json'));
    writeJson(graphPath, { ...readJson(graphPath), scale: 0.42 });
    const idem = applyObsidianPreset({ palace: vault });
    assert.equal(idem.changes.some((c) => c.path === '.obsidian/graph.json' && c.status === 'preserved'), true);
    assert.equal(readJson(graphPath).scale, 0.42);
    applyObsidianPreset({ palace: vault, forceGraph: true });
    assert.equal(readJson(graphPath).scale, presetGraph.scale);
  });
});

test('installObsidianSkills verifies manifest dry-run, offline physical install, and ref mismatch rejection', () => {
  const dry = installObsidianSkills({ dryRun: true, target: path.join(os.tmpdir(), 'pcos-unused-skills') });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.packs.length, 3);
  assert.equal(dry.packs.reduce((sum, p) => sum + p.skills.length, 0), 12);

  withTempDir('pcos-obs-skills-', (tmp) => {
    const repo = path.join(tmp, 'pack-repo'), target = path.join(tmp, 'target-skills'), manifestPath = path.join(tmp, 'manifest.json');
    fs.mkdirSync(path.join(repo, 'skills', 'demo-skill'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'skills', 'demo-skill', 'SKILL.md'), '# Demo Skill\n', 'utf8');
    for (const args of [['init'], ['config', 'user.email', 'test@example.invalid'], ['config', 'user.name', 'Test User'], ['add', '.'], ['commit', '-m', 'init skill']]) {
      runGit(repo, args);
    }
    const headSha = runGit(repo, ['rev-parse', 'HEAD']);
    const pack = (ref) => ({ schema_version: 1, packs: [{ id: 'demo-pack', repo: 'https://example.invalid/demo.git', ref, source_subdir: 'skills', skills: ['demo-skill'] }] });
    writeJson(manifestPath, pack(headSha));
    const res = installObsidianSkills({ manifest: manifestPath, target, sourceMap: { 'demo-pack': repo } });
    assert.deepEqual(res.installedSkills, ['demo-skill']);
    assert.equal(fs.lstatSync(path.join(target, 'demo-skill')).isSymbolicLink(), false);
    assert.equal(fs.existsSync(path.join(target, 'demo-skill', 'SKILL.md')), true);
    const lock = readJson(path.join(target, '.pcos-obsidian-skills-lock.json'));
    assert.equal(lock.schema_version, 1);
    assert.equal(lock.packs[0].ref, headSha);

    writeJson(manifestPath, pack('0'.repeat(40)));
    assert.throws(() => installObsidianSkills({ manifest: manifestPath, target, sourceMap: { 'demo-pack': repo } }));
  });
});

test('all 8 palace templates render cleanly with Templater and pass CoreFrontmatter validation', async () => {
  const tplDir = path.join(REPO_ROOT, 'palace-template', '95-Templates');
  const tplFiles = fs.readdirSync(tplDir).filter((f) => /^tpl-.*\.md$/.test(f)).sort();
  assert.equal(tplFiles.length, 8);
  const cases = [{ title: '中文测试笔记标题', folder: 'notes' }, { title: '混合 Title 123', folder: 'notes' }, { title: 'Quoted "Title" \\ test', folder: 'notes' }];
  for (const file of tplFiles) {
    const raw = fs.readFileSync(path.join(tplDir, file), 'utf8');
    const fileCases = file === 'tpl-project-state.md' ? [...cases, { title: 'PROJECT_STATE', folder: '中文项目' }] : cases;
    for (const c of fileCases) {
      const rendered = await renderTemplater(raw, {
        file: { title: c.title, folder: (includePath) => (assert.equal(includePath, false), c.folder) },
        date: { now: (fmt) => (fmt === 'YYYYMMDD' ? '20261209' : '2026-12-09') },
      });
      assert.equal(rendered.startsWith('---\n'), true, `${file} must start with frontmatter`);
      for (const bad of ['<%', '%>', 'undefined', '[object Promise]']) assert.equal(rendered.includes(bad), false, `${file} leaked ${bad}`);
      const { frontmatter } = splitFrontmatter(rendered);
      assert.notEqual(frontmatter, null, `${file} failed splitFrontmatter`);
      const validated = validateCoreFrontmatter(frontmatter);
      assert.equal(validated.ok, true, `${file} failed validation: ${JSON.stringify(validated.issues)}`);
      if (file === 'tpl-project-state.md' && c.folder === '中文项目') assert.equal(frontmatter.title.includes('中文项目'), true);
    }
  }
});
