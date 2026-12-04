import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosError } from '@pcos/contracts';
import {
  GdriveFederatedProvider,
  IndexEngine,
  assertFederatedSearchAllowed,
  buildDriveFullTextQuery,
  estimateTokens,
  parseGdriveFullTextOutput,
  type FederatedSearchProvider,
} from '@pcos/index-engine';
import { stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

function createFederatedPalace(options?: {
  readonly enableFederatedBackend?: boolean;
  readonly allowPersonalGdrive?: boolean;
  readonly withEmployerMount?: boolean;
}): { palaceDir: string; gdriveRoot: string } {
  const base = makeTempDir('pcos-fed-idx-');
  const palaceDir = path.join(base, 'palace');
  const empDir = path.join(base, 'employer-kb');
  const gdriveRoot = path.join(base, 'gdrive-desktop');
  fs.mkdirSync(path.join(palaceDir, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(palaceDir, '50-Research'), { recursive: true });
  fs.mkdirSync(empDir, { recursive: true });
  fs.mkdirSync(gdriveRoot, { recursive: true });

  fs.writeFileSync(
    path.join(palaceDir, '50-Research', 'local-note.md'),
    [
      '---',
      'id: local-note',
      'type: research',
      'title: Local Solar MPPT Note',
      'status: active',
      'updated: 2026-12-04',
      'summary: Local palace note about solar MPPT tracking efficiency.',
      'tags: [solar, mppt]',
      '---',
      '',
      '# Overview',
      '',
      'MPPT perturbation step size study.',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(empDir, 'emp-note.md'),
    [
      '---',
      'id: emp-note',
      'type: domain',
      'title: Employer Firmware Spec',
      'status: active',
      'updated: 2026-12-04',
      'summary: Employer confidential specification.',
      '---',
      '',
      'Confidential employer content.',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(palaceDir, 'palace.yaml'),
    stringifyPcosYaml({
      schema_version: 1,
      palace_id: 'fed-test-palace',
      owner_ring: 'ring-0',
      asset_policy: {
        employer_allowed_schemes: ['local', 'feishu'],
        personal_allowed_schemes: options?.allowPersonalGdrive === false ? ['local', 'feishu'] : ['local', 'feishu', 'gdrive'],
        public_allowed_schemes: ['local', 'feishu', 'gdrive'],
        max_git_file_bytes: 2097152,
        federated_search_backends: options?.enableFederatedBackend === false ? [] : ['gdrive-fulltext'],
      },
      mounts: options?.withEmployerMount
        ? [
            {
              id: 'emp-kb',
              ring: 'ring-2',
              mode: 'ro',
              enabled: true,
              local_binding_key: 'emp_kb_path',
              visibility: 'employer',
            },
          ]
        : [],
      indexing: {
        auto_hydrate_human_notes: true,
        strict_validate_agent_writes: true,
        trash_retention_days: 30,
        lazy_sync_budget_ms: 5,
      },
    }),
    'utf8'
  );

  fs.writeFileSync(
    path.join(palaceDir, '.pcos', 'local.yaml'),
    stringifyPcosYaml({
      schema_version: 1,
      machine_id: 'test-win',
      bindings: {
        GDRIVE_ROOT: gdriveRoot,
        ...(options?.withEmployerMount ? { emp_kb_path: empDir } : {}),
      },
    }),
    'utf8'
  );

  return { palaceDir, gdriveRoot };
}

describe('Personal gdrive:// Level-2 Federated Search (H3-A)', () => {
  it('enforces confidentiality blocks under employer visibility, employer mounts, or disallowed gdrive scheme', () => {
    const { palaceDir } = createFederatedPalace({ withEmployerMount: true });
    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      assert.equal(assertFederatedSearchAllowed(engine.palace, { rings: ['ring-0'] }), 'allowed');
      assert.throws(
        () => assertFederatedSearchAllowed(engine.palace, { visibility: 'employer' }),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
      );
      assert.throws(
        () => assertFederatedSearchAllowed(engine.palace, { mounts: ['emp-kb'] }),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
      );
      assert.throws(
        () => assertFederatedSearchAllowed(engine.palace, { rings: ['ring-2'] }),
        (err: unknown) => err instanceof PcosError && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
      );
    } finally {
      engine.close();
    }

    const disabled = createFederatedPalace({ enableFederatedBackend: false });
    const engDisabled = IndexEngine.open(disabled.palaceDir, { enableWatcher: false });
    try {
      assert.equal(assertFederatedSearchAllowed(engDisabled.palace, {}), 'disabled');
    } finally {
      engDisabled.close();
    }
  });

  it('escapes fullText queries and parses gwscli/drivemcp payloads without binary leakage or employer hits', () => {
    const q = buildDriveFullTextQuery("solar 'mppt' \\ test\nignore");
    assert.equal(q, "fullText contains 'solar \\'mppt\\' \\\\ test ignore' and trashed = false");

    const { palaceDir, gdriveRoot } = createFederatedPalace();
    fs.mkdirSync(path.join(gdriveRoot, 'notes'), { recursive: true });
    fs.writeFileSync(path.join(gdriveRoot, 'notes', 'solar-guide.pdf'), 'stub', 'utf8');

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    try {
      const gwsStdout = JSON.stringify({
        files: [
          {
            id: 'file-1',
            name: 'Solar MPPT Guide',
            path: 'notes/solar-guide.pdf',
            mimeType: 'application/pdf',
            modifiedTime: '2026-12-01T00:00:00Z',
            description: 'Personal research guide on solar MPPT.',
            bytes: 'SHOULD_NEVER_BE_RETURNED',
            base64: 'AAAA',
          },
          {
            id: 'file-emp',
            name: 'Leaked Employer Doc',
            visibility: 'employer',
            description: 'Must be filtered out.',
          },
          {
            id: 'file-trav',
            name: 'Traversal Attempt',
            path: '../../etc/passwd',
            description: 'Traversal segments stripped safely.',
          },
        ],
      });

      const parsed = parseGdriveFullTextOutput(gwsStdout, 'gwscli', engine.palace, 10);
      assert.ok(parsed);
      assert.equal(parsed.length, 2);
      assert.equal(parsed[0]?.doc_key, 'federated:gdrive:file-1');
      assert.equal(parsed[0]?.read_only, true);
      assert.equal(parsed[0]?.visibility, 'personal');
      assert.equal(parsed[0]?.status, 'resolved');
      assert.equal(parsed[0]?.resolved_path, path.join(gdriveRoot, 'notes', 'solar-guide.pdf'));
      assert.equal('bytes' in parsed[0]!, false);
      assert.equal('base64' in parsed[0]!, false);
      assert.equal(parsed.some((h) => h.doc_key.includes('file-emp')), false);
      assert.equal(parsed[1]?.asset_uri, 'gdrive://etc/passwd');

      const mcpStdout = JSON.stringify({
        content: [
          {
            type: 'text',
            text: JSON.stringify({
              results: [{ id: 'dm-1', title: 'DriveMCP Hit', snippet: 'Matched solar note' }],
            }),
          },
        ],
      });
      const parsedMcp = parseGdriveFullTextOutput(mcpStdout, 'drivemcp', engine.palace, 5);
      assert.ok(parsedMcp);
      assert.equal(parsedMcp[0]?.backend, 'drivemcp');
      assert.equal(parsedMcp[0]?.status, 'offline_uri');
    } finally {
      engine.close();
    }
  });

  it('falls back to drivemcp or offline_uri cleanly, never pollutes palace.db, and respects L1 2000-token cap', async () => {
    const { palaceDir } = createFederatedPalace();
    const calls: string[] = [];

    const engine = IndexEngine.open(palaceDir, { enableWatcher: false });
    const provider = new GdriveFederatedProvider({
      palace: engine.palace,
      executor: async (req) => {
        calls.push(req.cmd);
        if (req.cmd === 'gwscli') {
          return { exitCode: 1, stdout: '', stderr: 'gwscli not found', timedOut: false };
        }
        return {
          exitCode: 0,
          stdout: JSON.stringify({
            results: Array.from({ length: 15 }, (_, i) => ({
              id: `dm-${i + 1}`,
              title: `Personal Drive Note ${i + 1} about Solar MPPT`,
              snippet: 'Detailed personal research snippet '.repeat(8),
            })),
          }),
          stderr: '',
          timedOut: false,
        };
      },
    });

    try {
      await engine.sync();
      const beforeCount = (engine.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;

      const out = await engine.search({
        level: 'L1',
        query: 'solar',
        include_federated: true,
        federatedProvider: provider,
        limit: 15,
      });

      assert.deepEqual(calls, ['gwscli', 'drivemcp']);
      assert.ok(out.results.length >= 1);
      assert.ok(out.federated_results && out.federated_results.length >= 1);
      assert.ok(out.token_estimate <= 2000);
      assert.ok(estimateTokens(JSON.stringify(out)) <= 2000);

      const afterCount = (engine.db.sqlite.prepare('SELECT COUNT(*) AS c FROM documents').get() as { c: number }).c;
      assert.equal(afterCount, beforeCount);

      // Offline provider fallback never blocks local search
      const offlineProvider: FederatedSearchProvider = {
        backendId: 'gdrive-fulltext',
        search: async () => ({ status: 'offline_uri', hits: [], warning: 'network unreachable' }),
      };
      const offlineOut = await engine.search({
        level: 'L1',
        query: 'solar',
        include_federated: true,
        federatedProvider: offlineProvider,
      });
      assert.ok(offlineOut.results.length >= 1);
      assert.equal(offlineOut.federated_results?.[0]?.['status'], 'offline_uri');
    } finally {
      engine.close();
    }
  });
});
