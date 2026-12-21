import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import { PalaceFs, applySchemaAdapter } from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function setupPalaceWithPackFixture(t: { after: (fn: () => void) => void }): {
  palaceDir: string;
  packDir: string;
  palace: PalaceFs;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-adapter-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const packDir = path.join(root, 'pack');
  fs.mkdirSync(path.join(palaceDir, '50-Research'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(packDir, '30-Field-Cases'), { recursive: true });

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
      `  employer_kb_path: "${packDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );

  return { palaceDir, packDir, palace: PalaceFs.open(palaceDir) };
}

test('Auto-Hydration synthesizes Core 6 for raw human notes without modifying disk', (t) => {
  const { palaceDir, palace } = setupPalaceWithPackFixture(t);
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
  const { palace } = setupPalaceWithPackFixture(t);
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
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  const cardPath = path.join(packDir, '30-Field-Cases', 'ocp-case.md');
  const rawCard = [
    '---',
    'id: PACK_OCP_001',
    'type: field-case',
    'product: Model-X',
    'source_type: local-doc',
    'source_uri: docs/ocp-report.md',
    'editable: auto-generated',
    'tags: [ocp, model-x, protection]',
    'aliases: [OCP-Trip]',
    'source_hash: deadbeef1234',
    'fw_version: v2.4.1',
    'customer: AcmePower',
    'branch: main',
    'report_date: 2026-11-20',
    'author: maintainer',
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
  assert.equal(doc.doc_key, 'employer-kb-example:pack_ocp_001');
  assert.equal(doc.frontmatter.type, 'memory');
  assert.equal(doc.frontmatter.editable, 'generated');
  assert.equal(doc.frontmatter.status, 'active');
  assert.equal(doc.frontmatter.updated, '2026-11-25T10:00:00Z');
  assert.equal(doc.frontmatter.visibility, 'employer');
  assert.deepEqual(doc.frontmatter.asset_refs, ['local://${ASSETS_ROOT}/docs/ocp-report.md']);
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['raw_type'], 'field-case');
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['product'], 'Model-X');
  assert.equal(doc.frontmatter.ext?.['embedded_power']?.['customer'], 'AcmePower');

  const afterStat = fs.statSync(cardPath);
  assert.equal(afterStat.mtimeMs, beforeStat.mtimeMs);
  assert.equal(fs.readFileSync(cardPath, 'utf8'), rawCard);
});

test('legacy-kb-v1 SchemaAdapter sanitizes non-ASCII supersedes ref with 0 disk writes', (t) => {
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  const cardPath = path.join(packDir, '30-Field-Cases', 'panel-a01.md');
  const rawCard = [
    '---',
    'id: feishu-ExampleDocToken0000000001',
    'type: feishu-snapshot',
    'product: Model-X',
    'source_type: feishu',
    'source_uri: https://example.feishu.cn/wiki/WkExampleToken000000000001',
    'editable: auto-generated',
    'tags: [feishu, panel-manual]',
    'supersedes: ModelX-面板操作说明A01.pdf',
    'synced_at: 2026-12-01T17:31:45+08:00',
    '---',
    '# Panel Manual A01',
  ].join('\n');
  fs.writeFileSync(cardPath, rawCard, 'utf8');

  const doc = palace.readDocument('employer-kb-example', '30-Field-Cases/panel-a01.md');
  assert.ok(doc.frontmatter.supersedes && doc.frontmatter.supersedes.length === 1);
  assert.match(doc.frontmatter.supersedes[0] ?? '', /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*$/);
  assert.equal(fs.readFileSync(cardPath, 'utf8'), rawCard);
});

test('employer Ring 2 pack blocks gdrive:// source_uri with PCOS_ERR_CONFIDENTIALITY_BLOCK', (t) => {
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  const badCardPath = path.join(packDir, '30-Field-Cases', 'leak.md');
  fs.writeFileSync(
    badCardPath,
    [
      '---',
      'id: leak-1',
      'type: field-case',
      'product: Model-X',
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
  const packDir = path.join(root, 'pack');
  const assetsDir = path.join(root, 'assets');
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(packDir, '60-Assets'), { recursive: true });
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
      `  employer_kb_path: "${packDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );

  const encodedTarget = `file:///${targetDir.replace(/\\/g, '/')}`
    .replace(/&/g, '%26')
    .replace(/ /g, '%20')
    .replace(/手册/g, '%E6%89%8B%E5%86%8C')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D');
  const packSelfRef = `file:///${path.join(packDir, '60-Assets', 'index.md').replace(/\\/g, '/')}`;
  fs.writeFileSync(path.join(packDir, '60-Assets', 'index.md'), '# Index\n', 'utf8');

  fs.writeFileSync(
    path.join(packDir, '60-Assets', 'pcb.md'),
    `---\nid: asset-pcb\ntype: asset-catalog\nsource_uri: "${encodedTarget}"\n---\n# PCB\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(packDir, '60-Assets', 'self.md'),
    `---\nid: asset-self\ntype: asset-catalog\nsource_uri: ${packSelfRef}\n---\n# Self\n`,
    'utf8'
  );
  fs.writeFileSync(
    path.join(packDir, '60-Assets', 'unmapped.md'),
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

test('hydrateCoreFrontmatter enforces employer visibility ceiling and valid enum fallback', (t) => {
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  const plainPackDir = path.join(path.dirname(packDir), 'plain-pack');
  fs.mkdirSync(plainPackDir, { recursive: true });
  fs.writeFileSync(
    path.join(plainPackDir, 'forced-employer.md'),
    [
      '---',
      'id: forced-emp',
      'type: note',
      'title: Attempted Downgrade',
      'status: active',
      'updated: 2026-12-15',
      'summary: Employer mount must clamp personal visibility.',
      'visibility: personal',
      '---',
      '# Body',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palace.config.palaceRoot, '50-Research', 'bad-vis.md'),
    [
      '---',
      'id: bad-vis-doc',
      'type: research',
      'title: Invalid Visibility Fallback',
      'status: active',
      'updated: 2026-12-15',
      'summary: Unknown visibility falls back to mountVisibility.',
      'visibility: internal-only',
      '---',
      '# Body',
    ].join('\n'),
    'utf8'
  );

  const badVisDoc = palace.readDocument('ring0', '50-Research/bad-vis.md');
  assert.equal(badVisDoc.frontmatter.visibility, 'personal');

  const empPalaceRoot = path.join(path.dirname(packDir), 'emp-palace');
  fs.mkdirSync(empPalaceRoot, { recursive: true });
  const manifest = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace('enabled: false\n    local_binding_key: employer_kb_path\n    visibility: employer\n    schema_adapter_ref: legacy-kb-v1',
      'enabled: true\n    local_binding_key: employer_kb_path\n    visibility: employer');
  fs.writeFileSync(path.join(empPalaceRoot, 'palace.yaml'), manifest, 'utf8');
  const empPalace = PalaceFs.open(empPalaceRoot, {
    localOverrideJson: JSON.stringify({
      schema_version: 1,
      machine_id: 'test',
      bindings: { employer_kb_path: plainPackDir },
    }),
  });
  const clamped = empPalace.readDocument('employer-kb-example', 'forced-employer.md');
  assert.equal(clamped.frontmatter.visibility, 'employer');
});

test('applySchemaAdapter preserves native code_anchors, array asset_refs, links, caused_by, updated, and nested ext', (t) => {
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  fs.writeFileSync(
    path.join(packDir, '30-Field-Cases', 'native-rich.md'),
    [
      '---',
      'id: native-rich-card',
      'type: domain',
      'title: Native Rich Card',
      'status: active',
      'updated: 2026-12-18',
      'summary: Ensures read-time adapter never drops native extended metadata.',
      'asset_refs:',
      '  - local://${ASSETS_ROOT}/10-Documents/spec-a.pdf',
      '  - feishu://wiki/demoToken123',
      'links:',
      '  - employer-kb-example:peer-a',
      'caused_by:',
      '  - ring0:adr-0002',
      'code_anchors:',
      '  - repo_id: demo-repo',
      '    file: src/loop.c',
      '    symbol: runLoop',
      '    line_start: 10',
      '    line_end: 20',
      'ext:',
      '  custom_ns:',
      '    tag_val: keep-me',
      '---',
      '# Native Rich Card',
    ].join('\n'),
    'utf8'
  );
  const doc = palace.readDocument('employer-kb-example', '30-Field-Cases/native-rich.md');
  assert.equal(doc.frontmatter.updated, '2026-12-18');
  assert.equal(doc.frontmatter.code_anchors?.length, 1);
  assert.equal(doc.frontmatter.code_anchors?.[0]?.symbol, 'runLoop');
  assert.deepEqual(doc.frontmatter.asset_refs, [
    'local://${ASSETS_ROOT}/10-Documents/spec-a.pdf',
    'feishu://wiki/demoToken123',
  ]);
  assert.deepEqual(doc.frontmatter.links, ['employer-kb-example:peer-a']);
  assert.deepEqual(doc.frontmatter.caused_by, ['ring0:adr-0002']);
  assert.equal(doc.frontmatter.ext?.['custom_ns']?.['tag_val'], 'keep-me');
});

test('DEF-015: employer adapter clamps visibility, blocks gdrive://, projects asset_refs & strips invalid fields', (t) => {
  const { packDir, palace } = setupPalaceWithPackFixture(t);
  const readCard = (name: string, lines: string[]) => {
    fs.writeFileSync(path.join(packDir, '30-Field-Cases', name), lines.join('\n'), 'utf8');
    return palace.readDocument('employer-kb-example', `30-Field-Cases/${name}`);
  };
  const clamp = readCard('clamp-refs.md', ['---', 'id: clamp-refs', 'type: domain', 'visibility: personal', 'asset_refs: docs/guide.pdf', '---', '# C']);
  assert.equal(clamp.frontmatter.visibility, 'employer');
  assert.deepEqual(clamp.frontmatter.asset_refs, ['local://${ASSETS_ROOT}/docs/guide.pdf']);

  const fileDoc = readCard('file-arr.md', ['---', 'id: file-arr', 'type: domain', 'asset_refs:', '  - file:///Z:/Unbound/spec.pdf', '  - docs/rel.md', '---', '# F']);
  assert.deepEqual(fileDoc.frontmatter.asset_refs, ['local://${UNMAPPED_FILE_ROOT}/Unbound/spec.pdf', 'local://${ASSETS_ROOT}/docs/rel.md']);
  assert.throws(() => readCard('native-gdrive.md', ['---', 'id: native-gdrive', 'type: domain', 'asset_refs:', '  - gdrive://bucket/secret.pdf', '---', '# L']), (e) => isPcosError(e) && e.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

  const clean = readCard('clean.md', [
    '---', 'id: clean-card', 'type: field-case', 'updated: 2026-01-01', 'synced_at: 2026-12-20T08:00:00Z', 'product:', '  nested: bad',
    'code_anchors:', '  - repo_id: r1', '    file: a.ts', '    symbol: okFn', '    line_start: 1', '    line_end: 5',
    '  - repo_id: r1', '    file: b.ts', '    symbol: badRange', '    line_start: 10', '    line_end: 2',
    '  - repo_id: r1', '    file: c.ts', '    symbol: badKey', '    unknown_key: nope', '---', '# Clean',
  ]);
  assert.equal(clean.frontmatter.updated, '2026-12-20T08:00:00Z');
  assert.equal(clean.frontmatter.ext?.['embedded_power']?.['product'], undefined);
  assert.deepEqual(clean.frontmatter.code_anchors?.map((a) => a.symbol), ['okFn']);
});

test('DEF-015: custom adapter fields fall back to native fields before body/default', () => {
  const fm = applySchemaAdapter(
    { id: 'fb-1', type: 'domain', headline: ' ', title: 'Native Title', state: '', status: 'draft', brief: '', summary: 'Native Summary', edit_mode: '', editable: 'generated', keywords: [], tags: ['native-tag'], replaces: [], supersedes: ['old-native'], updated: '2026-01-01', synced_at: '2026-12-20T08:00:00Z' },
    { id_field: 'id', type_field: 'type', ext_namespace: 'ext.demo', title_field: 'headline', status_field: 'state', summary_field: 'brief', editable_field: 'edit_mode', tags_field: 'keywords', supersedes_field: 'replaces', updated_fields: ['synced_at'] },
    { mountId: 'demo', relPath: 'demo.md', body: '# H1', mtimeMs: 1700000000000, mountVisibility: 'personal' }
  );
  assert.equal(fm.title, 'Native Title');
  assert.equal(fm.status, 'draft');
  assert.equal(fm.summary, 'Native Summary');
  assert.equal(fm.editable, 'generated');
  assert.deepEqual(fm.tags, ['native-tag']);
  assert.deepEqual(fm.supersedes, ['old-native']);
  assert.equal(fm.updated, '2026-12-20T08:00:00Z');
});
