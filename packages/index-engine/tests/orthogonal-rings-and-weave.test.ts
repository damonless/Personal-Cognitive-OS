import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { deriveEffectiveRing } from '@pcos/palace-fs';
import { IndexEngine, compileLexiconConfig, computePeerGraph, extractDocumentEdges, projectEnabledKitsIntoDb, readVirtualKitDocument, resolveAllEdges } from '@pcos/index-engine';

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

test('DEF-020: global L1 search folds linked ring-3 cases into peers.cases, preserves unlinked ring-3, and soft-boosts preferredRepoId', async (t) => {
  const palaceDir = mkPalaceFixture(t);
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '90-Capabilities', 'rules'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '90-Capabilities', 'rules', 'guard-rule.md'),
    [
      '---',
      'id: guard-rule',
      'type: rule',
      'title: Guard Principle Rule',
      'status: active',
      'updated: 2026-12-20',
      'summary: Guard principle rule for overload guard protection.',
      '---',
      'Guard principle rule covering overload guard behavior.',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'domains', '主控模式原理.md'),
    [
      '---',
      'id: mode-principle',
      'type: domain',
      'title: 转换器过载 Guard 原理',
      'status: active',
      'updated: 2026-12-20',
      'summary: Overload guard protection principle.',
      '---',
      '转换器过载保护原理 overload guard。',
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
      '    symbol: CheckOverload',
      '---',
      '参考 [[主控模式原理]] 进行转换器过载修复。',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '20-Packs', 'work-pack', 'projects', 'repo-alpha', 'memories', 'alpha-unlinked.md'),
    [
      '---',
      'id: alpha-unlinked',
      'type: memory',
      'title: Overload Guard Alpha Fix',
      'status: active',
      'updated: 2026-12-20',
      'summary: Unlinked overload guard fix in repo alpha.',
      'code_anchors:',
      '  - repo_id: repo-alpha',
      '    file: src/guard.c',
      '    symbol: AlphaGuard',
      '---',
      'Overload guard alpha standalone fix.',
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
      'summary: Unlinked beta overload guard fix.',
      'code_anchors:',
      '  - repo_id: repo-beta',
      '    file: src/beta.c',
      '    symbol: CheckBeta',
      '---',
      'Overload guard beta standalone fix.',
      '',
    ].join('\n'),
    'utf8'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    resolveAllEdges(engine.db);

    // 1. Global L1 query folds linked alpha-bug into mode-principle.peers.cases and keeps unlinked beta-bug
    const foldedOut = await engine.search({ level: 'L1', query: '转换器过载', statuses: ['active'], limit: 10 });
    const foldedKeys = foldedOut.results.map((r) => String(r['doc_key']));
    assert.ok(foldedKeys.includes('work-pack:mode-principle'));
    assert.equal(foldedKeys.includes('work-pack:alpha-bug'), false);
    assert.ok(foldedKeys.includes('work-pack:beta-bug'));
    const principleHit = foldedOut.results.find((r) => r['doc_key'] === 'work-pack:mode-principle') as Record<string, unknown>;
    assert.deepEqual(principleHit['peers'], { cases: ['work-pack:alpha-bug'] });

    // 2. Standalone bug-only query still returns unlinked ring-3 card
    const bugOnly = await engine.search({ level: 'L1', query: 'Beta 转换器过载修复', statuses: ['active'], limit: 10 });
    assert.ok(bugOnly.results.some((r) => r['doc_key'] === 'work-pack:beta-bug'));

    // 3. preferredRepoId soft-boosts repo-alpha without blocking repo-beta, staying below ring-1/2
    const preferred = await engine.search({
      level: 'L1',
      query: 'overload guard',
      statuses: ['active'],
      preferredRepoId: 'repo-alpha',
      limit: 10,
    });
    const prefKeys = preferred.results.map((r) => String(r['doc_key']));
    assert.ok(prefKeys.includes('ring0:guard-rule'));
    assert.ok(prefKeys.includes('work-pack:alpha-unlinked'));
    assert.ok(prefKeys.includes('work-pack:beta-bug'));
    const idxRule = prefKeys.indexOf('ring0:guard-rule');
    const idxAlpha = prefKeys.indexOf('work-pack:alpha-unlinked');
    const idxBeta = prefKeys.indexOf('work-pack:beta-bug');
    assert.ok(idxRule < idxAlpha, `expected ring-1 rule before preferred ring-3: ${JSON.stringify(prefKeys)}`);
    assert.ok(idxAlpha < idxBeta, `expected preferred repo-alpha before repo-beta: ${JSON.stringify(prefKeys)}`);

    // 4. Explicit repo_id still hard-isolates foreign ring-3 memories
    const hardScoped = await engine.search({
      level: 'L1',
      query: 'overload guard',
      statuses: ['active'],
      repo_id: 'repo-alpha',
      limit: 10,
    });
    const hardKeys = hardScoped.results.map((r) => String(r['doc_key']));
    assert.ok(hardKeys.includes('work-pack:alpha-unlinked'));
    assert.equal(hardKeys.includes('work-pack:beta-bug'), false);
  } finally {
    engine.close();
  }
});

test('DEF-022: projectEnabledKitsIntoDb purges disabled/unlisted kits and readVirtualKitDocument enforces containment', async (t) => {
  const palaceDir = mkPalaceFixture(t);
  const kitsDir = path.join(path.dirname(palaceDir), 'custom-kits');
  const kitA = path.join(kitsDir, 'kit-alpha', 'rules');
  const kitB = path.join(kitsDir, 'kit-beta', 'rules');
  fs.mkdirSync(kitA, { recursive: true });
  fs.mkdirSync(kitB, { recursive: true });
  fs.writeFileSync(path.join(kitsDir, 'kit-alpha', 'kit.yaml'), 'id: kit-alpha\nname: Kit Alpha\n', 'utf8');
  fs.writeFileSync(path.join(kitsDir, 'kit-beta', 'kit.yaml'), 'id: kit-beta\nname: Kit Beta\n', 'utf8');
  fs.writeFileSync(
    path.join(kitA, 'alpha-rule.md'),
    '---\nid: alpha-rule\ntype: rule\ntitle: Alpha Kit Rule\nstatus: active\nupdated: 2026-12-20\nsummary: Alpha rule.\n---\nAlpha kit rule content.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(kitB, 'beta-rule.md'),
    '---\nid: beta-rule\ntype: rule\ntitle: Beta Kit Rule\nstatus: active\nupdated: 2026-12-20\nsummary: Beta rule.\n---\nBeta kit rule content.\n',
    'utf8'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync();
    projectEnabledKitsIntoDb(engine.db, {
      kitsRootDir: kitsDir,
      enabledKits: [
        { id: 'kit-alpha', enabled: true },
        { id: 'kit-beta', enabled: true },
      ],
    });
    assert.ok(engine.getDocument('kit-kit-alpha:alpha-rule'));
    assert.ok(engine.getDocument('kit-kit-beta:beta-rule'));
    assert.ok(readVirtualKitDocument(engine.db, 'kit-kit-alpha', 'rules/alpha-rule.md'));
    assert.equal(readVirtualKitDocument(engine.db, 'kit-kit-alpha', '../kit-beta/rules/beta-rule.md'), null);

    // Disabling kit-beta and unlisting kit-alpha (even with nonexistent rootDir) purges both cleanly
    projectEnabledKitsIntoDb(engine.db, {
      kitsRootDir: kitsDir,
      enabledKits: [
        { id: 'kit-alpha', enabled: true },
        { id: 'kit-beta', enabled: false },
      ],
    });
    assert.ok(engine.getDocument('kit-kit-alpha:alpha-rule'));
    assert.equal(engine.getDocument('kit-kit-beta:beta-rule'), null);
    const betaHits = await engine.search({ level: 'L1', query: 'Beta kit rule content', limit: 10 });
    assert.equal(betaHits.results.some((r) => r['doc_key'] === 'kit-kit-beta:beta-rule'), false);

    projectEnabledKitsIntoDb(engine.db, {
      kitsRootDir: path.join(path.dirname(palaceDir), 'missing-kits-dir'),
      enabledKits: [],
    });
    assert.equal(engine.getDocument('kit-kit-alpha:alpha-rule'), null);
  } finally {
    engine.close();
  }
});

test('DEF-023: lexicon coverage floor, CJK split/connectors, ring-0 precision, and pre-LIMIT/BM25 filtering', async (t) => {
  const palaceDir = mkPalaceFixture(t);
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '90-Capabilities', 'cache-en.md'),
    '---\nid: cache-en\ntype: rule\ntitle: Cache Policy\nstatus: active\nupdated: 2026-12-20\nsummary: Cache guidelines only.\n---\nUse cache for hot reads.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '90-Capabilities', 'cache-mem-en.md'),
    '---\nid: cache-mem-en\ntype: rule\ntitle: Memory Cache Policy\nstatus: active\nupdated: 2026-12-20\nsummary: Memory and cache limits.\n---\nKeep memory and cache bounded.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '10-Self', 'host-pref.md'),
    '---\nid: host-pref\ntype: preference\ntitle: Host Sync Preference\nstatus: active\nupdated: 2026-12-20\nsummary: 四环架构与宿主规则。\n---\n宿主偏好保持极简，按预算同步。\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '90-Capabilities', 'ring-0-rule.md'),
    '---\nid: ring-0-rule\ntype: rule\ntitle: Ring-0 Core Rule\nstatus: active\nupdated: 2026-12-20\nsummary: Applies strictly to ring-0.\n---\nOnly ring-0 docs here.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'ring-2-rule.md'),
    '---\nid: ring-2-rule\ntype: domain\ntitle: Ring-2 Domain Rule\nstatus: active\nupdated: 2026-12-20\nsummary: Applies strictly to ring-2.\n---\nOnly ring-2 docs here.\n',
    'utf8'
  );
  // High-BM25 excluded ledger + valid doc for pre-normalization filter check
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '70-Projects', 'proj-a', 'DEFECTS.md'),
    '---\nid: proj-defects\ntype: project-state\ntitle: UniqueSignalX UniqueSignalX\nstatus: active\nupdated: 2026-12-20\nsummary: UniqueSignalX UniqueSignalX.\n---\nUniqueSignalX UniqueSignalX UniqueSignalX.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'valid-signal.md'),
    '---\nid: valid-signal\ntype: domain\ntitle: Signal Note\nstatus: active\nupdated: 2026-12-20\nsummary: Valid signal note.\n---\nContains UniqueSignalX once.\n',
    'utf8'
  );

  const lexicon = compileLexiconConfig({
    synonyms: { 缓存: ['cache'], 内存: ['memory'] },
  });
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false, lexicon });
  try {
    await engine.sync({ fullScan: true });

    // 1. 2-term query where only 1 term hits via lexicon is blocked; 1-term or both-hit passes
    const oneTermLex = await engine.search({ level: 'L1', query: '缓存', limit: 10 });
    assert.ok(oneTermLex.results.some((r) => r['doc_key'] === 'ring0:cache-en'));
    const twoTermPartial = await engine.search({ level: 'L1', query: '缓存 nonexistent', limit: 10 });
    assert.equal(twoTermPartial.results.length, 0);
    const twoTermBoth = await engine.search({ level: 'L1', query: '缓存 内存', limit: 10 });
    assert.ok(twoTermBoth.results.some((r) => r['doc_key'] === 'ring0:cache-mem-en'));
    assert.equal(twoTermBoth.results.some((r) => r['doc_key'] === 'ring0:cache-en'), false);

    // 2. Multi-word CJK query with split words / connectors matches cleanly without bogus bigram penalty
    const splitCjk = await engine.search({ level: 'L1', query: '偏好同步', limit: 10 });
    assert.ok(splitCjk.results.some((r) => r['doc_key'] === 'ring0:host-pref'));
    const connCjk = await engine.search({ level: 'L1', query: '四环与宿主同步', limit: 10 });
    assert.ok(connCjk.results.some((r) => r['doc_key'] === 'ring0:host-pref'));

    // 3. Hyphenated digit token: ring-0 does NOT match ring-2
    const ringZero = await engine.search({ level: 'L1', query: 'ring-0', limit: 10 });
    const ringZeroKeys = ringZero.results.map((r) => String(r['doc_key']));
    assert.ok(ringZeroKeys.includes('ring0:ring-0-rule'));
    assert.equal(ringZeroKeys.includes('ring0:ring-2-rule'), false);

    // 4. Excluded DEFECTS.md must not distort BM25 max normalization or recent L1 LIMIT
    const sigRes = await engine.search({ level: 'L1', query: 'UniqueSignalX', limit: 10 });
    const sigHit = sigRes.results.find((r) => r['doc_key'] === 'ring0:valid-signal');
    assert.ok(sigHit);
    assert.ok(Number(sigHit['score']) >= 0.7, `Expected uncrushed score >= 0.7, got ${sigHit['score']}`);
    const recentL1 = await engine.search({ level: 'L1', limit: 10 });
    assert.equal(recentL1.results.some((r) => r['doc_key'] === 'ring0:proj-defects'), false);
  } finally {
    engine.close();
  }
});

test('DEF-024: edge resolver prefers active over superseded, parses [[target|alias]], skips superseded/archived peers, and re-resolves on purgeMount', async (t) => {
  const palaceDir = mkPalaceFixture(t);
  const extPack = path.join(path.dirname(palaceDir), 'ext-pack');
  fs.mkdirSync(extPack, { recursive: true });
  fs.writeFileSync(
    path.join(extPack, 'shared-topic.md'),
    '---\nid: shared-ext\ntype: domain\ntitle: Shared Topic\nstatus: active\nupdated: 2026-12-20\nsummary: External active copy.\n---\nExternal active.\n',
    'utf8'
  );
  // Add ext-pack mount via portable local_binding_key
  const yamlPath = path.join(palaceDir, 'palace.yaml');
  const prevYaml = fs.readFileSync(yamlPath, 'utf8');
  fs.writeFileSync(
    yamlPath,
    prevYaml.replace(
      '  - id: work-pack',
      '  - id: ext-pack\n    enabled: true\n    ring: ring-2\n    mode: ro\n    visibility: personal\n    local_binding_key: ext_path\n  - id: work-pack'
    ),
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    `schema_version: 1\nmachine_id: test-win\nbindings:\n  ext_path: "${extPack.replace(/\\/g, '\\\\')}"\n`,
    'utf8'
  );

  // Duplicate stem: aaa-old (superseded) vs zzz-new (active)
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '80-Domains', 'old'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '00-Personal', '80-Domains', 'new'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'old', 'dup-stem.md'),
    '---\nid: aaa-dup-old\ntype: domain\ntitle: Dup Stem\nstatus: superseded\nupdated: 2026-12-10\nsummary: Old superseded card.\nlinks: [ring0:hub-caller]\n---\nSuperseded card.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'new', 'dup-stem.md'),
    '---\nid: zzz-dup-new\ntype: domain\ntitle: Dup Stem\nstatus: active\nupdated: 2026-12-20\nsummary: Active card.\n---\nActive card.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'archived-node.md'),
    '---\nid: archived-node\ntype: domain\ntitle: Archived Node\nstatus: archived\nupdated: 2026-12-01\nsummary: Archived.\nlinks: [ring0:hub-caller]\n---\nArchived.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceDir, '00-Personal', '80-Domains', 'hub-caller.md'),
    '---\nid: hub-caller\ntype: domain\ntitle: Hub Caller\nstatus: active\nupdated: 2026-12-20\nsummary: Links via frontmatter and duplicate stem.\nlinks:\n  - ext-pack:shared-ext\n  - ring0:aaa-dup-old\n  - ring0:archived-node\n---\nCaller body referencing [[dup-stem|Alias Text]].\n',
    'utf8'
  );

  // Direct extractDocumentEdges verification for frontmatter [[target|alias]] normalization
  const fmEdges = extractDocumentEdges({
    doc_key: 'ring0:fm-check',
    mount_id: 'ring0',
    ring: 'ring-0',
    rel_path: '80-Domains/fm-check.md',
    zone: '80-Domains',
    frontmatter: {
      id: 'fm-check',
      type: 'domain',
      title: 'FM Check',
      status: 'active',
      updated: '2026-12-20',
      summary: 'FM check.',
      links: ['[[dup-stem|Alias Text]]', '[[dup-stem#Sec|Other]]'],
      caused_by: ['[[root-cause#H1|Cause]]'],
      supersedes: ['[[old-doc|Old]]'],
    },
    body: '',
    sha256: '0'.repeat(64),
    mtime_ms: 0,
    size_bytes: 0,
    hydrated: false,
  });
  assert.deepEqual(fmEdges, [
    { edge_type: 'links', target_ref: 'dup-stem' },
    { edge_type: 'caused_by', target_ref: 'root-cause' },
    { edge_type: 'supersedes', target_ref: 'old-doc' },
  ]);

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    resolveAllEdges(engine.db);

    const outEdges = engine.getOutboundEdges('ring0:hub-caller');
    const dupEdge = outEdges.find((e) => e.target_ref === 'dup-stem');
    assert.equal(dupEdge?.resolved_doc_key, 'ring0:zzz-dup-new');
    const extEdge = outEdges.find((e) => e.target_ref === 'ext-pack:shared-ext');
    assert.equal(extEdge?.resolved_doc_key, 'ext-pack:shared-ext');

    const peers = computePeerGraph(engine.db, 'ring0:hub-caller', []);
    assert.ok(peers.outbound.includes('ring0:zzz-dup-new'));
    assert.equal(peers.outbound.includes('ring0:aaa-dup-old'), false);
    assert.equal(peers.outbound.includes('ring0:archived-node'), false);
    assert.equal(peers.inbound.includes('ring0:aaa-dup-old'), false);
    assert.equal(peers.inbound.includes('ring0:archived-node'), false);

    // purgeMount clears resolved_doc_key on edges pointing into purged mount
    const { purgeMount } = await import('@pcos/index-engine');
    purgeMount(engine.db, 'ext-pack');
    const extEdgeAfter = engine.getOutboundEdges('ring0:hub-caller').find((e) => e.target_ref === 'ext-pack:shared-ext');
    assert.equal(extEdgeAfter?.resolved_doc_key, null);
  } finally {
    engine.close();
  }
});
