import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ASSET_ZONES = Object.freeze([
  '00-Intake', '10-Documents', '20-Datasheets', '30-Hardware-CAD',
  '40-Deliverables-Releases', '50-Lab-Waveforms', '60-Media', '90-Archive',
]);

const ZONE_SET = new Set(ASSET_ZONES);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function parseYamlQuoted(raw) {
  const quote = raw[0];
  let out = '';
  for (let i = 1; i < raw.length; i += 1) {
    const ch = raw[i];
    if (quote === '"' && ch === '\\') {
      const next = raw[++i];
      if (next === undefined) throw new Error('Invalid trailing escape in YAML string');
      out += next === 'n' ? '\n' : next === 't' ? '\t' : next === 'r' ? '\r' : next;
      continue;
    }
    if (quote === "'" && ch === "'" && raw[i + 1] === "'") { out += "'"; i += 1; continue; }
    if (ch === quote) {
      const rest = raw.slice(i + 1).trim();
      if (rest !== '' && !rest.startsWith('#')) throw new Error(`Unexpected YAML tokens: ${rest}`);
      return out;
    }
    out += ch;
  }
  throw new Error('Unterminated quoted YAML string');
}

function parseYamlScalar(raw) {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed.startsWith('#')) return null;
  if (trimmed[0] === '"' || trimmed[0] === "'") return parseYamlQuoted(trimmed);
  const idx = trimmed.search(/\s+#/);
  const val = (idx === -1 ? trimmed : trimmed.slice(0, idx)).trim();
  if (val === 'null' || val === '~' || val === '') return null;
  if (val === 'true' || val === 'false') return val === 'true';
  return /^-?\d+$/.test(val) ? Number.parseInt(val, 10) : val;
}

function parseYamlInlineList(raw) {
  const closeIdx = raw.lastIndexOf(']');
  if (closeIdx === -1) throw new Error(`Unterminated inline YAML list: ${raw}`);
  const after = raw.slice(closeIdx + 1).trim();
  if (after !== '' && !after.startsWith('#')) throw new Error(`Unexpected tokens after list: ${after}`);
  const inner = raw.slice(1, closeIdx).trim();
  if (inner === '') return [];
  const items = [];
  let cur = '';
  let quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (quote) {
      if (quote === '"' && ch === '\\' && i + 1 < inner.length) { cur += ch + inner[++i]; continue; }
      if (ch === quote) quote = null;
      cur += ch;
    } else if (ch === '"' || ch === "'") { quote = ch; cur += ch; }
    else if (ch === ',') { items.push(parseYamlScalar(cur)); cur = ''; }
    else cur += ch;
  }
  if (cur.trim() !== '') items.push(parseYamlScalar(cur));
  return items;
}

function splitKeyValue(text) {
  const idx = text.indexOf(':');
  if (idx <= 0) throw new Error(`Invalid YAML key-value line: ${text}`);
  return [text.slice(0, idx).trim(), text.slice(idx + 1).trim()];
}

function parseYamlValue(raw) {
  const trimmed = raw.trim();
  return trimmed.startsWith('[') ? parseYamlInlineList(trimmed) : parseYamlScalar(trimmed);
}

function applyEntryLine(state, trimmed, indent) {
  if (trimmed.startsWith('- ') || trimmed === '-') {
    if (state.listKey && state.entry && indent > state.entryIndent) {
      state.entry[state.listKey] ??= [];
      state.entry[state.listKey].push(parseYamlScalar(trimmed.slice(1)));
      return;
    }
    state.entry = {};
    state.entryIndent = indent;
    state.listKey = null;
    state.doc.entries.push(state.entry);
    const afterDash = trimmed.slice(1).trim();
    if (afterDash !== '') {
      const [k, v] = splitKeyValue(afterDash);
      state.entry[k] = parseYamlValue(v);
    }
    return;
  }
  if (!state.entry) throw new Error(`Entry field without list item: ${trimmed}`);
  const [k, v] = splitKeyValue(trimmed);
  if (v === '' || v.startsWith('#')) { state.entry[k] = null; state.listKey = k; }
  else { state.entry[k] = parseYamlValue(v); state.listKey = null; }
}

export function parseManifestYaml(text) {
  if (typeof text !== 'string') throw new TypeError('Manifest YAML must be a string');
  const state = { doc: {}, inEntries: false, entry: null, entryIndent: -1, listKey: null };
  for (const rawLine of text.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (trimmed === '' || trimmed.startsWith('#')) continue;
    const indent = rawLine.length - rawLine.trimStart().length;
    const isSeqItem = trimmed.startsWith('- ') || trimmed === '-';
    if (indent === 0 && !(state.inEntries && isSeqItem)) {
      state.inEntries = false;
      state.entry = null;
      state.listKey = null;
      const [key, rest] = splitKeyValue(trimmed);
      if (key === 'entries' && (rest === '' || rest.startsWith('#'))) { state.doc.entries = []; state.inEntries = true; }
      else state.doc[key] = parseYamlValue(rest);
      continue;
    }
    if (!state.inEntries) throw new Error(`Unexpected indented YAML line: ${trimmed}`);
    applyEntryLine(state, trimmed, indent);
  }
  return state.doc;
}

export function initAssetsVault({ targetDir, templateDir, vaultId = 'personal-assets', dryRun = false }) {
  if (!targetDir || typeof targetDir !== 'string') throw new Error('targetDir is required');
  if (!vaultId || typeof vaultId !== 'string' || vaultId.trim() === '') throw new Error('vaultId must be non-empty');
  const rootDir = path.resolve(targetDir);
  const tmplDir = path.resolve(templateDir ?? path.join(import.meta.dirname, '..', 'assets-template'));
  const created_dirs = [];
  const existing_dirs = [];
  for (const dirLabel of ['.', ...ASSET_ZONES]) {
    const abs = dirLabel === '.' ? rootDir : path.join(rootDir, dirLabel);
    if (fs.existsSync(abs)) {
      if (!fs.statSync(abs).isDirectory()) throw new Error(`Path exists and is not a directory: ${abs}`);
      existing_dirs.push(dirLabel);
    } else {
      if (!dryRun) fs.mkdirSync(abs, { recursive: true });
      created_dirs.push(dirLabel);
    }
  }
  const targetIgnore = path.join(rootDir, '.gitignore');
  const srcIgnore = fs.existsSync(path.join(tmplDir, '.gitignore'))
    ? path.join(tmplDir, '.gitignore')
    : path.join(tmplDir, '_gitignore');
  const gitignore = fs.existsSync(targetIgnore) ? 'preserved' : (dryRun ? 'would_create' : 'created');
  if (!dryRun && gitignore === 'created') fs.writeFileSync(targetIgnore, fs.readFileSync(srcIgnore, 'utf8'), 'utf8');
  const targetManifest = path.join(rootDir, 'manifest.yaml');
  const manifest = fs.existsSync(targetManifest) ? 'preserved' : (dryRun ? 'would_create' : 'created');
  if (!dryRun && manifest === 'created') {
    const safeId = /^[A-Za-z0-9._-]+$/.test(vaultId) ? vaultId : JSON.stringify(vaultId);
    const rendered = fs.readFileSync(path.join(tmplDir, 'manifest.yaml'), 'utf8').replace(/^vault_id:.*$/m, `vault_id: ${safeId}`).replace(/\r\n/g, '\n');
    fs.writeFileSync(targetManifest, rendered, 'utf8');
  }
  return { ok: true, targetDir: rootDir, dryRun: Boolean(dryRun), vaultId, created_dirs, existing_dirs, gitignore, manifest };
}

async function hashFileSha256(absPath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(absPath)) hash.update(chunk);
  return hash.digest('hex');
}

async function verifyEntry(entry, index, rootDir, seenIds, seenPaths, errors) {
  const tag = `entries[${index}]`;
  const before = errors.length;
  if (!entry || typeof entry !== 'object') { errors.push(`${tag}: must be a mapping`); return false; }
  if (typeof entry.asset_id !== 'string' || entry.asset_id.trim() === '') errors.push(`${tag}: invalid asset_id`);
  else if (seenIds.has(entry.asset_id)) errors.push(`${tag}: duplicate asset_id "${entry.asset_id}"`);
  else seenIds.add(entry.asset_id);
  if (!ZONE_SET.has(entry.zone)) errors.push(`${tag}: invalid zone "${entry.zone}"`);
  const rel = entry.rel_path;
  const relOk = typeof rel === 'string' && !rel.includes('\\') && !rel.includes('\0')
    && typeof entry.zone === 'string' && rel.startsWith(`${entry.zone}/`)
    && !rel.split('/').some((s) => s === '' || s === '.' || s === '..');
  if (!relOk) errors.push(`${tag}: invalid rel_path "${rel}"`);
  else if (seenPaths.has(rel)) errors.push(`${tag}: duplicate rel_path "${rel}"`);
  else seenPaths.add(rel);
  if (typeof entry.sha256 !== 'string' || !SHA256_HEX_RE.test(entry.sha256)) errors.push(`${tag}: invalid sha256`);
  if (!Number.isInteger(entry.bytes) || entry.bytes < 0) errors.push(`${tag}: invalid bytes "${entry.bytes}"`);
  if (errors.length > before) return false;
  const abs = path.resolve(rootDir, ...rel.split('/'));
  const relBack = path.relative(rootDir, abs);
  if (!relBack || relBack.startsWith('..') || path.isAbsolute(relBack)) { errors.push(`${tag}: path escapes vault root "${rel}"`); return false; }
  let stat;
  try { stat = fs.statSync(abs); } catch { errors.push(`${tag}: missing file "${rel}"`); return false; }
  if (!stat.isFile()) { errors.push(`${tag}: not a regular file "${rel}"`); return false; }
  if (stat.size !== entry.bytes) { errors.push(`${tag}: size mismatch for "${rel}" (${stat.size} != ${entry.bytes})`); return false; }
  if ((await hashFileSha256(abs)) !== entry.sha256.toLowerCase()) { errors.push(`${tag}: sha256 mismatch for "${rel}"`); return false; }
  return true;
}

export async function verifyAssetsVault(targetDir) {
  const rootDir = path.resolve(targetDir);
  const missing_zones = [];
  const errors = [];
  const rootExists = fs.existsSync(rootDir) && fs.statSync(rootDir).isDirectory();
  if (!rootExists) errors.push(`Vault root directory not found: ${rootDir}`);
  for (const zone of ASSET_ZONES) {
    const zp = path.join(rootDir, zone);
    if (!rootExists || !fs.existsSync(zp) || !fs.statSync(zp).isDirectory()) { missing_zones.push(zone); errors.push(`Missing zone directory: ${zone}`); }
  }
  let entries = [];
  const manifestPath = path.join(rootDir, 'manifest.yaml');
  if (!fs.existsSync(manifestPath)) errors.push(`Missing manifest.yaml in ${rootDir}`);
  else {
    try {
      const parsed = parseManifestYaml(fs.readFileSync(manifestPath, 'utf8'));
      if (parsed.schema_version !== 1) errors.push(`Unsupported schema_version: ${parsed.schema_version}`);
      if (parsed.hash_algorithm !== 'sha256') errors.push(`Unsupported hash_algorithm: ${parsed.hash_algorithm}`);
      if (!Array.isArray(parsed.entries)) errors.push('manifest.yaml entries must be a list');
      else entries = parsed.entries;
    } catch (err) { errors.push(`Invalid manifest.yaml: ${err.message}`); }
  }
  const seenIds = new Set();
  const seenPaths = new Set();
  let verified_entries = 0;
  for (let i = 0; i < entries.length; i += 1) {
    if (await verifyEntry(entries[i], i, rootDir, seenIds, seenPaths, errors)) verified_entries += 1;
  }
  return { ok: errors.length === 0 && missing_zones.length === 0, targetDir: rootDir, zones_checked: ASSET_ZONES.length, missing_zones, total_entries: entries.length, verified_entries, errors };
}

async function runSelfTest(templateDir) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-assets-self-'));
  try {
    const vault = path.join(tmp, 'assets-vault');
    const dry = initAssetsVault({ targetDir: vault, templateDir, dryRun: true });
    if (!dry.ok || fs.existsSync(vault)) throw new Error('dryRun must not write to disk');
    const real = initAssetsVault({ targetDir: vault, templateDir, vaultId: 'self-test-vault' });
    if (!real.ok || real.created_dirs.length !== 9) throw new Error('init must create root + 8 zones');
    const payload = Buffer.from('self-test-payload\n', 'utf8');
    const rel = '20-Datasheets/测试 规格书 [v1.2].txt';
    fs.writeFileSync(path.join(vault, rel), payload);
    const sha = crypto.createHash('sha256').update(payload).digest('hex');
    const parsedSample = parseManifestYaml('vault_id: "demo\\\\vault"\nentries:\n  - asset_id: "a\\"1"\n    palace_doc_ids: [d1, d2]\n');
    if (parsedSample.vault_id !== 'demo\\vault' || parsedSample.entries[0].asset_id !== 'a"1') throw new Error('YAML escape check failed');
    fs.writeFileSync(path.join(vault, 'manifest.yaml'), `schema_version: 1\nvault_id: self-test-vault\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries:\n  - asset_id: ast-1\n    zone: 20-Datasheets\n    rel_path: "${rel}"\n    sha256: "${sha}"\n    bytes: ${payload.length}\n    palace_doc_ids:\n      - ring0:test-doc\n`, 'utf8');
    const okRes = await verifyAssetsVault(vault);
    if (!okRes.ok || okRes.verified_entries !== 1) throw new Error('Expected self-test verify to pass');
    fs.writeFileSync(path.join(vault, rel), 'tampered', 'utf8');
    if ((await verifyAssetsVault(vault)).ok) throw new Error('Expected tampered file to fail verify');
    process.stdout.write('init-assets-vault --self-test passed (4/4 vectors).\n');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

const USAGE_LINE = 'Usage: init-assets [--target] <dir> [--vault-id <id>] [--dry-run] [--verify] [--self-test] [--json]\n';

function parseAssetsCliArgs(args) {
  let target = null;
  let vaultId = 'personal-assets';
  for (let i = 0; i < args.length; i += 1) {
    const tok = args[i];
    if (tok === '--target' && args[i + 1] && !args[i + 1].startsWith('-')) target = args[++i];
    else if (tok.startsWith('--target=')) target = tok.slice('--target='.length);
    else if (tok === '--vault-id' && args[i + 1] && !args[i + 1].startsWith('-')) vaultId = args[++i];
    else if (tok.startsWith('--vault-id=')) vaultId = tok.slice('--vault-id='.length);
    else if (!tok.startsWith('-') && !target) target = tok;
  }
  return { target, vaultId };
}

export async function runAssetsVaultCli(args = process.argv.slice(2), defaultTemplateDir) {
  if (args.includes('--help') || args.includes('-h') || args[0] === 'help') {
    process.stdout.write(USAGE_LINE);
    return 0;
  }
  if (args.includes('--self-test')) { await runSelfTest(defaultTemplateDir); return 0; }
  const { target, vaultId } = parseAssetsCliArgs(args);
  if (!target) { process.stderr.write(USAGE_LINE); return 1; }
  const json = args.includes('--json');
  const res = args.includes('--verify')
    ? await verifyAssetsVault(target)
    : initAssetsVault({ targetDir: target, templateDir: defaultTemplateDir, vaultId, dryRun: args.includes('--dry-run') });
  if (json) process.stdout.write(`${JSON.stringify(res)}\n`);
  else if (args.includes('--verify')) process.stdout.write(`[verify-assets-vault] ${res.ok ? 'OK' : 'FAILED'} (${res.verified_entries}/${res.total_entries} entries)\n`);
  else process.stdout.write(`[init-assets-vault] ${res.dryRun ? 'DRY-RUN' : 'OK'} (${res.created_dirs.length} created, ${res.existing_dirs.length} existing)\n`);
  if (!res.ok && !json) for (const err of res.errors ?? []) process.stderr.write(`  - ${err}\n`);
  return res.ok ? 0 : 1;
}

function resolveRealOrAbs(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}
const isMain = Boolean(process.argv[1]) && (() => {
  const a = resolveRealOrAbs(process.argv[1]);
  const b = resolveRealOrAbs(fileURLToPath(import.meta.url));
  return process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b;
})();
if (isMain) process.exit(await runAssetsVaultCli());
