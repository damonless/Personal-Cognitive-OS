#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', '.pcos', '.agents', '.venv', 'venv']);

function walkMarkdownFiles(rootDir) {
  const results = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.has(entry.name)) stack.push(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        results.push(path.join(dir, entry.name));
      }
    }
  }
  return results.sort();
}

function unquoteScalar(raw) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).trim();
  }
  return s;
}

function parseInlineList(raw) {
  const inner = raw.trim().slice(1, -1).trim();
  if (!inner) return [];
  return inner.split(',').map((item) => unquoteScalar(item)).filter(Boolean);
}

function parseFrontmatterBlock(content) {
  const normalized = content.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n')) return { fm: {}, body: normalized };
  const endIdx = normalized.indexOf('\n---\n', 4);
  if (endIdx === -1) return { fm: {}, body: normalized };
  const lines = normalized.slice(4, endIdx).split('\n');
  const fm = {};
  let activeListKey = null;
  for (const line of lines) {
    const itemMatch = /^\s*-\s+(.+)$/.exec(line);
    if (itemMatch && activeListKey) {
      fm[activeListKey].push(unquoteScalar(itemMatch[1]));
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      activeListKey = null;
      continue;
    }
    const key = kv[1];
    const val = (kv[2] ?? '').trim();
    if (val === '') {
      fm[key] = [];
      activeListKey = key;
    } else if (val.startsWith('[') && val.endsWith(']')) {
      fm[key] = parseInlineList(val);
      activeListKey = null;
    } else {
      fm[key] = unquoteScalar(val);
      activeListKey = null;
    }
  }
  return { fm, body: normalized.slice(endIdx + 5) };
}

function slugifyHeading(text) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[`*_~]/g, '')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function extractAnchors(body) {
  const anchors = new Set();
  for (const m of body.matchAll(/<a\s+(?:id|name)=["']([^"']+)["'][^>]*>/gi)) {
    if (m[1]) anchors.add(m[1].toLowerCase());
  }
  let fence = null;
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    const fenceMatch = /^(`{3,}|~{3,})/.exec(trimmed);
    if (fence) {
      if (fenceMatch && fenceMatch[1][0] === fence.char && fenceMatch[1].length >= fence.len && /^\s*$/.test(trimmed.slice(fenceMatch[1].length))) {
        fence = null;
      }
      continue;
    }
    if (fenceMatch) {
      fence = { char: fenceMatch[1][0], len: fenceMatch[1].length };
      continue;
    }
    const h = /^#{1,6}\s+(.+)$/.exec(trimmed);
    if (!h?.[1]) continue;
    const slug = slugifyHeading(h[1]);
    if (slug) anchors.add(slug);
    const cleanHeading = h[1].trim().replace(/^[*_`~]+/, '').trim();
    const secMatch = /^(\d+(?:\.\d+)*)(?:\.(?!\d)|\s|$|[、：:])/.exec(cleanHeading);
    if (secMatch?.[1]) anchors.add(secMatch[1].toLowerCase());
    for (const tok of h[1].matchAll(/(?:§\d+(?:\.\d+)*|\b(?:[QH]\d+|D\d+|AC-\d+|S\d+)\b)/gi)) {
      anchors.add(tok[0].toLowerCase());
    }
  }
  for (const tok of body.matchAll(/(?:§\d+(?:\.\d+)*|\b(?:[QH]\d+|D\d+|AC-\d+)\b)/g)) {
    anchors.add(tok[0].toLowerCase());
  }
  return anchors;
}

function normalizeDocId(ref) {
  const clean = ref.trim();
  const colonIdx = clean.indexOf(':');
  return colonIdx === -1 ? clean : clean.slice(colonIdx + 1);
}

function hasBackReference(specDoc, adrDoc) {
  const adrId = adrDoc.id.toLowerCase();
  const haystack = `${specDoc.raw}\n${specDoc.body}`.toLowerCase();
  if (haystack.includes(adrId)) return true;
  const numMatch = /adr[-_]?(\d{3,4})/i.exec(adrDoc.id);
  if (numMatch?.[1]) {
    const codeRe = new RegExp(`\\badr[-_\\s]?0*${Number(numMatch[1])}\\b`, 'i');
    if (codeRe.test(haystack)) return true;
  }
  const stem = path.basename(adrDoc.relPath, '.md').toLowerCase();
  return stem.length >= 4 && haystack.includes(stem);
}

function isUnderDir(targetAbs, dirAbs) {
  const normTarget = process.platform === 'win32' ? targetAbs.toLowerCase() : targetAbs;
  const normDir = process.platform === 'win32' ? dirAbs.toLowerCase() : dirAbs;
  return normTarget === normDir || normTarget.startsWith(`${normDir}${path.sep}`);
}

function loadDocs(rootDir, adrDir, prdDir) {
  const files = walkMarkdownFiles(rootDir);
  const docs = [];
  for (const absPath of files) {
    const relPath = path.relative(rootDir, absPath).replace(/\\/g, '/');
    const raw = fs.readFileSync(absPath, 'utf8');
    const { fm, body } = parseFrontmatterBlock(raw);
    const id = typeof fm.id === 'string' && fm.id ? fm.id : path.basename(absPath, '.md');
    const docType = typeof fm.type === 'string' ? fm.type : '';
    const causedBy = Array.isArray(fm.caused_by) ? fm.caused_by.filter(Boolean) : [];
    const inAdrDir = adrDir ? isUnderDir(absPath, adrDir) : true;
    const inPrdDir = prdDir ? isUnderDir(absPath, prdDir) : true;
    docs.push({
      id,
      type: docType,
      relPath,
      raw,
      body,
      causedBy,
      anchors: extractAnchors(body),
      inAdrScope: inAdrDir && docType === 'adr',
      inSpecScope: inPrdDir && (docType === 'prd' || docType === 'delta-spec'),
    });
  }
  return docs;
}

export function checkAdrBackflow(args) {
  const rootDir = path.resolve(String(args.root_dir || ''));
  if (!args.root_dir || !fs.existsSync(rootDir) || !fs.statSync(rootDir).isDirectory()) {
    throw new Error(`Invalid or missing root_dir: ${args.root_dir ?? '(empty)'}`);
  }
  const adrDir = args.adr_dir ? path.resolve(rootDir, String(args.adr_dir)) : null;
  const prdDir = args.prd_dir ? path.resolve(rootDir, String(args.prd_dir)) : null;
  const strictBackref = args.strict_backref !== false;

  const docs = loadDocs(rootDir, adrDir, prdDir);
  const byId = new Map(docs.map((d) => [d.id, d]));
  const adrs = docs.filter((d) => d.inAdrScope);
  const specs = docs.filter((d) => d.inSpecScope);
  const edges = [];
  const violations = [];

  for (const adr of adrs) {
    for (const ref of adr.causedBy) {
      const hashIdx = ref.indexOf('#');
      const rawDocRef = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
      const anchor = hashIdx === -1 ? '' : ref.slice(hashIdx + 1).trim();
      const targetId = normalizeDocId(rawDocRef);
      const targetDoc = byId.get(targetId);

      if (!targetDoc) {
        violations.push({ code: 'dangling_caused_by_doc', adr_id: adr.id, adr_path: adr.relPath, target_ref: ref });
        continue;
      }
      if (anchor && !targetDoc.anchors.has(anchor.toLowerCase())) {
        violations.push({
          code: 'missing_prd_anchor',
          adr_id: adr.id,
          adr_path: adr.relPath,
          target_ref: ref,
          target_path: targetDoc.relPath,
        });
        continue;
      }
      const hasBackref = hasBackReference(targetDoc, adr);
      if (strictBackref && !hasBackref) {
        violations.push({
          code: 'missing_prd_backref',
          adr_id: adr.id,
          adr_path: adr.relPath,
          target_ref: ref,
          target_path: targetDoc.relPath,
        });
        continue;
      }
      edges.push({ adr_id: adr.id, target_id: targetDoc.id, anchor: anchor || null, bidirectional: hasBackref });
    }
  }

  return {
    ok: violations.length === 0,
    root_dir: rootDir,
    scanned_docs: docs.length,
    adr_count: adrs.length,
    spec_count: specs.length,
    backflow_edges: edges,
    violations,
    summary: `Scanned ${docs.length} docs (${adrs.length} ADRs, ${specs.length} specs); ${edges.length} valid backflow edge(s), ${violations.length} violation(s).`,
  };
}

function writeTestDoc(dir, relPath, content) {
  const abs = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-adr-backflow-test-'));
  try {
    const cleanDir = path.join(tmp, 'clean');
    writeTestDoc(cleanDir, 'adr/0001-clean.md', '---\nid: adr-0001-clean\ntype: adr\ncaused_by: []\n---\n# ADR-0001\n');
    const r1 = checkAdrBackflow({ root_dir: cleanDir });
    if (!r1.ok || r1.violations.length !== 0) throw new Error('Vector 1 (clean ADR) failed');

    const validDir = path.join(tmp, 'valid');
    writeTestDoc(
      validDir,
      'prd.md',
      '---\nid: demo-prd\ntype: prd\n---\n# Demo PRD\n\n## Sec Storage\n\nUpdated per `adr-0001-storage`.\n'
    );
    writeTestDoc(
      validDir,
      'adr/0001-storage.md',
      '---\nid: adr-0001-storage\ntype: adr\ncaused_by:\n  - demo-prd#sec-storage\n---\n# ADR-0001\n'
    );
    const r2 = checkAdrBackflow({ root_dir: validDir });
    if (!r2.ok || r2.backflow_edges.length !== 1) throw new Error('Vector 2 (bidirectional backflow) failed');

    const danglingDir = path.join(tmp, 'dangling');
    writeTestDoc(danglingDir, 'adr.md', '---\nid: adr-2\ntype: adr\ncaused_by: [missing-prd#x]\n---\n# ADR\n');
    const r3 = checkAdrBackflow({ root_dir: danglingDir });
    if (r3.ok || r3.violations[0]?.code !== 'dangling_caused_by_doc') throw new Error('Vector 3 (dangling doc) failed');

    const anchorDir = path.join(tmp, 'bad-anchor');
    writeTestDoc(anchorDir, 'prd.md', '---\nid: demo-prd\ntype: prd\n---\n# Demo\n');
    writeTestDoc(anchorDir, 'adr.md', '---\nid: adr-3\ntype: adr\ncaused_by: [demo-prd#nope]\n---\n# ADR\n');
    const r4 = checkAdrBackflow({ root_dir: anchorDir });
    if (r4.ok || r4.violations[0]?.code !== 'missing_prd_anchor') throw new Error('Vector 4 (missing anchor) failed');

    const oneWayDir = path.join(tmp, 'one-way');
    writeTestDoc(oneWayDir, 'prd.md', '---\nid: demo-prd\ntype: prd\n---\n# Demo\n\n## Sec Storage\nNo backref.\n');
    writeTestDoc(
      oneWayDir,
      'adr.md',
      '---\nid: adr-0004-oneway\ntype: adr\ncaused_by: [demo-prd#sec-storage]\n---\n# ADR\n'
    );
    const r5 = checkAdrBackflow({ root_dir: oneWayDir });
    if (r5.ok || r5.violations[0]?.code !== 'missing_prd_backref') throw new Error('Vector 5 (missing backref) failed');

    const numericDir = path.join(tmp, 'numeric');
    writeTestDoc(
      numericDir,
      'prd.md',
      [
        '---',
        'id: num-prd',
        'type: prd',
        '---',
        '# Numeric PRD',
        '',
        '## 4. Ring Isolation',
        'Backref adr-0006-num.',
        '',
        '### 3.2 Essence Distillation',
        'Backref adr-0006-num.',
        '',
        '## 2026-12-30 Release Note',
        'Date heading must not emit 2026.',
        '',
        '```md',
        '# 9.9 Fake Heading Inside Fence',
        '```',
        '',
      ].join('\n')
    );
    writeTestDoc(
      numericDir,
      'adr-ok.md',
      '---\nid: adr-0006-num\ntype: adr\ncaused_by: [num-prd#4, num-prd#3.2]\n---\n# ADR-0006\n'
    );
    const r6Ok = checkAdrBackflow({ root_dir: numericDir });
    if (!r6Ok.ok || r6Ok.backflow_edges.length !== 2) throw new Error('Vector 6 (numeric headings) failed');
    writeTestDoc(
      numericDir,
      'adr-fence.md',
      '---\nid: adr-0007-fence\ntype: adr\ncaused_by: [num-prd#9.9]\n---\n# ADR-0007\n'
    );
    const r6Fence = checkAdrBackflow({ root_dir: numericDir });
    if (r6Fence.ok || r6Fence.violations[0]?.code !== 'missing_prd_anchor') {
      throw new Error('Vector 6 (fenced heading exclusion) failed');
    }

    process.stdout.write('adr-backflow-check --self-test passed (6/6 vectors).\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  try {
    const rawArgs = argv[0] ?? process.env['PCOS_ARGS_JSON'] ?? '{}';
    const parsed = JSON.parse(rawArgs);
    const result = checkAdrBackflow(parsed);
    process.stdout.write(`${JSON.stringify(result)}\n`);
    process.exit(0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ ok: false, error: msg })}\n`);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
