import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { runLimitsAndDagCheck } from '../../scripts/check-file-limits.mjs';
import { ASSET_ZONES, initAssetsVault, parseManifestYaml, verifyAssetsVault } from '../../scripts/init-assets-vault.mjs';
import { gatherCandidateFiles, validateFiles } from '../../scripts/pre-push-guard.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const SCRIPT_PATH = path.join(REPO_ROOT, 'scripts', 'init-assets-vault.mjs');

async function withTempDir(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-assets-test-'));
  try {
    return await fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function sha256Of(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

test('initAssetsVault honors --dry-run, creates 8 zones, and is idempotent on populated manifest', async () => {
  assert.equal(ASSET_ZONES.length, 8);
  await withTempDir((tmp) => {
    const vaultDir = path.join(tmp, 'my-assets');
    const dryRes = initAssetsVault({ targetDir: vaultDir, vaultId: 'custom-vault', dryRun: true });
    assert.equal(dryRes.ok, true);
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.created_dirs.length, 9);
    assert.equal(dryRes.gitignore, 'would_create');
    assert.equal(dryRes.manifest, 'would_create');
    assert.equal(fs.existsSync(vaultDir), false);

    const initRes = initAssetsVault({ targetDir: vaultDir, vaultId: 'custom-vault' });
    assert.equal(initRes.ok, true);
    assert.equal(initRes.created_dirs.length, 9);
    assert.equal(initRes.gitignore, 'created');
    assert.equal(initRes.manifest, 'created');
    for (const zone of ASSET_ZONES) assert.equal(fs.statSync(path.join(vaultDir, zone)).isDirectory(), true);
    const parsed = parseManifestYaml(fs.readFileSync(path.join(vaultDir, 'manifest.yaml'), 'utf8'));
    assert.equal(parsed.vault_id, 'custom-vault');
    assert.deepEqual(parsed.entries, []);

    const populated = 'schema_version: 1\nvault_id: custom-vault\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries:\n  - asset_id: ast-keep\n    zone: 00-Intake\n';
    fs.writeFileSync(path.join(vaultDir, 'manifest.yaml'), populated, 'utf8');
    fs.writeFileSync(path.join(vaultDir, '.gitignore'), '# custom ignore\n', 'utf8');

    const rerun = initAssetsVault({ targetDir: vaultDir, vaultId: 'other-vault' });
    assert.equal(rerun.created_dirs.length, 0);
    assert.equal(rerun.existing_dirs.length, 9);
    assert.equal(rerun.gitignore, 'preserved');
    assert.equal(rerun.manifest, 'preserved');
    assert.equal(fs.readFileSync(path.join(vaultDir, 'manifest.yaml'), 'utf8'), populated);
    assert.equal(fs.readFileSync(path.join(vaultDir, '.gitignore'), 'utf8'), '# custom ignore\n');
  });
});

test('parseManifestYaml handles quoted escapes, inline comments, null, integers, and lists', () => {
  const yaml = [
    'schema_version: 1',
    'vault_id: "vault\\\\main" # comment',
    'immutability_policy: lock-on-ingest',
    'hash_algorithm: sha256',
    'entries:',
    '  - asset_id: "ast-\\"quoted\\""',
    '    zone: 20-Datasheets',
    '    rel_path: "20-Datasheets/测试 手册 [v1.0].pdf"',
    '    bytes: 42',
    '    palace_doc_ids: [ring0:doc-a, "ring1:doc-b"]',
    '    supersedes_asset_id: null',
  ].join('\n');
  const parsed = parseManifestYaml(yaml);
  assert.equal(parsed.vault_id, 'vault\\main');
  assert.equal(parsed.entries[0].asset_id, 'ast-"quoted"');
  assert.equal(parsed.entries[0].bytes, 42);
  assert.deepEqual(parsed.entries[0].palace_doc_ids, ['ring0:doc-a', 'ring1:doc-b']);
  assert.equal(parsed.entries[0].supersedes_asset_id, null);
});

test('verifyAssetsVault validates SHA-256 and detects tampering, missing files, traversal, and duplicates', async () => {
  await withTempDir(async (tmp) => {
    const vaultDir = path.join(tmp, 'vault');
    initAssetsVault({ targetDir: vaultDir });
    const rel = '20-Datasheets/规格书 [Rev 1] (中文).txt';
    const data = Buffer.from('datasheet-content-utf8\n', 'utf8');
    fs.writeFileSync(path.join(vaultDir, rel), data);
    const sha = sha256Of(data);
    const writeManifest = (entriesYaml) => fs.writeFileSync(
      path.join(vaultDir, 'manifest.yaml'),
      `schema_version: 1\nvault_id: personal-assets\nimmutability_policy: lock-on-ingest\nhash_algorithm: sha256\nentries:\n${entriesYaml}`,
      'utf8'
    );

    writeManifest(`  - asset_id: ast-1\n    zone: 20-Datasheets\n    rel_path: "${rel}"\n    sha256: "${sha}"\n    bytes: ${data.length}\n    palace_doc_ids:\n      - ring0:note-1\n`);
    const okRes = await verifyAssetsVault(vaultDir);
    assert.equal(okRes.ok, true);
    assert.equal(okRes.zones_checked, 8);
    assert.equal(okRes.verified_entries, 1);

    fs.writeFileSync(path.join(vaultDir, rel), 'tampered-bytes', 'utf8');
    const tamperedRes = await verifyAssetsVault(vaultDir);
    assert.equal(tamperedRes.ok, false);
    assert.equal(tamperedRes.errors.some((e) => e.includes('size mismatch')), true);

    fs.writeFileSync(path.join(vaultDir, rel), Buffer.from('datasheet-content-UTF8\n', 'utf8'));
    const hashRes = await verifyAssetsVault(vaultDir);
    assert.equal(hashRes.ok, false);
    assert.equal(hashRes.errors.some((e) => e.includes('sha256 mismatch')), true);

    fs.rmSync(path.join(vaultDir, rel));
    const missingRes = await verifyAssetsVault(vaultDir);
    assert.equal(missingRes.ok, false);
    assert.equal(missingRes.errors.some((e) => e.includes('missing file')), true);

    writeManifest(`  - asset_id: ast-1\n    zone: 20-Datasheets\n    rel_path: "20-Datasheets/../secret.txt"\n    sha256: "${sha}"\n    bytes: 1\n  - asset_id: ast-1\n    zone: 10-Documents\n    rel_path: "10-Documents/b.txt"\n    sha256: "${sha}"\n    bytes: 1\n`);
    const badRes = await verifyAssetsVault(vaultDir);
    assert.equal(badRes.ok, false);
    assert.equal(badRes.errors.some((e) => e.includes('invalid rel_path')), true);
    assert.equal(badRes.errors.some((e) => e.includes('duplicate asset_id')), true);
  });
});

test('init-assets-vault CLI --self-test and live repository guards pass', () => {
  const selfOut = execFileSync(process.execPath, [SCRIPT_PATH, '--self-test'], { encoding: 'utf8' });
  assert.match(selfOut, /passed/);
  const limits = runLimitsAndDagCheck(REPO_ROOT);
  assert.equal(limits.ok, true, `check-file-limits failed: ${limits.blocks.join('; ')}`);
  const candidates = gatherCandidateFiles(REPO_ROOT, true).filter(
    (entry) => entry.rel.startsWith('assets-template/') || entry.rel === 'scripts/init-assets-vault.mjs'
  );
  assert.equal(candidates.length >= 12, true, `Expected >=12 assets-template + script files, got ${candidates.length}`);
  assert.deepEqual(validateFiles(candidates), []);
});
