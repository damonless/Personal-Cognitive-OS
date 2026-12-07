import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosMcpServer } from '@pcos/mcp-server';
import { stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('MCP pcos_inspect cross-repo AST verification via local.yaml repo_roots (D-05)', () => {
  it('verifies anchored symbols as fresh using .pcos/local.yaml repo_roots without explicit options', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-reporoot-'));
    tempDirs.push(tmp);
    const palaceDir = path.join(tmp, 'palace');
    const repoDir = path.join(tmp, 'sample-repo');
    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'crc.ts'),
      'export function calcCrc(data: Uint8Array): number {\n  return data.length;\n}\n',
      'utf8'
    );
    fs.mkdirSync(path.join(palaceDir, '70-Projects', 'sample', 'memories'), { recursive: true });
    fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
    fs.writeFileSync(
      path.join(palaceDir, 'palace.yaml'),
      [
        'schema_version: 1',
        'palace_id: mcp-reporoot-test',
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
      stringifyPcosYaml({
        schema_version: 1,
        machine_id: 'test-host',
        bindings: { ASSETS_ROOT: tmp },
        repo_roots: { 'sample-repo': repoDir },
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(palaceDir, '70-Projects', 'sample', 'memories', 'crc-anchor.md'),
      [
        '---',
        'id: crc-anchor',
        'type: memory',
        'title: CRC Anchor',
        'status: active',
        'updated: 2026-12-07',
        'summary: calcCrc verified in sample-repo.',
        'code_anchors:',
        '  - repo_id: sample-repo',
        '    file: src/crc.ts',
        '    symbol: calcCrc',
        '    line_start: 1',
        '---',
        '',
        'Before: missing check. After: calcCrc handles input in src/crc.ts.',
        '',
      ].join('\n'),
      'utf8'
    );

    const server = PcosMcpServer.open({ palaceRoot: palaceDir, curatorOptions: { enableWatcher: false } });
    try {
      const inspected = await server.callTool('pcos_inspect', { id: 'ring0:crc-anchor', verify_anchors: true });
      assert.equal(inspected.error, undefined);
      assert.equal(inspected.anchor_freshness?.length, 1);
      assert.equal(inspected.anchor_freshness?.[0]?.status, 'fresh');
    } finally {
      server.close();
    }
  });
});
