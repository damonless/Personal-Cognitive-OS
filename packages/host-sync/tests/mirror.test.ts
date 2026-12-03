import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosError } from '@pcos/contracts';
import {
  AntigravityAdapter,
  MIRROR_MANIFEST_FILENAME,
  checkRing3Workspace,
  runMirrorFlags,
  syncRing3Workspace,
} from '@pcos/host-sync';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function createSampleKitDir(baseDir: string): string {
  const kitDir = path.join(baseDir, 'kit-ssot');
  fs.mkdirSync(path.join(kitDir, 'rules'), { recursive: true });
  fs.writeFileSync(path.join(kitDir, 'kit.yaml'), 'schema_version: 1\nid: sample-kit\n', 'utf8');
  fs.writeFileSync(path.join(kitDir, 'rules', 'AGENTS.md'), '# Sample Ring 3 Rules\n', 'utf8');
  return kitDir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('Ring 3 Physical Mirror & Zero-Symlink --check', () => {
  it('mirrors physical files with manifest and passes --sync --check with zero symlinks', async () => {
    const root = makeTempDir('pcos-mirror-ok-');
    const ssotDir = createSampleKitDir(root);
    const wsDir = path.join(root, 'workspace-a');
    fs.mkdirSync(wsDir, { recursive: true });

    const runRes = runMirrorFlags(['--sync', '--check'], {
      sourceDir: ssotDir,
      workspaceRoots: [wsDir],
      targetSubdir: 'plugins/sample-kit',
    });
    assert.equal(runRes.syncedCount, 1);
    assert.equal(runRes.clean, true);

    const destDir = path.join(wsDir, '.agents', 'plugins', 'sample-kit');
    assert.equal(fs.lstatSync(destDir).isSymbolicLink(), false);
    assert.equal(fs.lstatSync(path.join(destDir, 'rules', 'AGENTS.md')).isSymbolicLink(), false);
    assert.equal(fs.existsSync(path.join(destDir, MIRROR_MANIFEST_FILENAME)), true);

    const adapter = new AntigravityAdapter({ homeDir: root });
    const adapterDrift = await adapter.checkDrift([{ source_path: ssotDir, mirror_path: destDir }]);
    assert.equal(adapterDrift.clean, true);
  });

  it('detects SHA-256 tamper, missing files, extra dirs, and stale plugins.json', () => {
    const root = makeTempDir('pcos-mirror-drift-');
    const ssotDir = createSampleKitDir(root);
    const wsDir = path.join(root, 'workspace-b');
    fs.mkdirSync(wsDir, { recursive: true });

    syncRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' });
    const destDir = path.join(wsDir, '.agents', 'plugins', 'sample-kit');

    // Tamper file + add extra dir
    fs.writeFileSync(path.join(destDir, 'rules', 'AGENTS.md'), '# Tampered\n', 'utf8');
    fs.mkdirSync(path.join(destDir, 'stale-empty-dir'), { recursive: true });
    const drift1 = checkRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' });
    assert.equal(drift1.clean, false);
    assert.ok(drift1.issues.some((m) => m.includes('SHA-256 drift')));
    assert.ok(drift1.extra_paths.some((p) => p.endsWith('stale-empty-dir')));

    // Heal, then delete a file and inject stale out-of-workspace plugins.json
    syncRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' });
    fs.unlinkSync(path.join(destDir, 'kit.yaml'));
    fs.writeFileSync(
      path.join(wsDir, '.agents', 'plugins.json'),
      JSON.stringify({ entries: [{ path: '../.shared-agents/plugins' }] }),
      'utf8'
    );
    const drift2 = checkRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' });
    assert.equal(drift2.clean, false);
    assert.ok(drift2.missing_paths.some((p) => p.endsWith('kit.yaml')));
    assert.ok(drift2.drifted_paths.some((p) => p.endsWith('plugins.json')));

    // Sync cleans stale plugins.json
    const healed = syncRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' });
    assert.equal(healed.removedStalePluginsJson, true);
    assert.equal(
      checkRing3Workspace({ sourceDir: ssotDir, workspaceRoot: wsDir, targetSubdir: 'plugins/sample-kit' }).clean,
      true
    );
  });

  it('detects active & dangling Windows junctions/symlinks and heals them on --sync (AC-22)', () => {
    const root = makeTempDir('pcos-mirror-junc-');
    const ssotDir = createSampleKitDir(root);
    const wsDir = path.join(root, 'workspace-c');
    const destDir = path.join(wsDir, '.agents', 'plugins', 'sample-kit');
    fs.mkdirSync(path.dirname(destDir), { recursive: true });

    const goneTarget = path.join(root, 'gone-target');
    fs.mkdirSync(goneTarget, { recursive: true });
    fs.symlinkSync(goneTarget, destDir, process.platform === 'win32' ? 'junction' : 'dir');
    fs.rmSync(goneTarget, { recursive: true, force: true });

    const checkRes = runMirrorFlags(['--check'], {
      sourceDir: ssotDir,
      workspaceRoots: [wsDir],
      targetSubdir: 'plugins/sample-kit',
    });
    assert.equal(checkRes.clean, false);
    const report = checkRes.reports.get(wsDir);
    assert.ok(report && report.symlink_paths.length > 0);

    const healRes = runMirrorFlags(['--sync', '--check'], {
      sourceDir: ssotDir,
      workspaceRoots: [wsDir],
      targetSubdir: 'plugins/sample-kit',
    });
    assert.equal(healRes.clean, true);
    assert.equal(fs.lstatSync(destDir).isSymbolicLink(), false);
  });

  it('refuses empty SSOT directory and unknown CLI flags', () => {
    const root = makeTempDir('pcos-mirror-guard-');
    const emptyDir = path.join(root, 'empty-kit');
    fs.mkdirSync(emptyDir, { recursive: true });
    const wsDir = path.join(root, 'ws');
    fs.mkdirSync(wsDir, { recursive: true });

    assert.throws(
      () => syncRing3Workspace({ sourceDir: emptyDir, workspaceRoot: wsDir }),
      (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID'
    );
    assert.throws(
      () => runMirrorFlags(['--unknown'], { sourceDir: emptyDir, workspaceRoots: [wsDir] }),
      (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID'
    );
  });
});
