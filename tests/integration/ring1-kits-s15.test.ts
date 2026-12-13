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
const KIT_IDS = ['software-engineering', 'research-learning'] as const;

function loadKitManifest(kitId: string): { kitDir: string; manifest: KitManifest } {
  const kitDir = path.join(REPO_ROOT, 'kits', kitId);
  const raw = fs.readFileSync(path.join(kitDir, 'kit.yaml'), 'utf8');
  const parsed = parsePcosYaml(raw);
  const res = validateKitManifest(parsed);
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
  return out;
}

test('S15 Ring 1 kit manifests validate and all declared assets exist on disk', () => {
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
    const execPaths = [
      ...(manifest.tools ?? []).map((t) => t.entrypoint),
      ...(manifest.extractors ?? []).map((e) => e.entrypoint),
    ];
    assert.ok(execPaths.length > 0, `${kitId} must declare at least one tool or extractor`);
    for (const rel of execPaths) {
      const abs = path.join(kitDir, rel);
      assert.equal(fs.existsSync(abs) && fs.statSync(abs).isFile(), true, `Missing entrypoint: ${kitId}/${rel}`);
    }
  }
});

test('All S15 kit markdown assets pass Core 6 frontmatter and GatePipeline (Gate 1.5 / security / ReDoS)', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s15-gate-'));
  const telemetry = TelemetryDb.open(tmp);
  const pipeline = GatePipeline.createDefault({ telemetryDb: telemetry });
  try {
    for (const kitId of KIT_IDS) {
      const { kitDir, manifest } = loadKitManifest(kitId);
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
        assert.equal(fmCheck.ok, true, `Invalid frontmatter in ${kitId}/${entry.path}: ${JSON.stringify(fmCheck.ok ? [] : fmCheck.issues)}`);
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
        assert.equal(
          res.verdict.passed,
          true,
          `GatePipeline blocked ${kitId}/${entry.path}: ${JSON.stringify(res.verdict.blocked_by)}`
        );
      }
    }
  } finally {
    telemetry.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('ToolSandbox verifies --self-test and adr-backflow-check validates bidirectional closure', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s15-backflow-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  const sandbox = new ToolSandbox({ defaultCwd: REPO_ROOT });
  for (const kitId of KIT_IDS) {
    const { kitDir, manifest } = loadKitManifest(kitId);
    sandbox.registerKitManifest(kitDir, manifest);
  }

  const st1 = await sandbox.verifySelfTest('software-engineering/adr-backflow-check');
  assert.equal(st1.ok, true);
  const st2 = await sandbox.verifySelfTest('research-learning/document-extractor');
  assert.equal(st2.ok, true);

  const docsDir = path.join(tmp, 'docs');
  fs.mkdirSync(path.join(docsDir, 'adr'), { recursive: true });
  fs.writeFileSync(
    path.join(docsDir, '01-prd.md'),
    '---\nid: sample-prd\ntype: prd\n---\n# Sample PRD\n\n## Storage Limits\n\nRevised by `adr-0001-mirror`.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(docsDir, 'adr', '0001-mirror.md'),
    '---\nid: adr-0001-mirror\ntype: adr\ncaused_by:\n  - sample-prd#storage-limits\n---\n# ADR-0001\n',
    'utf8'
  );

  const passRes = await sandbox.run({
    tool_id: 'software-engineering/adr-backflow-check',
    args: { root_dir: docsDir },
  });
  assert.equal(passRes.exit_code, 0);
  const passJson = JSON.parse(passRes.stdout) as { ok: boolean; backflow_edges: unknown[]; violations: unknown[] };
  assert.equal(passJson.ok, true);
  assert.equal(passJson.backflow_edges.length, 1);
  assert.equal(passJson.violations.length, 0);

  fs.writeFileSync(
    path.join(docsDir, 'adr', '0002-broken.md'),
    '---\nid: adr-0002-broken\ntype: adr\ncaused_by:\n  - sample-prd#nonexistent-anchor\n  - missing-doc#x\n---\n# ADR-0002\n',
    'utf8'
  );
  const failRes = await sandbox.run({
    tool_id: 'software-engineering/adr-backflow-check',
    args: { root_dir: docsDir },
  });
  assert.equal(failRes.exit_code, 0);
  const failJson = JSON.parse(failRes.stdout) as { ok: boolean; violations: { code: string }[] };
  assert.equal(failJson.ok, false);
  assert.deepEqual(
    failJson.violations.map((v) => v.code).sort(),
    ['dangling_caused_by_doc', 'missing_prd_anchor']
  );
});

test('PcosMcpServer auto-discovers enabled kits and pcos_run extracts PDF/DOCX/XLSX/PPTX', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s15-mcp-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const palaceDir = path.join(tmp, 'palace');
  const exitCode = await runCli(['init', palaceDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: tmp });
  assert.equal(exitCode, 0);

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    const zipUrl = pathToFileURL(path.join(REPO_ROOT, 'kits', 'research-learning', 'tools', 'zip-archive.mjs')).href;
    const pdfUrl = pathToFileURL(path.join(REPO_ROOT, 'kits', 'research-learning', 'tools', 'pdf-parser.mjs')).href;
    const { buildZipBuffer } = (await import(zipUrl)) as {
      buildZipBuffer: (entries: { name: string; data: string | Buffer }[]) => Buffer;
    };
    const { buildSamplePdfBuffer } = (await import(pdfUrl)) as {
      buildSamplePdfBuffer: (lines: string[], compress?: boolean) => Buffer;
    };

    const pdfPlain = path.join(tmp, 'plain.pdf');
    const pdfComp = path.join(tmp, 'comp.pdf');
    const pdfScan = path.join(tmp, 'scan.pdf');
    const docxPath = path.join(tmp, 'note.docx');
    const xlsxPath = path.join(tmp, 'sheet.xlsx');
    const pptxPath = path.join(tmp, 'deck.pptx');
    const txtPath = path.join(tmp, 'bad.txt');

    fs.writeFileSync(pdfPlain, buildSamplePdfBuffer(['MCP Plain PDF Line'], false));
    fs.writeFileSync(pdfComp, buildSamplePdfBuffer(['MCP Flate PDF Line'], true));
    fs.writeFileSync(pdfScan, buildSamplePdfBuffer([], false));
    fs.writeFileSync(
      docxPath,
      buildZipBuffer([
        {
          name: 'word/document.xml',
          data: '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>MCP DOCX Text</w:t></w:r></w:p></w:body></w:document>',
        },
      ])
    );
    fs.writeFileSync(
      xlsxPath,
      buildZipBuffer([
        { name: 'xl/workbook.xml', data: '<workbook><sheets><sheet name="Summary" sheetId="1"/></sheets></workbook>' },
        {
          name: 'xl/worksheets/sheet1.xml',
          data: '<worksheet><sheetData><row r="1"><c t="inlineStr"><is><t>Throughput</t></is></c><c><v>99</v></c></row></sheetData></worksheet>',
        },
      ])
    );
    fs.writeFileSync(
      pptxPath,
      buildZipBuffer([
        {
          name: 'ppt/slides/slide1.xml',
          data: '<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree><a:p><a:r><a:t>MCP PPTX Slide</a:t></a:r></a:p></p:spTree></p:cSld></p:sld>',
        },
      ])
    );
    fs.writeFileSync(txtPath, 'not supported', 'utf8');

    for (const [filePath, expected] of [
      [pdfPlain, 'MCP Plain PDF Line'],
      [pdfComp, 'MCP Flate PDF Line'],
      [docxPath, 'MCP DOCX Text'],
      [xlsxPath, 'Throughput'],
      [pptxPath, 'MCP PPTX Slide'],
    ] as const) {
      const out = await server.callTool('pcos_run', {
        tool_id: 'research-learning/document-extractor',
        args: { file_path: filePath },
      });
      assert.equal(validateMcpToolOutput('pcos_run', out).ok, true);
      assert.equal(out.exit_code, 0, out.stderr);
      assert.equal(out.self_test_verified, true);
      const payload = JSON.parse(out.stdout) as { ok: boolean; text: string };
      assert.equal(payload.ok, true);
      assert.match(payload.text, new RegExp(expected));
    }

    const scanOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: pdfScan },
    });
    assert.equal(scanOut.exit_code, 0);
    const scanPayload = JSON.parse(scanOut.stdout) as { fallback_hint?: string };
    assert.equal(scanPayload.fallback_hint, 'scanned_or_image_pdf_use_multimodal_read_file');

    const badOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: txtPath },
    });
    assert.notEqual(badOut.exit_code, 0);

    const hugeDocxPath = path.join(tmp, 'huge.docx');
    const hugePara = '中英混合Payload_0123456789_'.repeat(3500);
    fs.writeFileSync(
      hugeDocxPath,
      buildZipBuffer([
        {
          name: 'word/document.xml',
          data: `<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${hugePara}</w:t></w:r></w:p></w:body></w:document>`,
        },
      ])
    );
    const hugeOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: hugeDocxPath, max_chars: 100_000 },
    });
    assert.equal(hugeOut.exit_code, 0, hugeOut.stderr);
    assert.equal(hugeOut.truncated, false);
    assert.ok(Buffer.byteLength(hugeOut.stdout, 'utf8') < 65_536);
    const hugePayload = JSON.parse(hugeOut.stdout) as {
      ok: boolean;
      truncated: boolean;
      sections: { title: string; char_count: number }[];
    };
    assert.equal(hugePayload.ok, true);
    assert.equal(hugePayload.truncated, true);
    assert.equal(Array.isArray(hugePayload.sections), true);
    assert.ok((hugePayload.sections[0]?.char_count ?? 0) > 60_000);

    const seOut = await server.callTool('pcos_run', {
      tool_id: 'software-engineering/adr-backflow-check',
      args: { root_dir: path.join(REPO_ROOT, 'docs', 'adr') },
    });
    assert.equal(seOut.exit_code, 0);
    assert.equal(seOut.self_test_verified, true);

    // Dual-font CJK PDF without BOM, beginbfrange array, page slicing, metadata mode, and garble fallback (DEF-002)
    const { buildSampleCjkPdfBuffer } = (await import(pdfUrl)) as {
      buildSampleCjkPdfBuffer: () => Buffer;
    };
    const cjkPdfPath = path.join(tmp, 'dual-cjk.pdf');
    fs.writeFileSync(cjkPdfPath, buildSampleCjkPdfBuffer());

    const cjkOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: cjkPdfPath },
    });
    assert.equal(cjkOut.exit_code, 0, cjkOut.stderr);
    const cjkJson = JSON.parse(cjkOut.stdout) as { total_pages: number; text: string };
    assert.equal(cjkJson.total_pages, 2);
    assert.ok(cjkJson.text.includes('中文测'));
    assert.ok(cjkJson.text.includes('试'));
    assert.ok(cjkJson.text.includes('页'));

    const page2Out = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: cjkPdfPath, page_start: 2, page_end: 2 },
    });
    const page2Json = JSON.parse(page2Out.stdout) as { pages_extracted: number; text: string };
    assert.equal(page2Json.pages_extracted, 1);
    assert.equal(page2Json.text, '页');

    const metaOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: cjkPdfPath, mode: 'metadata' },
    });
    const metaJson = JSON.parse(metaOut.stdout) as { total_pages: number; text: string; sections: unknown[] };
    assert.equal(metaJson.total_pages, 2);
    assert.equal(metaJson.text, '');
    assert.equal(metaJson.sections.length, 2);

    const garbledPdfPath = path.join(tmp, 'garbled.pdf');
    fs.writeFileSync(garbledPdfPath, buildSamplePdfBuffer(['\x81\x82\x83\x84\x85\x86\x87\x88\x89\x8a'.repeat(6)], false));
    const garbledOut = await server.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: garbledPdfPath },
    });
    const garbledJson = JSON.parse(garbledOut.stdout) as { quality_warning?: string; fallback_hint?: string };
    assert.ok(garbledJson.quality_warning);
    assert.equal(garbledJson.fallback_hint, 'complex_or_garbled_pdf_use_cataloging_workbench_or_multimodal');
  } finally {
    server.close();
  }

  // Disabled kit must not auto-register
  const palaceYamlPath = path.join(palaceDir, 'palace.yaml');
  const manifest = parsePcosYaml(fs.readFileSync(palaceYamlPath, 'utf8'));
  manifest['kits'] = [
    { id: 'software-engineering', enabled: false },
    { id: 'research-learning', enabled: false },
  ];
  fs.writeFileSync(palaceYamlPath, stringifyPcosYaml(manifest), 'utf8');

  const disabledServer = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    const blocked = await disabledServer.callTool('pcos_run', {
      tool_id: 'research-learning/document-extractor',
      args: { file_path: path.join(tmp, 'plain.pdf') },
    });
    assert.equal(blocked.error?.code, 'PCOS_ERR_NOT_FOUND');
  } finally {
    disabledServer.close();
  }
});

test('pcos bootstrap renders software-engineering templates and enforces physical non-symlink mirror', async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-s15-boot-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const palaceDir = path.join(tmp, 'palace');
  const repoDir = path.join(tmp, 'my-service');
  fs.mkdirSync(path.join(repoDir, '.git'), { recursive: true });

  await runCli(['init', palaceDir, '--json'], { stdout: () => {}, stderr: () => {}, cwd: tmp });

  let stdout = '';
  const code = await runCli(
    ['bootstrap', '--repo', repoDir, '--kit', 'software-engineering', '--palace', palaceDir, '--json'],
    { stdout: (s) => { stdout += s; }, stderr: () => {}, cwd: tmp }
  );
  assert.equal(code, 0, stdout);

  const profile = fs.readFileSync(path.join(repoDir, '.agents', 'PROFILE.md'), 'utf8');
  assert.match(profile, /# Project Profile: my-service/);
  assert.equal(profile.includes('{{slug}}'), false);
  assert.equal(profile.includes('{{kits}}'), false);

  const projectState = fs.readFileSync(path.join(palaceDir, '70-Projects', 'my-service', 'PROJECT_STATE.md'), 'utf8');
  assert.match(projectState, /id: project-state-my-service/);
  assert.match(projectState, /# my-service — PROJECT_STATE/);
  assert.equal(projectState.includes('{{slug}}'), false);
  const { frontmatter: psFm } = splitFrontmatter(projectState);
  assert.ok(psFm);
  assert.equal(validateCoreFrontmatter(psFm).ok, true);

  const mirrorDir = path.join(repoDir, '.agents', 'kits', 'software-engineering');
  for (const file of walkAllFiles(mirrorDir)) {
    assert.equal(fs.lstatSync(file).isSymbolicLink(), false, `Symlink forbidden: ${file}`);
  }
  const drift = checkRing3Workspace({
    sourceDir: path.join(REPO_ROOT, 'kits', 'software-engineering'),
    workspaceRoot: repoDir,
    targetSubdir: 'kits/software-engineering',
  });
  assert.equal(drift.clean, true);
});

test('All 11 microkernel packages maintain zero third-party runtime dependencies', () => {
  const pkgRoot = path.join(REPO_ROOT, 'packages');
  const pkgDirs = fs.readdirSync(pkgRoot, { withFileTypes: true }).filter((d) => d.isDirectory());
  assert.equal(pkgDirs.length, 11);
  for (const dir of pkgDirs) {
    const pkgJson = JSON.parse(fs.readFileSync(path.join(pkgRoot, dir.name, 'package.json'), 'utf8')) as {
      dependencies?: Record<string, string>;
    };
    for (const dep of Object.keys(pkgJson.dependencies ?? {})) {
      assert.equal(dep.startsWith('@pcos/'), true, `Forbidden runtime dep "${dep}" in packages/${dir.name}`);
    }
  }
});
