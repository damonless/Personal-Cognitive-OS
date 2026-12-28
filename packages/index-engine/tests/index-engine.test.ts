import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError, validateMcpToolOutput } from '@pcos/contracts';
import { IndexEngine, PalaceDb, probeDarwinCoalescedMarkdownFiles } from '@pcos/index-engine';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function makeTempPalace(t: { after: (fn: () => void) => void }, docCount = 1): {
  root: string;
  palaceDir: string;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-idx-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  fs.mkdirSync(path.join(palaceDir, '70-Projects'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '80-Domains'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  const manifest = fs.readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8');
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), manifest, 'utf8');

  for (let i = 0; i < docCount; i += 1) {
    const zone = i % 2 === 0 ? '70-Projects' : '80-Domains';
    fs.writeFileSync(
      path.join(palaceDir, zone, `note-${i}.md`),
      [
        '---',
        `id: note-${i}`,
        'type: memory',
        `title: Engineering Note ${i}`,
        'status: active',
        'updated: 2026-12-02',
        `summary: Summary for engineering note ${i} covering deterministic indexing.`,
        `tags: [index, perf, note-${i}]`,
        ...(i === 0 ? ['links: [ring0:note-1]', 'caused_by: [ring0:note-2]', 'supersedes: [ring0:note-3]'] : []),
        '---',
        `# Engineering Note ${i}`,
        '',
        '## Context',
        `Body text for document ${i} with [[ring0:note-4]] reference.`,
        '',
        '```ts',
        '// # Not a heading inside code fence',
        '```',
        '',
        '## Resolution',
        'Deterministic resolution steps.',
      ].join('\n'),
      'utf8'
    );
  }
  return { root, palaceDir };
}

test('PalaceDb enforces physical DB isolation against telemetry.db', (t) => {
  const { palaceDir } = makeTempPalace(t, 1);
  assert.throws(
    () => PalaceDb.open(palaceDir, path.join(palaceDir, '.pcos', 'telemetry.db')),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
  const db = PalaceDb.open(palaceDir);
  assert.ok(db.dbPath.endsWith(path.join('.pcos', 'palace.db')));
  db.close();
});

test('IndexEngine supports lossless rebuild from Markdown after deleting palace.db', async (t) => {
  const { palaceDir } = makeTempPalace(t, 6);
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  const s1 = await engine.sync();
  assert.equal(s1.upserted, 6);
  const sectionsBefore = engine.getSections('ring0:note-0');
  assert.equal(sectionsBefore.length, 3);
  assert.deepEqual(
    sectionsBefore.map((s) => s.heading),
    ['Engineering Note 0', 'Context', 'Resolution']
  );
  const outbound = engine.getOutboundEdges('ring0:note-0');
  assert.equal(outbound.length, 4);
  const inbound = engine.getInboundEdges('ring0:note-4');
  assert.equal(inbound[0]?.src_doc_key, 'ring0:note-0');
  engine.close();

  fs.rmSync(path.join(palaceDir, '.pcos', 'palace.db'));
  const rebuilt = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    const s2 = await rebuilt.sync();
    assert.equal(s2.upserted, 6);
    assert.equal(rebuilt.stats().documents, 6);
    assert.equal(rebuilt.getOutboundEdges('ring0:note-0').length, 4);
  } finally {
    rebuilt.close();
  }
});

test('Lazy sync achieves < 5ms no-change detection with watcher and watcher-disabled modes', async (t) => {
  const { palaceDir } = makeTempPalace(t, 60);

  const watched = IndexEngine.open(palaceDir, { enableWatcher: true });
  try {
    await watched.sync();
    const warmWatched = await watched.sync();
    assert.equal(warmWatched.state, 'CLEAN');
    assert.ok(warmWatched.lazy_sync_ms < 5, `Expected < 5ms watched sync, got ${warmWatched.lazy_sync_ms}ms`);
  } finally {
    watched.close();
  }

  const cold = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await cold.sync();
    await cold.sync();
    const coldCheck = await cold.sync();
    assert.equal(coldCheck.state, 'CLEAN');
    assert.ok(coldCheck.lazy_sync_ms < 5, `Expected < 5ms cold dir-stat sync, got ${coldCheck.lazy_sync_ms}ms`);
  } finally {
    cold.close();
  }
});

test('Single-file incremental upsert, mtime-only hash noop, ID change, and delete complete <= 50ms', async (t) => {
  const { palaceDir } = makeTempPalace(t, 20);
  const engine = IndexEngine.open(palaceDir, { enableWatcher: true });
  try {
    await engine.sync();

    // 1. mtime-only touch (same content -> SHA-256 noop)
    const targetPath = path.join(palaceDir, '70-Projects', 'note-0.md');
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(targetPath, future, future);
    await new Promise((r) => setTimeout(r, 25));
    const noopRes = await engine.sync();
    assert.equal(noopRes.hash_noop, 1);
    assert.equal(noopRes.upserted, 0);
    assert.ok(noopRes.lazy_sync_ms <= 50, `Expected <= 50ms, got ${noopRes.lazy_sync_ms}ms`);

    // 2. Content update + frontmatter id rename at same rel_path
    const updatedMd = fs
      .readFileSync(targetPath, 'utf8')
      .replace('id: note-0', 'id: note-0-renamed')
      .replace('Deterministic resolution steps.', 'Updated quantumflux token for incremental FTS5.');
    fs.writeFileSync(targetPath, updatedMd, 'utf8');
    await new Promise((r) => setTimeout(r, 25));
    const updRes = await engine.sync();
    assert.equal(updRes.upserted, 1);
    assert.ok(updRes.lazy_sync_ms <= 50, `Expected <= 50ms, got ${updRes.lazy_sync_ms}ms`);
    assert.equal(engine.getDocument('ring0:note-0'), null);
    assert.ok(engine.getDocument('ring0:note-0-renamed'));
    const hitAfterUpdate = await engine.search({ level: 'L1', query: 'quantumflux' });
    assert.equal(hitAfterUpdate.results.length, 1);

    // 3. Delete file
    fs.unlinkSync(targetPath);
    await new Promise((r) => setTimeout(r, 25));
    const delRes = await engine.sync();
    assert.equal(delRes.deleted, 1);
    const hitAfterDelete = await engine.search({ level: 'L1', query: 'quantumflux' });
    assert.equal(hitAfterDelete.results.length, 0);
  } finally {
    engine.close();
  }
});

test('L0 (<= 500 tokens) and L1 (<= 2,000 tokens) enforce hard budgets and pass McpOutput schema', async (t) => {
  const { palaceDir } = makeTempPalace(t, 40);
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync();

    const l0 = await engine.search({ level: 'L0', query: 'engineering', limit: 50 });
    assert.ok(l0.token_estimate <= 500, `L0 exceeded 500 tokens: ${l0.token_estimate}`);
    assert.ok(validateMcpToolOutput('pcos_search', l0).ok);

    const l1 = await engine.search({ level: 'L1', query: 'engineering', limit: 50 });
    assert.ok(l1.token_estimate <= 2000, `L1 exceeded 2000 tokens: ${l1.token_estimate}`);
    assert.ok(validateMcpToolOutput('pcos_search', l1).ok);
  } finally {
    engine.close();
  }
});

test('probeDarwinCoalescedMarkdownFiles ignores non-md churn and detects direct + nested subdir md updates', async (t) => {
  const { palaceDir } = makeTempPalace(t, 4);
  const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
  try {
    await engine.sync();
    const mount = engine.palace.config.registry.get('ring0');

    // 1. Non-markdown file churn in tracked directory produces zero dirty items
    const scratchPath = path.join(palaceDir, '70-Projects', 'scratch.tmp');
    const bump = new Date(Date.now() + 10_000);
    fs.writeFileSync(scratchPath, 'temp', 'utf8');
    fs.utimesSync(path.join(palaceDir, '70-Projects'), bump, bump);
    const nonMdProbe = probeDarwinCoalescedMarkdownFiles(engine.db, mount, []);
    assert.equal(nonMdProbe.files.size, 0);
    assert.equal(nonMdProbe.dirs.size, 0);

    // 2. Direct .md + nested new subdirectory .md are both discovered with parent dir marked dirty
    const nestedDir = path.join(palaceDir, '70-Projects', 'nested-topic');
    fs.mkdirSync(nestedDir, { recursive: true });
    for (const [abs, id] of [
      [path.join(palaceDir, '70-Projects', 'direct-new.md'), 'direct-new'],
      [path.join(nestedDir, 'nested-new.md'), 'nested-new'],
    ] as const) {
      fs.writeFileSync(
        abs,
        `---\nid: ${id}\ntype: memory\ntitle: ${id}\nstatus: active\nupdated: 2026-12-28\nsummary: Darwin probe test ${id}.\n---\n# ${id}\n`,
        'utf8'
      );
    }
    const bump2 = new Date(Date.now() + 20_000);
    fs.utimesSync(path.join(palaceDir, '70-Projects'), bump2, bump2);

    const mdProbe = probeDarwinCoalescedMarkdownFiles(engine.db, mount, []);
    assert.equal(mdProbe.files.has('70-Projects/direct-new.md'), true);
    assert.equal(mdProbe.files.has('70-Projects/nested-topic/nested-new.md'), true);
    assert.equal(mdProbe.dirs.has('70-Projects'), true);

    await engine.sync();
    const afterSyncProbe = probeDarwinCoalescedMarkdownFiles(engine.db, mount, []);
    assert.equal(afterSyncProbe.files.size, 0);
    assert.equal(afterSyncProbe.dirs.size, 0);
    const trackedNested = engine.db.sqlite
      .prepare('SELECT rel_dir FROM mount_dirs WHERE mount_id = ? AND rel_dir = ?')
      .get('ring0', '70-Projects/nested-topic');
    assert.ok(trackedNested, 'Expected nested-topic directory to be registered in mount_dirs');
  } finally {
    engine.close();
  }
});
