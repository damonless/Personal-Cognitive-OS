import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError } from '@pcos/contracts';
import {
  assertPortableManifest,
  loadPalaceConfig,
  resolveEffectivePolicies,
} from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

function createTempPalace(t: { after: (fn: () => void) => void }): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-palace-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.copyFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), path.join(dir, 'palace.yaml'));
  return dir;
}

test('assertPortableManifest blocks absolute paths and secrets in palace.yaml', () => {
  const winDrive = `${'C'}:\\data\\palace`;
  assert.throws(
    () => assertPortableManifest(`root: ${winDrive}\n`, { root: winDrive }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_PORTABILITY_VIOLATION'
  );
  const fakeTok = `${'gho'}_1234567890abcdefghij1234`;
  assert.throws(
    () => assertPortableManifest(`token: ${fakeTok}\n`, { token: fakeTok }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_PORTABILITY_VIOLATION'
  );
});

test('loadPalaceConfig merges palace.yaml, .pcos/local.yaml, and localOverrideJson', (t) => {
  const palaceDir = createTempPalace(t);
  const ring2Dir = path.join(palaceDir, 'ext-ro');
  const ring2RwDir = path.join(palaceDir, 'ext-rw');
  fs.mkdirSync(ring2Dir, { recursive: true });
  fs.mkdirSync(ring2RwDir, { recursive: true });

  const manifestRaw = fs
    .readFileSync(path.join(palaceDir, 'palace.yaml'), 'utf8')
    .replace(
      'enabled: false\n    local_binding_key: employer_kb_path\n    visibility: employer\n    schema_adapter_ref: legacy-kb-v1',
      [
        'enabled: true',
        '    local_binding_key: employer_kb_path',
        '    visibility: employer',
        '    schema_adapter_ref: legacy-kb-v1',
        '  - id: field-rw',
        '    ring: ring-2',
        '    mode: gated-rw',
        '    enabled: true',
        '    local_binding_key: rw_kb_path',
        '    visibility: employer',
        '    write_whitelist:',
        '      - "30-Field-Cases/**"',
        '    write_schema_validator: embedded-power-v1',
      ].join('\n')
    );
  fs.writeFileSync(path.join(palaceDir, 'palace.yaml'), manifestRaw, 'utf8');

  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    [
      'schema_version: 1',
      'machine_id: dev-win',
      'bindings:',
      `  employer_kb_path: "${ring2Dir.replace(/\\/g, '\\\\')}"`,
      `  rw_kb_path: "${ring2RwDir.replace(/\\/g, '\\\\')}"`,
    ].join('\n'),
    'utf8'
  );

  const overrideJson = JSON.stringify({
    schema_version: 1,
    machine_id: 'ci-override',
    bindings: { rw_kb_path: ring2RwDir },
  });
  const cfg = loadPalaceConfig(palaceDir, { localOverrideJson: overrideJson });
  assert.equal(cfg.localBinding?.machine_id, 'ci-override');

  assert.deepEqual(cfg.registry.qualifyDocId('my-pref'), {
    mount_id: 'ring0',
    doc_id: 'my-pref',
    doc_key: 'ring0:my-pref',
  });
  assert.deepEqual(cfg.registry.qualifyDocId('employer-kb-example:card-1'), {
    mount_id: 'employer-kb-example',
    doc_id: 'card-1',
    doc_key: 'employer-kb-example:card-1',
  });

  const roMount = cfg.registry.get('employer-kb-example');
  assert.throws(
    () => cfg.registry.assertMountWritable(roMount, 'any.md'),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_MOUNT_READONLY'
  );

  const rwMount = cfg.registry.get('field-rw');
  cfg.registry.assertMountWritable(rwMount, '30-Field-Cases/case-01.md', {
    isUpdate: true,
    expectedSha256: 'a'.repeat(64),
    schemaValidated: true,
  });
  assert.throws(
    () => cfg.registry.assertMountWritable(rwMount, '99-Other/hack.md'),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_GATED_RW_DENIED'
  );
});

test('resolveEffectivePolicies blocks Ring 1-3 hard-invariant overrides and ranks default-preference', () => {
  assert.throws(
    () =>
      resolveEffectivePolicies([
        { doc_id: 'rule-a', ring: 'ring-0', policy_level: 'hard-invariant' },
        { doc_id: 'rule-a', ring: 'ring-2', policy_level: 'default-preference' },
      ]),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_INVARIANT_OVERRIDE'
  );

  const merged = resolveEffectivePolicies([
    { doc_id: 'pref-style', ring: 'ring-0', policy_level: 'default-preference', val: 'r0' },
    { doc_id: 'pref-style', ring: 'ring-3', policy_level: 'default-preference', val: 'r3' },
    { doc_id: 'pref-style', ring: 'ring-1', policy_level: 'default-preference', val: 'r1' },
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0]?.ring, 'ring-3');

  const scoped = resolveEffectivePolicies(
    [
      { doc_id: 'pref-style', ring: 'ring-0', policy_level: 'default-preference', mount_id: 'ring0', val: 'r0' },
      { doc_id: 'pref-style', ring: 'ring-2', policy_level: 'default-preference', mount_id: 'inactive-pack', val: 'r2' },
      { doc_id: 'pack-only', ring: 'ring-2', policy_level: 'default-preference', mount_id: 'active-pack', val: 'ok' },
    ],
    new Set(['ring0', 'active-pack'])
  );
  assert.equal(scoped.length, 2);
  assert.equal(scoped.find((c) => c.doc_id === 'pref-style')?.val, 'r0');
  assert.equal(scoped.find((c) => c.doc_id === 'pack-only')?.val, 'ok');
});
