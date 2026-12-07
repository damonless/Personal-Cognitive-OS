import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { isPcosError, validatePalaceManifest } from '@pcos/contracts';
import {
  formatMarkdownDocument,
  parsePcosYaml,
  splitFrontmatter,
  stringifyPcosYaml,
} from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../../..');

test('parsePcosYaml parses palace-template/palace.yaml and passes PalaceManifest schema', () => {
  const raw = fs.readFileSync(path.join(REPO_ROOT, 'palace-template', 'palace.yaml'), 'utf8');
  const parsed = parsePcosYaml(raw);
  const validation = validatePalaceManifest(parsed);
  assert.equal(validation.ok, true, JSON.stringify(validation));
  assert.equal(parsed['palace_id'], 'my-personal-palace');
  assert.equal(parsed['schema_version'], 1);
  assert.ok(Array.isArray(parsed['mounts']));
});

test('parsePcosYaml parses docs/02-ARCHITECTURE.md frontmatter and PyYAML indent-0 lists', () => {
  const doc = fs.readFileSync(path.join(REPO_ROOT, 'docs', '02-ARCHITECTURE.md'), 'utf8');
  const { frontmatter, body } = splitFrontmatter(doc);
  assert.ok(frontmatter !== null);
  assert.equal(frontmatter['id'], 'pcos-doc-02-architecture');
  assert.deepEqual(frontmatter['tags'], [
    'architecture',
    'pcos',
    'evokernel-v2',
    'schemas',
    's2-final',
  ]);
  assert.ok(body.includes('# 02 — Personal Cognitive OS'));

  const pyyamlStyle = [
    'tags:',
    '- alpha',
    '- beta',
    'summary: |-',
    '  line one',
    '  line two',
  ].join('\n');
  const parsed = parsePcosYaml(pyyamlStyle);
  assert.deepEqual(parsed['tags'], ['alpha', 'beta']);
  assert.equal(parsed['summary'], 'line one\nline two');
});

test('stringifyPcosYaml + formatMarkdownDocument round-trips Core Frontmatter cleanly', () => {
  const fm = {
    id: 'test-card-1',
    type: 'memory',
    title: 'Sample: Card',
    status: 'active',
    updated: '2026-12-02',
    summary: 'Concise summary',
    tags: ['pcos', 'yaml'],
  };
  const rendered = formatMarkdownDocument(fm, '# Heading\n\nBody text.\n');
  const split = splitFrontmatter(rendered);
  assert.deepEqual(split.frontmatter, fm);
  assert.equal(split.body, '\n# Heading\n\nBody text.\n');
  const yamlText = stringifyPcosYaml({ a: 1, b: { c: 'ok', aliases: ['-', '- item', '?key'] } });
  assert.deepEqual(parsePcosYaml(yamlText), { a: 1, b: { c: 'ok', aliases: ['-', '- item', '?key'] } });
});

test('parsePcosYaml rejects forbidden YAML constructs with PCOS_ERR_YAML_UNSUPPORTED', () => {
  const invalidCases = [
    'a:\n  b:\n    c:\n      d: 1\n',
    'items:\n  - name: one\n    nested:\n      x: 1\n',
    'matrix:\n  - - 1\n',
    'anchor: &a 1\nalias: *a\n',
    'base:\n  <<: *a\n',
    'flow: { a: 1 }\n',
    'tabbed:\n\tkey: 1\n',
  ];
  for (const bad of invalidCases) {
    assert.throws(
      () => parsePcosYaml(bad),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_YAML_UNSUPPORTED'
    );
  }
});
