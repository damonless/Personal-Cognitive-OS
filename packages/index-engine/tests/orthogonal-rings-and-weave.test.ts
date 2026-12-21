import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deriveEffectiveRing } from '@pcos/palace-fs';
import { IndexEngine, computePeerGraph, projectEnabledKitsIntoDb, resolveAllEdges } from '@pcos/index-engine';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function mkPalaceFixture(t: { after: (fn: () => void) => void }): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-wave2-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '10-Self'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '80-Domains'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '90-Capabilities'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '70-Projects', 'proj-a', 'memories'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '20-Packs', 'work-pack', 'domains'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '20-Packs', 'work-pack', 'projects', 'repo-alpha', 'memories'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '20-Packs', 'work-pack', 'projects', 'repo-beta', 'memories'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceDir, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: wave2-test',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'mounts:',
      '  - id: work-pack',
      '    enabled: true',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    visibility: employer',
      '    rel_path: 20-Packs/work-pack',
      '    projects_dir: projects',
      '    repo_ids: [repo-alpha, repo-beta]',
      '    write_whitelist: [domains/**, projects/**]',
      '    write_schema_validator: core-frontmatter',
      'asset_policy:',
      '  employer_allowed_schemes: [local]',
      '  personal_allowed_schemes: [local]',
      '  max_git_file_bytes: 2097152',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  return palaceDir;
}

test('deriveEffectiveRing enforces orthogonal Ring 0-3 mapping and employer pack clamp', () => {
  assert.equal(
    deriveEffectiveRing({ mountId: 'ring0', mountRing: 'ring-0', mountVisibility: 'personal', relPath: '10-Self/00-user.md', docType: 'preference' }),
    'ring-0'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'ring0', mountRing: 'ring-0', mountVisibility: 'personal', relPath: '90-Capabilities/rules/r.md', docType: 'rule' }),
    'ring-1'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'ring0', mountRing: 'ring-0', mountVisibility: 'personal', relPath: '80-Domains/topic.md', docType: 'domain' }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'ring0', mountRing: 'ring-0', mountVisibility: 'personal', relPath: '70-Projects/app/memories/bug.md', docType: 'memory' }),
    'ring-3'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'ring0', mountRing: 'ring-0', mountVisibility: 'personal', relPath: '30-Product/method.md', docType: 'principle' }),
    'ring-1'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'work-pack', mountRing: 'ring-2', mountVisibility: 'employer', relPath: 'capabilities/tool.md', docType: 'tool' }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({
      mountId: 'work-pack', mountRing: 'ring-2', mountVisibility: 'employer',
      relPath: 'custom-caps/x.md', docType: 'rule', ringRoutes: ['custom-caps=ring-1'],
    }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({ mountId: 'work-pack', mountRing: 'ring-2', mountVisibility: 'employer', relPath: 'projects/alpha/memories/m.md', docType: 'memory' }),
    'ring-3'
  );
});

test('CJK bigrams, ASCII<->CJK boundary split, coverage gate, repo_id isolation, ledgers, tools, and peers', async (t) => {
  const palaceDir = mkPalaceFixture(t);
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'domains', '主控模式原理.md'),
    [
      '---',
      'id: mode-principle',
      'type: domain',
      'title: 转换器工作模式与ms级保护原理',
      'status: active',
      'updated: 2026-12-20',
      'summary: Core mode transition law and millisecond overload protection.',
      'tags: [converter, overload, protection]',
      '---',
      '# 转换器工作模式与ms级保护原理',
      '',
      '转换器ms级保护在过载时执行快检，关联 [[能量优先级矩阵]]。',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'domains', '能量优先级矩阵.md'),
    [
      '---',
      'id: energy-matrix',
      'type: domain',
      'title: 能量优先级矩阵',
      'status: active',
      'updated: 2026-12-20',
      'summary: Three-axis energy priority matrix.',
      'tags: [energy, matrix]',
      '---',
      '能量管理矩阵引用 [[主控模式原理]]。',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'domains', 'noise-card.md'),
    [
      '---',
      'id: noise-card',
      'type: domain',
      'title: 通用记录',
      'status: active',
      'updated: 2026-12-20',
      'summary: Unrelated single-token note.',
      '---',
      '此处仅提及保护一词，无其他关键词。',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'projects', 'repo-alpha', 'memories', 'alpha-bug.md'),
    [
      '---',
      'id: alpha-bug',
      'type: memory',
      'title: Alpha 转换器过载修复',
      'status: active',
      'updated: 2026-12-20',
      'summary: Repo alpha overload fix linked to principle.',
      'code_anchors:',
      '  - repo_id: repo-alpha',
      '    file: src/overload.c',
      '    symbol: CheckOverloadMs',
      '---',
      '参考 [[能量优先级矩阵]] 与 [[主控模式原理]]。',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'projects', 'repo-beta', 'memories', 'beta-bug.md'),
    [
      '---',
      'id: beta-bug',
      'type: memory',
      'title: Beta 转换器过载修复',
      'status: active',
      'updated: 2026-12-20',
      'summary: Repo beta overload fix isolated from alpha.',
      'code_anchors:',
      '  - repo_id: repo-beta',
      '    file: src/beta.c',
      '    symbol: CheckBetaOverload',
      '---',
      'Beta overload case.',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '70-Projects', 'proj-a', 'DEFECTS.md'),
    '---\nid: defects-ledger\ntype: project-state\ntitle: Defects Ledger\nstatus: active\nupdated: 2026-12-20\nsummary: 转换器ms级保护 ledger.\n---\n转换器ms级保护\n',
    'utf8'
  );

  const kitsDir = path.join(REPO_ROOT, 'kits');
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    projectEnabledKitsIntoDb(engine.db, { kitsRootDir: kitsDir });
    resolveAllEdges(engine.db);

    // ASCII<->CJK boundary recall + coverage gate + ledger exclusion
    const mixedHit = await engine.search({
      level: 'L1',
      query: '转换器ms级保护',
      statuses: ['active'],
      limit: 10,
      toolSources: [{ tool_id: 'logic-matrix-query', description: '转换器 能量 矩阵 保护 query tool' }],
    });
    const keys = mixedHit.results.map((r) => String(r['doc_key']));
    assert.ok(keys.includes('work-pack:mode-principle'));
    assert.equal(keys.includes('work-pack:noise-card'), false);
    assert.equal(keys.includes('ring0:defects-ledger'), false);
    assert.ok(mixedHit.recommended_tools?.some((t) => t.tool_id === 'logic-matrix-query'));

    // repo_id isolates foreign Ring 3 memories
    const scoped = await engine.search({ level: 'L1', query: '转换器过载修复', repo_id: 'repo-alpha', limit: 10 });
    const scopedKeys = scoped.results.map((r) => String(r['doc_key']));
    assert.ok(scopedKeys.includes('work-pack:alpha-bug'));
    assert.equal(scopedKeys.includes('work-pack:beta-bug'), false);

    // kits/* virtual projection (DEF-012)
    const kitHit = await engine.search({ level: 'L1', query: 'Feynman', rings: ['ring-1'], limit: 10 });
    assert.ok(kitHit.results.some((r) => String(r['doc_key']).startsWith('kit-research-learning:')));

    // Chinese stem [[wikilinks]] -> resolved PeerGraph
    const peers = computePeerGraph(engine.db, 'work-pack:energy-matrix', []);
    assert.ok(peers.outbound.includes('work-pack:mode-principle'));
    assert.ok(peers.inbound.includes('work-pack:mode-principle'));
    assert.ok(peers.cases.includes('work-pack:alpha-bug'));
  } finally {
    engine.close();
  }
});
