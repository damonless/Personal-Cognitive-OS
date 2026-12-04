#!/usr/bin/env node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const MAX_STDOUT_BYTES = 56_000;
const MAX_SUMMARY_CHARS = 2_000;
const DEFAULT_SECTIONS = ['软体修改记录', '软件修改记录', '修改记录', 'Release Notes', 'Changelog'];
const SKIP_DIRS = new Set(['.git', 'node_modules', '.pcos', '.kb']);

function unquote(raw) {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) return s.slice(1, -1).trim();
  return s;
}

function parseFrontmatter(content) {
  const norm = content.replace(/\r\n/g, '\n');
  if (!norm.startsWith('---\n')) return { fm: {}, body: norm };
  const end = norm.indexOf('\n---\n', 4);
  if (end === -1) return { fm: {}, body: norm };
  const fm = {};
  let listKey = null;
  for (const line of norm.slice(4, end).split('\n')) {
    const item = /^\s*-\s+(.+)$/.exec(line);
    if (item && listKey) {
      fm[listKey].push(unquote(item[1]));
      continue;
    }
    const kv = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kv) {
      listKey = null;
      continue;
    }
    const val = (kv[2] ?? '').trim();
    if (val === '') {
      fm[kv[1]] = [];
      listKey = kv[1];
    } else if (val.startsWith('[') && val.endsWith(']')) {
      fm[kv[1]] = val.slice(1, -1).split(',').map(unquote).filter(Boolean);
      listKey = null;
    } else {
      fm[kv[1]] = unquote(val);
      listKey = null;
    }
  }
  return { fm, body: norm.slice(end + 5) };
}

function extractSection(body, headings) {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  for (const target of headings) {
    const targetLower = target.toLowerCase();
    let start = -1;
    let level = 0;
    for (let i = 0; i < lines.length; i += 1) {
      const m = /^(#{1,6})\s+(.*)$/.exec(lines[i] ?? '');
      if (m && m[2] && m[2].trim().toLowerCase() === targetLower) {
        start = i + 1;
        level = m[1].length;
        break;
      }
    }
    if (start === -1) continue;
    let end = lines.length;
    for (let i = start; i < lines.length; i += 1) {
      const m = /^(#{1,6})\s+/.exec(lines[i] ?? '');
      if (m && m[1].length <= level) {
        end = i;
        break;
      }
    }
    const text = lines.slice(start, end).join('\n').trim();
    if (text) return text.slice(0, MAX_SUMMARY_CHARS);
  }
  return '';
}

function collectAssets(body, primaryUri) {
  const assets = [];
  const seen = new Set();
  if (primaryUri) {
    seen.add(primaryUri);
    assets.push({ label: 'source_uri', uri: primaryUri });
  }
  for (const m of body.matchAll(/\[([^\]]+)\]\(([^)\s]+)\)/g)) {
    const label = m[1]?.trim() ?? 'link';
    const uri = m[2]?.trim() ?? '';
    if (uri && !seen.has(uri)) {
      seen.add(uri);
      assets.push({ label, uri });
    }
  }
  return assets;
}

function toTextField(val) {
  if (Array.isArray(val)) return val.map(String).join(', ');
  return typeof val === 'string' || typeof val === 'number' ? String(val) : '';
}

function matchRank(record, ql) {
  const fields = [record.customer, record.branch, record.aliases, record.title, record.rel_path, record.tags_text];
  if (!fields.some((f) => f.toLowerCase().includes(ql))) return -1;
  if (record.customer.toLowerCase() === ql || record.branch.toLowerCase() === ql) return 0;
  return 1;
}

function queryPalaceDb(palaceRoot, args) {
  const dbPath = path.join(palaceRoot, '.pcos', 'palace.db');
  if (!fs.existsSync(dbPath)) {
    throw new Error(`palace.db not found at "${dbPath}"`);
  }
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    const sql = `
      SELECT d.doc_key, d.mount_id, d.doc_id, d.rel_path, d.type, d.title,
             d.tags_json, d.asset_refs_json, d.ext_json, m.root_path
      FROM documents d
      JOIN mounts m ON m.mount_id = d.mount_id
      WHERE (json_extract(d.ext_json, '$.embedded_power.raw_type') = 'customer-release'
         OR d.type = 'customer-release'
         OR d.rel_path LIKE '20-Customers/%')
        ${args.mount_id ? 'AND d.mount_id = ?' : ''}
    `;
    const rows = args.mount_id ? db.prepare(sql).all(String(args.mount_id)) : db.prepare(sql).all();
    return rows.map((r) => {
      const extAll = JSON.parse(String(r.ext_json || '{}'));
      const ep = extAll.embedded_power ?? {};
      const assetRefs = JSON.parse(String(r.asset_refs_json || '[]'));
      const tags = JSON.parse(String(r.tags_json || '[]'));
      const absPath = path.join(String(r.root_path), String(r.rel_path));
      const body = fs.existsSync(absPath) ? parseFrontmatter(fs.readFileSync(absPath, 'utf8')).body : '';
      return {
        doc_key: String(r.doc_key),
        id: String(r.doc_id),
        mount_id: String(r.mount_id),
        rel_path: String(r.rel_path),
        title: String(r.title),
        product: toTextField(ep.product),
        customer: toTextField(ep.customer),
        branch: toTextField(ep.branch),
        fw_version: toTextField(ep.fw_version),
        aliases: toTextField(ep.aliases),
        tags_text: toTextField(tags),
        source_uri: toTextField(ep.source_uri) || toTextField(assetRefs[0]),
        body,
      };
    });
  } finally {
    db.close();
  }
}

function walkMarkdown(rootDir) {
  const out = [];
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    if (!dir) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isDirectory()) {
        if (!SKIP_DIRS.has(ent.name)) stack.push(path.join(dir, ent.name));
      } else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) {
        out.push(path.join(dir, ent.name));
      }
    }
  }
  return out.sort();
}

function queryKbRoot(kbRoot) {
  const absRoot = path.resolve(kbRoot);
  if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
    throw new Error(`kb_root directory not found: "${absRoot}"`);
  }
  const records = [];
  for (const absPath of walkMarkdown(absRoot)) {
    const relPath = path.relative(absRoot, absPath).replace(/\\/g, '/');
    const { fm, body } = parseFrontmatter(fs.readFileSync(absPath, 'utf8'));
    const docType = typeof fm.type === 'string' ? fm.type : '';
    if (docType !== 'customer-release' && !relPath.startsWith('20-Customers/')) continue;
    const id = typeof fm.id === 'string' && fm.id ? fm.id : path.basename(absPath, '.md');
    records.push({
      doc_key: `kb:${id}`,
      id,
      mount_id: 'kb',
      rel_path: relPath,
      title: typeof fm.title === 'string' && fm.title ? fm.title : id,
      product: toTextField(fm.product),
      customer: toTextField(fm.customer),
      branch: toTextField(fm.branch),
      fw_version: toTextField(fm.fw_version),
      aliases: toTextField(fm.aliases),
      tags_text: toTextField(fm.tags),
      source_uri: toTextField(fm.source_uri),
      body,
    });
  }
  return records;
}

function boundMatchesPayload(basePayload, candidates) {
  const matches = [];
  let truncated = false;
  for (const item of candidates) {
    matches.push(item);
    const bytes = Buffer.byteLength(JSON.stringify({ ...basePayload, total: matches.length, matches }), 'utf8');
    if (bytes > MAX_STDOUT_BYTES) {
      matches.pop();
      truncated = true;
      break;
    }
  }
  return { ...basePayload, total: matches.length, truncated, matches };
}

export function lookupCustomer(args) {
  const q = String(args.customer_or_branch ?? '').trim();
  if (!q) throw new Error('customer_or_branch is required');
  const ql = q.toLowerCase();
  const limit = Number.isInteger(args.limit) && args.limit > 0 ? Math.min(args.limit, 50) : 20;
  const headings = args.section_heading ? [String(args.section_heading), ...DEFAULT_SECTIONS] : DEFAULT_SECTIONS;

  const sourceMode = args.kb_root ? 'kb_root' : 'palace_db';
  const rawRecords = args.kb_root
    ? queryKbRoot(String(args.kb_root))
    : queryPalaceDb(path.resolve(String(args.palace_root || process.env['PCOS_WORKSPACE'] || process.cwd())), args);

  const ranked = rawRecords
    .map((rec) => ({ rec, rank: matchRank(rec, ql) }))
    .filter((x) => x.rank !== -1)
    .sort((a, b) => a.rank - b.rank || a.rec.rel_path.localeCompare(b.rec.rel_path))
    .slice(0, limit)
    .map(({ rec }) => ({
      doc_key: rec.doc_key,
      id: rec.id,
      mount_id: rec.mount_id,
      rel_path: rec.rel_path,
      title: rec.title,
      product: rec.product,
      customer: rec.customer,
      branch: rec.branch,
      fw_version: rec.fw_version,
      source_uri: rec.source_uri,
      xls_summary: extractSection(rec.body, headings),
      assets: collectAssets(rec.body, rec.source_uri),
    }));

  return boundMatchesPayload({ ok: true, query: q, source_mode: sourceMode }, ranked);
}

function seedSyntheticPalace(tmpDir) {
  const packDir = path.join(tmpDir, 'pack');
  const palaceDir = path.join(tmpDir, 'palace');
  fs.mkdirSync(path.join(packDir, '20-Customers'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(packDir, '20-Customers', 'acme.md'),
    '---\nid: cust-acme\ntype: customer-release\ncustomer: AcmePower\nbranch: Dev_Acme\nfw_version: V1001_20260101\n---\n# AcmePower\n\n## 软体修改记录\n- Default parameters updated.\n\n[Spec](local://${ASSETS_ROOT}/acme.pdf)\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(packDir, '20-Customers', 'beta.md'),
    '---\nid: cust-beta\ntype: customer-release\ncustomer: BetaGrid\nbranch: Dev_Beta\nfw_version: V2002_20260202\n---\n# BetaGrid\n\n## Release Notes\n- Voltage ramp tuned.\n',
    'utf8'
  );
  const db = new DatabaseSync(path.join(palaceDir, '.pcos', 'palace.db'));
  db.exec(`
    CREATE TABLE mounts (mount_id TEXT PRIMARY KEY, root_path TEXT NOT NULL);
    CREATE TABLE documents (doc_key TEXT PRIMARY KEY, mount_id TEXT, doc_id TEXT, rel_path TEXT, type TEXT, title TEXT, tags_json TEXT, asset_refs_json TEXT, ext_json TEXT);
  `);
  db.prepare('INSERT INTO mounts (mount_id, root_path) VALUES (?, ?)').run('pack', packDir);
  const ins = db.prepare('INSERT INTO documents VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  ins.run('pack:cust-acme', 'pack', 'cust-acme', '20-Customers/acme.md', 'domain', 'AcmePower', '["acme"]', '["local://${ASSETS_ROOT}/acme.pdf"]', JSON.stringify({ embedded_power: { raw_type: 'customer-release', customer: 'AcmePower', branch: 'Dev_Acme', fw_version: 'V1001_20260101', source_uri: 'local://${ASSETS_ROOT}/acme.pdf' } }));
  ins.run('pack:cust-beta', 'pack', 'cust-beta', '20-Customers/beta.md', 'domain', 'BetaGrid', '["beta"]', '[]', JSON.stringify({ embedded_power: { raw_type: 'customer-release', customer: 'BetaGrid', branch: 'Dev_Beta', fw_version: 'V2002_20260202' } }));
  db.close();
  return { packDir, palaceDir };
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-kb-cust-test-'));
  try {
    const { packDir, palaceDir } = seedSyntheticPalace(tmp);
    const r1 = lookupCustomer({ customer_or_branch: 'AcmePower', palace_root: palaceDir });
    if (!r1.ok || r1.total !== 1 || r1.matches[0]?.branch !== 'Dev_Acme' || r1.matches[0]?.assets.length < 1) {
      throw new Error('Vector 1 (Palace SQLite customer lookup) failed');
    }
    const r2 = lookupCustomer({ customer_or_branch: 'Dev_Beta', palace_root: palaceDir });
    if (!r2.ok || r2.total !== 1 || !r2.matches[0]?.xls_summary.includes('Voltage ramp')) {
      throw new Error('Vector 2 (Palace SQLite branch lookup) failed');
    }
    const r3 = lookupCustomer({ customer_or_branch: 'AcmePower', kb_root: packDir });
    if (!r3.ok || r3.source_mode !== 'kb_root' || r3.matches[0]?.fw_version !== 'V1001_20260101') {
      throw new Error('Vector 3 (Direct kb_root markdown scan) failed');
    }
    let threw = false;
    try {
      lookupCustomer({ customer_or_branch: '   ' });
    } catch {
      threw = true;
    }
    if (!threw) throw new Error('Vector 4 (Empty query rejection) failed');
    process.stdout.write('kb_lookup_customer --self-test passed (4/4 vectors).\n');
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
    const out = lookupCustomer(JSON.parse(rawArgs));
    process.stdout.write(`${JSON.stringify(out)}\n`);
    process.exit(0);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ ok: false, error: msg })}\n`);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
