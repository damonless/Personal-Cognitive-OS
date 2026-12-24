import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { HydratedDocument } from '@pcos/contracts';
import {
  IndexEngine,
  computePeerGraph,
  ensureAliasIndexReady,
  extractDocumentEdges,
  resolveIncrementalEdges,
} from '@pcos/index-engine';
import { buildDirtyDiffPlan, walkMount } from '../dist/cold-sync.js';

function mkPalace(t: test.TestContext): string {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-plan0008-'));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  fs.mkdirSync(path.join(tmp, '80-Domains'), { recursive: true });
  fs.mkdirSync(path.join(tmp, '70-Projects', 'demo'), { recursive: true });
  fs.mkdirSync(path.join(tmp, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(tmp, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: plan0008-test',
      'owner_ring: ring-0',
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

function writeDoc(palaceDir: string, relPath: string, content: string): string {
  const full = path.join(palaceDir, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
  return full;
}

function makeDoc(body: string): HydratedDocument {
  return {
    doc_key: 'ring0:wiki-test',
    mount_id: 'ring0',
    ring: 'ring-0',
    rel_path: '80-Domains/wiki-test.md',
    zone: '80-Domains',
    frontmatter: {
      id: 'wiki-test',
      type: 'domain',
      title: 'Wiki Test',
      status: 'active',
      updated: '2026-12-24',
      summary: 'Test doc for inline code span filtering.',
    },
    body,
    sha256: '0'.repeat(64),
    mtime_ms: 0,
    size_bytes: body.length,
    hydrated: true,
  };
}

test('DEF-035: walkMount and buildDirtyDiffPlan ignore non-md regular files and deleted temp files', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/base.md',
    '---\nid: base\ntype: domain\ntitle: Base\nstatus: active\nupdated: 2026-12-24\nsummary: Base.\n---\nBase.\n'
  );
  const subDir = path.join(palaceDir, '80-Domains', 'sub');
  writeDoc(
    palaceDir,
    '80-Domains/sub/child.md',
    '---\nid: child\ntype: domain\ntitle: Child\nstatus: active\nupdated: 2026-12-24\nsummary: Child.\n---\nChild.\n'
  );
  const jsonFile = path.join(palaceDir, '80-Domains', 'temp.json');
  fs.writeFileSync(jsonFile, '{"ok":true}\n', 'utf8');

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    const mount = engine.palace.config.registry.list()[0]!;

    // walkMount on a regular non-.md file returns empty without throwing ENOTDIR
    const walked = walkMount(mount.root_path, false, [], false, '80-Domains/temp.json');
    assert.equal(walked.files.size, 0);
    assert.equal(walked.dirs.size, 0);

    const existingDocs = new Map([
      [
        '80-Domains/sub/child.md',
        { rowid: 2, doc_key: 'ring0:child', rel_path: '80-Domains/sub/child.md', mtime_ms: 0, size_bytes: 10, sha256: 'x' },
      ],
    ]);
    const existingDirs = new Set(['', '80-Domains', '80-Domains/sub']);

    // Existing regular non-.md file + deleted untracked .pyc file produce zero deletedDirs / toDelete
    const tempPlan = buildDirtyDiffPlan(
      mount,
      existingDocs,
      new Set(),
      new Set(['80-Domains/temp.json', '80-Domains/gone.pyc']),
      [],
      undefined,
      existingDirs
    );
    assert.deepEqual(tempPlan.deletedDirs, []);
    assert.equal(tempPlan.toDelete.length, 0);
    assert.equal(tempPlan.dirs.size, 0);

    // Tracked directory replaced by a regular file cleans up dir and descendant docs
    fs.rmSync(subDir, { recursive: true, force: true });
    fs.writeFileSync(subDir, 'replaced-with-file', 'utf8');
    const replacedPlan = buildDirtyDiffPlan(
      mount,
      existingDocs,
      new Set(),
      new Set(['80-Domains/sub']),
      [],
      undefined,
      existingDirs
    );
    assert.deepEqual(replacedPlan.deletedDirs, ['80-Domains/sub']);
    assert.deepEqual(replacedPlan.toDelete.map((d) => d.doc_key), ['ring0:child']);
  } finally {
    engine.close();
  }
});

test('DEF-035: live watcher handles create, atomic rename, and delete of .json and .pyc files', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/init.md',
    '---\nid: init-doc\ntype: domain\ntitle: Init\nstatus: active\nupdated: 2026-12-24\nsummary: Init.\n---\nInit.\n'
  );
  const engine = IndexEngine.open(palaceDir, { enableWatcher: true });
  try {
    await engine.sync();
    const jsonTmp = path.join(palaceDir, '80-Domains', 'state.json.tmp');
    const jsonTarget = path.join(palaceDir, '80-Domains', 'state.json');
    const pycTarget = path.join(palaceDir, '80-Domains', 'mod.pyc');

    fs.writeFileSync(jsonTmp, '{"step":1}', 'utf8');
    fs.renameSync(jsonTmp, jsonTarget);
    fs.writeFileSync(pycTarget, 'bytecode', 'utf8');
    fs.rmSync(jsonTarget);
    fs.rmSync(pycTarget);
    await new Promise((r) => setTimeout(r, 80));

    let txCount = 0;
    const origTx = engine.db.inTransaction.bind(engine.db);
    engine.db.inTransaction = (<T>(fn: () => T): T => {
      txCount += 1;
      return origTx(fn);
    }) as typeof engine.db.inTransaction;

    const cleanRes = await engine.sync();
    assert.equal(cleanRes.state, 'CLEAN');
    assert.equal(txCount, 0);

    // Subsequent markdown edit still syncs cleanly under the live watcher
    writeDoc(
      palaceDir,
      '80-Domains/after.md',
      '---\nid: after-doc\ntype: domain\ntitle: After\nstatus: active\nupdated: 2026-12-24\nsummary: After.\n---\nAfter.\n'
    );
    await new Promise((r) => setTimeout(r, 80));
    const mdRes = await engine.sync();
    assert.equal(mdRes.state, 'UPDATED');
    assert.equal(mdRes.upserted, 1);
    assert.ok(engine.getDocument('ring0:after-doc'));
  } finally {
    engine.close();
  }
});

test('DEF-034: blank-normalizing target_ref rows do not trigger repeated transactions once ready', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/a.md',
    '---\nid: doc-a\ntype: domain\ntitle: Doc A\nstatus: active\nupdated: 2026-12-24\nsummary: A.\n---\nLinks [[doc-b]].\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/b.md',
    '---\nid: doc-b\ntype: domain\ntitle: Doc B\nstatus: active\nupdated: 2026-12-24\nsummary: B.\n---\nB.\n'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    // Simulate pre-upgrade DB containing refs that normalize to ''
    const insEdge = engine.db.sqlite.prepare(
      "INSERT INTO edges (src_doc_key, edge_type, target_ref, target_key) VALUES ('ring0:doc-a', 'links', ?, '')"
    );
    insEdge.run('#heading');
    insEdge.run('|alias');
    insEdge.run('[[  ]]');
    engine.db.sqlite.exec("DELETE FROM meta WHERE key = 'alias_index_ready'; UPDATE edges SET target_key = '';");

    let txCount = 0;
    const origTx = engine.db.inTransaction.bind(engine.db);
    engine.db.inTransaction = (<T>(fn: () => T): T => {
      txCount += 1;
      return origTx(fn);
    }) as typeof engine.db.inTransaction;

    // Initial backfill runs once and converges normal rows while leaving blank-normalizing rows at ''
    ensureAliasIndexReady(engine.db);
    assert.equal(txCount, 1);
    const normalRow = engine.db.sqlite
      .prepare("SELECT target_key FROM edges WHERE src_doc_key = 'ring0:doc-a' AND target_ref = 'doc-b'")
      .get() as { target_key: string };
    assert.equal(normalRow.target_key, 'doc-b');

    // Repeated checks and incremental syncs must run 0 transactions
    txCount = 0;
    ensureAliasIndexReady(engine.db);
    ensureAliasIndexReady(engine.db);
    resolveIncrementalEdges(engine.db, new Set(['ring0:unlinked']), new Set(['nonexistent']));
    const syncRes = await engine.sync();
    assert.equal(syncRes.state, 'CLEAN');
    assert.equal(txCount, 0);
  } finally {
    engine.close();
  }
});

test('DEF-038 Part 1: computePeerGraph preserves high-in-degree domains, short-circuits, and loads only neighbors', async (t) => {
  const palaceDir = mkPalace(t);
  writeDoc(
    palaceDir,
    '80-Domains/solo.md',
    '---\nid: solo\ntype: domain\ntitle: Solo\nstatus: active\nupdated: 2026-12-24\nsummary: Isolated.\n---\nSelf [[solo]].\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/README.md',
    '---\nid: hub-readme\ntype: domain\ntitle: Hub\nstatus: active\nupdated: 2026-12-24\nsummary: Hub.\n---\nHub.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/high-domain.md',
    '---\nid: high-domain\ntype: domain\ntitle: High Domain\nstatus: active\nupdated: 2026-12-24\nsummary: High in-degree domain.\n---\nDomain.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/old-peer.md',
    '---\nid: old-peer\ntype: domain\ntitle: Old Peer\nstatus: superseded\nupdated: 2026-12-20\nsummary: Old.\n---\nOld.\n'
  );
  writeDoc(
    palaceDir,
    '80-Domains/unrelated.md',
    '---\nid: unrelated\ntype: domain\ntitle: Unrelated\nstatus: active\nupdated: 2026-12-24\nsummary: Unrelated.\n---\nNone.\n'
  );
  writeDoc(
    palaceDir,
    '70-Projects/demo/case-mem.md',
    '---\nid: case-mem\ntype: memory\ntitle: Case Mem\nstatus: active\nupdated: 2026-12-24\nsummary: Memory case.\n---\nLinks [[center]].\n'
  );
  const peerLinks = ['[[high-domain]]', '[[hub-readme]]', '[[old-peer]]', '[[case-mem]]'];
  for (let i = 0; i < 10; i += 1) {
    writeDoc(
      palaceDir,
      `80-Domains/z-fan-${i}.md`,
      `---\nid: z-fan-${i}\ntype: domain\ntitle: Fan ${i}\nstatus: active\nupdated: 2026-12-24\nsummary: Fan.\n---\nLinks [[high-domain]].\n`
    );
    peerLinks.push(`[[z-fan-${i}]]`);
  }
  writeDoc(
    palaceDir,
    '80-Domains/center.md',
    `---\nid: center\ntype: domain\ntitle: Center\nstatus: active\nupdated: 2026-12-24\nsummary: Center.\n---\n${peerLinks.join(' ')}\n`
  );
  writeDoc(
    palaceDir,
    '80-Domains/inbound-peer.md',
    '---\nid: inbound-peer\ntype: domain\ntitle: Inbound\nstatus: active\nupdated: 2026-12-24\nsummary: Inbound.\n---\nLinks [[center]].\n'
  );

  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync({ fullScan: true });
    const docQueries: { sql: string; args: unknown[] }[] = [];
    const origPrepare = engine.db.sqlite.prepare.bind(engine.db.sqlite);
    engine.db.sqlite.prepare = ((sql: string) => {
      const stmt = origPrepare(sql);
      if (sql.includes('FROM documents')) {
        const origAll = stmt.all.bind(stmt);
        stmt.all = ((...args: unknown[]) => {
          docQueries.push({ sql, args });
          return (origAll as (...a: unknown[]) => ReturnType<typeof origAll>)(...args);
        }) as typeof stmt.all;
      }
      return stmt;
    }) as typeof engine.db.sqlite.prepare;

    // Isolated / self-loop-only doc short-circuits with 0 documents reads
    const soloGraph = computePeerGraph(engine.db, 'ring0:solo', ['t1', 't2', 't3', 't4']);
    assert.deepEqual(soloGraph, { outbound: [], inbound: [], cases: [], tools: ['t1', 't2', 't3'] });
    assert.equal(docQueries.length, 0);

    // Center doc loads ONLY neighbor doc_keys and preserves high-in-degree domain
    const centerGraph = computePeerGraph(engine.db, 'ring0:center', ['t1', 't2', 't3', 't4']);
    assert.equal(docQueries.length, 1);
    assert.match(docQueries[0]!.sql, /WHERE doc_key IN \(/);
    assert.equal(docQueries[0]!.args.includes('ring0:center'), false);
    assert.equal(docQueries[0]!.args.includes('ring0:unrelated'), false);
    assert.equal(docQueries[0]!.args.includes('ring0:solo'), false);
    assert.equal(centerGraph.outbound.length, 8);
    assert.ok(centerGraph.outbound.includes('ring0:high-domain'));
    assert.equal(centerGraph.outbound.includes('ring0:hub-readme'), false);
    assert.equal(centerGraph.outbound.includes('ring0:old-peer'), false);
    assert.deepEqual(centerGraph.inbound, ['ring0:inbound-peer']);
    assert.deepEqual(centerGraph.cases, ['ring0:case-mem']);
    assert.deepEqual(centerGraph.tools, ['t1', 't2', 't3']);
  } finally {
    engine.close();
  }
});

test('WIKI-01: extractDocumentEdges strips inline code spans and keeps links after unmatched backticks', () => {
  const body = [
    'Ignore `[[fake]]` and `[[[[  ]]]]` and `` `[[nested]]` `` while keeping [[real-a]].',
    'Fence check:',
    '```md',
    '[[inside-fence]]',
    '```',
    'Stitched guard [`]`[stitched-fake]] and ``unmatched `paired [[inner]]` [[real-b]].',
    'Single stray `[[real-c]] stays live.',
    'Escaped \\` before [[real-d]] and `[[fake-d]]`.',
    'CommonMark closing `code\\` then [[real-e]] and even \\\\`[[fake-e]]`.',
    '```',
    '[[after-fence-bug]]',
    '```',
  ].join('\n');
  const refs = extractDocumentEdges(makeDoc(body)).map((e) => e.target_ref);
  assert.deepEqual(refs, ['real-a', 'real-b', 'real-c', 'real-d', 'real-e']);
});
