import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CuratorEngine } from '@pcos/curator';
import { stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('R3: Obsidian short-name links, ASSETS_ROOT fallback, ro mount isolation, and template-sibling dedup (D-03, D-04)', () => {
  it('resolves short-name Wikilinks, numeric-prefix-stripped stems, titles, and ASSETS_ROOT attachments while isolating ro mounts', async () => {
    const tmp = mkTmp('pcos-r3-links-');
    const palaceDir = path.join(tmp, 'palace');
    const roDir = path.join(tmp, 'ro-pack');
    const assetsDir = path.join(tmp, 'assets');
    fs.mkdirSync(path.join(palaceDir, '80-Domains'), { recursive: true });
    fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
    fs.mkdirSync(path.join(roDir, 'notes'), { recursive: true });
    fs.mkdirSync(path.join(assetsDir, 'manuals'), { recursive: true });

    fs.writeFileSync(path.join(assetsDir, 'manuals', 'DeviceSpec_V2.pdf'), '%PDF-1.4', 'utf8');
    fs.writeFileSync(
      path.join(palaceDir, 'palace.yaml'),
      [
        'schema_version: 1',
        'palace_id: r3-link-palace',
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
        'mounts:',
        '  - id: refpack',
        '    ring: ring-2',
        '    mode: ro',
        '    enabled: true',
        '    local_binding_key: ref_path',
        '    visibility: personal',
        'indexing:',
        '  auto_hydrate_human_notes: true',
        '  strict_validate_agent_writes: true',
        '  trash_retention_days: 30',
        '',
      ].join('\n'),
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '.pcos', 'local.yaml'),
      stringifyPcosYaml({
        schema_version: 1,
        machine_id: 'r3-host',
        bindings: { ASSETS_ROOT: assetsDir, ref_path: roDir },
      }),
      'utf8'
    );

    // Target doc with numeric filename prefix and distinct title
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', '01-Power-Control-Overview.md'),
      '---\nid: doc-power-overview\ntype: domain\ntitle: System Power Control Guide\nstatus: active\nupdated: 2026-12-07\nsummary: Main overview of power control.\n---\n# System Power Control Guide\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'Only By Path.md'),
      '---\nid: doc-only-path\ntype: domain\ntitle: Unrelated Title\nstatus: active\nupdated: 2026-12-07\nsummary: Path-only link target.\n---\n# Unrelated Title\n',
      'utf8'
    );
    fs.writeFileSync(path.join(palaceDir, '80-Domains', 'My Diagram.pdf'), '%PDF-1.4', 'utf8');
    fs.mkdirSync(path.join(palaceDir, '70-Projects'), { recursive: true });
    // Source doc using short-name wikilinks (stem, prefix-stripped stem, title) + backslash/URL-encoded relative paths + ASSETS_ROOT PDF + 1 truly missing link
    fs.writeFileSync(
      path.join(palaceDir, '70-Projects', 'hub.md'),
      [
        '---',
        'id: doc-hub',
        'type: moc',
        'title: Hub',
        'status: active',
        'updated: 2026-12-07',
        'summary: Links hub.',
        '---',
        'See [[01-Power-Control-Overview#Section (A/B) & C]], [[Power-Control-Overview]], [[System Power Control Guide]], [[DeviceSpec_V2.pdf]], [[..\\80-Domains\\Only By Path]], [[../80-Domains/Only%20By%20Path.md]], [[../80-Domains/My%20Diagram.pdf]], and [[NonExistentTarget]].',
        '',
      ].join('\n'),
      'utf8'
    );
    // Read-only mount doc with a broken link — must NOT penalize main score
    fs.writeFileSync(
      path.join(roDir, 'notes', 'ro-broken.md'),
      '---\nid: ro-card\ntype: domain\ntitle: RO Card\nstatus: active\nupdated: 2026-12-07\nsummary: Read-only card.\n---\nBroken [[MissingRoTarget]].\n',
      'utf8'
    );

    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
    try {
      const health = await curator.runHealthScore();
      assert.equal(health.broken_links, 1, `Expected only NonExistentTarget broken, got: ${JSON.stringify(health.broken_link_details)}`);
      assert.equal(health.broken_link_details[0]?.target_ref, 'NonExistentTarget');
      assert.equal(health.readonly_mount_stats?.['refpack']?.total_docs, 1);
      assert.equal(health.readonly_mount_stats?.['refpack']?.broken_links, 1);
      assert.equal(health.score, 95);
    } finally {
      curator.close();
    }
  });

  it('suppresses false semantic_overlap on template-sharing siblings while still catching genuine semantic duplicates', async () => {
    const tmp = mkTmp('pcos-r3-dedup-');
    const palaceDir = path.join(tmp, 'palace');
    fs.mkdirSync(path.join(palaceDir, '80-Domains'), { recursive: true });
    fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
    fs.writeFileSync(
      path.join(palaceDir, 'palace.yaml'),
      [
        'schema_version: 1',
        'palace_id: r3-dedup-palace',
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
    fs.writeFileSync(
      path.join(palaceDir, '.pcos', 'local.yaml'),
      stringifyPcosYaml({ schema_version: 1, machine_id: 'r3-host', bindings: { ASSETS_ROOT: tmp } }),
      'utf8'
    );

    // Template-sharing siblings with identical HTML/table summary boilerplate but different customer/version qualifiers & distinct bodies
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'chg-alpha.md'),
      '---\nid: chg-alpha\ntype: domain\ntitle: "Release Changelog_Alpha"\nstatus: active\nupdated: 2026-12-07\nsummary: "<table><tbody><tr><td>Revision History</td><td>V1.0</td><td>Change Summary</td></tr></tbody></table>"\n---\n# Release Changelog_Alpha\nUpdated fan speed curve for Alpha deployment.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'chg-beta.md'),
      '---\nid: chg-beta\ntype: domain\ntitle: "Release Changelog_Beta"\nstatus: active\nupdated: 2026-12-07\nsummary: "<table><tbody><tr><td>Revision History</td><td>V1.0</td><td>Change Summary</td></tr></tbody></table>"\n---\n# Release Changelog_Beta\nAdjusted Modbus register address mapping for Beta gateway.\n',
      'utf8'
    );
    // Versioned sibling specs sharing most body registers (should NOT flag as semantic_overlap)
    const sharedTableBody = Array.from({ length: 15 }, (_, idx) => `| 0x10${idx} | Register_${idx} | Voltage/Current telemetry |`).join('\n');
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'spec-v123.md'),
      `---\nid: spec-v123\ntype: domain\ntitle: "Protocol Address Table (External) V1.23"\nstatus: active\nupdated: 2026-12-07\nsummary: "| Register | Description | Scale | Unit | Notes |"\n---\n${sharedTableBody}\n| 0x2001 | Legacy_Flag | V1.23 |\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'spec-v132.md'),
      `---\nid: spec-v132\ntype: domain\ntitle: "Protocol Address Table (External) V1.32"\nstatus: active\nupdated: 2026-12-07\nsummary: "| Register | Description | Scale | Unit | Notes |"\n---\n${sharedTableBody}\n| 0x41A1 | Rated_Power | V1.32 |\n`,
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'spec-m3.md'),
      `---\nid: spec-m3\ntype: domain\ntitle: "Protocol Address Table-3XA (External)"\nstatus: active\nupdated: 2026-12-07\nsummary: "| Register | Description | Scale | Unit | Notes |"\n---\n${sharedTableBody}\n| 0x3001 | Model_Spec | 3XA |\n`,
      'utf8'
    );
    // Genuine semantic duplicate (reworded title + nearly identical summary and body)
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'retry-a.md'),
      '---\nid: retry-a\ntype: domain\ntitle: "Exponential Retry Backoff Standard"\nstatus: active\nupdated: 2026-12-07\nsummary: "Exponential retry backoff standard caps retries at three attempts with random jitter."\n---\nAlways cap transient network retries at three attempts using exponential backoff and random jitter between fifty and two hundred milliseconds.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'retry-b.md'),
      '---\nid: retry-b\ntype: domain\ntitle: "Exponential Retry Backoff Standard Guide"\nstatus: active\nupdated: 2026-12-07\nsummary: "Exponential retry backoff standard caps retries at three attempts with random jitter."\n---\nAlways cap transient network retries at three attempts using exponential backoff and random jitter between fifty and two hundred milliseconds for stability.\n',
      'utf8'
    );
    // Numbered duplicate notes ("01" vs "02") with near-identical body must still be caught as duplicates
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'note-01.md'),
      '---\nid: note-01\ntype: domain\ntitle: "Note 01 - Cache Invalidation Checklist"\nstatus: active\nupdated: 2026-12-07\nsummary: "Cache invalidation checklist for deterministic directory timestamp checks."\n---\nInvalidate cached directory listings immediately whenever mtime or file size diverges across mounts.\n',
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '80-Domains', 'note-02.md'),
      '---\nid: note-02\ntype: domain\ntitle: "Note 02 - Cache Invalidation Checklist"\nstatus: active\nupdated: 2026-12-07\nsummary: "Cache invalidation checklist for deterministic directory timestamp checks."\n---\nInvalidate cached directory listings immediately whenever mtime or file size diverges across mounts safely.\n',
      'utf8'
    );

    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
    try {
      const dupes = await curator.runDedupScan();
      assert.equal(dupes.length, 2, `Expected retry-a/retry-b and note-01/note-02 duplicates, got: ${JSON.stringify(dupes)}`);
      const pairKeys = dupes.map((d) => [d.primary_key, d.duplicate_key].sort().join(',')).sort();
      assert.deepEqual(pairKeys, ['ring0:note-01,ring0:note-02', 'ring0:retry-a,ring0:retry-b']);
      assert.equal(dupes.every((d) => d.match_kind === 'semantic_overlap'), true);
    } finally {
      curator.close();
    }
  });
});
