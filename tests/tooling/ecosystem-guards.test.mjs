import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { ALLOWED_PACKAGE_DEPS, runLimitsAndDagCheck } from '../../scripts/check-file-limits.mjs';
import { detectPublicRepoMode, gatherCandidateFiles, validateFiles } from '../../scripts/pre-push-guard.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

function withTempRoot(fn) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-eco-guard-'));
  try {
    return fn(tmp);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function writeFile(root, rel, content) {
  const abs = path.join(root, rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, content, 'utf8');
  return abs;
}

test('check-file-limits preserves 11-package DAG and enforces limits/boundaries in integrations and assets-template', () => {
  assert.equal(Object.keys(ALLOWED_PACKAGE_DEPS).length, 11);

  withTempRoot((tmp) => {
    // Clean integration scripts (including third-party imports allowed outside microkernel)
    writeFile(tmp, 'integrations/obsidian/scripts/apply-preset.mjs', "import chalk from 'chalk';\nexport const ok = Boolean(chalk);\n");
    writeFile(tmp, 'integrations/cataloging-workbench/src/extract.py', 'def extract() -> str:\n    return "ok"\n');
    writeFile(tmp, 'integrations/obsidian/scripts/install.ps1', 'Write-Output "ok"\n');
    // Soft target warning (>400, <=600) still passes
    writeFile(tmp, 'integrations/cataloging-workbench/src/warn_size.py', 'a = 1\n'.repeat(405));
    // Virtualenv / cache dirs are skipped
    writeFile(tmp, 'integrations/cataloging-workbench/.venv/lib/huge.py', 'x = 1\n'.repeat(750));
    writeFile(tmp, 'integrations/cataloging-workbench/__pycache__/huge.py', 'x = 1\n'.repeat(750));

    const clean = runLimitsAndDagCheck(tmp);
    assert.equal(clean.ok, true, `Expected clean integrations tree to pass, got blocks: ${clean.blocks.join('; ')}`);
    assert.equal(
      clean.warnings.some((w) => w.includes('integrations/cataloging-workbench/src/warn_size.py')),
      true,
      'Expected >400L integration file to emit soft-target warning'
    );

    // >600L python script without ADR exemption blocks
    writeFile(tmp, 'integrations/cataloging-workbench/src/oversized.py', 'x = 1\n'.repeat(601));
    const overRes = runLimitsAndDagCheck(tmp);
    assert.equal(overRes.ok, false);
    assert.equal(overRes.blocks.some((b) => b.includes('oversized.py') && b.includes('hard ceiling')), true);

    // Shebang + '#' ADR exemption with missing ADR still blocks, then passes when ADR exists
    writeFile(
      tmp,
      'integrations/cataloging-workbench/src/oversized.py',
      `#!/usr/bin/env python3\n# pcos-limit-exempt: docs/adr/0099-table.md -- static mapping\n${'x = 1\n'.repeat(601)}`
    );
    const missingAdr = runLimitsAndDagCheck(tmp);
    assert.equal(missingAdr.blocks.some((b) => b.includes('missing file')), true);

    writeFile(tmp, 'docs/adr/0099-table.md', '# ADR 0099\n');
    const validExempt = runLimitsAndDagCheck(tmp);
    assert.equal(validExempt.ok, true, `Expected valid ADR exemption to pass, got: ${validExempt.blocks.join('; ')}`);

    // Trash-can basenames, microkernel relative imports, deep imports, uppercase extensions, require(), backslashes, and assets-template scripts all block
    writeFile(tmp, 'integrations/cataloging-workbench/src/utils.py', 'x = 1\n');
    writeFile(tmp, 'integrations/cataloging-workbench/src/BIG.PY', 'x = 1\n'.repeat(601));
    writeFile(tmp, 'integrations/obsidian/scripts/rel-leak.mjs', "import { x } from '../../../packages/palace-fs/src/yaml.js';\n");
    writeFile(tmp, 'integrations/obsidian/scripts/UPPER-LEAK.MJS', "import { x } from '../../../packages/palace-fs/src/yaml.js';\n");
    writeFile(tmp, 'integrations/obsidian/scripts/cjs-leak.cjs', "const x = require('../../../packages/palace-fs/src/yaml.js');\n");
    writeFile(tmp, 'integrations/obsidian/scripts/win-leak.mts', "const x = await import('..\\\\..\\\\..\\\\packages\\\\palace-fs\\\\src\\\\yaml.js');\n");
    writeFile(tmp, 'integrations/obsidian/scripts/deep-leak.mjs', "import { y } from '@pcos/palace-fs/src/yaml.js';\n");
    writeFile(tmp, 'assets-template/helpers.mjs', 'export const bad = 1;\n');
    writeFile(tmp, 'assets-template/big.sh', 'echo ok\n'.repeat(601));

    const bad = runLimitsAndDagCheck(tmp);
    assert.equal(bad.ok, false);
    assert.equal(bad.blocks.some((b) => b.includes('trash-can') && b.includes('utils.py')), true);
    assert.equal(bad.blocks.some((b) => b.includes('BIG.PY') && b.includes('hard ceiling')), true);
    assert.equal(bad.blocks.some((b) => b.includes('rel-leak.mjs') && b.includes('forbidden relative import into microkernel')), true);
    assert.equal(bad.blocks.some((b) => b.includes('UPPER-LEAK.MJS') && b.includes('forbidden relative import into microkernel')), true);
    assert.equal(bad.blocks.some((b) => b.includes('cjs-leak.cjs') && b.includes('forbidden relative import into microkernel')), true);
    assert.equal(bad.blocks.some((b) => b.includes('win-leak.mts') && b.includes('forbidden relative import into microkernel')), true);
    assert.equal(bad.blocks.some((b) => b.includes('deep package import')), true);
    assert.equal(bad.blocks.some((b) => b.includes('assets-template/helpers.mjs')), true);
    assert.equal(bad.blocks.some((b) => b.includes('assets-template/big.sh') && b.includes('hard ceiling')), true);
  });
});

test('pre-push-guard validates integrations and enforces zero real assets in assets-template', () => {
  withTempRoot((tmp) => {
    const cleanEntries = [
      { rel: 'integrations/README.md', abs: writeFile(tmp, 'integrations/README.md', '# Integrations\n') },
      { rel: 'integrations/obsidian/bases/home.base', abs: writeFile(tmp, 'integrations/obsidian/bases/home.base', 'views: []\n') },
      { rel: 'integrations/obsidian/canvas/map.canvas', abs: writeFile(tmp, 'integrations/obsidian/canvas/map.canvas', '{"nodes":[]}\n') },
      { rel: 'integrations/cataloging-workbench/pyproject.toml', abs: writeFile(tmp, 'integrations/cataloging-workbench/pyproject.toml', '[project]\nname = "workbench"\n') },
      { rel: 'integrations/cataloging-workbench/.env.example', abs: writeFile(tmp, 'integrations/cataloging-workbench/.env.example', 'UV_DEFAULT_INDEX=https://pypi.org/simple\n') },
      { rel: 'assets-template/README.md', abs: writeFile(tmp, 'assets-template/README.md', '# Assets Template\n') },
      { rel: 'assets-template/manifest.yaml', abs: writeFile(tmp, 'assets-template/manifest.yaml', 'schema_version: 1\nentries: []\n') },
      { rel: 'assets-template/00-Intake/.gitkeep', abs: writeFile(tmp, 'assets-template/00-Intake/.gitkeep', '') },
      { rel: 'assets-template/.gitignore', abs: writeFile(tmp, 'assets-template/.gitignore', '*.tmp\n') },
    ];
    assert.deepEqual(validateFiles(cleanEntries), []);

    // Hardcoded user paths across Windows/JSON-escaped/macOS/Linux and uv.lock blocked in integrations & assets-template
    const winLeak = writeFile(tmp, 'integrations/obsidian/README.md', `root: ${'C:\\Us' + 'ers\\alice\\Palace'}\n`);
    const jsonWinLeak = writeFile(tmp, 'integrations/obsidian/presets/settings.json', `{"vault":"${'C:\\\\Us' + 'ers\\\\alice\\\\Palace'}","assets":"${'C:\\\\Us' + 'ers\\\\alice\\\\Assets'}"}\n`);
    const docLeak = writeFile(tmp, 'assets-template/README.md', `root: ${'C:\\Us' + 'ers\\alice\\Example-Assets'}\n`);
    const nixLeak = writeFile(tmp, 'integrations/cataloging-workbench/pyproject.toml', `dir = "${'/' + 'ho' + 'me/alice/vault'}"\n`);
    const nixNoSlashLeak = writeFile(tmp, 'integrations/cataloging-workbench/pyproject.toml', `home = "${'/' + 'ho' + 'me/alice'}"\n`);
    const lockLeak = writeFile(tmp, 'integrations/cataloging-workbench/uv.lock', `url = "https://${'gho'}_1234567890abcdefghij1234@example.invalid/"\npath = "${'C:/Us' + 'ers/alice/pkg'}"\n`);
    const secretToml = writeFile(tmp, 'integrations/cataloging-workbench/secret.toml', `token = "${'gho'}_1234567890abcdefghij1234"\n`);
    const mixedCaseLeak = writeFile(tmp, 'Integrations/Obsidian/README.md', `root: ${'C:/Us' + 'ers/alice/palace'}\n`);

    assert.equal(validateFiles([{ rel: 'integrations/obsidian/README.md', abs: winLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);
    assert.equal(validateFiles([{ rel: 'integrations/obsidian/presets/settings.json', abs: jsonWinLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);
    assert.equal(validateFiles([{ rel: 'assets-template/README.md', abs: docLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);
    assert.equal(validateFiles([{ rel: 'integrations/cataloging-workbench/pyproject.toml', abs: nixLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);
    assert.equal(validateFiles([{ rel: 'integrations/cataloging-workbench/pyproject.toml', abs: nixNoSlashLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);
    const lockErrs = validateFiles([{ rel: 'integrations/cataloging-workbench/uv.lock', abs: lockLeak }]);
    assert.equal(lockErrs.some((e) => e.includes('Potential secret')), true);
    assert.equal(lockErrs.some((e) => e.includes('Hardcoded user/employer path')), true);
    assert.equal(validateFiles([{ rel: 'integrations/cataloging-workbench/secret.toml', abs: secretToml }]).some((e) => e.includes('Potential secret')), true);
    assert.equal(validateFiles([{ rel: 'Integrations/Obsidian/README.md', abs: mixedCaseLeak }]).some((e) => e.includes('Hardcoded user/employer path')), true);

    // Volatile runtime, Python caches/venvs, .env files, and Obsidian session/graph state blocked
    const runtimePaths = [
      'integrations/obsidian/.obsidian/graph.json',
      'integrations/obsidian/.obsidian/workspace.json',
      'integrations/obsidian/.obsidian/workspace-mobile.json',
      'integrations/cataloging-workbench/.venv/pyvenv.cfg',
      'integrations/cataloging-workbench/venv/lib/site.py',
      'integrations/cataloging-workbench/__pycache__/extract.cpython-312.pyc',
      'integrations/cataloging-workbench/.pytest_cache/v/cache/stepwise',
      'integrations/cataloging-workbench/.mypy_cache/3.12/mod.meta.json',
      'integrations/cataloging-workbench/.ruff_cache/0.5/entry',
      'integrations/cataloging-workbench/.env',
      'integrations/cataloging-workbench/.env.local',
    ];
    for (const rel of runtimePaths) {
      const abs = writeFile(tmp, rel, 'runtime\n');
      const errs = validateFiles([{ rel, abs }]);
      assert.equal(errs.some((e) => e.includes('Forbidden local/runtime path')), true, `Expected runtime block for ${rel}`);
    }
    const pycAbs = writeFile(tmp, 'integrations/cataloging-workbench/mod.pyc', 'bytecode\n');
    assert.equal(
      validateFiles([{ rel: 'integrations/cataloging-workbench/mod.pyc', abs: pycAbs }]).some((e) => e.includes('Forbidden binary/db extension (.pyc)')),
      true
    );

    // Real assets & non-skeleton files (including mixed-case path/ext) blocked inside assets-template/
    const forbiddenAssetDrops = [
      'assets-template/60-Media/diagram.png',
      'Assets-Template/60-Media/DIAGRAM.PNG',
      'assets-template/50-Lab-Waveforms/scope.csv',
      'assets-template/20-Datasheets/spec.pdf',
      'assets-template/30-Hardware-CAD/board.step',
      'assets-template/10-Documents/binaryblob',
      'assets-template/ingest.py',
    ];
    for (const rel of forbiddenAssetDrops) {
      const abs = writeFile(tmp, rel, 'payload\n');
      const errs = validateFiles([{ rel, abs }]);
      assert.equal(
        errs.some((e) => e.includes('Forbidden non-skeleton asset file in assets-template/')),
        true,
        `Expected assets-template skeleton block for ${rel}`
      );
    }
  });
});

test('pre-push-guard blocks hardcoded paths, .svg text leaks, and externalized private guard rules', () => {
  withTempRoot((tmp) => {
    const guardCfgPath = path.join(tmp, 'private-guard-words.json');
    fs.writeFileSync(
      guardCfgPath,
      JSON.stringify(
        {
          schema_version: 1,
          path_patterns: ['[A-Za-z]:[\\\\/]+SyntheticPrivateVault'],
          rules: [
            { label: 'synthetic kb codename', pattern: '\\b(?:synthetic-kb-v1|emp-internal-kb)\\b', flags: 'i' },
            { label: 'synthetic tenant ticket', pattern: '\\b(?:acmecorp|TK_ACME\\d*)\\b', flags: 'i' },
            { label: 'synthetic private repo', pattern: '\\b(?:sample-agt-assistant|Sample-Palace)\\b', flags: '' },
            { label: 'synthetic product model', pattern: '\\b(?:DSP990X1000|MCU99X404|Mod_Alpha)\\b', flags: 'i' },
          ],
        },
        null,
        2
      ),
      'utf8'
    );
    const guardOpts = {
      privateGuard: {
        includeDefaultFile: false,
        env: { PCOS_PRIVATE_GUARD_WORDS_FILE: guardCfgPath },
      },
    };

    const pathTargets = [
      ['docs/guide.md', `root: ${'C:\\Us' + 'ers\\alice\\palace'}\n`],
      ['palace-template/80-Domains/README.md', 'path: E:/SyntheticPrivateVault/notes\n'],
      ['README.md', `legacy: ${'~/' + '.e' + 'vo/global'}\n`],
      ['kits/README.md', `src: ${'/' + 'Us' + 'ers/alice/work'}\n`],
      ['benchmarks/bench.mjs', `export const dir = '${'C:\\Us' + 'ers\\alice' + '\\fw'}';\n`],
      ['.gitmessage', `# example ${'C:/Desk' + 'top/secret'}\n`],
      ['docs/arch.svg', `<svg xmlns="http://www.w3.org/2000/svg"><text>${'/ho' + 'me/alice/secret'}</text></svg>\n`],
    ];
    for (const [rel, body] of pathTargets) {
      const abs = writeFile(tmp, rel, body);
      const errs = validateFiles([{ rel, abs }], guardOpts);
      assert.equal(
        errs.some((e) => e.includes('Hardcoded user/employer path')),
        true,
        `Expected hardcoded path block for ${rel}`
      );
    }

    const privacyContentTargets = [
      ['docs/notes.md', 'codename: synthetic-kb-v1\n'],
      ['docs/notes.md', 'tenant: acmecorp TK_ACME002\n'],
      ['docs/notes.md', 'repo: sample-agt-assistant\n'],
      ['docs/notes.md', 'palace: Sample-Palace\n'],
      ['palace-template/palace.yaml', 'chip: DSP990X1000\n'],
      ['palace-template/palace.yaml', 'board: MCU99X404\n'],
      ['palace-template/palace.yaml', 'model: Mod_Alpha\n'],
      ['docs/badge.svg', '<svg><text>Mod_Alpha</text></svg>\n'],
    ];
    for (const [rel, body] of privacyContentTargets) {
      const abs = writeFile(tmp, rel, body);
      const errs = validateFiles([{ rel, abs }], guardOpts);
      assert.equal(
        errs.some((e) => e.includes('Privacy regression (')),
        true,
        `Expected privacy content block for ${rel}: ${body.trim()}`
      );
    }

    const sensRel = 'docs/synthetic-kb-v1-archive.md';
    const sensAbs = writeFile(tmp, sensRel, '# Clean body\n');
    assert.equal(
      validateFiles([{ rel: sensRel, abs: sensAbs }], guardOpts).some((e) => e.includes('Privacy regression in filename')),
      true
    );

    // Inline PCOS_PRIVATE_GUARD_WORDS_JSON & ~/.pcos/private-guard-words.json homeDir resolution + fail-closed invalid JSON
    const fakeHome = path.join(tmp, 'fake-home');
    writeFile(
      fakeHome,
      '.pcos/private-guard-words.json',
      JSON.stringify({ rules: [{ label: 'home-rule', pattern: '\\bHOME_SECRET_WORD\\b', flags: '' }] })
    );
    const homeTarget = writeFile(tmp, 'docs/home-check.md', 'hit HOME_SECRET_WORD and ENV_SECRET_WORD\n');
    const mergedErrs = validateFiles([{ rel: 'docs/home-check.md', abs: homeTarget }], {
      privateGuard: {
        homeDir: fakeHome,
        env: {
          PCOS_PRIVATE_GUARD_WORDS_JSON: JSON.stringify({
            rules: [{ label: 'env-rule', pattern: '\\bENV_SECRET_WORD\\b', flags: '' }],
          }),
        },
      },
    });
    assert.equal(mergedErrs.some((e) => e.includes('home-rule')), true);
    assert.equal(mergedErrs.some((e) => e.includes('env-rule')), true);

    assert.throws(
      () =>
        validateFiles([{ rel: 'docs/home-check.md', abs: homeTarget }], {
          privateGuard: { includeDefaultFile: false, env: { PCOS_PRIVATE_GUARD_WORDS_JSON: '{bad-json' } },
        }),
      /Invalid private guard config JSON/
    );

    const cleanEntries = [
      {
        rel: 'palace-template/palace.yaml',
        abs: writeFile(
          tmp,
          'palace-template/palace.yaml',
          'name: my-personal-palace\nrefs:\n  - employer-kb-example\n  - legacy-kb-v1\nenv: ${EMPLOYER_KB_ROOT}\n'
        ),
      },
      {
        rel: '.gitmessage',
        abs: writeFile(tmp, '.gitmessage', '<type>(<scope>): <subject>\n'),
      },
      {
        rel: 'README.md',
        abs: writeFile(
          tmp,
          'README.md',
          '![CI](https://github.com/damonless/Personal-Cognitive-OS/actions/workflows/ci.yml/badge.svg)\nMaintained by damonless.\n'
        ),
      },
      {
        rel: 'package.json',
        abs: writeFile(
          tmp,
          'package.json',
          '{"repository":{"url":"https://github.com/damonless/Personal-Cognitive-OS.git"}}\n'
        ),
      },
      {
        rel: 'docs/palacekernel-repo.md',
        abs: writeFile(
          tmp,
          'docs/palacekernel-repo.md',
          '![CI](https://github.com/damonless/palacekernel/actions/workflows/ci.yml/badge.svg)\nRepo: https://github.com/damonless/palacekernel.git\n'
        ),
      },
      {
        rel: 'docs/palacekernel-portal.md',
        abs: writeFile(
          tmp,
          'docs/palacekernel-portal.md',
          'Portal: https://damonless.github.io/palacekernel/\n'
        ),
      },
      {
        rel: 'docs/clean.svg',
        abs: writeFile(tmp, 'docs/clean.svg', '<svg xmlns="http://www.w3.org/2000/svg"><text>PalaceKernel</text></svg>\n'),
      },
    ];
    assert.deepEqual(validateFiles(cleanEntries, guardOpts), []);
  });
});

test('pre-push-guard distinguishes public-repo vs external private-palace mode fail-closed', () => {
  assert.equal(detectPublicRepoMode(REPO_ROOT), true);

  withTempRoot((tmp) => {
    const palaceDir = path.join(tmp, 'private-palace');
    writeFile(palaceDir, 'palace.yaml', 'schema_version: 1\npalace_id: ring0\n');
    assert.equal(detectPublicRepoMode(palaceDir), false);
    assert.equal(detectPublicRepoMode(palaceDir, true), true);

    const personalNote = writeFile(palaceDir, '70-Projects/acme-proj/note.md', `path: ${'C:/Us' + 'ers/alice/docs'}\n`);
    assert.deepEqual(validateFiles([{ rel: '70-Projects/acme-proj/note.md', abs: personalNote }], { publicRepo: false }), []);

    const secretNote = writeFile(palaceDir, '10-Self/leak.md', `tok = '${'gho'}_1234567890abcdefghij1234'\n`);
    const dbFile = writeFile(palaceDir, '.pcos/palace.db', 'sqlite');
    const graphFile = writeFile(palaceDir, '.obsidian/graph.json', '{}');
    const pdfFile = writeFile(palaceDir, '10-Documents/manual.pdf', 'pdf');
    assert.equal(validateFiles([{ rel: '10-Self/leak.md', abs: secretNote }], { publicRepo: false }).some((e) => e.includes('Potential secret')), true);
    assert.equal(validateFiles([{ rel: '.pcos/palace.db', abs: dbFile }], { publicRepo: false }).some((e) => e.includes('Forbidden local/runtime path')), true);
    assert.equal(validateFiles([{ rel: '.obsidian/graph.json', abs: graphFile }], { publicRepo: false }).some((e) => e.includes('Forbidden local/runtime path')), true);
    assert.equal(validateFiles([{ rel: '10-Documents/manual.pdf', abs: pdfFile }], { publicRepo: false }).some((e) => e.includes('Forbidden binary/db extension')), true);

    writeFile(palaceDir, 'palace-template/palace.yaml', 'schema_version: 1\n');
    assert.equal(detectPublicRepoMode(palaceDir), true);
  });
});

test('repository passes live file-limits and full-repo pre-push-guard checks', () => {
  const limits = runLimitsAndDagCheck(REPO_ROOT);
  assert.equal(limits.ok, true, `check-file-limits failed: ${limits.blocks.join('; ')}`);

  const allTracked = gatherCandidateFiles(REPO_ROOT, false);
  const ecoEntries = allTracked.filter(
    (entry) => entry.rel.startsWith('integrations/') || entry.rel.startsWith('assets-template/')
  );
  assert.equal(ecoEntries.length >= 4, true, `Expected >=4 reserved placeholder files, found ${ecoEntries.length}`);
  const guardErrors = validateFiles(allTracked);
  assert.deepEqual(guardErrors, []);
});
