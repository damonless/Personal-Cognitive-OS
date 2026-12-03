import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import { PalaceFs } from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function setupPalaceWithLegacyFixture(t: { after: (fn: () => void) => void }): {
  palaceDir: string;
  legacyDir: string;
  palace: PalaceFs;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-employer-kb-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const legacyDir = path.join(root, 'employer-kb');
  fs.mkdirSync(path.join(palaceDir, '50-Research'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, '30-Field-Cases'), { recursive: true });

  const manifestRaw = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace('enabled: false\n    local_binding_key: employer_kb_path', 'enabled: true\n    local_binding_key: employer_kb_path');
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), manifestRaw, 'utf8');
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    [
      'schema_version: 1',
      'machine_id: test-win',
      'bindings:',
      `  employer_kb_path: "${legacyDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );

  return { palaceDir, legacyDir, palace: PalaceFs.open(palaceDir) };
}

test('Auto-Hydration synthesizes Core 6 for raw human notes without modifying disk', (t) => {
  const { palaceDir, palace } = setupPalaceWithLegacyFixture(t);
  const notePath = path.join(palaceDir, '50-Research', 'raw-note.md');
  const rawBody = '# Voltage Loop Notes\n\nObserved phase margin improvement after compensator tuning.\n';
  fs.writeFileSync(notePath, rawBody, 'utf8');
  const beforeStat = fs.statSync(notePath);

  const doc = palace.readDocument('ring0', '50-Research/raw-note.md');
  assert.equal(doc.hydrated, true);
  assert.ok(doc.frontmatter.id.startsWith('auto-'));
  assert.equal(doc.frontmatter.title, 'Voltage Loop Notes');
  assert.equal(doc.frontmatter.type, 'research');
  assert.equal(doc.frontmatter.status, 'inbox');
  assert.equal(doc.frontmatter.editable, 'human-owned');
  assert.ok(doc.frontmatter.summary.includes('Observed phase margin'));

  const afterStat = fs.statSync(notePath);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
  assert.equal(fs.readFileSync(notePath, 'utf8'), rawBody);
});

test('Agent writeDocument strictly rejects incomplete Core Frontmatter (no Auto-Hydration)', async (t) => {
  const { palace } = setupPalaceWithLegacyFixture(t);
  await assert.rejects(
    () =>
      palace.writeDocument({
        mountId: 'ring0',
        relPath: '70-Projects/bad.md',
        frontmatter: { id: 'bad-card', type: 'memory', title: 'Missing fields' } as never,
        body: 'Body',
        createOnly: true,
      }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
});

test('legacy-kb-v1 SchemaAdapter projects 7 required + 11 optional fields with 0 disk writes', (t) => {
  const { legacyDir, palace } = setupPalaceWithLegacyFixture(t);
  const cardPath = path.join(legacyDir, '30-Field-Cases', 'ocp-case.md');
  const rawCard = [
    '---',
    'id: LEGACY_OCP_001',
    'type: field-case',
    'product: MODEL-3A',
    'source_type: local-doc',
    'source_uri: docs/ocp-report.md',
    'editable: auto-generated',
    'tags: [ocp, model-3a, protection]',
    'aliases: [OCP-Trip]',
    'source_hash: deadbeef1234',
    'fw_version: v2.4.1',
    'customer: AcmePower',
    'branch: main',
    'report_date: 2026-11-20',
    'author: employer-kb',
    'feishu_revision: r12',
    'synced_at: 2026-11-25T10:00:00Z',
    'supersedes: old-ocp-001',
    '---',
    '# OCP Field Case',
    '',
    'Hardware OCP triggered at 42A under cold start.',
  ].join('\n');
  fs.writeFileSync(cardPath, rawCard, 'utf8');
  const beforeStat = fs.statSync(cardPath);

  const doc = palace.readDocument('employer-kb-example', '30-Field-Cases/ocp-case.md');
  assert.equal(doc.doc_key, 'employer-kb-example:legacy_ocp_001');
  assert.equal(doc.frontmatter.type, 'memory');
  assert.equal(doc.frontmatter.editable, 'generated');
  assert.equal(doc.frontmatter.status, 'active');
  assert.equal(doc.frontmatter.updated, '2026-11-25T10:00:00Z');
  assert.equal(doc.frontmatter.visibility, 'employer');
  assert.deepEqual(doc.frontmatter.asset_refs, ['local://${ASSETS_ROOT}/docs/ocp-report.md']);
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['raw_type'], 'field-case');
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['product'], 'MODEL-3A');
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['customer'], 'AcmePower');

  const afterStat = fs.statSync(cardPath);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
  assert.equal(fs.readFileSync(cardPath, 'utf8'), rawCard);
});

test('legacy-kb-v1 SchemaAdapter sanitizes non-ASCII supersedes ref with 0 disk writes', (t) => {
  const { legacyDir, palace } = setupPalaceWithLegacyFixture(t);
  const cardPath = path.join(legacyDir, '30-Field-Cases', 'panel-a23.md');
  const rawCard = [
    '---',
    'id: feishu-WHJmdMpXMos7D7xwPHgcWsKcnXb',
    'type: feishu-snapshot',
    'product: MODEL-3A',
    'source_type: feishu',
    'source_uri: https://acme-corp.feishu.cn/wiki/Frc0wMA2gi1iAskBQHPcowzrnJh',
    'editable: auto-generated',
    'tags: [feishu, panel-manual]',
    'supersedes: INV-SAMPLE-5K面板操作说明A22.pdf',
    'synced_at: 2026-12-01T17:31:45+08:00',
    '---',
    '# Panel Manual A23',
  ].join('\n');
  fs.writeFileSync(cardPath, rawCard, 'utf8');

  const doc = palace.readDocument('employer-kb-example', '30-Field-Cases/panel-a23.md');
  assert.ok(doc.frontmatter.supersedes && doc.frontmatter.supersedes.length === 1);
  assert.match(doc.frontmatter.supersedes[0] ?? '', /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*$/);
  assert.equal(fs.readFileSync(cardPath, 'utf8'), rawCard);
});

test('employer Ring 2 pack blocks gdrive:// source_uri with PCOS_ERR_CONFIDENTIALITY_BLOCK', (t) => {
  const { legacyDir, palace } = setupPalaceWithLegacyFixture(t);
  const badCardPath = path.join(legacyDir, '30-Field-Cases', 'leak.md');
  fs.writeFileSync(
    badCardPath,
    [
      '---',
      'id: leak-1',
      'type: field-case',
      'product: MODEL-3A',
      'source_type: manual',
      'source_uri: gdrive://private-bucket/leak.pdf',
      'editable: human-owned',
      'tags: [leak]',
      '---',
      '# Leak',
    ].join('\n'),
    'utf8'
  );
  assert.throws(
    () => palace.readDocument('employer-kb-example', '30-Field-Cases/leak.md'),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
  );
});

test('legacy-kb-v1 SchemaAdapter projects file:/// URIs with percent-encoding and resolves bound assets', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-fileurl-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const legacyDir = path.join(root, 'employer-kb');
  const assetsDir = path.join(root, 'assets');
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, '60-Assets'), { recursive: true });
  const targetDir = path.join(assetsDir, 'PCB & Schematic Diagram', '手册[Dev_Alpha]');
  fs.mkdirSync(targetDir, { recursive: true });

  const manifestRaw = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace('enabled: false\n    local_binding_key: employer_kb_path', 'enabled: true\n    local_binding_key: employer_kb_path');
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), manifestRaw, 'utf8');
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    [
      'schema_version: 1',
      'machine_id: test-win',
      'bindings:',
      `  ASSETS_ROOT: "${assetsDir.replace(/\\/g, '\\\\')}"`,
      `  employer_kb_path: "${legacyDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );

  const encodedTarget = `file:///${targetDir.replace(/\\/g, '/')}`
    .replace(/&/g, '%26')
    .replace(/ /g, '%20')
    .replace(/手册/g, '%E6%89%8B%E5%86%8C')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D');
  const legacySelfRef = `file:///${path.join(legacyDir, '60-Assets', 'index.md').replace(/\\/g, '/')}`;
  fs.writeFileSync(path.join(legacyDir, '60-Assets', 'index.md'), '# Index\n', 'utf8');

  fs.writeFileSync(
    path.join(legacyDir, '60-Assets', 'pcb.md'),
    `---\nid: asset-pcb\ntype: asset-catalog\nsource_uri: "${encodedTarget}"\n---\n# PCB\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(legacyDir, '60-Assets', 'self.md'),
    `---\nid: asset-self\ntype: asset-catalog\nsource_uri: ${legacySelfRef}\n---\n# Self\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(legacyDir, '60-Assets', 'unmapped.md'),
    `---\nid: asset-unmapped\ntype: asset-catalog\nsource_uri: file:///Z:/UnboundDrive/Manuals/doc.pdf\n---\n# Unmapped\n`,
    'utf8'
  );

  const palace = PalaceFs.open(palaceDir);
  const pcbDoc = palace.readDocument('employer-kb-example', '60-Assets/pcb.md');
  assert.ok(pcbDoc.frontmatter.asset_refs?.[0]?.startsWith('local://${ASSETS_ROOT}/'));
  const pcbAsset = palace.locateAsset(pcbDoc.frontmatter.asset_refs![0]!, 'employer-kb-example');
  assert.equal(pcbAsset.status, 'resolved');
  assert.equal(fs.existsSync(pcbAsset.resolved_path!), true);

  const selfDoc = palace.readDocument('employer-kb-example', '60-Assets/self.md');
  assert.ok(selfDoc.frontmatter.asset_refs?.[0]?.startsWith('local://${EMPLOYER_KB_PATH}/'));
  const selfAsset = palace.locateAsset(selfDoc.frontmatter.asset_refs![0]!, 'employer-kb-example');
  assert.equal(selfAsset.status, 'resolved');

  const unmappedDoc = palace.readDocument('employer-kb-example', '60-Assets/unmapped.md');
  assert.ok(unmappedDoc.frontmatter.asset_refs?.[0]?.startsWith('local://${UNMAPPED_FILE_ROOT}/'));
  const unmappedAsset = palace.locateAsset(unmappedDoc.frontmatter.asset_refs![0]!, 'employer-kb-example');
  assert.equal(unmappedAsset.status, 'offline_uri');

  assert.throws(
    () => palace.locateAsset('local://${ASSETS_ROOT}/%2e%2e/secret.txt', 'employer-kb-example'),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
  );
});
