import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
  FreshnessCache,
  buildSymbolCacheKey,
  extractChangedAnchorsFromGitDiff,
  extractSymbolFingerprint,
  extractSymbolFingerprintAtCommit,
  extractSymbolFingerprintAtCommitAsync,
  extractSymbolsFromGitCommit,
  readGitHeadSnapshot,
  readGitHeadSnapshotAsync,
  toCodeAnchor,
  verifyCodeAnchors,
} from '@pcos/anchor-ast';

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8', windowsHide: true }).trim();
}

function initTempGitRepo(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-git-ast-test-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'test@pcos.local']);
  git(dir, ['config', 'user.name', 'PCOS Test']);
  return dir;
}

test('FreshnessCache 5-tuple key, LRU eviction, and same-ms same-size write invalidation', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-cache-test-'));
  try {
    const key = buildSymbolCacheKey({
      repoRoot: dir,
      file: '.\\src\\a.ts',
      mtimeMs: 1234.9,
      sizeBytes: 50,
      symbol: 'fnA',
    });
    assert.ok(key.endsWith('|src/a.ts|1234|50|fnA'));

    const f1 = path.join(dir, 'src', 'a.ts');
    const f2 = path.join(dir, 'src', 'b.ts');
    fs.mkdirSync(path.dirname(f1), { recursive: true });
    fs.writeFileSync(f1, 'export function fnA(): number {\n  return 1;\n}\n', 'utf8');
    fs.writeFileSync(f2, 'export function fnB(): number {\n  return 2;\n}\n', 'utf8');

    const fpA = extractSymbolFingerprint(dir, 'src/a.ts#fnA');
    assert.ok(fpA);
    const anchorA = toCodeAnchor('repo', fpA);

    const cache = new FreshnessCache({ maxSymbolEntries: 1, maxFileEntries: 2 });
    const r1 = verifyCodeAnchors([anchorA], { defaultRepoRoot: dir }, cache);
    assert.equal(r1.overall_status, 'fresh');
    const r2 = verifyCodeAnchors([anchorA], { defaultRepoRoot: dir }, cache);
    assert.equal(r2.overall_status, 'fresh');
    assert.equal(cache.stats().symbolHits, 1);

    // Same byte length overwrite within the same millisecond must invalidate cache
    fs.writeFileSync(f1, 'export function fnA(): number {\n  return 9;\n}\n', 'utf8');
    const r3 = verifyCodeAnchors([anchorA], { defaultRepoRoot: dir }, cache);
    assert.equal(r3.overall_status, 'stale');

    // LRU cap of 1 symbol entry evicts fnA when fnB is queried
    const fpB = extractSymbolFingerprint(dir, 'src/b.ts#fnB');
    assert.ok(fpB);
    verifyCodeAnchors([toCodeAnchor('repo', fpB)], { defaultRepoRoot: dir }, cache);
    assert.equal(cache.stats().symbolEntries, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('Git head snapshot, diff anchor provenance, skeleton equivalence, and branch divergence', async () => {
  const dir = initTempGitRepo();
  try {
    const srcFile = path.join(dir, 'src', 'service.ts');
    fs.mkdirSync(path.dirname(srcFile), { recursive: true });
    fs.writeFileSync(
      srcFile,
      [
        'export function processOrder(qty: number): number {',
        '  if (qty <= 0) {',
        '    return 0;',
        '  }',
        '  return qty * 10;',
        '}',
        '',
        'export function untouched(): number {',
        '  return 1;',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'init service']);
    const baseCommit = git(dir, ['rev-parse', 'HEAD']);

    const snapSync = readGitHeadSnapshot(dir);
    const snapAsync = await readGitHeadSnapshotAsync(dir);
    assert.equal(snapSync.fullCommit, baseCommit);
    assert.equal(snapAsync.fullCommit, baseCommit);
    assert.equal(snapSync.branch, 'main');

    const fpBase = extractSymbolFingerprint(dir, 'src/service.ts#processOrder');
    assert.ok(fpBase);
    const baseAnchor = toCodeAnchor('svc', fpBase);

    // Create a feature branch keeping the baseline symbol intact while main mutates it
    git(dir, ['checkout', '-b', 'feature/legacy']);
    git(dir, ['checkout', 'main']);

    // Add diagnostic log only: ast_hash changes, control-flow skeleton stays identical
    fs.writeFileSync(
      srcFile,
      [
        'export function processOrder(qty: number): number {',
        '  console.log("debug", qty);',
        '  if (qty <= 0) {',
        '    return 0;',
        '  }',
        '  return qty * 10;',
        '}',
        '',
        'export function untouched(): number {',
        '  return 1;',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );
    git(dir, ['add', '.']);
    git(dir, ['commit', '-m', 'add debug log']);
    const logCommit = git(dir, ['rev-parse', 'HEAD']);

    const changedAnchors = extractChangedAnchorsFromGitDiff(dir, { commitSha: logCommit, repoId: 'svc' });
    assert.ok(changedAnchors.some((a) => a.symbol === 'processOrder'));
    assert.ok(!changedAnchors.some((a) => a.symbol === 'untouched'));
    assert.ok(extractSymbolsFromGitCommit(dir, logCommit).includes('src/service.ts#processOrder'));

    const histSync = extractSymbolFingerprintAtCommit(dir, baseCommit, 'src/service.ts#processOrder');
    const histAsync = await extractSymbolFingerprintAtCommitAsync(dir, baseCommit, 'src/service.ts#processOrder');
    assert.equal(histSync?.ast_hash, fpBase.ast_hash);
    assert.equal(histAsync?.ast_hash, fpBase.ast_hash);

    const skelReport = verifyCodeAnchors(
      [baseAnchor],
      { defaultRepoRoot: dir, baselineCommit: baseCommit, allowSkeletonEquivalence: true },
      new FreshnessCache()
    );
    assert.equal(skelReport.overall_status, 'moved');
    assert.equal(skelReport.checks[0]?.skeleton_matched, true);

    // Now break control flow on main -> stale on main, but git_provenance finds original on feature/legacy
    fs.writeFileSync(
      srcFile,
      [
        'export function processOrder(qty: number, tax: number): number {',
        '  return qty * 10 + tax;',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );
    const branchReport = verifyCodeAnchors(
      [baseAnchor],
      {
        defaultRepoRoot: dir,
        recordedBranch: 'feature/legacy',
        checkGitProvenance: true,
      },
      new FreshnessCache()
    );
    assert.equal(branchReport.overall_status, 'stale');
    assert.equal(branchReport.checks[0]?.git_provenance?.verified_on_branch, 'feature/legacy');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
