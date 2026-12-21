import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import {
  IndexEngine,
  executeSearch,
  getDocument,
  getInboundEdges,
  getOutboundEdges,
  getSections,
  listDocKeysForMount,
  purgeMount,
} from '@pcos/index-engine';
import { PalaceFs, stringifyPcosYaml } from '@pcos/palace-fs';
import { buildDirtyDiffPlan, isExcludedPath } from '../dist/cold-sync.js';
import { attachMountWatcher, runLazySync, type MountWatchState } from '../dist/lazy-sync.js';
import { commitMountPlan, loadExistingDirs, loadExistingDocs, loadExistingDocsForDirs } from '../dist/sync-store.js';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeMd(absPath: string, id: string, title: string, extraFrontmatter: string[] = [], body = 'Body content.'): void {
  fs.mkdirSync(path.dirname(absPath), { recursive: true });
  fs.writeFileSync(
    absPath,
    [
      '---',
      `id: ${id}`,
      'type: domain',
      `title: ${title}`,
      'status: active',
      'updated: 2026-12-15',
      `summary: Summary for ${id}.`,
      ...extraFrontmatter,
      '---',
      body,
      '',
    ].join('\n'),
    'utf8'
  );
}

function writePalaceConfig(
  palaceDir: string,
  mounts: Record<string, unknown>[],
  bindings: Record<string, string>
): void {
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceDir, 'palace.yaml'),
    stringifyPcosYaml({
      schema_version: 1,
      palace_id: 'hardening-test',
      owner_ring: 'ring-0',
      asset_policy: {
        employer_allowed_schemes: ['local'],
        personal_allowed_schemes: ['local'],
        max_git_file_bytes: 2097152,
      },
      mounts,
      indexing: {
        auto_hydrate_human_notes: true,
        strict_validate_agent_writes: true,
        trash_retention_days: 30,
      },
    }),
    'utf8'
  );
  if (Object.keys(bindings).length > 0) {
    fs.writeFileSync(
      path.join(palaceDir, '.pcos', 'local.yaml'),
      stringifyPcosYaml({
        schema_version: 1,
        machine_id: 'test-win',
        bindings,
      }),
      'utf8'
    );
  }
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('PLAN-0004 Batch 1B: Index Engine Hardening', () => {
  it('preserves full mount-relative prefixes on dirty walk and skips excluded subdirs (including win32 case/backslash)', () => {
    const tmp = mkTmp('pcos-dirty-prefix-');
    const palaceDir = path.join(tmp, 'palace');
    writePalaceConfig(palaceDir, [], {});
    writeMd(path.join(palaceDir, '80-Domains', 'sub-a', 'sub-b', 'kept.md'), 'kept-doc', 'Kept Doc');
    writeMd(path.join(palaceDir, '80-Domains', 'sub-a', 'ignored-sub', 'skip.md'), 'skip-doc', 'Skip Doc');

    const excluded = ['80-Domains\\sub-a\\ignored-sub/'];
    assert.equal(isExcludedPath('80-Domains/sub-a/ignored-sub/skip.md', false, excluded), true);
    if (process.platform === 'win32') {
      assert.equal(isExcludedPath('80-Domains/Sub-A/Ignored-Sub/skip.md', false, excluded), true);
    }

    const palace = PalaceFs.open(palaceDir);
    const ring0 = palace.config.registry.get('ring0');
    const plan = buildDirtyDiffPlan(ring0, new Map(), new Set(), new Set(['80-Domains']), excluded);
    assert.deepEqual(plan.toUpsert, ['80-Domains/sub-a/sub-b/kept.md']);
    assert.equal(plan.dirs.has('80-Domains/sub-a/sub-b'), true);
    assert.equal(plan.dirs.has('80-Domains/sub-a/ignored-sub'), false);

    const skippedDirPlan = buildDirtyDiffPlan(
      ring0,
      new Map(),
      new Set(),
      new Set(['80-Domains/sub-a/ignored-sub']),
      excluded
    );
    assert.equal(skippedDirPlan.toUpsert.length, 0);
    assert.equal(skippedDirPlan.dirs.size, 0);
  });

  it('cleans ghost mount_dirs and detects deleted nested docs when dirtyDir is root ("")', async () => {
    const tmp = mkTmp('pcos-ghost-dirs-');
    const palaceDir = path.join(tmp, 'palace');
    writePalaceConfig(palaceDir, [], {});
    writeMd(path.join(palaceDir, 'root-note.md'), 'root-note', 'Root Note');
    writeMd(path.join(palaceDir, '80-Domains', 'sub-a', 'nested-a.md'), 'nested-a', 'Nested A');
    writeMd(path.join(palaceDir, '70-Projects', 'sub-b', 'nested-b.md'), 'nested-b', 'Nested B');

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const init = await engine.sync();
      assert.equal(init.upserted, 3);
      assert.equal(loadExistingDirs(engine.db, 'ring0').has('70-Projects/sub-b'), true);

      // Remove 70-Projects/sub-b and 80-Domains/sub-a/nested-a.md, then simulate root ('') dirty dir
      fs.rmSync(path.join(palaceDir, '70-Projects', 'sub-b'), { recursive: true, force: true });
      fs.rmSync(path.join(palaceDir, '80-Domains', 'sub-a', 'nested-a.md'));

      const ring0 = engine.palace.config.registry.get('ring0');
      const existingDocs = loadExistingDocs(engine.db, 'ring0');
      const existingDirs = loadExistingDirs(engine.db, 'ring0');
      const plan = buildDirtyDiffPlan(ring0, existingDocs, new Set(), new Set(['']), [], undefined, existingDirs);

      assert.ok(plan.deletedDirs?.includes('70-Projects/sub-b'));
      assert.deepEqual(
        plan.toDelete.map((d) => d.doc_key).sort(),
        ['ring0:nested-a', 'ring0:nested-b']
      );

      const res = await commitMountPlan(engine.db, engine.palace, ring0, plan, true, []);
      assert.equal(res.deleted, 2);
      assert.equal(loadExistingDirs(engine.db, 'ring0').has('70-Projects/sub-b'), false);
      assert.equal(engine.getDocument('ring0:nested-a'), null);
      assert.equal(engine.getDocument('ring0:nested-b'), null);

      const clean = await engine.sync();
      assert.equal(clean.state, 'CLEAN');
    } finally {
      engine.close();
    }
  });

  it('rescans mount, replaces cached FSWatcher, and updates mount_meta on metadata drift', async () => {
    const tmp = mkTmp('pcos-meta-drift-');
    const palaceDir = path.join(tmp, 'palace');
    const packV1 = path.join(tmp, 'pack-v1');
    const packV2 = path.join(tmp, 'pack-v2');
    writeMd(path.join(palaceDir, '70-Projects', 'own.md'), 'own-doc', 'Own Doc');
    writeMd(path.join(packV1, 'doc-v1.md'), 'pack-doc-1', 'Pack V1 Doc');
    writeMd(path.join(packV2, 'doc-v2.md'), 'pack-doc-2', 'Pack V2 Doc');
    writeMd(path.join(packV2, 'ignored', 'secret.md'), 'pack-ignored', 'Ignored Doc');

    writePalaceConfig(
      palaceDir,
      [{ id: 'pack-a', ring: 'ring-2', mode: 'ro', enabled: true, local_binding_key: 'pack_path', visibility: 'personal' }],
      { pack_path: packV1 }
    );

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    const watchers = new Map<string, MountWatchState>();
    const coldVerified = new Set<string>();
    try {
      await runLazySync(engine.db, engine.palace, watchers, true, { coldVerifiedMounts: coldVerified });
      const oldWatcherState = watchers.get('pack-a');
      assert.ok(oldWatcherState);
      assert.equal(oldWatcherState.rootPath, packV1);
      assert.ok(engine.getDocument('pack-a:pack-doc-1'));
      const metaBefore = engine.db.sqlite
        .prepare("SELECT value FROM meta WHERE key = 'mount_meta:pack-a'")
        .get() as { value: string } | undefined;
      assert.ok(metaBefore?.value);

      // Update mount root_path, visibility, and exclude_paths
      writePalaceConfig(
        palaceDir,
        [
          {
            id: 'pack-a',
            ring: 'ring-2',
            mode: 'ro',
            enabled: true,
            local_binding_key: 'pack_path',
            visibility: 'employer',
            exclude_paths: ['ignored'],
          },
        ],
        { pack_path: packV2 }
      );
      const reloadedPalace = PalaceFs.open(palaceDir);
      const res = await runLazySync(engine.db, reloadedPalace, watchers, true, { coldVerifiedMounts: coldVerified });
      assert.equal(res.state, 'UPDATED');
      assert.equal(engine.getDocument('pack-a:pack-doc-1'), null);
      assert.equal(engine.getDocument('pack-a:pack-ignored'), null);
      const v2Doc = engine.getDocument('pack-a:pack-doc-2');
      assert.ok(v2Doc);
      assert.equal(v2Doc.visibility, 'employer');

      const newWatcherState = watchers.get('pack-a');
      assert.ok(newWatcherState);
      assert.notEqual(newWatcherState, oldWatcherState);
      assert.equal(newWatcherState.rootPath, packV2);

      const metaAfter = engine.db.sqlite
        .prepare("SELECT value FROM meta WHERE key = 'mount_meta:pack-a'")
        .get() as { value: string };
      assert.notEqual(metaAfter.value, metaBefore.value);

      const cleanAfter = await runLazySync(engine.db, reloadedPalace, watchers, true, { coldVerifiedMounts: coldVerified });
      assert.equal(cleanAfter.state, 'CLEAN');
    } finally {
      for (const st of watchers.values()) st.watcher?.close();
      engine.close();
    }
  });

  it('guards duplicate doc_key without aborting or crashing FTS5 on fresh or incremental upserts', async () => {
    const tmp = mkTmp('pcos-dup-key-');
    const palaceDir = path.join(tmp, 'palace');
    writePalaceConfig(palaceDir, [], {});
    writeMd(path.join(palaceDir, '70-Projects', 'alpha.md'), 'shared-id', 'Alpha Winning Doc', [], 'Alpha unique token.');
    writeMd(path.join(palaceDir, '80-Domains', 'beta.md'), 'shared-id', 'Beta Colliding Doc', [], 'Beta colliding token.');

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const res = await engine.sync();
      assert.equal(res.upserted, 1);
      assert.equal(res.skipped_errors.length, 1);
      assert.equal(res.skipped_errors[0]?.code, 'PCOS_ERR_DUPLICATE_DOC_KEY');
      assert.equal(engine.stats().documents, 1);

      const winning = engine.getDocument('ring0:shared-id');
      assert.ok(winning);
      assert.equal(winning.rel_path, '70-Projects/alpha.md');

      // Re-committing same doc with isFreshMount: true must still clean FTS5 rowid without crashing
      const ring0 = engine.palace.config.registry.get('ring0');
      const freshOverlapPlan = {
        toUpsert: ['70-Projects/alpha.md'],
        toDelete: [],
        mtimeOnly: [],
        dirs: new Map<string, number>(),
        replaceAllDirs: false,
        isFreshMount: true,
      };
      const skipped: { mount_id: string; rel_path: string; code: string; message: string }[] = [];
      const reUpsert = await commitMountPlan(engine.db, engine.palace, ring0, freshOverlapPlan, true, skipped);
      assert.equal(reUpsert.upserted, 1);
      assert.equal(skipped.length, 0);
    } finally {
      engine.close();
    }
  });

  it('enforces activeMountIds (no LIMIT 120 starvation), visibility filtering, RING_WEIGHT scope, and tie-breaking', async () => {
    const tmp = mkTmp('pcos-search-scope-');
    const palaceDir = path.join(tmp, 'palace');
    const empDir = path.join(tmp, 'emp-pack');
    const noiseDir = path.join(tmp, 'noise-pack');

    writeMd(
      path.join(palaceDir, '70-Projects', 'personal-a.md'),
      'alpha-item',
      'Shared Search Keyword',
      ['visibility: personal'],
      'Shared Search Keyword in personal ring0.'
    );
    writeMd(
      path.join(palaceDir, '70-Projects', 'public-b.md'),
      'bravo-item',
      'Shared Search Keyword',
      ['visibility: public'],
      'Shared Search Keyword in public ring0.'
    );
    writeMd(
      path.join(empDir, 'emp-doc.md'),
      'emp-item',
      'Shared Search Keyword',
      ['visibility: employer'],
      'Shared Search Keyword in employer mount.'
    );
    // >120 docs in noise-pack to ensure SQL activeMountIds prevents LIMIT 120 FTS starvation
    for (let i = 0; i < 125; i += 1) {
      writeMd(
        path.join(noiseDir, `noise-${String(i).padStart(3, '0')}.md`),
        `noise-${i}`,
        'Shared Search Keyword',
        ['visibility: personal'],
        'Shared Search Keyword noise mount.'
      );
    }

    writePalaceConfig(
      palaceDir,
      [
        { id: 'emp-pack', ring: 'ring-2', mode: 'ro', enabled: true, local_binding_key: 'emp_path', visibility: 'employer' },
        { id: 'noise-pack', ring: 'ring-3', mode: 'ro', enabled: true, local_binding_key: 'noise_path', visibility: 'personal' },
      ],
      { emp_path: empDir, noise_path: noiseDir }
    );

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      await engine.sync();

      // Active mount filter prevents 125 ring-3 noise hits from starving ring0
      const scoped = executeSearch(engine.db, {
        level: 'L1',
        query: 'Shared Search Keyword',
        activeMountIds: ['ring0'],
        limit: 10,
      });
      assert.deepEqual(
        scoped.results.map((r) => r['doc_key']),
        ['ring0:alpha-item', 'ring0:bravo-item']
      );

      // Empty activeMountIds returns zero results
      const emptyActive = executeSearch(engine.db, {
        level: 'L1',
        query: 'Shared Search Keyword',
        activeMountIds: [],
      });
      assert.equal(emptyActive.results.length, 0);

      // Visibility filtering across query and recent modes
      const visPersonal = executeSearch(engine.db, {
        level: 'L1',
        query: 'Shared Search Keyword',
        activeMountIds: ['ring0', 'emp-pack'],
        visibility: 'personal',
      });
      assert.deepEqual(
        visPersonal.results.map((r) => r['doc_key']),
        ['ring0:alpha-item', 'ring0:bravo-item']
      );

      const visPublic = executeSearch(engine.db, {
        level: 'L1',
        query: 'Shared Search Keyword',
        activeMountIds: ['ring0', 'emp-pack'],
        visibility: 'public',
      });
      assert.deepEqual(
        visPublic.results.map((r) => r['doc_key']),
        ['ring0:bravo-item']
      );

      const visEmployer = executeSearch(engine.db, {
        level: 'L1',
        query: 'Shared Search Keyword',
        activeMountIds: ['ring0', 'emp-pack'],
        visibility: 'employer',
      });
      assert.deepEqual(
        visEmployer.results.map((r) => r['doc_key']),
        ['emp-pack:emp-item']
      );

      const recentEmployer = executeSearch(engine.db, {
        level: 'L0',
        activeMountIds: ['ring0', 'emp-pack'],
        visibility: 'employer',
      });
      assert.deepEqual(
        recentEmployer.results.map((r) => r['doc_key']),
        ['emp-pack:emp-item']
      );
    } finally {
      engine.close();
    }
  });

  it('provides deterministic graph.ts ordering and clean listDocKeysForMount / purgeMount lifecycle', async () => {
    const tmp = mkTmp('pcos-graph-purge-');
    const palaceDir = path.join(tmp, 'palace');
    const packADir = path.join(tmp, 'pack-a');
    const packBDir = path.join(tmp, 'pack-b');

    writeMd(
      path.join(palaceDir, '70-Projects', 'node-z.md'),
      'shared-ref',
      'Ring0 Shared',
      ['links: [pack-a:target-doc]', 'caused_by: [pack-a:target-doc]'],
      '# First\n\n## Second\n\nLink [[pack-a:other-doc]]\n'
    );
    writeMd(path.join(packADir, 'target.md'), 'target-doc', 'Target Doc');
    writeMd(path.join(packADir, 'shared.md'), 'shared-ref', 'PackA Shared', ['links: [pack-a:target-doc]']);
    writeMd(path.join(packBDir, 'shared.md'), 'shared-ref', 'PackB Shared');
    writeMd(path.join(packBDir, 'shared-only.md'), 'pack-only', 'Pack Only');

    writePalaceConfig(
      palaceDir,
      [
        { id: 'pack-a', ring: 'ring-2', mode: 'ro', enabled: true, local_binding_key: 'a_path', visibility: 'personal' },
        { id: 'pack-b', ring: 'ring-2', mode: 'ro', enabled: true, local_binding_key: 'b_path', visibility: 'personal' },
      ],
      { a_path: packADir, b_path: packBDir }
    );

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      await engine.sync();

      // Bare-ID fallback prefers ring0
      assert.equal(getDocument(engine.db, 'shared-ref')?.doc_key, 'ring0:shared-ref');

      // Sections ordered by line_start ASC, id ASC
      assert.deepEqual(
        getSections(engine.db, 'ring0:shared-ref').map((s) => s.heading),
        ['First', 'Second']
      );

      // Outbound edges ordered by edge_type ASC, target_ref ASC
      assert.deepEqual(
        getOutboundEdges(engine.db, 'ring0:shared-ref').map((e) => `${e.edge_type}:${e.target_ref}`),
        ['caused_by:pack-a:target-doc', 'links:pack-a:other-doc', 'links:pack-a:target-doc']
      );

      // Inbound edges ordered by src_doc_key ASC, edge_type ASC, target_ref ASC
      assert.deepEqual(
        getInboundEdges(engine.db, 'pack-a:target-doc').map((e) => `${e.src_doc_key}|${e.edge_type}`),
        ['pack-a:shared-ref|links', 'ring0:shared-ref|caused_by', 'ring0:shared-ref|links']
      );

      // listDocKeysForMount & purgeMount
      assert.deepEqual(listDocKeysForMount(engine.db, 'pack-a'), ['pack-a:shared-ref', 'pack-a:target-doc']);
      const purged = purgeMount(engine.db, 'pack-a');
      assert.equal(purged.deletedDocs, 2);
      assert.deepEqual(purged.deletedDocKeys, ['pack-a:shared-ref', 'pack-a:target-doc']);
      assert.deepEqual(listDocKeysForMount(engine.db, 'pack-a'), []);
      assert.equal(
        engine.db.sqlite.prepare("SELECT value FROM meta WHERE key = 'mount_meta:pack-a'").get(),
        undefined
      );
      assert.equal(
        (engine.db.sqlite.prepare("SELECT COUNT(*) AS c FROM docs_fts_u61 WHERE doc_key LIKE 'pack-a:%'").get() as { c: number }).c,
        0
      );
      // Bare-ID without ring0 falls back deterministically by doc_key ASC (pack-b:pack-only)
      assert.equal(getDocument(engine.db, 'pack-only')?.doc_key, 'pack-b:pack-only');
      // ring0 intact
      assert.ok(getDocument(engine.db, 'ring0:shared-ref'));
    } finally {
      engine.close();
    }
  });

  it('excludes templates/ by default and avoids empty SQL AND () on >200 dirty files (DEF-010)', async () => {
    assert.equal(isExcludedPath('templates/tpl-note.md', false, []), true);
    assert.equal(isExcludedPath('templates/sub/tpl.md', true, []), true);

    const tmp = mkTmp('pcos-def010-');
    const palaceDir = path.join(tmp, 'palace');
    writePalaceConfig(palaceDir, [], {});
    writeMd(path.join(palaceDir, '80-Domains', 'sample.md'), 'sample-doc', 'Sample Doc');
    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      await engine.sync();
      const manyFiles = new Set(Array.from({ length: 205 }, (_, i) => `80-Domains/doc-${i}.md`));
      const loaded = loadExistingDocsForDirs(engine.db, 'ring0', manyFiles, new Set());
      assert.equal(loaded.has('80-Domains/sample.md'), true);
    } finally {
      engine.close();
    }
  });
});

// Keep attachMountWatcher referenced for watcher export coverage
void attachMountWatcher;
