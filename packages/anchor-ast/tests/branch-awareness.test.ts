import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import test from 'node:test';
import {
  FreshnessCache,
  extractSymbolFingerprint,
  formatFreshnessWarningBanner,
  toAnchorFreshness,
  toCodeAnchor,
  verifyCodeAnchors,
  verifyCodeAnchorsAsync,
} from '@pcos/anchor-ast';

const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();

function withTempGitRepo(fn: (dir: string) => void | Promise<void>): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-branch-test-'));
  git(dir, 'init', '-b', 'main');
  git(dir, 'config', 'user.email', 'dev@example.com');
  git(dir, 'config', 'user.name', 'Dev User');
  return Promise.resolve(fn(dir)).finally(() => fs.rmSync(dir, { recursive: true, force: true }));
}

test('toCodeAnchor includes branch only when non-empty and unbranched anchors stay backward compatible', () => {
  const plainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-nobranches-'));
  try {
    fs.writeFileSync(path.join(plainDir, 'Codec.cs'), 'public class PacketCodec {\n  public int Decode() => 1;\n}\n', 'utf8');
    const fp = extractSymbolFingerprint(plainDir, 'Codec.cs#PacketCodec.Decode');
    assert.ok(fp);
    assert.equal('branch' in toCodeAnchor('demo-repo', fp), false);
    assert.equal(toCodeAnchor('demo-repo', fp, '  feature/v2  ').branch, 'feature/v2');

    const report = verifyCodeAnchors([toCodeAnchor('demo-repo', fp)], { defaultRepoRoot: plainDir }, new FreshnessCache());
    assert.equal(report.overall_status, 'fresh');
    assert.equal(report.has_drift, false);
    assert.deepEqual(report.branch_warnings, []);
    assert.equal(report.checks[0]?.branch_mismatch, undefined);
  } finally {
    fs.rmSync(plainDir, { recursive: true, force: true });
  }
});

test('branch-aware verification distinguishes verified, ref_not_found, drifted, not_checked, and matching branch', async () => {
  await withTempGitRepo(async (dir) => {
    fs.writeFileSync(path.join(dir, 'Base.cs'), 'public class BaseSvc {\n  public int Ping() => 1;\n}\n', 'utf8');
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'init main');
    git(dir, 'checkout', '-b', 'feature/v2');
    fs.writeFileSync(path.join(dir, 'Worker.cs'), 'public class WorkerService {\n  public int Run() => 42;\n}\n', 'utf8');
    git(dir, 'add', '.');
    git(dir, 'commit', '-m', 'add worker on feature/v2');

    const featFp = extractSymbolFingerprint(dir, 'Worker.cs#WorkerService.Run');
    assert.ok(featFp);
    const featAnchor = toCodeAnchor('demo-repo', featFp, 'feature/v2');

    git(dir, 'checkout', 'main');
    const mainFp = extractSymbolFingerprint(dir, 'Base.cs#BaseSvc.Ping');
    assert.ok(mainFp);

    const sameRes = verifyCodeAnchors([toCodeAnchor('demo-repo', mainFp, 'refs/heads/main')], { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(sameRes.branch_warnings.length, 0);
    assert.equal(sameRes.checks[0]?.branch_mismatch, undefined);

    for (const rep of [
      verifyCodeAnchors([featAnchor], { defaultRepoRoot: dir }, new FreshnessCache()),
      await verifyCodeAnchorsAsync([featAnchor], { defaultRepoRoot: dir }, new FreshnessCache()),
    ]) {
      assert.equal(rep.has_drift, false);
      assert.equal(rep.stale_warnings.length, 0);
      assert.equal(rep.branch_warnings.length, 1);
      assert.equal(rep.checks[0]?.drift_kind, 'branch_mismatch');
      assert.equal(rep.checks[0]?.branch_mismatch?.expected_branch_status, 'verified');
      assert.ok(rep.checks[0]?.branch_mismatch?.verified_commit);
      assert.equal(rep.checks[0]?.git_provenance?.verified_on_branch, 'feature/v2');
      assert.equal(toAnchorFreshness(rep.checks[0]!).status, 'missing_file');
      assert.equal('branch' in toAnchorFreshness(rep.checks[0]!), false);
      assert.ok(formatFreshnessWarningBanner(rep)?.startsWith('[AST Branch Mismatch]'));
    }

    const refMissing = verifyCodeAnchors([toCodeAnchor('demo-repo', featFp, 'feature/missing')], { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(refMissing.has_drift, false);
    assert.equal(refMissing.checks[0]?.drift_kind, 'branch_mismatch');
    assert.equal(refMissing.checks[0]?.branch_mismatch?.expected_branch_status, 'ref_not_found');

    const healthyMismatch = verifyCodeAnchors([toCodeAnchor('demo-repo', mainFp, 'feature/v2')], { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(healthyMismatch.has_drift, false);
    assert.equal(healthyMismatch.checks[0]?.branch_mismatch?.expected_branch_status, 'not_checked');
    assert.equal(healthyMismatch.branch_warnings.length, 1);

    const bothDrifted = verifyCodeAnchors([{ ...featAnchor, signature_hash: 'deadbeef0000' }], { defaultRepoRoot: dir }, new FreshnessCache());
    assert.equal(bothDrifted.has_drift, true);
    assert.equal(bothDrifted.stale_warnings.length, 1);
    assert.equal(bothDrifted.branch_warnings.length, 1);
    assert.equal(bothDrifted.checks[0]?.branch_mismatch?.expected_branch_status, 'drifted');
    assert.ok(formatFreshnessWarningBanner(bothDrifted)?.startsWith('[AST Freshness Warning]'));
  });
});
