import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { validateCoreFrontmatter } from '@pcos/contracts';
import { splitFrontmatter } from '@pcos/palace-fs';
import { runLimitsAndDagCheck } from '../../scripts/check-file-limits.mjs';
import { initAssetsVault, verifyAssetsVault } from '../../scripts/init-assets-vault.mjs';
import { gatherCandidateFiles, validateFiles } from '../../scripts/pre-push-guard.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');
const WB_ROOT = path.join(REPO_ROOT, 'integrations', 'cataloging-workbench');
const WB_SRC = path.join(WB_ROOT, 'src');
const CLI_BIN = path.join(REPO_ROOT, 'packages', 'cli', 'dist', 'bin.js');

function resolvePython() {
  for (const cmd of process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python']) {
    try {
      const ver = execFileSync(cmd, ['--version'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
      if (/Python 3\.1[1-3]/.test(ver)) return cmd;
    } catch { /* try next */ }
  }
  return null;
}

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return Promise.resolve()
    .then(() => fn(dir))
    .finally(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 }));
}

test('cataloging-workbench packaging, docs, file limits, and pre-push guards pass', () => {
  const toml = fs.readFileSync(path.join(WB_ROOT, 'pyproject.toml'), 'utf8');
  for (const dep of ['markitdown', 'pymupdf', 'pdfplumber', 'openpyxl', 'xlrd', 'docling', 'mineru']) {
    assert.equal(toml.includes(dep), true, `pyproject.toml missing ${dep}`);
  }
  const lockBytes = fs.readFileSync(path.join(WB_ROOT, 'uv.lock'));
  assert.equal(lockBytes.length > 0 && !lockBytes.includes(Buffer.from('\r\n')), true, 'uv.lock must be non-empty LF');
  const envEx = fs.readFileSync(path.join(WB_ROOT, '.env.example'), 'utf8');
  for (const key of ['ASSETS_ROOT', 'PALACE_ROOT', 'PCOS_CLI_BIN', 'UV_DEFAULT_INDEX', 'PIP_INDEX_URL']) {
    assert.equal(envEx.includes(key), true, `.env.example missing ${key}`);
  }
  const readme = fs.readFileSync(path.join(WB_ROOT, 'README.md'), 'utf8');
  assert.equal(readme.includes('Active') && readme.includes('Phase 3B (Card E3-C)'), true);

  const limits = runLimitsAndDagCheck(REPO_ROOT);
  assert.equal(limits.ok, true, `check-file-limits failed: ${limits.blocks.join('; ')}`);
  assert.equal(limits.warnings.length, 0, `unexpected warnings: ${limits.warnings.join('; ')}`);

  const candidates = gatherCandidateFiles(REPO_ROOT, true).filter(
    (e) => e.rel.startsWith('integrations/cataloging-workbench/') || e.rel === 'tests/tooling/cataloging-workbench.test.mjs'
  );
  assert.equal(candidates.length >= 14, true, `Expected >=14 tracked workbench files, got ${candidates.length}`);
  assert.deepEqual(validateFiles(candidates), []);
});

test('stdlib-only Python workbench interops with verifyAssetsVault, CoreFrontmatter, and pcos ingest', async (t) => {
  const py = resolvePython();
  if (!py) { t.skip('Python 3.11-3.13 not available on PATH'); return; }

  await withTempDir('pcos-wb-smoke-', async (tmp) => {
    const assetsDir = path.join(tmp, 'assets');
    const palaceDir = path.join(tmp, 'palace');
    const draftOut = path.join(tmp, 'draft.md');
    initAssetsVault({ targetDir: assetsDir, vaultId: 'wb-smoke-assets' });

    const notePath = path.join(assetsDir, '00-Intake', '测试 笔记 [v1.0].txt');
    const bomPath = path.join(assetsDir, '00-Intake', 'power_bom.csv');
    const skipInstaller = path.join(assetsDir, '00-Intake', 'toolchain_setup.tar.gz');
    fs.writeFileSync(notePath, 'Engineering specification note for offline cataloging verification.\n', 'utf8');
    fs.writeFileSync(bomPath, 'Designator,Comment,Footprint,Quantity\nR1,10kOhm 1%,0603 SMD,2\n', 'utf8');
    fs.writeFileSync(skipInstaller, 'archive-placeholder', 'utf8');

    const env = { ...process.env, PYTHONPATH: WB_SRC, PYTHONIOENCODING: 'utf-8', PYTHONDONTWRITEBYTECODE: '1' };
    const scanOut = JSON.parse(execFileSync(py, ['-m', 'cataloging_workbench.cli', 'scan', '--assets', assetsDir, '--json'], { env, encoding: 'utf8' }));
    assert.equal(scanOut.accepted.length, 2);
    assert.equal(scanOut.skipped.some((s) => s.rel_path === 'toolchain_setup.tar.gz'), true);

    const dryOut = JSON.parse(execFileSync(py, [
      '-m', 'cataloging_workbench.cli', 'catalog', notePath,
      '--assets', assetsDir, '--palace', palaceDir, '--zone', '20-Datasheets', '--dry-run', '--json',
    ], { env, encoding: 'utf8' }));
    assert.equal(dryOut.ok, true);
    assert.equal(dryOut.dry_run, true);
    assert.equal(fs.existsSync(notePath), true);

    if (fs.existsSync(CLI_BIN)) {
      execFileSync(process.execPath, [CLI_BIN, 'init', '--dir', palaceDir, '--assets-root', assetsDir, '--json'], { encoding: 'utf8' });
      const liveOut = JSON.parse(execFileSync(py, [
        '-m', 'cataloging_workbench.cli', 'catalog', bomPath,
        '--assets', assetsDir, '--palace', palaceDir, '--draft-out', draftOut, '--auto', '--json',
      ], { env, encoding: 'utf8' }));
      assert.equal(liveOut.ok, true);
      assert.equal(liveOut.outcomes[0].asset.zone, '30-Hardware-CAD');
      assert.equal(liveOut.outcomes[0].ingest.status, 'applied');
      const { frontmatter } = splitFrontmatter(fs.readFileSync(draftOut, 'utf8'));
      const valid = validateCoreFrontmatter(frontmatter);
      assert.equal(valid.ok, true, `CoreFrontmatter invalid: ${JSON.stringify(valid.issues)}`);
    } else {
      const pyInline = [
        'import json, pathlib, sys',
        'from cataloging_workbench.extractors import extract_document',
        'from cataloging_workbench.vault_locker import lock_asset',
        'from cataloging_workbench.card_builder import build_draft_card',
        'src, assets, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2]), pathlib.Path(sys.argv[3])',
        'ext = extract_document(src)',
        'rec = lock_asset(src, assets, zone=ext.suggested_zone)',
        'card = build_draft_card(ext, rec)',
        'out.write_text(card.markdown, encoding="utf-8")',
      ].join('\n');
      execFileSync(py, ['-c', pyInline, bomPath, assetsDir, draftOut], { env, encoding: 'utf8' });
      const { frontmatter } = splitFrontmatter(fs.readFileSync(draftOut, 'utf8'));
      assert.equal(validateCoreFrontmatter(frontmatter).ok, true);
    }

    const verified = await verifyAssetsVault(assetsDir);
    assert.equal(verified.ok, true, `verifyAssetsVault failed: ${verified.errors.join('; ')}`);
  });
});
