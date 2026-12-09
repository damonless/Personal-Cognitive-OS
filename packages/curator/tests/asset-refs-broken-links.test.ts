import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { pathToFileURL } from 'node:url';
import { CuratorEngine } from '@pcos/curator';
import { stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];
const NOW = new Date('2026-12-09T00:00:00Z');

function setupPalace(withRo = false) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-asset-refs-'));
  tempDirs.push(tmp);
  const palaceDir = path.join(tmp, 'palace'), assetsDir = path.join(tmp, 'assets'), customDir = path.join(tmp, 'custom'), roDir = path.join(tmp, 'ro-pack');
  for (const d of [path.join(palaceDir, '80-Domains'), path.join(palaceDir, '.pcos'), assetsDir, customDir, roDir]) fs.mkdirSync(d, { recursive: true });
  const mounts = withRo ? 'mounts:\n  - id: refpack\n    ring: ring-2\n    mode: ro\n    enabled: true\n    local_binding_key: ref_path\n    visibility: personal' : 'mounts: []';
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), `schema_version: 1\npalace_id: asset-refs-test\nowner_ring: ring-0\nasset_policy:\n  employer_allowed_schemes: [local, feishu]\n  personal_allowed_schemes: [local, feishu, gdrive]\n  max_git_file_bytes: 2097152\n${mounts}\nindexing:\n  auto_hydrate_human_notes: true\n  strict_validate_agent_writes: true\n  trash_retention_days: 30\n`, 'utf8');
  fs.writeFileSync(path.join(palaceDir, '.pcos', 'local.yaml'), stringifyPcosYaml({ schema_version: 1, machine_id: 'test-host', bindings: { ASSETS_ROOT: assetsDir, CUSTOM_VAULT: customDir, ref_path: roDir } }), 'utf8');
  return { tmp, palaceDir, assetsDir, customDir, roDir };
}

function writeNote(dir: string, relPath: string, id: string, assetRefs: string[], body = 'Body.\n'): void {
  const full = path.join(dir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  const refsYaml = assetRefs.length > 0 ? `asset_refs:\n${assetRefs.map((r) => `  - "${r}"`).join('\n')}\n` : '';
  fs.writeFileSync(full, `---\nid: ${id}\ntype: domain\ntitle: ${id}\nstatus: active\nupdated: 2026-12-08\nsummary: Summary for ${id}.\n${refsYaml}---\n${body}`, 'utf8');
}

afterEach(() => { while (tempDirs.length > 0) fs.rmSync(tempDirs.pop()!, { recursive: true, force: true }); });

describe('E3-A: asset_refs broken link verification', () => {
  it('resolves valid local/custom/remote refs and catches missing local, unbound, and file:// refs', async () => {
    const { tmp, palaceDir, assetsDir, customDir } = setupPalace();
    fs.writeFileSync(path.join(assetsDir, '中文手册.pdf'), '%PDF-1.4', 'utf8');
    fs.writeFileSync(path.join(customDir, 'diagram.png'), 'png', 'utf8');
    const encodedLocal = `local://\${ASSETS_ROOT}/${encodeURIComponent('中文手册.pdf')}`;
    writeNote(palaceDir, '80-Domains/valid.md', 'valid-doc', [encodedLocal, 'local://${CUSTOM_VAULT}/diagram.png', 'feishu://docx/t1', 'gdrive://dir/d.pptx']);
    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false, nowProvider: () => NOW });
    try {
      assert.equal((await curator.runHealthScore()).broken_links, 0);
      const missingLocal = 'local://${ASSETS_ROOT}/missing.pdf', unboundLocal = 'local://${UNBOUND_VAULT}/orphan.bin', missingFile = pathToFileURL(path.join(tmp, 'absent.pdf')).href;
      writeNote(palaceDir, '80-Domains/broken.md', 'broken-doc', [missingLocal, unboundLocal]);
      await curator.runHealthScore();
      curator.context.index.db.sqlite.prepare('UPDATE documents SET asset_refs_json = ? WHERE doc_key = ?').run(JSON.stringify([missingLocal, unboundLocal, missingFile]), 'ring0:broken-doc');
      const health = await curator.runHealthScore();
      assert.equal(health.broken_links, 3);
      for (const ref of [missingLocal, unboundLocal, missingFile]) {
        assert.deepEqual(health.broken_link_details.find((d) => d.target_ref === ref), { src_doc_key: 'ring0:broken-doc', src_rel_path: '80-Domains/broken.md', target_ref: ref, source: 'asset_ref' });
      }
    } finally { curator.close(); }
  });

  it('deduplicates identical missing local:// refs across edges and asset_refs', async () => {
    const { palaceDir } = setupPalace();
    const missingRef = 'local://${ASSETS_ROOT}/dup-missing.pdf';
    writeNote(palaceDir, '80-Domains/dup.md', 'dup-doc', [missingRef], `See [[${missingRef}]].\n`);
    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false, nowProvider: () => NOW });
    try {
      const health = await curator.runHealthScore();
      assert.equal(health.broken_links, 1);
      assert.equal(health.broken_link_details.length, 1);
      assert.equal(health.broken_link_details[0]?.target_ref, missingRef);
    } finally { curator.close(); }
  });

  it('isolates broken asset_refs on ro mounts from default score unless include_ro is true', async () => {
    const { palaceDir, roDir } = setupPalace(true);
    writeNote(palaceDir, '80-Domains/ok.md', 'ok-doc', []);
    writeNote(roDir, 'notes/ro.md', 'ro-doc', ['local://${ASSETS_ROOT}/ro-missing.pdf']);
    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false, nowProvider: () => NOW });
    try {
      const isolated = await curator.runHealthScore();
      assert.equal(isolated.score, 100);
      assert.equal(isolated.broken_links, 0);
      assert.equal(isolated.readonly_mount_stats?.['refpack']?.broken_links, 1);
      const included = await curator.runHealthScore({ include_ro: true });
      assert.equal(included.broken_links, 1);
      assert.equal(included.broken_link_details[0]?.src_doc_key, 'refpack:ro-doc');
      assert.equal(included.broken_link_details[0]?.source, 'asset_ref');
    } finally { curator.close(); }
  });
});
