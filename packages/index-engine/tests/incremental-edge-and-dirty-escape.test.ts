import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  IndexEngine,
  resolveAllEdges,
  resolveIncrementalEdges,
} from '@pcos/index-engine';
import { loadExistingDocsForDirs } from '../dist/sync-store.js';

function mkPalace(t: test.TestContext): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-inc-edge-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, '00-Personal', '80-Domains'), { recursive: true });
  fs.mkdirSync(path.join(tmp, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: inc-edge-test',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'mounts: []',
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
  return tmp;
}

function writeDoc(palaceDir: string, relUnderPersonal: string, content: string): string {
  const full = path.join(palaceDir, '00-Personal', relUnderPersonal);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function snapshotEdges(engine: IndexEngine): { src_doc_key: string; edge_type: string; target_ref: string; target_key: string; resolved_doc_key: string | null }[] {
  return engine.db.sqlite
    .prepare(
      'SELECT src_doc_key, edge_type, target_ref, target_key, resolved_doc_key FROM edges ORDER BY src_doc_key ASC, edge_type ASC, target_ref ASC'
    )
    .all() as { src_doc_key: string; edge_type: string; target_ref: string; target_key: string; resolved_doc_key: string | null }[];
}

function assertMatchesFullResolve(engine: IndexEngine, label: string): void {
  const afterInc = snapshotEdges(engine);
  resolveAllEdges(engine.db);
  const afterFull = snapshotEdges(engine);
  assert.deepEqual(afterInc, afterFull, `Edge parity mismatch after ${label}`);
}

test('DEF-031: multi-candidate alias resolution excludes src_doc_key before ranking while self-only stays null', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/new/dup-stem.md',
    [
      '---',
      'id: doc-a-active',
      'type: domain',
      'title: Dup Stem A',
      'status: active',
      'updated: 2026-12-22',
      'summary: Active card linking to sibling with identical stem.',
      'supersedes:',
      '  - dup-stem',
      '---',
      'References [[dup-stem]] and [[only-self]].',
      '',
    ].join('\n')
  );
  writeDoc(
    palaceDir,
    '80-Domains/old/dup-stem.md',
    [
      '---',
      'id: doc-b-superseded',
      'type: domain',
      'title: Dup Stem B',
      'status: superseded',
      'updated: 2026-12-20',
      'summary: Superseded sibling sharing the same filename stem.',
      '---',
      'Old body.',
      '',
    ].join('\n')
  );
  writeDoc(
    palaceDir,
    '80-Domains/solo/only-self.md',
    [
      '---',
      'id: only-self',
      'type: domain',
      'title: Only Self',
      'status: active',
      'updated: 2026-12-22',
      'summary: Single card referencing only itself.',
      '---',
      'Self reference [[only-self]].',
      '',
    ].join('\n')
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    const fullSup = engine.getOutboundEdges('ring0:doc-a-active').find((e) => e.edge_type === 'supersedes');
    assert.equal(fullSup?.resolved_doc_key, 'ring0:doc-b-superseded');
    const fullSelf = engine.getOutboundEdges('ring0:only-self').find((e) => e.target_ref === 'only-self');
    assert.equal(fullSelf?.resolved_doc_key, null);

    // Re-check exact same behavior under incremental edge resolution
    engine.db.sqlite.prepare("UPDATE edges SET resolved_doc_key = NULL WHERE src_doc_key IN ('ring0:doc-a-active','ring0:only-self')").run();
    resolveIncrementalEdges(
      engine.db,
      new Set(['ring0:doc-a-active', 'ring0:only-self']),
      new Set(['dup-stem', 'only-self'])
    );
    const incSup = engine.getOutboundEdges('ring0:doc-a-active').find((e) => e.edge_type === 'supersedes');
    assert.equal(incSup?.resolved_doc_key, 'ring0:doc-b-superseded');
    const incSelf = engine.getOutboundEdges('ring0:only-self').find((e) => e.target_ref === 'only-self');
    assert.equal(incSelf?.resolved_doc_key, null);
  } finally {
    engine.close();
  }
});

test('DEF-032: loadExistingDocsForDirs escapes SQL LIKE wildcards in dirty directory names', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/sub_dir/a.md',
    '---\nid: dir-a\ntype: domain\ntitle: Dir A\nstatus: active\nupdated: 2026-12-22\nsummary: Under underscore dir.\n---\nA.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/subXdir/b.md',
    '---\nid: dir-b\ntype: domain\ntitle: Dir B\nstatus: active\nupdated: 2026-12-22\nsummary: Sibling matching unescaped underscore wildcard.\n---\nB.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/sub%dir/c.md',
    '---\nid: dir-c\ntype: domain\ntitle: Dir C\nstatus: active\nupdated: 2026-12-22\nsummary: Sibling with literal percent.\n---\nC.\n'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    const rows = loadExistingDocsForDirs(engine.db, 'ring0', new Set(), new Set(['80-Domains/sub_dir']));
    assert.deepEqual([...rows.keys()], ['80-Domains/sub_dir/a.md']);
  } finally {
    engine.close();
  }
});

test('DEF-033: incremental edge resolution matches resolveAllEdges across mutations and pre-upgrade DB backfill', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/caller.md',
    [
      '---',
      'id: caller-card',
      'type: domain',
      'title: Caller Card',
      'status: active',
      'updated: 2026-12-22',
      'summary: Calls future card, old title, shared stem, and renamed id.',
      '---',
      'Links: [[future-card]], [[Alpha Title]], [[shared-note]], [[orig-id]].',
      '',
    ].join('\n')
  );
  const sharedAPath = writeDoc(
    palaceDir,
    '80-Domains/g1/shared-note.md',
    '---\nid: shared-a\ntype: domain\ntitle: Shared A\nstatus: active\nupdated: 2026-12-22\nsummary: Active A.\n---\nA.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/g2/shared-note.md',
    '---\nid: shared-b\ntype: domain\ntitle: Shared B\nstatus: active\nupdated: 2026-12-22\nsummary: Active B.\n---\nB.\n'
  );
  const renamePath = writeDoc(
    palaceDir,
    '80-Domains/alpha.md',
    '---\nid: alpha-doc\ntype: domain\ntitle: Alpha Title\nstatus: active\nupdated: 2026-12-22\nsummary: Alpha.\n---\nAlpha.\n'
  );
  const idSwapPath = writeDoc(
    palaceDir,
    '80-Domains/swap.md',
    '---\nid: orig-id\ntype: domain\ntitle: Swap Doc\nstatus: active\nupdated: 2026-12-22\nsummary: Swap.\n---\nSwap.\n'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    assertMatchesFullResolve(engine, 'initial full sync');

    // Simulate pre-upgrade DB: wipe alias_index_ready, doc_aliases, and target_key
    engine.db.sqlite.exec("DELETE FROM meta WHERE key = 'alias_index_ready'; DELETE FROM doc_aliases; UPDATE edges SET target_key = '';");

    // 1. Create previously dangling target (triggers lazy backfill + incremental resolve)
    const futurePath = writeDoc(
      palaceDir,
      '80-Domains/future-card.md',
      '---\nid: future-card\ntype: domain\ntitle: Future Card\nstatus: active\nupdated: 2026-12-22\nsummary: Created later.\n---\nBody.\n'
    );
    await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/future-card.md' }] });
    assert.equal(
      engine.getOutboundEdges('ring0:caller-card').find((e) => e.target_ref === 'future-card')?.resolved_doc_key,
      'ring0:future-card'
    );
    assertMatchesFullResolve(engine, 'create + backfill');

    // 2. Title rename invalidates old title inbound edge
    fs.writeFileSync(
      renamePath,
      '---\nid: alpha-doc\ntype: domain\ntitle: Beta Title\nstatus: active\nupdated: 2026-12-22\nsummary: Renamed.\n---\nBeta.\n',
      'utf8'
    );
    await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/alpha.md' }] });
    assert.equal(
      engine.getOutboundEdges('ring0:caller-card').find((e) => e.target_ref === 'Alpha Title')?.resolved_doc_key,
      null
    );
    assertMatchesFullResolve(engine, 'title rename');

    // 3. Status demotion shifts inbound stem link from shared-a to active sibling shared-b
    fs.writeFileSync(
      sharedAPath,
      '---\nid: shared-a\ntype: domain\ntitle: Shared A\nstatus: superseded\nupdated: 2026-12-22\nsummary: Demoted A.\n---\nA.\n',
      'utf8'
    );
    await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/g1/shared-note.md' }] });
    assert.equal(
      engine.getOutboundEdges('ring0:caller-card').find((e) => e.target_ref === 'shared-note')?.resolved_doc_key,
      'ring0:shared-b'
    );
    assertMatchesFullResolve(engine, 'status demotion');

    // 4. In-place frontmatter id swap (prevAtPath) invalidates orig-id inbound edge
    fs.writeFileSync(
      idSwapPath,
      '---\nid: new-swapped-id\ntype: domain\ntitle: Swap Doc\nstatus: active\nupdated: 2026-12-22\nsummary: Swapped id.\n---\nSwap.\n',
      'utf8'
    );
    await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/swap.md' }] });
    assert.equal(
      engine.getOutboundEdges('ring0:caller-card').find((e) => e.target_ref === 'orig-id')?.resolved_doc_key,
      null
    );
    assertMatchesFullResolve(engine, 'in-place id swap');

    // 5. Delete clears inbound resolved_doc_key
    fs.rmSync(futurePath);
    await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/future-card.md' }] });
    assert.equal(
      engine.getOutboundEdges('ring0:caller-card').find((e) => e.target_ref === 'future-card')?.resolved_doc_key,
      null
    );
    assertMatchesFullResolve(engine, 'delete');
  } finally {
    engine.close();
  }
});
