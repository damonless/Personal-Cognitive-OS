import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { validateLocalBinding } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { loadPalaceConfig, stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeBasicPalace(palaceRoot: string, localYaml: Record<string, unknown>): void {
  for (const dir of ['00-Atlas', '05-Inbox', '70-Projects/demo/memories', '80-Domains', '95-Templates', '.pcos']) {
    fs.mkdirSync(path.join(palaceRoot, dir), { recursive: true });
  }
  fs.writeFileSync(
    path.join(palaceRoot, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: r2-test-palace',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '    - feishu',
      '  personal_allowed_schemes:',
      '    - local',
      '    - feishu',
      '    - gdrive',
      '  max_git_file_bytes: 2097152',
      'mounts: []',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '',
    ].join('\n'),
    'utf8'
  );
  fs.writeFileSync(path.join(palaceRoot, '.pcos', 'local.yaml'), stringifyPcosYaml(localYaml), 'utf8');
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('R2: repo_roots injection, skeleton README noise reduction, and 95-Templates exclusion (D-05, D-06, D-08a)', () => {
  it('validates and merges localBinding.repo_roots across disk local.yaml and env override', () => {
    const valid = validateLocalBinding({
      schema_version: 1,
      machine_id: 'dev-host',
      bindings: { ASSETS_ROOT: '/tmp/assets' },
      repo_roots: { 'demo-repo': '/tmp/repo-a', 'alpha.core_1': '/tmp/repo-b' },
    });
    assert.equal(valid.ok, true);

    const badKey = validateLocalBinding({
      schema_version: 1,
      machine_id: 'dev-host',
      bindings: {},
      repo_roots: { 'Invalid Repo': '/tmp/repo' },
    });
    assert.equal(badKey.ok, false);

    const tmp = mkTmp('pcos-r2-merge-');
    const palaceDir = path.join(tmp, 'palace');
    writeBasicPalace(palaceDir, {
      schema_version: 1,
      machine_id: 'dev-host',
      bindings: { ASSETS_ROOT: tmp },
      repo_roots: { 'repo-a': path.join(tmp, 'a') },
    });
    const override = JSON.stringify({
      schema_version: 1,
      machine_id: 'dev-host',
      bindings: { ASSETS_ROOT: tmp },
      repo_roots: { 'repo-b': path.join(tmp, 'b') },
    });
    const cfg = loadPalaceConfig(palaceDir, { localOverrideJson: override });
    assert.equal(cfg.localBinding?.repo_roots?.['repo-a'], path.join(tmp, 'a'));
    assert.equal(cfg.localBinding?.repo_roots?.['repo-b'], path.join(tmp, 'b'));
  });

  it('auto-injects local.yaml repo_roots into CuratorEngine for cross-repo AST freshness, filters README from L0, narrows inbox_backlog, and excludes 95-Templates', async () => {
    const tmp = mkTmp('pcos-r2-runtime-');
    const palaceDir = path.join(tmp, 'palace');
    const repoDir = path.join(tmp, 'external-repo');
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'math.ts'),
      'export function computeGain(x: number): number {\n  return x * 2;\n}\n',
      'utf8'
    );
    writeBasicPalace(palaceDir, {
      schema_version: 1,
      machine_id: 'dev-host',
      bindings: { ASSETS_ROOT: tmp },
      repo_roots: { 'external-repo': repoDir },
    });

    // Active skeleton READMEs in root and 05-Inbox should NOT inflate inbox_backlog or occupy L0 slots
    fs.writeFileSync(
      path.join(palaceDir, 'README.md'),
      '---\nid: readme-root\ntype: atlas\ntitle: Root Readme\nstatus: active\nupdated: 2026-12-07\nsummary: Palace overview.\n---\n# Root\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '05-Inbox', 'README.md'),
      '---\nid: readme-inbox\ntype: moc\ntitle: Inbox Readme\nstatus: active\nupdated: 2026-12-07\nsummary: Inbox zone guide.\n---\n# Inbox\n',
      'utf8'
    );
    // Templater file under 95-Templates must be completely excluded from palace.db
    fs.writeFileSync(
      path.join(palaceDir, '95-Templates', 'note-tpl.md'),
      '---\nid: <% tp.file.title %>\ntitle: {{title}}\n---\n# {{title}}\n',
      'utf8'
    );
    // Real card with cross-repo code anchor (no explicit options.repoRoots passed)
    fs.writeFileSync(
      path.join(palaceDir, '70-Projects', 'demo', 'memories', 'gain-check.md'),
      [
        '---',
        'id: gain-check',
        'type: memory',
        'title: Compute Gain Contract',
        'status: active',
        'updated: 2026-12-07',
        'summary: Verified computeGain doubles input in external-repo.',
        'code_anchors:',
        '  - repo_id: external-repo',
        '    file: src/math.ts',
        '    symbol: computeGain',
        '    line_start: 1',
        '---',
        '',
        'Before: computeGain returned x. After: computeGain returns x * 2 in src/math.ts.',
        '',
      ].join('\n'),
      'utf8'
    );

    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
    try {
      const syncRes = await curator.context.index.sync({ fullScan: true });
      assert.equal(syncRes.skipped_errors.length, 0);
      assert.equal(curator.context.index.getDocument('ring0:note-tpl'), null);

      const health = await curator.runHealthScore();
      assert.equal(health.stale_anchors, 0);
      assert.equal(health.inbox_backlog, 0);
      assert.equal(health.score, 100);

      const l0 = await curator.context.index.search({ level: 'L0', limit: 20 });
      assert.equal(
        l0.results.some((r) => String(r['doc_key']).includes('readme')),
        false,
        `L0 should exclude README.md files, got: ${JSON.stringify(l0.results)}`
      );
      assert.equal(
        l0.results.some((r) => r['doc_key'] === 'ring0:gain-check'),
        true
      );
    } finally {
      curator.close();
    }
  });
});
