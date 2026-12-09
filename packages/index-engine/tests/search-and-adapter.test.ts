import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { computeSha256 } from '@pcos/palace-fs';
import { IndexEngine } from '@pcos/index-engine';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function createBilingualPalace(t: { after: (fn: () => void) => void }): { palaceDir: string; packDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-search-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const packDir = path.join(root, 'external-pack');
  fs.mkdirSync(path.join(palaceDir, '70-Projects'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(packDir, '30-Cases'), { recursive: true });
  fs.mkdirSync(path.join(packDir, '90-Templates'), { recursive: true });

  const tpl = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace('enabled: false\n    local_binding_key: employer_kb_path', 'enabled: true\n    local_binding_key: employer_kb_path');
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), tpl, 'utf8');
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    `schema_version: 1\nmachine_id: test-win\nbindings:\n  employer_kb_path: "${packDir.replace(/\\/g, '\\\\')}"\n`,
    'utf8'
  );

  // Short CJK weighting test docs: title > summary > body
  fs.writeFileSync(
    path.join(palaceDir, '70-Projects', 'cjk-body.md'),
    '---\nid: cjk-body\ntype: memory\ntitle: Cooling System\nstatus: active\nupdated: 2026-12-02\nsummary: General thermal guide.\n---\n检查风扇转速异常。\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '70-Projects', 'cjk-title.md'),
    '---\nid: cjk-title\ntype: memory\ntitle: 风扇控制逻辑\nstatus: active\nupdated: 2026-12-02\nsummary: PWM duty cycle curve.\n---\nDetailed fan PWM curve.\n',
    'utf8'
  );

  // Bilingual & camelCase docs
  fs.writeFileSync(
    path.join(palaceDir, '70-Projects', 'ocp-en.md'),
    '---\nid: ocp-en\ntype: memory\ntitle: Hardware OCP Trip Analysis\nstatus: active\nupdated: 2026-12-02\nsummary: Overcurrent comparator trip threshold.\n---\nThe busSoftFaultFlag flag triggers when OCP comparator latches.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '70-Projects', 'ocp-zh.md'),
    '---\nid: ocp-zh\ntype: memory\ntitle: 硬件过流保护排查\nstatus: active\nupdated: 2026-12-02\nsummary: 冷启动母线电容与辅源激活时序。\n---\n过流保护在母线电容充电阶段动作。\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '70-Projects', 'ocp-archived.md'),
    '---\nid: ocp-archived\ntype: memory\ntitle: 风扇旧版记录\nstatus: archived\nupdated: 2026-01-01\nsummary: Legacy fan note.\n---\n风扇旧版参数。\n',
    'utf8'
  );

  // External schema-adapter docs (must remain 0 bytes modified)
  fs.writeFileSync(
    path.join(packDir, '30-Cases', 'fault-01.md'),
    '---\nid: Fault-01-busSoftFaultFlag\ntype: field-case\nproduct: DEV-A\nsource_type: local-code\neducation: none\neditable: auto-generated\ntags: [fault, busSoftFaultFlag]\nsupersedes: 旧版文档A01.pdf\n---\n# Fault 01\n\nbusSoftFaultFlag 触发与母线电容检测。\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(packDir, '90-Templates', 'ignored-template.md'),
    '---\nid: tmpl-ignored\ntype: template\n---\n风扇模板不应入索。\n',
    'utf8'
  );

  return { palaceDir, packDir };
}

test('Dual FTS5, <3 CJK weighting, bilingual expansion, camelCase split, and status ranking', async (t) => {
  const { palaceDir } = createBilingualPalace(t);
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync();

    // < 3 CJK fallback: title hit (active) > body hit > archived
    const shortCjk = await engine.search({ level: 'L1', query: '风扇' });
    assert.equal(shortCjk.results[0]?.['doc_key'], 'ring0:cjk-title');
    assert.equal(shortCjk.results[shortCjk.results.length - 1]?.['doc_key'], 'ring0:ocp-archived');

    // Long CJK trigram
    const longCjk = await engine.search({ level: 'L1', query: '母线电容' });
    assert.ok(longCjk.results.some((r) => r['doc_key'] === 'ring0:ocp-zh'));
    assert.ok(longCjk.results.some((r) => r['doc_key'] === 'employer-kb-example:fault-01-bussoftfaultflag'));

    // Bilingual two-way recall: Chinese query -> English doc, English query -> Chinese doc
    const zhToEn = await engine.search({ level: 'L1', query: '过流保护' });
    assert.ok(zhToEn.results.some((r) => r['doc_key'] === 'ring0:ocp-en'));
    const enToZh = await engine.search({ level: 'L1', query: 'OCP' });
    assert.ok(enToZh.results.some((r) => r['doc_key'] === 'ring0:ocp-zh'));

    // CamelCase splitting
    const camelExact = await engine.search({ level: 'L1', query: 'busSoftFaultFlag' });
    assert.ok(camelExact.results.length >= 1);
    const camelSplit = await engine.search({ level: 'L1', query: 'bus soft fault' });
    assert.ok(camelSplit.results.some((r) => r['doc_key'] === 'employer-kb-example:fault-01-bussoftfaultflag'));

    // 90-Templates excluded for schema-adapted mount
    assert.equal(engine.getDocument('employer-kb-example:tmpl-ignored'), null);
  } finally {
    engine.close();
  }
});

const LIVE_LEGACY_KB_ROOT = process.env['PCOS_LIVE_LEGACY_KB_ROOT'];

test('Live read-only legacy KB mount: 0 source modifications, <5ms lazy check, and >=95% golden recall', {
  skip: !LIVE_LEGACY_KB_ROOT,
}, async (t) => {
  const kbRoot = path.resolve(LIVE_LEGACY_KB_ROOT!);
  const walkMd = (dir: string): string[] => {
    const out: string[] = [];
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) out.push(...walkMd(full));
      else if (ent.isFile() && ent.name.toLowerCase().endsWith('.md')) out.push(full);
    }
    return out;
  };
  const beforeFiles = walkMd(kbRoot);
  const beforeSnap = new Map(
    beforeFiles.map((f) => [f, { sha: computeSha256(fs.readFileSync(f)), mtime: fs.statSync(f).mtimeMs }])
  );

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-live-legacy-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, '.pcos'), { recursive: true });
  const tpl = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace('enabled: false\n    local_binding_key: employer_kb_path', 'enabled: true\n    local_binding_key: employer_kb_path');
  fs.writeFileSync(path.join(tmp, 'palace.yaml'), tpl, 'utf8');
  fs.writeFileSync(
    path.join(tmp, '.pcos', 'local.yaml'),
    `schema_version: 1\nmachine_id: live-legacy\nbindings:\n  employer_kb_path: "${kbRoot.replace(/\\/g, '\\\\')}"\n`,
    'utf8'
  );

  const engine = IndexEngine.open(tmp, { enableWatcher: false });
  try {
    const initRes = await engine.sync();
    assert.equal(initRes.skipped_errors.length, 0);
    const expectedDocsEnv = process.env['PCOS_LIVE_EXPECTED_DOCS'];
    if (expectedDocsEnv !== undefined && expectedDocsEnv !== '') {
      assert.equal(initRes.upserted, Number(expectedDocsEnv));
    } else {
      assert.ok(initRes.upserted >= 1);
    }

    await engine.sync(); // warm OS/SQLite cache
    const lazyRes = await engine.sync();
    assert.equal(lazyRes.state, 'CLEAN');
    assert.ok(lazyRes.lazy_sync_ms < 5, `Expected < 5ms live lazy check, got ${lazyRes.lazy_sync_ms}ms`);

    const defaultGoldenQueries: { query: string; expectAny: string[] }[] = [
      { query: '电芯', expectAny: ['cell', '电芯'] },
      { query: '风扇', expectAny: ['fan', '风扇'] },
      { query: '辅源激活', expectAny: ['sps', '辅源'] },
      { query: '母线电容', expectAny: ['bus', '母线', '电容'] },
      { query: 'busSoftFaultFlag', expectAny: ['bussoftfaultflag'] },
      { query: 'ERR-70', expectAny: ['err-70'] },
      { query: 'MCU-X', expectAny: ['mcu-x'] },
    ];
    const goldenQueriesJson = process.env['PCOS_LIVE_GOLDEN_QUERIES_JSON'];
    const goldenQueries = goldenQueriesJson
      ? (JSON.parse(goldenQueriesJson) as { query: string; expectAny: string[] }[])
      : defaultGoldenQueries;
    let matched = 0;
    for (const g of goldenQueries) {
      const res = await engine.search({ level: 'L1', query: g.query, limit: 5 });
      const hit = res.results.some((r) => {
        const hay = `${String(r['doc_key'])} ${String(r['title'])} ${String(r['snippet'] ?? '')}`.toLowerCase();
        return g.expectAny.some((kw) => hay.includes(kw));
      });
      if (hit) matched += 1;
    }
    assert.ok(matched / goldenQueries.length >= 0.95, `Aligned ${matched}/${goldenQueries.length}`);
  } finally {
    engine.close();
  }

  const afterFiles = walkMd(kbRoot);
  assert.equal(afterFiles.length, beforeFiles.length);
  for (const f of afterFiles) {
    const prev = beforeSnap.get(f)!;
    assert.equal(computeSha256(fs.readFileSync(f)), prev.sha);
    assert.equal(fs.statSync(f).mtimeMs, prev.mtime);
  }
});
