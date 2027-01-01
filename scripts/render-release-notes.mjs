import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rewriteMarkdownUrls, upgradeRepoSlug, walkOutsideFences } from './markdown-links.mjs';

const DEFAULT_REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_REPO_SLUG = 'damonless/palacekernel';
const META_LINE_RE = /^- \*\*[^*\n]+\*\*:/;

function extractHighlights(rewritten, summary, repoSlug) {
  let inSection = false;
  let done = false;
  const items = [];
  walkOutsideFences(rewritten, (chunk) => {
    if (done) return chunk;
    for (const line of chunk.split('\n')) {
      if (!inSection) { if (/^##\s+1\./.test(line)) inSection = true; continue; }
      if (/^##\s/.test(line)) { done = true; break; }
      const m = /^\d+\.\s+\*\*(.+?)\*\*/.exec(line);
      if (!m) continue;
      const clean = m[1]
        .replace(/\s*\([^)]*(?:AC-|DEF-|EXT-|SBX-|Wave\s+\d|PLAN-|ADR-)[^)]*\)/gi, '')
        .replace(/`(?:DEF|EXT|AC|SBX|PLAN|ADR)-\d+[A-Za-z0-9-]*`/gi, '')
        .replace(/\s{2,}/g, ' ').replace(/\s+,/g, ',').replace(/,\s*(&|and\b)/gi, ' $1')
        .replace(/^[,\s·+]+|[,\s·+]+$/g, '').trim();
      if (clean) items.push(`- ${clean}`);
    }
    return chunk;
  });
  return items.length > 0 ? items : (summary ? [upgradeRepoSlug(summary, repoSlug).replace(/\bPCOS\b/g, 'PalaceKernel')] : []);
}

function foldLeadingMetadata(rewritten) {
  const trimmed = rewritten.trimStart();
  const lines = trimmed.split('\n');
  const splitIdx = lines.findIndex((l) => /^---\s*$/.test(l));
  if (splitIdx <= 0) return trimmed;
  const nonEmpty = lines.slice(0, splitIdx).filter((l) => l.trim().length > 0);
  if (nonEmpty.length === 0 || !nonEmpty.every((l) => META_LINE_RE.test(l))) return trimmed;
  const meta = lines.slice(0, splitIdx).join('\n').trim();
  const rest = lines.slice(splitIdx).join('\n').trimStart();
  return `<details>\n<summary>Release Commits & Governance Anchors</summary>\n\n${meta}\n\n</details>\n\n${rest}`;
}

export function renderReleaseNotes({ releaseFilePath, version, repoSlug = DEFAULT_REPO_SLUG, repoRoot = DEFAULT_REPO_ROOT }) {
  const absFile = path.resolve(releaseFilePath);
  const absRoot = path.resolve(repoRoot);
  const baseDir = path.dirname(absFile);
  const raw = fs.readFileSync(absFile, 'utf8').replace(/\r\n/g, '\n');
  const fmMatch = /^---\n([\s\S]*?)\n---\n*/.exec(raw);
  const summary = fmMatch ? /^summary:\s*(.+)$/m.exec(fmMatch[1])?.[1]?.trim().replace(/^(['"])(.*)\1$/, '$2') : '';
  const body = (fmMatch ? raw.slice(fmMatch[0].length) : raw).replace(/^\s+/, '').replace(/^#\s+[^\n]*(?:\n|$)/, '').replace(/^\n+/, '');
  let hasHighlights = false;
  const rewritten = rewriteMarkdownUrls(body, {
    version,
    repoSlug,
    mapRelativePath: (pathPart) => {
      const rel = path.relative(absRoot, path.resolve(baseDir, pathPart)).replace(/\\/g, '/');
      return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
    },
    onChunk: (chunk) => { if (/^##\s+Highlights\b/m.test(chunk)) hasHighlights = true; },
  });
  const folded = foldLeadingMetadata(rewritten);
  if (hasHighlights) return `${folded.trimEnd()}\n`;
  const [owner, repo] = repoSlug.split('/');
  const highlights = [
    '## Highlights', '', ...extractHighlights(rewritten, summary, repoSlug), '',
    '**Quickstart**: `npx -y palacekernel init --dir ./my-palace`  ',
    `**Showcase**: https://${owner}.github.io/${repo}/`, '',
  ].join('\n');
  return `${highlights}\n${folded.trimEnd()}\n`;
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-release-notes-'));
  try {
    const relPath = path.join(tmpDir, 'docs', 'releases', 'RELEASE-v1.6.0.md');
    fs.mkdirSync(path.dirname(relPath), { recursive: true });
    const fixture = [
      '---', 'summary: PCOS fallback summary.', '---', '# Duplicate Release Title', '',
      '- **Step 0 Spec Commit**: `abc1234`',
      '- **Anchors**: [`PLAN-0011`](../plans/PLAN-0011.md) · [notes](./notes.md#sec) · <img src="../assets/x.png#gh-dark-mode-only" /> · https://github.com/damonless/Personal-Cognitive-OS/issues', '', '---', '',
      '## 1. Key Capabilities', '',
      '1. **Fast Search, `DEF-043` Fix (`AC-25` · Wave 1)**: details.',
      '```md', '## Fake Heading', '```',
      '2. **One-Click MCP Config (`AC-26` · Wave 2)**: `https://github.com/damonless/Personal-Cognitive-OS`.', '',
    ].join('\n');
    fs.writeFileSync(relPath, fixture, 'utf8');
    const out = renderReleaseNotes({ releaseFilePath: relPath, version: '1.6.0', repoRoot: tmpDir });
    const detailsIdx = out.indexOf('<details>');
    assert.equal(out.startsWith('# '), false, 'Output must not start with H1');
    assert.equal(out.includes('](../') || out.includes('](./'), false, 'Output must contain 0 relative links');
    assert.ok(detailsIdx > 0 && !out.slice(0, detailsIdx).includes('Step 0 Spec Commit'), 'Metadata must be folded');
    assert.equal(out.slice(0, detailsIdx).includes('- Fast Search, Fix\n- One-Click MCP Config\n'), true);
    assert.equal(out.includes('https://github.com/damonless/palacekernel/blob/v1.6.0/docs/plans/PLAN-0011.md'), true);
    assert.equal(out.includes('https://github.com/damonless/palacekernel/blob/v1.6.0/docs/releases/notes.md#sec'), true);
    assert.equal(out.includes('https://raw.githubusercontent.com/damonless/palacekernel/v1.6.0/docs/assets/x.png#gh-dark-mode-only'), true);
    assert.equal(out.includes('`https://github.com/damonless/Personal-Cognitive-OS`'), true);
    assert.equal(out.includes('npx -y palacekernel init --dir ./my-palace'), true);
    assert.equal(fs.readFileSync(relPath, 'utf8'), fixture, 'Source file must remain untouched');
    const noHr = path.join(tmpDir, 'docs', 'releases', 'NO-HR.md');
    fs.writeFileSync(noHr, '# Title\n\n- **Breaking**: Keep visible.\n\n## 1. Notes\n\n1. **Item One**: ok.\n', 'utf8');
    assert.equal(renderReleaseNotes({ releaseFilePath: noHr, version: '1.6.0', repoRoot: tmpDir }).includes('<details>'), false);
    process.stdout.write('[render-release-notes] self-test passed\n');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function runCli() {
  const args = process.argv.slice(2);
  if (args.includes('--self-test')) { runSelfTest(); return; }
  const getFlag = (name) => { const i = args.indexOf(name); return i !== -1 ? args[i + 1] : undefined; };
  const [file, version, outPath] = [getFlag('--file'), getFlag('--version'), getFlag('--out')];
  if (!file || !version) { process.stderr.write('Usage: node scripts/render-release-notes.mjs --file <path> --version <x.y.z> [--out <path>] [--self-test]\n'); process.exit(1); }
  const rendered = renderReleaseNotes({ releaseFilePath: file, version });
  if (outPath) { fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true }); fs.writeFileSync(path.resolve(outPath), rendered, 'utf8'); }
  else process.stdout.write(rendered);
}

const realOrAbs = (p) => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };
const [argvMain, selfMain] = [process.argv[1] ? realOrAbs(process.argv[1]) : '', realOrAbs(fileURLToPath(import.meta.url))];
if (argvMain && (process.platform === 'win32' ? argvMain.toLowerCase() === selfMain.toLowerCase() : argvMain === selfMain)) runCli();
