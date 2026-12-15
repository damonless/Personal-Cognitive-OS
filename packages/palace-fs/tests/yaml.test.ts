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

test('Category 1: Level-2 empty keys before same-indent siblings, comments, and EOF resolve to null', () => {
  const singleEmpty = [
    'ext:',
    '  pack:',
    '    optional_note:',
    '    enabled: true',
  ].join('\n');
  assert.deepEqual(parsePcosYaml(singleEmpty), {
    ext: { pack: { optional_note: null, enabled: true } },
  });

  const consecutiveAndComments = [
    'ext:',
    '  pack:',
    '    first_empty:',
    '    second_empty:',
    '    # comment between empty key and sibling',
    '',
    '    third_empty:',
    '    count: 3',
  ].join('\n');
  assert.deepEqual(parsePcosYaml(consecutiveAndComments), {
    ext: {
      pack: {
        first_empty: null,
        second_empty: null,
        third_empty: null,
        count: 3,
      },
    },
  });

  const trailingBeforeLevel1AndEof = [
    'ext:',
    '  sample_pack:',
    '    owner:',
    '    trailing_l2:',
    '  sibling_pack:',
    '    board: sample_board',
    '    eof_empty_a:',
    '    eof_empty_b:',
  ].join('\n');
  assert.deepEqual(parsePcosYaml(trailingBeforeLevel1AndEof), {
    ext: {
      sample_pack: { owner: null, trailing_l2: null },
      sibling_pack: { board: 'sample_board', eof_empty_a: null, eof_empty_b: null },
    },
  });
});

test('Category 2: Level-2 empty key followed by indented block sequence and trailing scalar sibling', () => {
  const yaml = [
    'ext:',
    '  pack:',
    '    placeholder:',
    '    items:',
    '      - alpha',
    '      - beta',
    '    tail: done',
  ].join('\n');
  assert.deepEqual(parsePcosYaml(yaml), {
    ext: {
      pack: {
        placeholder: null,
        items: ['alpha', 'beta'],
        tail: 'done',
      },
    },
  });
});

test('Category 3: Level-2 empty key followed by same-indent PyYAML block sequence and sibling scalar', () => {
  const yaml = [
    'ext:',
    '  pack:',
    '    placeholder:',
    '    tags:',
    '    - one',
    '    - two',
    '    tail: done',
  ].join('\n');
  assert.deepEqual(parsePcosYaml(yaml), {
    ext: {
      pack: {
        placeholder: null,
        tags: ['one', 'two'],
        tail: 'done',
      },
    },
  });
});

test('Category 4: True Level-3 nesting still throws PCOS_ERR_YAML_UNSUPPORTED', () => {
  const level3Cases = [
    'a:\n  b:\n    c:\n      d: 1\n',
    [
      'ext:',
      '  pack:',
      '    empty_key:',
      '    nested:',
      '      deep: 1',
    ].join('\n'),
    [
      'ext:',
      '  pack:',
      '    empty_key:',
      '      child: 1',
    ].join('\n'),
  ];
  for (const bad of level3Cases) {
    assert.throws(
      () => parsePcosYaml(bad),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_YAML_UNSUPPORTED' && /Map depth > 2/.test(err.message)
    );
  }
});

test('Category 5: stringifyPcosYaml round-trips Level-2 empty keys and arrays and rejects depth-3 objects', () => {
  const yaml = [
    'ext:',
    '  pack:',
    '    empty_note:',
    '    indented_list:',
    '      - alpha',
    '      - beta',
    '    tags:',
    '    - one',
    '    - two',
    '    enabled: true',
  ].join('\n');
  const parsed = parsePcosYaml(yaml);
  const serialized = stringifyPcosYaml(parsed);
  assert.deepEqual(parsePcosYaml(serialized), parsed);

  assert.throws(
    () => stringifyPcosYaml({ a: { b: { c: { d: 1 } } } }),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_YAML_UNSUPPORTED'
  );
});

test('YAML round-trips empty scalar array inside array-of-objects and rejects empty first key with non-list child', () => {
  const doc = {
    mounts: [
      { id: 'pack-empty', repo_ids: [], exclude_paths: ['tmp', 'cache'] },
      { id: 'pack-next', repo_ids: ['fw-1'] },
    ],
  };
  const serialized = stringifyPcosYaml(doc);
  assert.ok(serialized.includes('repo_ids: []'));
  assert.deepEqual(parsePcosYaml(serialized), doc);

  const invalidFirstNested = [
    'mounts:',
    '  - nested:',
    '      x: 1',
    '    id: bad',
  ].join('\n');
  assert.throws(
    () => parsePcosYaml(invalidFirstNested),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_YAML_UNSUPPORTED'
  );

  const invalidFirstSibling = [
    'mounts:',
    '  - empty_first:',
    '    id: bad',
  ].join('\n');
  assert.throws(
    () => parsePcosYaml(invalidFirstSibling),
    (err) => isPcosError(err) && err.code === 'PCOS_ERR_YAML_UNSUPPORTED'
  );
});
