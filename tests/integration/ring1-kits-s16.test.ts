import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  validateCoreFrontmatter,
  validateKitManifest,
  validateMcpToolOutput,
  type KitManifest,
} from '@pcos/contracts';
import { runCli } from '@pcos/cli';
import { GatePipeline } from '@pcos/gatekeeper';
import { checkRing3Workspace } from '@pcos/host-sync';
import { PcosMcpServer } from '@pcos/mcp-server';
import { parsePcosYaml, splitFrontmatter, stringifyPcosYaml } from '@pcos/palace-fs';
import { ToolSandbox } from '@pcos/runtime-exec';
import { TelemetryDb } from '@pcos/telemetry';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const KIT_IDS = ['embedded-power-firmware', 'deliverable-qa'] as const;

function loadKitManifest(kitId: string): { kitDir: string; manifest: KitManifest } {
  const kitDir = path.join(REPO_ROOT, 'kits', kitId);
  const raw = fs.readFileSync(path.join(kitDir, 'kit.yaml'), 'utf8');
  const res = validateKitManifest(parsePcosYaml(raw));
  assert.equal(res.ok, true, `${kitId}/kit.yaml validation failed: ${JSON.stringify(res.ok ? [] : res.issues)}`);
  if (!res.ok) throw new Error('unreachable');
  return { kitDir, manifest: res.value };
}

function walkAllFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const abs = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkAllFiles(abs));
    else if (entry.isFile()) out.push(abs);
  }
  return out.sort();
}

function enableAllKitsInPalace(palaceDir: string): void {
  const palaceYamlPath = path.join(palaceDir, 'palace.yaml');
  const manifest = parsePcosYaml(fs.readFileSync(palaceYamlPath, 'utf8'));
  manifest['kits'] = [
    { id: 'software-engineering', enabled: true },
    { id: 'research-learning', enabled: true },
    { id: 'embedded-power-firmware', enabled: true },
    { id: 'deliverable-qa', enabled: true },
  ];
  fs.writeFileSync(palaceYamlPath, stringifyPcosYaml(manifest), 'utf8');
}

test('S16 Ring 1 kit manifests validate and all declared assets exist on disk', () => {
  for (const kitId of KIT_IDS) {
    const { kitDir, manifest } = loadKitManifest(kitId);
    const docPaths = [
      ...(manifest.rules ?? []).map((r) => r.path),
      ...(manifest.workflows ?? []).map((w) => w.path),
      ...(manifest.templates ?? []).map((t) => t.path),
    ];
    assert.ok(docPaths.length > 0, `${kitId} must declare markdown assets`);
    for (const rel of docPaths) {
      const abs = path.join(kitDir, rel);
      assert.equal(fs.existsSync(abs) && fs.statSync(abs).isFile(), true, `Missing asset: ${kitId}/${rel}`);
    }
    const execPaths = [...(manifest.tools ?? []).map((t) => t.entrypoint)];
    assert.ok(execPaths.length > 0, `${kitId} must declare at least one tool`);
    for (const rel of execPaths) {
      const abs = path.join(kitDir, rel);
      assert.equal(fs.existsSync(abs) && fs.statSync(abs).isFile(), true, `Missing entrypoint: ${kitId}/${rel}`);
    }
  }
});

test('All S16 kit assets pass Core 6 frontmatter, GatePipeline (Gate 1.5), and zero employer/model leak scan', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s16-gate-'));
  const telemetry = TelemetryDb.open(tmp);
  const pipeline = GatePipeline.createDefault({ telemetryDb: telemetry });
  const { validateFiles } = (await import(
    pathToFileURL(path.join(REPO_ROOT, 'scripts', 'pre-push-guard.mjs')).href
  )) as { validateFiles: (entries: readonly { rel: string; abs: string }[]) => string[] };
  const concreteChipVendorTokens = ['STM32', 'TMS320'];

  try {
    for (const kitId of KIT_IDS) {
      const { kitDir, manifest } = loadKitManifest(kitId);
      const kitFiles = walkAllFiles(kitDir);
      const guardErrors = validateFiles(
        kitFiles.map((abs) => ({ rel: path.relative(REPO_ROOT, abs).replace(/\\/g, '/'), abs }))
      );
      assert.deepEqual(guardErrors, [], `Kit ${kitId} failed pre-push-guard scan: ${guardErrors.join('; ')}`);
      for (const file of kitFiles) {
        const text = fs.readFileSync(file, 'utf8');
        for (const token of concreteChipVendorTokens) {
          assert.equal(text.includes(token), false, `Forbidden chip vendor family "${token}" in ${file}`);
        }
      }
      const docEntries = [
        ...(manifest.rules ?? []),
        ...(manifest.workflows ?? []),
        ...(manifest.templates ?? []),
      ];
      for (const entry of docEntries) {
        const raw = fs.readFileSync(path.join(kitDir, entry.path), 'utf8');
        const { frontmatter, body } = splitFrontmatter(raw);
        assert.ok(frontmatter, `Missing frontmatter in ${kitId}/${entry.path}`);
        const fmCheck = validateCoreFrontmatter(frontmatter);
        assert.equal(fmCheck.ok, true, `Invalid frontmatter in ${kitId}/${entry.path}`);
        if (!fmCheck.ok) continue;
        const res = await pipeline.run({
          action: 'validate',
          mount_id: 'ring1',
          doc_key: `ring1:${fmCheck.value.id}`,
          ring: 'ring-1',
          visibility: 'public',
          rel_path: `kits/${kitId}/${entry.path}`,
          target_zone: '90-Capabilities',
          is_kit_target: true,
          skip_snapshot: true,
          frontmatter: fmCheck.value,
          body,
        });
        assert.equal(res.verdict.passed, true, `GatePipeline blocked ${kitId}/${entry.path}: ${JSON.stringify(res.verdict.blocked_by)}`);
      }
    }
  } finally {
    telemetry.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ToolSandbox --self-test and PcosMcpServer pcos_run for kb_lookup_customer and deliverable-inspector', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s16-mcp-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const sandbox = new ToolSandbox({ defaultCwd: REPO_ROOT });
  for (const kitId of KIT_IDS) {
    const { kitDir, manifest } = loadKitManifest(kitId);
    sandbox.registerKitManifest(kitDir, manifest);
  }
  assert.equal((await sandbox.verifySelfTest('embedded-power-firmware/kb_lookup_customer')).ok, true);
  assert.equal((await sandbox.verifySelfTest('deliverable-qa/deliverable-inspector')).ok, true);

  const palaceDir = path.join(tmp, 'palace');
  const packDir = path.join(tmp, 'pack');
  const assetsDir = path.join(tmp, 'assets');
  fs.mkdirSync(path.join(packDir, '20-Customers'), { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(assetsDir, 'acme.pdf'), 'pdf-stub', 'utf8');

  const acmeCard = [
    '---',
    'id: cust-acme-dev-acme',
    'type: customer-release',
    'product: [1P-Unit]',
    'customer: AcmePower',
    'branch: Dev_Acme',
    'fw_version: V1001_20260101',
    `source_uri: "file:///${assetsDir.replace(/\\/g, '/')}/acme.pdf"`,
    'editable: human-owned',
    'tags: [customer-release, acme]',
    '---',
    '# AcmePower Release',
    '',
    '## 软体修改记录',
    '- Adjusted startup ramp for AcmePower.',
    '',
    '[Release Sheet](local://${ASSETS_ROOT}/acme.pdf)',
    '',
  ].join('\n');
  fs.writeFileSync(path.join(packDir, '20-Customers', 'acme.md'), acmeCard, 'utf8');

  await runCli(['init', palaceDir, '--assets-root', assetsDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: tmp });
  enableAllKitsInPalace(palaceDir);
  await runCli(
    ['mount', '--palace', palaceDir, '--id', 'pack', '--path', packDir, '--mode', 'ro', '--visibility', 'employer', '--adapter', 'legacy-kb-v1', '--json'],
    { stdout: () => {}, stderr: () => {}, cwd: tmp }
  );

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    await server.context.curator.context.index.sync();

    const custOut = await server.callTool('pcos_run', {
      tool_id: 'embedded-power-firmware/kb_lookup_customer',
      args: { customer_or_branch: 'AcmePower' },
    });
    assert.equal(validateMcpToolOutput('pcos_run', custOut).ok, true);
    assert.equal(custOut.exit_code, 0, custOut.stderr);
    const custJson = JSON.parse(custOut.stdout) as { ok: boolean; matches: { branch: string; fw_version: string; xls_summary: string; assets: unknown[] }[] };
    assert.equal(custJson.ok, true);
    assert.equal(custJson.matches[0]?.branch, 'Dev_Acme');
    assert.equal(custJson.matches[0]?.fw_version, 'V1001_20260101');
    assert.match(custJson.matches[0]?.xls_summary ?? '', /startup ramp/);
    assert.ok((custJson.matches[0]?.assets.length ?? 0) >= 1);

    const directOut = await server.callTool('pcos_run', {
      tool_id: 'embedded-power-firmware/kb_lookup_customer',
      args: { customer_or_branch: 'Dev_Acme', kb_root: packDir },
    });
    assert.equal(directOut.exit_code, 0);
    assert.equal((JSON.parse(directOut.stdout) as { source_mode: string }).source_mode, 'kb_root');

    // Synthesize deliverable fixtures in tmp and inspect via pcos_run
    const zipUrl = pathToFileURL(path.join(REPO_ROOT, 'kits', 'deliverable-qa', 'tools', 'zip-ooxml.mjs')).href;
    const { buildInMemoryZip } = (await import(zipUrl)) as {
      buildInMemoryZip: (files: { name: string; content: string | Buffer; useBit3Descriptor?: boolean }[]) => Buffer;
    };

    const badXlsxPath = path.join(tmp, 'bad.xlsx');
    fs.writeFileSync(
      badXlsxPath,
      buildInMemoryZip([
        { name: 'xl/_rels/workbook.xml.rels', content: '<Relationships><Relationship Id="rId1" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="rId2" Target="sharedStrings.xml"/></Relationships>', useBit3Descriptor: true },
        { name: 'xl/workbook.xml', content: '<workbook><sheets><sheet name="Summary" r:id="rId1"/></sheets></workbook>', useBit3Descriptor: true },
        { name: 'xl/sharedStrings.xml', content: '<sst><si><t>ColA</t></si><si><t>Extra</t></si><si><t>東京</t><rPh sb="0" eb="2"><t>とうきょう</t></rPh></si></sst>', useBit3Descriptor: true },
        { name: 'xl/worksheets/sheet1.xml', content: '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2"><f>SUM(1,2)</f></c><c r="B2" t="e"><v>#DIV/0!</v></c><c r="C2" t="s"><v>2</v></c></row></sheetData></worksheet>', useBit3Descriptor: true },
      ])
    );
    const xlsxRes = await server.callTool('pcos_run', {
      tool_id: 'deliverable-qa/deliverable-inspector',
      args: { file_path: badXlsxPath, expected_shape: { sheets: ['Summary'], headers: { Summary: ['ColA'] }, strictColumns: true } },
    });
    assert.equal(validateMcpToolOutput('pcos_run', xlsxRes).ok, true);
    assert.equal(xlsxRes.exit_code, 0, xlsxRes.stderr);
    assert.ok(Buffer.byteLength(xlsxRes.stdout, 'utf8') < 65_536);
    const xlsxJson = JSON.parse(xlsxRes.stdout) as { ok: boolean; canonicalText: string; defects: { code: string }[] };
    assert.equal(xlsxJson.ok, false);
    const xlsxCodes = xlsxJson.defects.map((d) => d.code);
    assert.ok(xlsxCodes.includes('UNCACHED_FORMULA'));
    assert.ok(xlsxCodes.includes('FORMULA_ERROR'));
    assert.ok(xlsxCodes.includes('SHAPE_CONFORMANCE_DEVIATION'));
    assert.equal(xlsxJson.canonicalText.includes('東京'), true);
    assert.equal(xlsxJson.canonicalText.includes('とうきょう'), false);

    const ole2Path = path.join(tmp, 'legacy.xls');
    fs.writeFileSync(ole2Path, Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]));
    const ole2Res = await server.callTool('pcos_run', { tool_id: 'deliverable-qa/deliverable-inspector', args: { file_path: ole2Path } });
    assert.equal((JSON.parse(ole2Res.stdout) as { defects: { code: string }[] }).defects[0]?.code, 'UNSUPPORTED_LEGACY_OLE2');

    const docxPath = path.join(tmp, 'doc.docx');
    fs.writeFileSync(docxPath, buildInMemoryZip([{ name: 'word/document.xml', content: '<w:document><w:body><w:p><w:r><w:t>Draft TODO item</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:t>K</w:t></w:tc><w:tc><w:t>V</w:t></w:tc></w:tr></w:tbl></w:body></w:document>' }]));
    const docxRes = await server.callTool('pcos_run', { tool_id: 'deliverable-qa/deliverable-inspector', args: { file_path: docxPath } });
    const docxJson = JSON.parse(docxRes.stdout) as { canonicalText: string; defects: { code: string }[] };
    assert.ok(docxJson.canonicalText.includes('| K | V |'));
    assert.ok(docxJson.defects.some((d) => d.code === 'PLACEHOLDER_LEAK'));

    const csvPath = path.join(tmp, 'bad.csv');
    fs.writeFileSync(csvPath, 'h1,h2\n"open,2,3\n', 'utf8');
    const csvRes = await server.callTool('pcos_run', { tool_id: 'deliverable-qa/deliverable-inspector', args: { file_path: csvPath } });
    const csvCodes = (JSON.parse(csvRes.stdout) as { defects: { code: string }[] }).defects.map((d) => d.code);
    assert.ok(csvCodes.includes('UNCLOSED_QUOTE'));
    assert.ok(csvCodes.includes('RAGGED_COLUMNS'));
  } finally {
    server.close();
  }
});

test('pcos bootstrap --kit embedded-power-firmware renders templates with non-symlink mirror', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s16-boot-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const palaceDir = path.join(tmp, 'palace');
  const repoDir = path.join(tmp, 'fw-node');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

  await runCli(['init', palaceDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: tmp });
  const code = await runCli(
    ['bootstrap', '--repo', repoDir, '--kit', 'embedded-power-firmware', '--palace', palaceDir, '--json'],
    { stdout: () => {}, stderr: () => {}, cwd: tmp }
  );
  assert.equal(code, 0);

  const profile = fs.readFileSync(path.join(repoDir, '.agents', 'PROFILE.md'), 'utf8');
  assert.match(profile, /# Firmware Project Profile: fw-node/);
  assert.equal(profile.includes('{{slug}}'), false);

  const psRaw = fs.readFileSync(path.join(palaceDir, '70-Projects', 'fw-node', 'PROJECT_STATE.md'), 'utf8');
  const { frontmatter } = splitFrontmatter(psRaw);
  assert.ok(frontmatter);
  assert.equal(validateCoreFrontmatter(frontmatter).ok, true);

  for (const file of walkAllFiles(path.join(repoDir, '.agents', 'kits', 'embedded-power-firmware'))) {
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false);
  }
  const drift = checkRing3Workspace({
    sourceDir: path.join(REPO_ROOT, 'kits', 'embedded-power-firmware'),
    workspaceRoot: repoDir,
    targetSubdir: 'kits/embedded-power-firmware',
  });
  assert.equal(drift.clean, true);
});

const LIVE_LEGACY_KB_ROOT = process.env['PCOS_LIVE_LEGACY_KB_ROOT'];
const LIVE_ASSETS_ROOT = process.env['PCOS_LIVE_ASSETS_ROOT'];
const LIVE_CUSTOMER_QUERY = process.env['PCOS_LIVE_CUSTOMER_QUERY'] ?? 'CustomerAlpha';
const LIVE_CUSTOMER_BRANCH = process.env['PCOS_LIVE_CUSTOMER_BRANCH'] ?? 'Dev_Alpha';
const LIVE_CUSTOMER_FW_RE = new RegExp(process.env['PCOS_LIVE_CUSTOMER_FW_RE'] ?? '1001|20260101');

test('Live Legacy KB Group 4 Regression: kb_lookup_customer returns expected branch & fw with 0 disk writes', {
  skip: !LIVE_LEGACY_KB_ROOT,
}, async (t) => {
  const kbRoot = path.resolve(LIVE_LEGACY_KB_ROOT!);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s16-live-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const palaceDir = path.join(tmp, 'palace');
  const assetsDir = LIVE_ASSETS_ROOT ? path.resolve(LIVE_ASSETS_ROOT) : path.join(tmp, 'assets');

  await runCli(['init', palaceDir, '--assets-root', assetsDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: tmp });
  enableAllKitsInPalace(palaceDir);
  await runCli(
    ['mount', '--palace', palaceDir, '--id', 'legacy-kb', '--path', kbRoot, '--mode', 'ro', '--visibility', 'employer', '--adapter', 'legacy-kb-v1', '--json'],
    { stdout: () => {}, stderr: () => {}, cwd: tmp }
  );

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    await server.context.curator.context.index.sync();
    const res = await server.callTool('pcos_run', {
      tool_id: 'embedded-power-firmware/kb_lookup_customer',
      args: { customer_or_branch: LIVE_CUSTOMER_QUERY },
    });
    assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);
    assert.equal(res.exit_code, 0, res.stderr);
    const json = JSON.parse(res.stdout) as {
      ok: boolean;
      total: number;
      matches: { branch: string; fw_version: string; xls_summary: string; assets: unknown[] }[];
    };
    assert.equal(json.ok, true);
    assert.ok(json.total >= 1);
    const hit = json.matches.find((m) => m.branch === LIVE_CUSTOMER_BRANCH);
    assert.ok(hit, `Expected ${LIVE_CUSTOMER_BRANCH} match, got: ${JSON.stringify(json.matches)}`);
    assert.match(hit.fw_version, LIVE_CUSTOMER_FW_RE);
    assert.ok(hit.xls_summary.length > 0);
    assert.ok(hit.assets.length >= 1);
  } finally {
    server.close();
  }
});
