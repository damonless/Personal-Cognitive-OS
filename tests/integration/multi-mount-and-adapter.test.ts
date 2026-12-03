import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import { runCli } from '@pcos/cli';
import { IndexEngine } from '@pcos/index-engine';
import { PcosMcpServer } from '@pcos/mcp-server';
import { computeSha256 } from '@pcos/palace-fs';
import { TelemetryDb } from '@pcos/telemetry';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

async function execCliJson(
  argv: readonly string[],
  cwd: string
): Promise<{ exitCode: number; json: { ok: boolean; code: string; data?: Record<string, unknown> } }> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  const text = (stdout || stderr).trim();
  const json = JSON.parse(text) as { ok: boolean; code: string; data?: Record<string, unknown> };
  return { exitCode, json };
}

function walkMarkdownFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkMarkdownFiles(full));
    else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) out.push(full);
  }
  return out.sort();
}

test('Multi-Mount ro/gated-rw governance, Auto-Hydration, lossless rebuild, and zero-residual unmount', async (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-int-mount-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));

  const palaceDir = path.join(root, 'palace');
  const assetsDir = path.join(root, 'assets');
  const legacyDir = path.join(root, 'employer-kb-pack');
  const gatedDir = path.join(root, 'gated-pack');
  const targetAsset = path.join(assetsDir, 'PCB & Schematic Diagram', '手册[Dev_Alpha]');
  fs.mkdirSync(targetAsset, { recursive: true });
  fs.mkdirSync(path.join(legacyDir, '20-Customers'), { recursive: true });
  fs.mkdirSync(path.join(legacyDir, '60-Assets-Catalog'), { recursive: true });
  fs.mkdirSync(path.join(gatedDir, '30-Cases'), { recursive: true });
  fs.mkdirSync(path.join(gatedDir, '99-Other'), { recursive: true });

  const initOutcome = await execCliJson(
    ['init', palaceDir, '--assets-root', assetsDir, '--json'],
    root
  );
  assert.equal(initOutcome.exitCode, 0);

  const encodedAsset = `file:///${targetAsset.replace(/\\/g, '/')}`
    .replace(/&/g, '%26')
    .replace(/ /g, '%20')
    .replace(/手册/g, '%E6%89%8B%E5%86%8C')
    .replace(/\[/g, '%5B')
    .replace(/\]/g, '%5D');
  fs.writeFileSync(
    path.join(legacyDir, '20-Customers', 'alpha.md'),
    [
      '---',
      'id: cust-alpha-dev-alpha',
      'type: customer-release',
      'product: [MODEL-3A]',
      'customer: 客户甲',
      'branch: Dev_Alpha',
      "fw_version: '4007.20260917'",
      `source_uri: "${encodedAsset}"`,
      'editable: human-owned',
      'tags: [customer-release, zeta]',
      '---',
      '# 客户甲定制档案',
      '',
      '## 基本信息',
      '- 客户: 客户甲',
      '',
      '## 软体修改记录',
      '- V1000_20260917 默认参数定制。',
      '',
    ].join('\n'),
    'utf8'
  );

  // gated-rw missing whitelist/validator must fail
  const badMount = await execCliJson(
    ['mount', '--palace', palaceDir, '--id', 'gated', '--path', gatedDir, '--mode', 'gated-rw', '--json'],
    root
  );
  assert.notEqual(badMount.exitCode, 0);
  assert.equal(badMount.json.code, 'PCOS_ERR_SCHEMA_INVALID');

  const mountLegacy = await execCliJson(
    [
      'mount', '--palace', palaceDir, '--id', 'employer-kb', '--path', legacyDir,
      '--mode', 'ro', '--visibility', 'employer', '--adapter', 'legacy-kb-v1', '--json',
    ],
    root
  );
  assert.equal(mountLegacy.exitCode, 0);

  const mountGated = await execCliJson(
    [
      'mount', '--palace', palaceDir, '--id', 'gated', '--path', gatedDir,
      '--mode', 'gated-rw', '--visibility', 'employer',
      '--whitelist', '30-Cases/**', '--validator', 'embedded-power-v1', '--json',
    ],
    root
  );
  assert.equal(mountGated.exitCode, 0);

  // Raw human note Auto-Hydration + <=50ms incremental upsert
  const rawNotePath = path.join(palaceDir, '50-Research', 'human-raw.md');
  fs.writeFileSync(rawNotePath, '# Thermal Notes\n\nFan PWM curve notes.\n', 'utf8');

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
  try {
    const syncStart = performance.now();
    const syncRes = await server.context.curator.context.index.sync();
    const syncMs = performance.now() - syncStart;
    assert.equal(syncRes.upserted, 1);
    assert.ok(syncMs <= 50, `Expected single-file incremental upsert <= 50ms, got ${syncMs.toFixed(2)}ms`);

    const searchRes = await server.callTool('pcos_search', { level: 'L1', query: '客户甲', limit: 5 });
    assert.equal(searchRes.error, undefined);
    const hit = searchRes.results[0] as Record<string, unknown> | undefined;
    assert.equal(hit?.['doc_key'], 'employer-kb:cust-alpha-dev-alpha');

    const inspectRes = await server.callTool('pcos_inspect', {
      id: 'employer-kb:cust-alpha-dev-alpha',
      section: '软体修改记录',
    });
    assert.equal(inspectRes.error, undefined);
    assert.ok(inspectRes.content.includes('V1000_20260917'));
    assert.equal(inspectRes.resolved_assets?.[0]?.status, 'resolved');

    // ro mount write blocked
    await assert.rejects(
      () =>
        server.context.curator.context.index.palace.writeDocument({
          mountId: 'employer-kb',
          relPath: '20-Customers/new.md',
          frontmatter: {
            id: 'new-doc',
            type: 'memory',
            title: 'Blocked',
            status: 'active',
            updated: '2026-12-03',
            summary: 'Should fail on ro mount',
          },
          body: '# Blocked',
          createOnly: true,
        }),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_MOUNT_READONLY'
    );

    // gated-rw non-whitelisted path blocked
    await assert.rejects(
      () =>
        server.context.curator.context.index.palace.writeDocument({
          mountId: 'gated',
          relPath: '99-Other/outside.md',
          frontmatter: {
            id: 'outside-doc',
            type: 'memory',
            title: 'Outside',
            status: 'active',
            updated: '2026-12-03',
            summary: 'Outside whitelist',
            visibility: 'employer',
          },
          body: '# Outside',
          createOnly: true,
        }),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_GATED_RW_DENIED'
    );
  } finally {
    server.close();
  }

  // Delete palace.db & verify lossless rebuild without affecting telemetry.db
  const palaceDbPath = path.join(palaceDir, '.pcos', 'palace.db');
  const telemetryPath = path.join(palaceDir, '.pcos', 'telemetry.db');
  assert.equal(fs.existsSync(telemetryPath), true);
  fs.rmSync(palaceDbPath, { force: true });

  const rebuiltEngine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await rebuiltEngine.rebuild();
    assert.ok(rebuiltEngine.stats().documents >= 2);
  } finally {
    rebuiltEngine.close();
  }
  const tel = TelemetryDb.open(palaceDir);
  tel.close();

  const unmountOut = await execCliJson(['unmount', '--palace', palaceDir, '--id', 'employer-kb', '--json'], root);
  assert.equal(unmountOut.exitCode, 0);
  const unmountData = unmountOut.json.data!;
  assert.equal(unmountData['remaining_docs_for_mount'], 0);
  assert.equal(unmountData['residual_ring0_refs'], 0);
});

const LIVE_EMPLOYER_KB_ROOT = process.env['PCOS_LIVE_EMPLOYER_KB_ROOT'];
const LIVE_ASSETS_ROOT = process.env['PCOS_LIVE_ASSETS_ROOT'];

test('Live EmployerKB 267-doc Dual-Run Shadow Check: 6 golden groups >=95%, <5ms lazy check, 0 disk writes', {
  skip: !LIVE_EMPLOYER_KB_ROOT,
}, async (t) => {
  const kbRoot = path.resolve(LIVE_EMPLOYER_KB_ROOT!);
  const beforeFiles = walkMarkdownFiles(kbRoot);
  const beforeSnap = new Map(
    beforeFiles.map((f) => [f, { sha: computeSha256(fs.readFileSync(f)), mtime: fs.statSync(f).mtimeMs }])
  );

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-live-s14-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'ring0-palace');
  const assetsDir = LIVE_ASSETS_ROOT ? path.resolve(LIVE_ASSETS_ROOT) : path.join(root, 'assets');

  const initOut = await execCliJson(['init', palaceDir, '--assets-root', assetsDir, '--json'], root);
  assert.equal(initOut.exitCode, 0);
  const seedBody = fs.readFileSync(path.join(REPO_ROOT, 'docs', '00-USER-PROFILE-AND-PREFERENCES.md'), 'utf8');
  fs.writeFileSync(path.join(palaceDir, '10-Self', '00-user-profile.md'), seedBody, 'utf8');

  const mountOut = await execCliJson(
    [
      'mount', '--palace', palaceDir, '--id', 'employer-kb', '--path', kbRoot,
      '--mode', 'ro', '--visibility', 'employer', '--adapter', 'legacy-kb-v1', '--json',
    ],
    root
  );
  assert.equal(mountOut.exitCode, 0);

  const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: true } });
  try {
    await server.context.curator.context.index.sync();
    const cleanSync = await server.context.curator.context.index.sync();
    assert.equal(cleanSync.state, 'CLEAN');
    assert.ok(cleanSync.lazy_sync_ms < 5, `Expected <5ms lazy check, got ${cleanSync.lazy_sync_ms}ms`);

    const searchQueries = [
      { name: 'G1a-short-cjk', args: { level: 'L1', query: '供应商乙', limit: 5 }, expectAny: ['vendor-beta', '供应商乙'] },
      { name: 'G1b-short-cjk', args: { level: 'L1', query: '风扇', limit: 5 }, expectAny: ['fan', '风扇'] },
      { name: 'G2a-trigram', args: { level: 'L1', query: '辅源激活', limit: 5 }, expectAny: ['sps', '辅源'] },
      { name: 'G2b-trigram', args: { level: 'L1', query: '母线电容', limit: 5 }, expectAny: ['bus', '母线', '电容'] },
      { name: 'G3a-symbol', args: { level: 'L1', query: 'cBusSoftFault', limit: 5 }, expectAny: ['cbussoftfault'] },
      { name: 'G3b-fault', args: { level: 'L1', query: 'LCD-70', limit: 5 }, expectAny: ['lcd-70', 'cbusauxfail'] },
      {
        name: 'G4-customer',
        args: { level: 'L1', query: '默认参数 客户甲', types: ['customer-release'], limit: 5 },
        expectAny: ['cust-alpha-dev-alpha'],
      },
      { name: 'G6a-asset', args: { level: 'L1', query: 'MCU_G4_SAMPLE_A', limit: 5 }, expectAny: ['asset-catalog-mcu-stm32g4'] },
      { name: 'G6b-asset', args: { level: 'L1', query: 'MODEL-A3 PCB', limit: 5 }, expectAny: ['asset-catalog-hw-pcb'] },
    ];

    let hits = 0;
    for (const q of searchQueries) {
      const out = await server.callTool('pcos_search', q.args);
      assert.equal(out.error, undefined, `${q.name} returned error: ${JSON.stringify(out.error)}`);
      const ok = out.results.some((r) => {
        const hay = `${String(r['doc_key'])} ${String(r['title'])} ${String(r['rel_path'] ?? '')} ${String(r['summary'] ?? '')} ${String(r['snippet'] ?? '')}`.toLowerCase();
        return q.expectAny.some((kw) => hay.includes(kw));
      });
      if (ok) hits += 1;
      if (q.name === 'G4-customer') {
        assert.equal(out.results[0]?.['doc_key'], 'employer-kb:cust-alpha-dev-alpha');
      }
      if (q.name === 'G6b-asset' && LIVE_ASSETS_ROOT) {
        const pcbHit = out.results.find((r) => r['doc_key'] === 'employer-kb:asset-catalog-hw-pcb') as
          | { resolved_assets?: { status: string; resolved_path?: string }[] }
          | undefined;
        assert.equal(pcbHit?.resolved_assets?.[0]?.status, 'resolved');
        assert.equal(fs.existsSync(pcbHit?.resolved_assets?.[0]?.resolved_path ?? ''), true);
      }
    }
    assert.ok(hits / searchQueries.length >= 0.95, `Top-3/5 recall ${hits}/${searchQueries.length} < 95%`);

    const g5 = await server.callTool('pcos_inspect', {
      id: 'employer-kb:cust-alpha-dev-alpha',
      section: '软体修改记录',
    });
    assert.equal(g5.error, undefined);
    assert.ok(g5.content.includes('V1000_20260917'));
    assert.equal(g5.content.includes('## 基本信息'), false);
    assert.ok(g5.token_estimate <= 1500);
  } finally {
    server.close();
  }

  const unmountOut = await execCliJson(['unmount', '--palace', palaceDir, '--id', 'employer-kb', '--json'], root);
  assert.equal(unmountOut.exitCode, 0);
  const unmountData = unmountOut.json.data!;
  assert.equal(unmountData['remaining_docs_for_mount'], 0);
  assert.equal(unmountData['residual_ring0_refs'], 0);

  const afterFiles = walkMarkdownFiles(kbRoot);
  assert.equal(afterFiles.length, beforeFiles.length);
  for (const f of afterFiles) {
    const prev = beforeSnap.get(f)!;
    assert.equal(computeSha256(fs.readFileSync(f)), prev.sha);
    assert.equal(fs.statSync(f).mtimeMs, prev.mtime);
  }
});
