import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { IndexEngine } from '@pcos/index-engine';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function initPalaceWithDocs(palaceRoot: string, count: number): void {
  fs.mkdirSync(path.join(palaceRoot, '80-Domains', 'sub-a'), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '05-Inbox'), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceRoot, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: cold-delete-test',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '  personal_allowed_schemes:',
      '    - local',
      '  max_git_file_bytes: 2097152',
      'mounts: []',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  for (let i = 0; i < count; i += 1) {
    const marker = i === 0 ? 'xyzzyuniquedeletemarker' : `markeritem${i}`;
    fs.writeFileSync(
      path.join(palaceRoot, '80-Domains', `card-${i}.md`),
      `---\nid: card-${i}\ntype: domain\ntitle: Card ${i}\nstatus: active\nupdated: 2026-12-07\nsummary: Synthetic card ${i}.\n---\nBody ${i} ${marker}.\n`,
      'utf8'
    );
  }
  fs.writeFileSync(
    path.join(palaceRoot, '80-Domains', 'sub-a', 'nested-card.md'),
    '---\nid: nested-card\ntype: domain\ntitle: Nested Card\nstatus: active\nupdated: 2026-12-07\nsummary: Nested card inside removable subdir.\n---\nNested content.\n',
    'utf8'
  );
  fs.writeFileSync(
    path.join(palaceRoot, '05-Inbox', 'temp-inbox.md'),
    '---\nid: temp-inbox\ntype: inbox\ntitle: Temp Inbox\nstatus: inbox\nupdated: 2026-12-07\nsummary: Temporary inbox item.\n---\nTemp inbox content.\n',
    'utf8'
  );
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Cold lazy-sync deletion & mount_dirs hygiene (>25 docs)', () => {
  it('deletes removed markdown files and removed subdirectories from palace.db and FTS5 in cold mode', async () => {
    const tmp = mkTmp('pcos-cold-del-');
    const palaceDir = path.join(tmp, 'palace');
    initPalaceWithDocs(palaceDir, 30);

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const initSync = await engine.sync();
      assert.equal(initSync.upserted, 32);
      assert.equal(engine.stats().documents, 32);

      // Wait briefly so NTFS/ext4 directory mtime advances on removal
      await new Promise((r) => setTimeout(r, 30));
      fs.rmSync(path.join(palaceDir, '05-Inbox', 'temp-inbox.md'));
      fs.rmSync(path.join(palaceDir, '80-Domains', 'card-0.md'));

      const afterFileDel = await engine.sync();
      assert.equal(afterFileDel.deleted, 2);
      assert.equal(afterFileDel.state, 'UPDATED');
      assert.equal(engine.stats().documents, 30);
      assert.equal(engine.getDocument('ring0:temp-inbox'), null);
      assert.equal(engine.getDocument('ring0:card-0'), null);

      const ftsHit = await engine.search({ level: 'L1', query: 'xyzzyuniquedeletemarker', limit: 5 });
      assert.equal(ftsHit.results.length, 0);

      // Next cold sync must immediately be CLEAN (mount_dirs refreshed)
      const cleanCheck1 = await engine.sync();
      assert.equal(cleanCheck1.state, 'CLEAN');
      assert.equal(cleanCheck1.deleted, 0);

      // Delete entire subdirectory: doc and mount_dirs entry must both be purged
      await new Promise((r) => setTimeout(r, 30));
      fs.rmSync(path.join(palaceDir, '80-Domains', 'sub-a'), { recursive: true, force: true });

      const afterDirDel = await engine.sync();
      assert.equal(afterDirDel.deleted, 1);
      assert.equal(engine.getDocument('ring0:nested-card'), null);
      const staleDirRow = engine.db.sqlite
        .prepare("SELECT rel_dir FROM mount_dirs WHERE mount_id = 'ring0' AND rel_dir = '80-Domains/sub-a'")
        .get();
      assert.equal(staleDirRow, undefined);

      // Non-.md directory touch must refresh mount_dirs without falsely reporting UPDATED
      await new Promise((r) => setTimeout(r, 30));
      const scratchPath = path.join(palaceDir, '05-Inbox', 'scratch.tmp');
      fs.writeFileSync(scratchPath, 'tmp', 'utf8');
      fs.rmSync(scratchPath);

      const afterNonMd = await engine.sync();
      assert.equal(afterNonMd.state, 'CLEAN');
      const recordedDir = engine.db.sqlite
        .prepare("SELECT mtime_ms FROM mount_dirs WHERE mount_id = 'ring0' AND rel_dir = '05-Inbox'")
        .get() as { mtime_ms: number };
      assert.equal(recordedDir.mtime_ms, Math.trunc(fs.statSync(path.join(palaceDir, '05-Inbox')).mtimeMs));

      // Same-tick create -> same-byte-length in-place update -> delete via dirtyHints (zero sleep!)
      const fastRel = '05-Inbox/same-tick-fast.md';
      const fastAbs = path.join(palaceDir, fastRel);
      fs.writeFileSync(
        fastAbs,
        '---\nid: same-tick-fast\ntype: inbox\ntitle: Fast Alpha\nstatus: inbox\nupdated: 2026-12-07\nsummary: Fast alpha.\n---\nToken AAA111.\n',
        'utf8'
      );
      const fastCreate = await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: fastRel }] });
      assert.equal(fastCreate.upserted, 1);
      assert.equal((await engine.search({ level: 'L1', query: 'AAA111', limit: 5 })).results.length, 1);

      // Overwrite with identical byte length on the same tick
      fs.writeFileSync(
        fastAbs,
        '---\nid: same-tick-fast\ntype: inbox\ntitle: Fast Bravo\nstatus: inbox\nupdated: 2026-12-07\nsummary: Fast bravo.\n---\nToken BBB222.\n',
        'utf8'
      );
      const fastUpdate = await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: fastRel }] });
      assert.equal(fastUpdate.upserted, 1);
      assert.equal((await engine.search({ level: 'L1', query: 'BBB222', limit: 5 })).results.length, 1);
      assert.equal((await engine.search({ level: 'L1', query: 'AAA111', limit: 5 })).results.length, 0);

      // Delete immediately on the same tick
      fs.rmSync(fastAbs);
      const fastDelete = await engine.sync({ dirtyHints: [{ mountId: 'ring0', relPath: fastRel }] });
      assert.equal(fastDelete.deleted, 1);
      assert.equal(engine.getDocument('ring0:same-tick-fast'), null);
      assert.equal((await engine.search({ level: 'L1', query: 'BBB222', limit: 5 })).results.length, 0);
    } finally {
      engine.close();
    }
  });

  it('detects in-place edits on >25 doc mounts on cold restart even when parent dir mtime is unchanged (DEF-001)', async () => {
    const tmp = mkTmp('pcos-cold-inplace-');
    const palaceDir = path.join(tmp, 'palace');
    initPalaceWithDocs(palaceDir, 40);

    const initEngine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const initRes = await initEngine.sync();
      assert.equal(initRes.upserted, 42);
    } finally {
      initEngine.close();
    }

    const domainsDir = path.join(palaceDir, '80-Domains');
    const inboxDir = path.join(palaceDir, '05-Inbox');
    const beforeDirStat = fs.statSync(domainsDir);
    const targetCard5 = path.join(domainsDir, 'card-5.md');
    const targetInbox = path.join(inboxDir, 'temp-inbox.md');

    // Overwrite in-place and freeze parent directory mtime to simulate NTFS in-place write
    await new Promise((r) => setTimeout(r, 25));
    fs.writeFileSync(
      targetCard5,
      '---\nid: card-5\ntype: domain\ntitle: Card 5 Updated\nstatus: active\nupdated: 2026-12-13\nsummary: Updated in place.\n---\nBody 5 ntfs_inplace_token_alpha.\n',
      'utf8'
    );
    fs.utimesSync(domainsDir, beforeDirStat.atime, beforeDirStat.mtime);

    // Cold reopen (enableWatcher: false): first sync detects edit, second sync stays <5ms CLEAN
    const coldReopen = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const firstCold = await coldReopen.sync();
      assert.equal(firstCold.state, 'UPDATED');
      assert.equal(firstCold.upserted, 1);
      const hit = await coldReopen.search({ level: 'L1', query: 'ntfs_inplace_token_alpha', limit: 5 });
      assert.equal(hit.results.length, 1);

      const secondCold = await coldReopen.sync();
      assert.equal(secondCold.state, 'CLEAN');
      assert.ok(secondCold.lazy_sync_ms < 5, `Expected <5ms warm cold sync, got ${secondCold.lazy_sync_ms}ms`);
    } finally {
      coldReopen.close();
    }

    // DirtyHints first on cold reopen must NOT skip offline verification of other directories/files
    await new Promise((r) => setTimeout(r, 25));
    const inboxStat = fs.statSync(inboxDir);
    fs.writeFileSync(
      targetInbox,
      '---\nid: temp-inbox\ntype: inbox\ntitle: Temp Inbox Offline\nstatus: inbox\nupdated: 2026-12-13\nsummary: Offline edit.\n---\nOffline inbox offline_after_hint_beta.\n',
      'utf8'
    );
    fs.utimesSync(inboxDir, inboxStat.atime, inboxStat.mtime);

    const watchedReopen = IndexEngine.open(palaceDir, { enableWatcher: true });
    try {
      await watchedReopen.sync({ dirtyHints: [{ mountId: 'ring0', relPath: '80-Domains/card-5.md' }] });
      const catchOffline = await watchedReopen.sync();
      assert.equal(catchOffline.state, 'UPDATED');
      assert.equal(catchOffline.upserted, 1);
      const hit2 = await watchedReopen.search({ level: 'L1', query: 'offline_after_hint_beta', limit: 5 });
      assert.equal(hit2.results.length, 1);
    } finally {
      watchedReopen.close();
    }
  });
});
