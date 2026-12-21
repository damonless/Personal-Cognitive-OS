import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import {
  MountRegistry,
  assertDisjointMountTopology,
  assertUniqueMountIds,
  assertUniqueRepoIdClaims,
  computeChildMountExclusions,
  deriveEffectiveRing,
  extractFirstCodeAnchorRepoId,
  getMountSubdirs,
  isPathInMountInbox,
  loadPalaceConfig,
  normalizePortableRelPath,
  resolveMountForPropose,
  resolveMountForRepoId,
  resolveMountRootPath,
  resolveOwnerRing0Root,
  type ResolvedMount,
} from '@pcos/palace-fs';

function mkTempDir(t: { after: (fn: () => void) => void }, prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('normalizePortableRelPath, assertUniqueMountIds, and assertUniqueRepoIdClaims enforce invariants', () => {
  assert.equal(normalizePortableRelPath('00-Personal/'), '00-Personal');
  assert.equal(normalizePortableRelPath('20-Packs\\demo-pack\\'), '20-Packs/demo-pack');
  assert.equal(normalizePortableRelPath(''), '');

  for (const bad of ['/abs/path', '\\unc', 'C:\\win\\path', 'D:rel', '../escape', 'a/../b', './dot']) {
    assert.throws(
      () => normalizePortableRelPath(bad),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID',
      `expected rejection for ${bad}`
    );
  }

  assert.throws(
    () =>
      assertUniqueMountIds([
        { id: 'ring0', ring: 'ring-2', mode: 'ro', enabled: true, rel_path: '20-Packs/a', visibility: 'employer' },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
  assert.throws(
    () =>
      assertUniqueMountIds([
        { id: 'dup', ring: 'ring-2', mode: 'ro', enabled: true, rel_path: '20-Packs/a', visibility: 'employer' },
        { id: 'dup', ring: 'ring-2', mode: 'ro', enabled: true, rel_path: '20-Packs/b', visibility: 'employer' },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );

  // Same-ring enabled duplicate repo_id fails; cross-ring or disabled is allowed
  assert.throws(
    () =>
      assertUniqueRepoIdClaims([
        {
          id: 'p1',
          ring: 'ring-2',
          mode: 'ro',
          enabled: true,
          rel_path: '20-Packs/p1',
          visibility: 'employer',
          repo_ids: ['fw-alpha'],
        },
        {
          id: 'p2',
          ring: 'ring-2',
          mode: 'ro',
          enabled: true,
          rel_path: '20-Packs/p2',
          visibility: 'employer',
          repo_ids: ['fw-alpha'],
        },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
  assert.doesNotThrow(() =>
    assertUniqueRepoIdClaims([
      {
        id: 'p1',
        ring: 'ring-2',
        mode: 'ro',
        enabled: true,
        rel_path: '20-Packs/p1',
        visibility: 'employer',
        repo_ids: ['fw-alpha'],
      },
      {
        id: 'p2',
        ring: 'ring-3',
        mode: 'ro',
        enabled: true,
        rel_path: '20-Packs/p2',
        visibility: 'employer',
        repo_ids: ['fw-alpha'],
      },
      {
        id: 'p3',
        ring: 'ring-2',
        mode: 'ro',
        enabled: false,
        rel_path: '20-Packs/p3',
        visibility: 'employer',
        repo_ids: ['fw-alpha'],
      },
    ])
  );
});

test('resolveOwnerRing0Root, resolveMountRootPath, assertDisjointMountTopology, and child exclusions', (t) => {
  const palaceRoot = mkTempDir(t, 'pcos-topo-');
  assert.deepEqual(resolveOwnerRing0Root(palaceRoot), { rootPath: path.resolve(palaceRoot), relPath: '' });
  assert.deepEqual(resolveOwnerRing0Root(palaceRoot, ''), { rootPath: path.resolve(palaceRoot), relPath: '' });
  assert.deepEqual(resolveOwnerRing0Root(palaceRoot, '00-Personal/'), {
    rootPath: path.resolve(palaceRoot, '00-Personal'),
    relPath: '00-Personal',
  });

  const relMount = resolveMountRootPath(
    palaceRoot,
    { id: 'pack-a', ring: 'ring-2', mode: 'ro', enabled: true, rel_path: '20-Packs/pack-a', visibility: 'employer' },
    {}
  );
  assert.equal(relMount.relPath, '20-Packs/pack-a');
  assert.equal(relMount.rootPath, path.resolve(palaceRoot, '20-Packs', 'pack-a'));

  assert.throws(
    () =>
      resolveMountRootPath(
        palaceRoot,
        { id: 'pack-b', ring: 'ring-2', mode: 'ro', enabled: true, local_binding_key: 'missing_key', visibility: 'employer' },
        {}
      ),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_NOT_FOUND'
  );

  // Flat mode allows child inside ring0 and computes exclusions
  const flatMounts: ResolvedMount[] = [
    { id: 'ring0', ring: 'ring-0', mode: 'gated-rw', visibility: 'personal', root_path: palaceRoot },
    {
      id: 'pack-a',
      ring: 'ring-2',
      mode: 'ro',
      visibility: 'employer',
      root_path: path.join(palaceRoot, '20-Packs', 'pack-a'),
      rel_path: '20-Packs/pack-a',
    },
  ];
  assert.doesNotThrow(() => assertDisjointMountTopology(palaceRoot, '', flatMounts));
  const exclusions = computeChildMountExclusions(flatMounts);
  assert.deepEqual(exclusions.get('ring0'), ['20-Packs/pack-a']);

  // Sibling-root mode rejects ring0 containing a child mount
  assert.throws(
    () =>
      assertDisjointMountTopology(palaceRoot, '00-Personal', [
        {
          id: 'ring0',
          ring: 'ring-0',
          mode: 'gated-rw',
          visibility: 'personal',
          root_path: path.join(palaceRoot, '00-Personal'),
        },
        {
          id: 'pack-nested',
          ring: 'ring-2',
          mode: 'ro',
          visibility: 'employer',
          root_path: path.join(palaceRoot, '00-Personal', 'nested-pack'),
        },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );

  // Two non-ring0 mounts cannot nest or collide
  assert.throws(
    () =>
      assertDisjointMountTopology(palaceRoot, '00-Personal', [
        {
          id: 'ring0',
          ring: 'ring-0',
          mode: 'gated-rw',
          visibility: 'personal',
          root_path: path.join(palaceRoot, '00-Personal'),
        },
        {
          id: 'pack-outer',
          ring: 'ring-2',
          mode: 'ro',
          visibility: 'employer',
          root_path: path.join(palaceRoot, '20-Packs'),
        },
        {
          id: 'pack-inner',
          ring: 'ring-2',
          mode: 'ro',
          visibility: 'employer',
          root_path: path.join(palaceRoot, '20-Packs', 'inner'),
        },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
});

test('loadPalaceConfig supports sibling-root mode, validates asset_root_id, and mount-routing resolves repos', (t) => {
  const palaceRoot = mkTempDir(t, 'pcos-single-repo-');
  fs.mkdirSync(path.join(palaceRoot, '00-Personal'), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '20-Packs', 'pack-r2'), { recursive: true });
  fs.mkdirSync(path.join(palaceRoot, '20-Packs', 'pack-r3'), { recursive: true });

  fs.writeFileSync(
    path.join(palaceRoot, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: single-repo-demo',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'asset_policy:',
      '  employer_allowed_schemes: [local, feishu]',
      '  personal_allowed_schemes: [local, feishu, gdrive]',
      '  max_git_file_bytes: 2097152',
      'asset_roots:',
      '  - id: ASSETS_ROOT',
      '    required: false',
      'mounts:',
      '  - id: pack-r2',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    enabled: true',
      '    rel_path: 20-Packs/pack-r2',
      '    visibility: employer',
      '    asset_root_id: ASSETS_ROOT',
      '    repo_ids: [shared-repo, r2-only]',
      '    inbox_dir: custom-inbox',
      '    write_whitelist: ["**"]',
      '    write_schema_validator: core-frontmatter',
      '  - id: pack-r3',
      '    ring: ring-3',
      '    mode: ro',
      '    enabled: true',
      '    rel_path: 20-Packs/pack-r3',
      '    visibility: employer',
      '    repo_ids: [shared-repo]',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
    ].join('\n'),
    'utf8'
  );

  const cfg = loadPalaceConfig(palaceRoot);
  assert.equal(cfg.registry.getOwnerRootPath(), path.resolve(palaceRoot, '00-Personal'));
  assert.deepEqual(cfg.registry.getActiveMountIds(), ['ring0', 'pack-r2', 'pack-r3']);

  const r0Subdirs = getMountSubdirs(cfg.registry.get('ring0'));
  assert.equal(r0Subdirs.inboxDir, '05-Inbox');
  assert.equal(r0Subdirs.projectsDir, '70-Projects');

  const r2Mount = cfg.registry.get('pack-r2');
  const r2Subdirs = getMountSubdirs(r2Mount);
  assert.equal(r2Subdirs.inboxDir, 'custom-inbox');
  assert.equal(r2Subdirs.toolsDir, 'tools');
  assert.equal(isPathInMountInbox(r2Mount, 'custom-inbox/note.md'), true);
  assert.equal(isPathInMountInbox(r2Mount, '05-Inbox/compat.md'), true);
  assert.equal(isPathInMountInbox(r2Mount, 'projects/p1.md'), false);

  // Highest RING_RANK wins across rings (ring-3 > ring-2)
  assert.equal(resolveMountForRepoId(cfg.registry, 'shared-repo')?.id, 'pack-r3');
  assert.equal(resolveMountForRepoId(cfg.registry, 'r2-only')?.id, 'pack-r2');
  assert.equal(resolveMountForRepoId(cfg.registry, 'unknown'), undefined);

  assert.equal(resolveMountForPropose(cfg.registry, { explicitMount: 'pack-r2', repoId: 'shared-repo' }).id, 'pack-r2');
  assert.equal(resolveMountForPropose(cfg.registry, { repoId: 'shared-repo' }).id, 'pack-r3');
  assert.equal(resolveMountForPropose(cfg.registry, { repoId: 'unknown' }).id, 'ring0');
  assert.equal(resolveMountForPropose(new MountRegistry([cfg.registry.get('ring0')]), {}).id, 'ring0');

  assert.equal(
    extractFirstCodeAnchorRepoId({ code_anchors: [{ repo_id: 'r2-only', file: 'a.ts', symbol: 'fn' }] }),
    'r2-only'
  );
  assert.equal(extractFirstCodeAnchorRepoId({}), undefined);

  // Unknown asset_root_id throws PCOS_ERR_SCHEMA_INVALID
  fs.writeFileSync(
    path.join(palaceRoot, 'palace.yaml'),
    fs.readFileSync(path.join(palaceRoot, 'palace.yaml'), 'utf8').replace('asset_root_id: ASSETS_ROOT', 'asset_root_id: UNKNOWN_ROOT'),
    'utf8'
  );
  assert.throws(
    () => loadPalaceConfig(palaceRoot),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_SCHEMA_INVALID'
  );
});

test('deriveEffectiveRing prevents non-owner personal 20-Packs from spoofing 10-kits or bypassing clampPackRing (DEF-021)', () => {
  assert.equal(
    deriveEffectiveRing({
      mountId: 'personal-pack',
      mountRing: 'ring-2',
      mountVisibility: 'personal',
      relPath: '10-kits/spoof.md',
      docType: 'rule',
    }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({
      mountId: 'personal-pack',
      mountRing: 'ring-2',
      mountVisibility: 'personal',
      relPath: '10-self/spoof.md',
      docType: 'preference',
      ringRoutes: ['10-self=ring-0', '10-kits=ring-1'],
    }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({
      mountId: 'personal-pack',
      mountRing: 'ring-2',
      mountVisibility: 'personal',
      relPath: '10-kits/spoof-route.md',
      docType: 'rule',
      ringRoutes: ['10-kits=ring-1'],
    }),
    'ring-2'
  );
  assert.equal(
    deriveEffectiveRing({
      mountId: 'ring0',
      mountRing: 'ring-0',
      mountVisibility: 'personal',
      relPath: '10-kits/owner-kit.md',
      docType: 'rule',
    }),
    'ring-1'
  );
});
