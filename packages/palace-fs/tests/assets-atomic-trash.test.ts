import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import {
  PalaceFs,
  atomicWriteFile,
  computeSha256,
  listTrashEntries,
  locateAsset,
  purgeMountTrash,
} from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function createPalaceWithAssets(t: { after: (fn: () => void) => void }): {
  palaceDir: string;
  assetsDir: string;
  palace: PalaceFs;
} {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-assets-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const palaceDir = path.join(root, 'palace');
  const assetsDir = path.join(root, 'assets');
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.copyFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), path.join(palaceDir, 'palace.yaml'));
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    [
      'schema_version: 1',
      'machine_id: test-win',
      'bindings:',
      `  ASSETS_ROOT: "${assetsDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );
  return { palaceDir, assetsDir, palace: PalaceFs.open(palaceDir) };
}

test('AssetProvider resolves local://, offline feishu://, blocks traversal & employer gdrive://', (t) => {
  const { assetsDir, palace } = createPalaceWithAssets(t);
  const pdfPath = path.join(assetsDir, 'specs', 'datasheet.pdf');
  fs.mkdirSync(path.dirname(pdfPath), { recursive: true });
  fs.writeFileSync(pdfPath, 'pdf-placeholder', 'utf8');

  const resolved = palace.locateAsset('local://${ASSETS_ROOT}/specs/datasheet.pdf', 'ring0');
  assert.equal(resolved.status, 'resolved');
  assert.equal(resolved.resolved_path, pdfPath);

  const missing = palace.locateAsset('local://${ASSETS_ROOT}/specs/missing.pdf', 'ring0');
  assert.equal(missing.status, 'offline_uri');

  const feishu = palace.locateAsset('feishu://docx/AbCdEf123456', 'ring0');
  assert.equal(feishu.scheme, 'feishu');
  assert.equal(feishu.status, 'offline_uri');

  const gdrivePersonal = palace.locateAsset('gdrive://notes/diagram.png', 'ring0');
  assert.equal(gdrivePersonal.status, 'offline_uri');

  assert.throws(
    () => palace.locateAsset('local://${ASSETS_ROOT}/../secret.txt', 'ring0'),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
  );
});

test('atomicWriteFile enforces expected_sha256, retries Windows locks, and cleans temp files', async (t) => {
  const { palaceDir } = createPalaceWithAssets(t);
  const target = path.join(palaceDir, 'atomic.txt');
  const first = await atomicWriteFile(target, 'v1', { createOnly: true });
  assert.equal(first.sha256, computeSha256('v1'));

  await assert.rejects(
    () => atomicWriteFile(target, 'v2', { expectedSha256: '0'.repeat(64) }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFLICT_SHA256'
  );

  let attempts = 0;
  const second = await atomicWriteFile(target, 'v2', {
    expectedSha256: first.sha256,
    retryDelaysMs: [1, 1, 1, 1, 1],
    renameImpl: (oldPath, newPath) => {
      attempts += 1;
      if (attempts <= 3) {
        const err = new Error('busy') as NodeJS.ErrnoException;
        err.code = 'EBUSY';
        throw err;
      }
      fs.renameSync(oldPath, newPath);
    },
  });
  assert.equal(attempts, 4);
  assert.equal(second.sha256, computeSha256('v2'));

  await assert.rejects(
    () =>
      atomicWriteFile(target, 'v3', {
        expectedSha256: second.sha256,
        retryDelaysMs: [1, 1, 1, 1, 1],
        renameImpl: () => {
          const err = new Error('perm') as NodeJS.ErrnoException;
          err.code = 'EPERM';
          throw err;
        },
      }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_IO_LOCKED'
  );
  const leftovers = fs.readdirSync(palaceDir).filter((f) => f.includes('.pcos-tmp-'));
  assert.equal(leftovers.length, 0);
});

test('PalaceFs soft-deletes to .pcos/trash/, restores cleanly, and purges >30d expired entries', async (t) => {
  const { palaceDir, palace } = createPalaceWithAssets(t);
  const written = await palace.writeDocument({
    mountId: 'ring0',
    relPath: '70-Projects/trash-me.md',
    frontmatter: {
      id: 'trash-me',
      type: 'memory',
      title: 'Trash Me',
      status: 'active',
      updated: '2026-12-02',
      summary: 'Temporary memory card for trash test',
      editable: 'agent-managed',
    },
    body: '# Trash Me\n\nContent.\n',
    createOnly: true,
  });

  const baseNow = new Date('2026-12-01T00:00:00Z');
  const meta = await palace.moveToTrash('ring0', '70-Projects/trash-me.md', {
    expectedSha256: written.sha256,
    now: baseNow,
  });
  assert.equal(fs.existsSync(path.join(palaceDir, '70-Projects', 'trash-me.md')), false);
  assert.equal(listTrashEntries(palaceDir).length, 1);

  const restored = await palace.restoreFromTrash(meta.trash_id);
  assert.equal(restored.sha256, written.sha256);
  assert.equal(fs.existsSync(path.join(palaceDir, '70-Projects', 'trash-me.md')), true);
  assert.equal(listTrashEntries(palaceDir).length, 0);

  const meta2 = await palace.moveToTrash('ring0', '70-Projects/trash-me.md', {
    expectedSha256: written.sha256,
    now: baseNow,
  });
  const after31Days = new Date(baseNow.getTime() + 31 * 86_400_000);
  const purged = palace.purgeExpiredTrash(after31Days);
  assert.deepEqual(purged, [meta2.trash_id]);
  assert.equal(listTrashEntries(palaceDir).length, 0);
});

test('locateAsset enforces assetPolicy across all schemes and purgeMountTrash isolates by mountId', async (t) => {
  const { palaceDir, assetsDir, palace } = createPalaceWithAssets(t);
  const strictPolicy = {
    employer_allowed_schemes: ['local'] as const,
    personal_allowed_schemes: ['local', 'feishu'] as const,
    max_git_file_bytes: 2097152,
  };
  const empCtx = { visibility: 'employer' as const, assetPolicy: strictPolicy, bindings: { ASSETS_ROOT: assetsDir } };
  assert.equal(locateAsset('feishu://docx/123', empCtx, { strict: false }).status, 'blocked');
  assert.throws(
    () => locateAsset('feishu://docx/123', empCtx, { strict: true }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
  );
  const persCtx = { visibility: 'personal' as const, assetPolicy: strictPolicy, bindings: { ASSETS_ROOT: assetsDir } };
  assert.equal(locateAsset('gdrive://docs/x.pdf', persCtx, { strict: false }).status, 'blocked');
  assert.throws(
    () => locateAsset('gdrive://docs/x.pdf', persCtx, { strict: true }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
  );

  const packDir = path.join(path.dirname(palaceDir), 'pack-rw');
  fs.mkdirSync(path.join(packDir, 'projects'), { recursive: true });
  const manifest = fs
    .readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8')
    .replace(
      'enabled: false\n    local_binding_key: employer_kb_path\n    visibility: employer\n    schema_adapter_ref: legacy-kb-v1',
      [
        'enabled: true',
        '    local_binding_key: employer_kb_path',
        '    visibility: employer',
        '    write_whitelist:',
        '      - "**"',
        '    write_schema_validator: core-frontmatter',
      ].join('\n')
    )
    .replace('mode: ro', 'mode: gated-rw');
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), manifest, 'utf8');
  const multiPalace = PalaceFs.open(palaceDir, {
    localOverrideJson: JSON.stringify({
      schema_version: 1,
      machine_id: 'test-win',
      bindings: { ASSETS_ROOT: assetsDir, employer_kb_path: packDir },
    }),
  });
  const docR0 = await multiPalace.writeDocument({
    mountId: 'ring0',
    relPath: '70-Projects/keep-r0.md',
    frontmatter: {
      id: 'keep-r0',
      type: 'memory',
      title: 'Keep R0',
      status: 'active',
      updated: '2026-12-15',
      summary: 'Stay in trash',
    },
    body: 'keep',
    createOnly: true,
  });
  const docPack = await multiPalace.writeDocument({
    mountId: 'employer-kb-example',
    relPath: 'projects/purge-me.md',
    frontmatter: {
      id: 'purge-me',
      type: 'memory',
      title: 'Purge Pack',
      status: 'active',
      updated: '2026-12-15',
      summary: 'Purged with mount',
    },
    body: 'purge',
    createOnly: true,
  });
  await multiPalace.moveToTrash('ring0', '70-Projects/keep-r0.md', {
    expectedSha256: docR0.sha256,
    now: new Date('2026-12-10T00:00:00Z'),
  });
  const trashedPack = await multiPalace.moveToTrash('employer-kb-example', 'projects/purge-me.md', {
    expectedSha256: docPack.sha256,
    now: new Date('2026-12-11T00:00:00Z'),
  });

  const purgedMount = purgeMountTrash(palaceDir, 'employer-kb-example');
  assert.equal(purgedMount.removed, 1);
  assert.deepEqual(purgedMount.removed_files, [trashedPack.trash_file_rel]);
  assert.equal(fs.existsSync(path.join(palaceDir, '.pcos', 'trash', '20261211')), false);
  assert.equal(listTrashEntries(palaceDir).length, 1);
  assert.equal(listTrashEntries(palaceDir)[0]?.mount_id, 'ring0');
  void palace;
});
