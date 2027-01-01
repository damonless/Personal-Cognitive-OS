import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLI_EXIT_CODES, deriveIngestDocId, runCli } from '@pcos/cli';
import { PalaceFs, parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';

interface RunResult { readonly code: number; readonly stdout: string; readonly json: { ok: boolean; data: Record<string, unknown> } | null; }
async function execCli(argv: readonly string[], cwd: string): Promise<RunResult> {
  const out: string[] = [];
  const code = await runCli(argv, { stdout: (s) => out.push(s), stderr: () => {}, cwd });
  const stdout = out.join('');
  return { code, stdout, json: argv.includes('--json') ? (JSON.parse(stdout.trim()) as RunResult['json']) : null };
}
describe('@pcos/cli ingest & doctor regressions', () => {
  it('derives deterministic fallback IDs for non-ASCII filenames and ingests with or without --auto', async () => {
    const now = new Date('2026-12-09T00:00:00Z');
    const idZh = deriveIngestDocId('中文设计说明', '# 标题\n\n内容。\n', { now });
    const [id1, idP, idK] = ['第1章', '_测试', 'ノート'].map((s) => deriveIngestDocId(s, 'body', { now }));
    for (const id of [idZh, id1, idP, idK]) assert.match(id!, /^doc-20261209-[0-9a-f]{8}$/);
    assert.equal(idZh, deriveIngestDocId('中文设计说明', '# 标题\r\n\r\n内容。\r\n', { now }));
    assert.notEqual(idZh, deriveIngestDocId('中文设计说明-v2', '# 标题\n\n内容。\n', { now }));
    assert.notEqual(id1, idP);
    assert.equal(deriveIngestDocId('field-note', 'body', { now }), 'field-note');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-ingest-zh-'));
    const [palace, note] = [path.join(tmp, 'palace'), path.join(tmp, '中文设计说明.md')];
    fs.writeFileSync(note, '---\ntype: research\ntitle: 中文设计说明\nsummary: 测试中文文件名入库。\n---\n\n正文。\n', 'utf8');
    try {
      await execCli(['init', '--dir', palace, '--json'], tmp);
      const dry = await execCli(['ingest', note, '--palace', palace, '--json'], tmp);
      assert.equal(dry.code, CLI_EXIT_CODES.OK);
      assert.equal(dry.json?.data['status'], 'pending_confirmation');
      assert.ok((dry.json?.data['catalog_card'] as { target_rel_path?: string })?.target_rel_path);
      const applied = await execCli(['ingest', note, '--palace', palace, '--auto', '--json'], tmp);
      assert.equal(applied.code, CLI_EXIT_CODES.OK);
      assert.equal(applied.json?.data['status'], 'applied');
      assert.match(String(applied.json?.data['doc_key']), /^ring0:doc-\d{8}-[0-9a-f]{8}$/);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  it('supports --id override, repeatable --asset-ref dedup merge, and rejects invalid flags with exit 2', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-ingest-flags-'));
    const [palace, src] = [path.join(tmp, 'palace'), path.join(tmp, 'draft.md')];
    const [uriA, uriB] = ['local://${ASSETS_ROOT}/10-Documents/spec-a.pdf', 'feishu://docx/tok_123'];
    fs.writeFileSync(src, `---\nid: old-id\ntype: note\ntitle: Flag Test\nsummary: Verify id and refs.\nasset_refs:\n  - ${uriA}\n---\n\nBody.\n`, 'utf8');
    try {
      await execCli(['init', '--dir', palace, '--json'], tmp);
      for (const bad of [['--id', ''], ['--id', 'X'], ['--asset-ref', ''], ['--asset-ref']]) {
        assert.equal((await execCli(['ingest', src, '--palace', palace, ...bad, '--json'], tmp)).code, CLI_EXIT_CODES.INVALID_ARGS);
      }
      const ok = await execCli(['ingest', src, '--palace', palace, '--id', 'custom-card.01', '--asset-ref', uriA, '--asset-ref', uriB, '--auto', '--json'], tmp);
      assert.equal(ok.code, CLI_EXIT_CODES.OK);
      assert.equal(ok.json?.data['doc_key'], 'ring0:custom-card.01');
      const rel = (ok.json?.data['catalog_card'] as { target_rel_path: string }).target_rel_path;
      assert.deepEqual(PalaceFs.open(palace).readDocument('ring0', rel).frontmatter.asset_refs, [uriA, uriB]);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  it('surfaces locatable broken asset_refs in doctor JSON and human output while isolating ro mounts', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-doctor-assets-'));
    const [palace, roDir, zh] = [path.join(tmp, 'palace'), path.join(tmp, 'ro-pack'), path.join(tmp, '中文架构图.md')];
    const missingUri = 'local://${ASSETS_ROOT}/10-Documents/missing-spec.pdf';
    fs.mkdirSync(roDir, { recursive: true });
    fs.writeFileSync(path.join(roDir, 'ro-note.md'), '---\nid: ro-note\ntype: domain\ntitle: RO Note\nstatus: active\nupdated: 2026-12-09\nsummary: RO missing asset.\nasset_refs:\n  - local://${ASSETS_ROOT}/10-Documents/ro-missing.pdf\n---\n\nRO body.\n', 'utf8');
    fs.writeFileSync(zh, '---\ntype: research\ntitle: 中文架构图\nsummary: 关联缺失本地附件。\n---\n\n架构正文。\n', 'utf8');
    try {
      await execCli(['init', '--dir', palace, '--json'], tmp);
      await execCli(['mount', '--palace', palace, '--id', 'ro-pack', '--path', roDir, '--mode', 'ro', '--json'], tmp);
      const ing = await execCli(['ingest', zh, '--palace', palace, '--asset-ref', missingUri, '--auto', '--json'], tmp);
      const docJson = await execCli(['doctor', '--palace', palace, '--json'], tmp);
      const details = docJson.json?.data['broken_link_details'] as Array<Record<string, string>>;
      assert.equal(docJson.json?.data['broken_links'], 1);
      assert.deepEqual([details.length, details[0]?.['source'], details[0]?.['src_doc_key'], details[0]?.['target_ref']], [1, 'asset_ref', ing.json?.data['doc_key'], missingUri]);
      assert.ok(details[0]?.['src_rel_path']);
      assert.equal((docJson.json?.data['readonly_mount_stats'] as Record<string, { broken_links: number }>)['ro-pack']?.broken_links, 1);
      const docHuman = await execCli(['doctor', '--palace', palace], tmp);
      for (const re of [new RegExp(String(ing.json?.data['doc_key'])), /missing-spec\.pdf/, /\[asset_ref\]/]) assert.match(docHuman.stdout, re);
      const assetFile = path.join(palace, '.pcos', 'assets', '10-Documents', 'missing-spec.pdf');
      fs.mkdirSync(path.dirname(assetFile), { recursive: true });
      fs.writeFileSync(assetFile, 'pdf', 'utf8');
      const resolved = await execCli(['doctor', '--palace', palace, '--json'], tmp);
      assert.deepEqual([resolved.json?.data['broken_links'], resolved.json?.data['score']], [0, 100]);
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  it('honors explicit --mount and auto-routes by frontmatter code_anchors[0].repo_id when omitted', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-ingest-mount-route-'));
    const palace = path.join(tmp, 'palace');
    const packDir = path.join(palace, '20-Packs', 'pack-alpha');
    const anchoredNote = path.join(tmp, 'anchored-memory.md');
    const explicitNote = path.join(tmp, 'explicit-mount.md');
    try {
      await execCli(['init', '--dir', palace, '--json'], tmp);
      fs.mkdirSync(path.join(packDir, 'projects', 'repo-alpha', 'memories'), { recursive: true });
      const yamlPath = path.join(palace, 'palace.yaml');
      const manifest = parsePcosYaml(fs.readFileSync(yamlPath, 'utf8'));
      manifest['mounts'] = [
        {
          id: 'pack-alpha',
          ring: 'ring-2',
          mode: 'gated-rw',
          enabled: true,
          rel_path: '20-Packs/pack-alpha',
          visibility: 'employer',
          repo_ids: ['repo-alpha'],
          write_whitelist: ['**'],
          write_schema_validator: 'core-frontmatter',
        },
      ];
      fs.writeFileSync(yamlPath, stringifyPcosYaml(manifest), 'utf8');
      fs.writeFileSync(
        anchoredNote,
        [
          '---',
          'id: anchored-mem-01',
          'type: memory',
          'title: Anchored Memory',
          'status: active',
          'updated: 2026-12-21',
          'summary: Verify auto-routing via code_anchors[0].repo_id when --mount is omitted.',
          'code_anchors:',
          '  - repo_id: repo-alpha',
          '    file: src/main.ts',
          '    symbol: runLoop',
          '---',
          '',
          'Verified root cause body.',
          '',
        ].join('\n'),
        'utf8'
      );
      fs.writeFileSync(
        explicitNote,
        '---\nid: explicit-01\ntype: domain\ntitle: Explicit Mount Note\nstatus: active\nupdated: 2026-12-21\nsummary: Explicit --mount overrides default.\n---\n\nExplicit mount body.\n',
        'utf8'
      );
      const autoRouted = await execCli(['ingest', anchoredNote, '--palace', palace, '--auto', '--json'], tmp);
      assert.equal(autoRouted.code, CLI_EXIT_CODES.OK);
      assert.equal(autoRouted.json?.data['doc_key'], 'pack-alpha:anchored-mem-01');

      const explicitRes = await execCli(['ingest', explicitNote, '--palace', palace, '--mount', 'pack-alpha', '--auto', '--json'], tmp);
      assert.equal(explicitRes.code, CLI_EXIT_CODES.OK);
      assert.equal(explicitRes.json?.data['doc_key'], 'pack-alpha:explicit-01');
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
  it('keeps total_docs, palace_docs, and kit_docs identical across init -> doctor -> issue-report -> search -> doctor -> issue-report', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-doc-count-stability-'));
    const palace = path.join(tmp, 'palace');
    try {
      const initRes = await execCli(['init', '--dir', palace, '--json'], tmp);
      assert.equal(initRes.code, CLI_EXIT_CODES.OK);
      const initTotal = Number(initRes.json?.data['total_docs']);
      const initPalace = Number(initRes.json?.data['palace_docs']);
      const initKit = Number(initRes.json?.data['kit_docs']);
      assert.equal(initRes.json?.data['indexed_docs'], initTotal);
      assert.equal(initTotal, initPalace + initKit);
      assert.ok(initPalace > 0, `Expected palace_docs > 0, got ${initPalace}`);
      assert.ok(initKit > 0, `Expected kit_docs > 0 for default enabled kits, got ${initKit}`);

      const initHuman = await execCli(['init', '--dir', palace], tmp);
      assert.equal(initHuman.code, CLI_EXIT_CODES.OK);
      assert.match(initHuman.stdout, /palace_docs/);
      assert.match(initHuman.stdout, /kit_docs/);

      const doc1 = await execCli(['doctor', '--palace', palace, '--json'], tmp);
      const rep1 = await execCli(['doctor', '--palace', palace, '--issue-report', '--json'], tmp);
      const srch = await execCli(['search', 'palace', '--palace', palace, '--json'], tmp);
      const doc2 = await execCli(['doctor', '--palace', palace, '--json'], tmp);
      const rep2 = await execCli(['doctor', '--palace', palace, '--issue-report', '--json'], tmp);
      const docHuman = await execCli(['doctor', '--palace', palace], tmp);

      assert.equal(srch.code, CLI_EXIT_CODES.OK);
      for (const [label, res, src] of [
        ['doctor#1', doc1, doc1.json?.data],
        ['issue-report#1', rep1, rep1.json?.data['sanitized_health'] as Record<string, unknown> | undefined],
        ['doctor#2', doc2, doc2.json?.data],
        ['issue-report#2', rep2, rep2.json?.data['sanitized_health'] as Record<string, unknown> | undefined],
      ] as const) {
        assert.equal(res.code, CLI_EXIT_CODES.OK, label);
        assert.equal(src?.['total_docs'], initTotal, `${label} total_docs`);
        assert.equal(src?.['palace_docs'], initPalace, `${label} palace_docs`);
        assert.equal(src?.['kit_docs'], initKit, `${label} kit_docs`);
      }
      assert.match(docHuman.stdout, new RegExp(`palace_docs\\s+\\|\\s+${initPalace}`));
      assert.match(docHuman.stdout, new RegExp(`kit_docs\\s+\\|\\s+${initKit}`));
    } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
  });
});
