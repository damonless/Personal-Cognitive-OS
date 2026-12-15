import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';
import { PalaceDb } from '@pcos/index-engine';
import { parsePcosYaml, stringifyPcosYaml } from '@pcos/palace-fs';
import { TelemetryDb, captureWriteSnapshot, recordGateEvent, recordRecallEvent } from '@pcos/telemetry';

interface CapturedRun {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json: {
    readonly ok: boolean;
    readonly command: string;
    readonly code: string;
    readonly data: Record<string, unknown>;
    readonly error?: { readonly code: string; readonly message: string };
    readonly meta: { readonly duration_ms: number; readonly warnings: readonly string[] };
  } | null;
}

async function execCli(argv: readonly string[], cwd: string): Promise<CapturedRun> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, {
    stdout: (s) => out.push(s),
    stderr: (s) => err.push(s),
    cwd,
  });
  const stdout = out.join('');
  const stderr = err.join('');
  const json = argv.includes('--json') ? (JSON.parse(stdout.trim()) as CapturedRun['json']) : null;
  return { code, stdout, stderr, json };
}

describe('@pcos/cli Batch 1D: rel-path mount, 7-step purge, routing & doctor', () => {
  it('supports pcos mount --rel-path with optional subdirs and enforces --path/--rel-path mutual exclusion', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-rel-mount-'));
    const palaceDir = path.join(tmp, 'palace');
    const packRelDir = path.join(palaceDir, 'packs', 'team-a');
    fs.mkdirSync(packRelDir, { recursive: true });
    fs.writeFileSync(
      path.join(packRelDir, 'note.md'),
      '---\nid: team-a-note\ntype: domain\ntitle: Team A Note\nstatus: active\nupdated: 2026-12-15\nsummary: Rel path note.\n---\n\nBody.\n',
      'utf8'
    );

    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const conflict = await execCli(
        ['mount', '--palace', palaceDir, '--id', 'team-a', '--path', packRelDir, '--rel-path', 'packs/team-a', '--json'],
        tmp
      );
      assert.equal(conflict.code, CLI_EXIT_CODES.INVALID_ARGS);

      const ok = await execCli(
        [
          'mount',
          '--palace',
          palaceDir,
          '--id',
          'team-a',
          '--rel-path',
          'packs/team-a',
          '--ring',
          'ring-2',
          '--mode',
          'gated-rw',
          '--whitelist',
          '**/*',
          '--validator',
          'core-frontmatter',
          '--visibility',
          'employer',
          '--repo-ids',
          'repo-alpha,repo-beta',
          '--asset-root-id',
          'ASSETS_ROOT',
          '--tools-dir',
          'tools',
          '--projects-dir',
          'projects',
          '--archive-dir',
          'archive',
          '--inbox-dir',
          'inbox',
          '--exclude-paths',
          'drafts,tmp',
          '--json',
        ],
        tmp
      );
      assert.equal(ok.code, CLI_EXIT_CODES.OK);
      assert.equal(ok.json?.data['rel_path'], 'packs/team-a');
      assert.equal(ok.json?.data['binding_key'], undefined);
      assert.equal(ok.json?.data['indexed_docs'], 1);

      const manifest = parsePcosYaml(fs.readFileSync(path.join(palaceDir, 'palace.yaml'), 'utf8'));
      const mountEntry = (manifest['mounts'] as Record<string, unknown>[]).find((m) => m['id'] === 'team-a')!;
      assert.equal(mountEntry['rel_path'], 'packs/team-a');
      assert.equal(mountEntry['local_binding_key'], undefined);
      assert.deepEqual(mountEntry['repo_ids'], ['repo-alpha', 'repo-beta']);
      assert.equal(mountEntry['asset_root_id'], 'ASSETS_ROOT');
      assert.equal(mountEntry['projects_dir'], 'projects');
      assert.deepEqual(mountEntry['exclude_paths'], ['drafts', 'tmp']);

      const local = parsePcosYaml(fs.readFileSync(path.join(palaceDir, '.pcos', 'local.yaml'), 'utf8'));
      const bindings = local['bindings'] as Record<string, string>;
      assert.equal(bindings['team_a_path'], undefined);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('executes 7-step zero-ghost unmount --purge --delete-files and enforces safety guards', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-purge-unmount-'));
    const palaceDir = path.join(tmp, 'palace');
    const packDir = path.join(tmp, 'ext-pack');
    fs.mkdirSync(packDir, { recursive: true });
    fs.writeFileSync(
      path.join(packDir, 'ext-doc.md'),
      '---\nid: ext-doc\ntype: domain\ntitle: Ext Doc\nstatus: active\nupdated: 2026-12-15\nsummary: External pack doc.\n---\n\nBody.\n',
      'utf8'
    );

    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const ring0Guard = await execCli(['unmount', '--palace', palaceDir, '--id', 'ring0', '--purge', '--json'], tmp);
      assert.equal(ring0Guard.code, CLI_EXIT_CODES.INVALID_ARGS);

      const mRes = await execCli(
        [
          'mount',
          '--palace',
          palaceDir,
          '--id',
          'ext-pack',
          '--path',
          packDir,
          '--mode',
          'gated-rw',
          '--whitelist',
          '**/*',
          '--validator',
          'core-frontmatter',
          '--json',
        ],
        tmp
      );
      assert.equal(mRes.code, CLI_EXIT_CODES.OK);

      const noPurgeGuard = await execCli(
        ['unmount', '--palace', palaceDir, '--id', 'ext-pack', '--delete-files', '--json'],
        tmp
      );
      assert.equal(noPurgeGuard.code, CLI_EXIT_CODES.INVALID_ARGS);

      // Seed telemetry & trash records for ext-pack
      const tdb = TelemetryDb.open(palaceDir);
      try {
        captureWriteSnapshot(tdb, {
          op_type: 'create',
          doc_key: 'ext-pack:ext-doc',
          abs_path: path.join(packDir, 'ext-doc.md'),
        });
        recordGateEvent(tdb, {
          doc_key: 'ext-pack:ext-doc',
          action: 'create',
          gate_name: 'gate0',
          verdict: 'pass',
          reason_code: 'OK',
          detail: {},
        });
        recordRecallEvent(tdb, {
          tool_name: 'pcos_search',
          query_text: 'ext',
          token_cost: 42,
          latency_ms: 5,
          hits: [{ doc_key: 'ext-pack:ext-doc', rank: 1 }],
        });
      } finally {
        tdb.close();
      }
      const trashDayDir = path.join(palaceDir, '.pcos', 'trash', '2026-12-15');
      fs.mkdirSync(trashDayDir, { recursive: true });
      fs.writeFileSync(path.join(trashDayDir, 'item.md'), '# trashed\n', 'utf8');
      fs.writeFileSync(
        path.join(trashDayDir, 'item.meta.json'),
        JSON.stringify({ mount_id: 'ext-pack', trash_file_rel: '2026-12-15/item.md' }),
        'utf8'
      );

      const purged = await execCli(
        ['unmount', '--palace', palaceDir, '--id', 'ext-pack', '--purge', '--delete-files', '--json'],
        tmp
      );
      assert.equal(purged.code, CLI_EXIT_CODES.OK);
      assert.equal(purged.json?.data['purged'], true);
      assert.equal(purged.json?.data['purged_docs'], 1);
      assert.equal(purged.json?.data['remaining_docs_for_mount'], 0);
      assert.equal(purged.json?.data['trash_removed'], 1);
      assert.equal(purged.json?.data['deleted_files'], true);
      assert.equal(fs.existsSync(packDir), false);

      const pdb = PalaceDb.open(palaceDir);
      try {
        const count = (
          pdb.sqlite.prepare('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?').get('ext-pack') as { c: number }
        ).c;
        assert.equal(count, 0);
      } finally {
        pdb.close();
      }

      const tdbCheck = TelemetryDb.open(palaceDir);
      try {
        const snaps = (
          tdbCheck.sqlite.prepare("SELECT COUNT(*) AS c FROM write_snapshots WHERE doc_key LIKE 'ext-pack:%'").get() as {
            c: number;
          }
        ).c;
        const gates = (
          tdbCheck.sqlite.prepare("SELECT COUNT(*) AS c FROM gate_events WHERE doc_key LIKE 'ext-pack:%'").get() as {
            c: number;
          }
        ).c;
        const recalls = (
          tdbCheck.sqlite.prepare("SELECT COUNT(*) AS c FROM recall_hits WHERE doc_key LIKE 'ext-pack:%'").get() as {
            c: number;
          }
        ).c;
        assert.deepEqual([snaps, gates, recalls], [0, 0, 0]);
      } finally {
        tdbCheck.close();
      }

      // Safety guard: refuse to delete palaceRoot if a mount points to palaceRoot
      const manifestPath = path.join(palaceDir, 'palace.yaml');
      const manifest = parsePcosYaml(fs.readFileSync(manifestPath, 'utf8'));
      manifest['mounts'] = [
        {
          id: 'bad-mount',
          ring: 'ring-2',
          mode: 'ro',
          enabled: true,
          local_binding_key: 'bad_path',
          visibility: 'employer',
        },
      ];
      fs.writeFileSync(manifestPath, stringifyPcosYaml(manifest), 'utf8');
      const localPath = path.join(palaceDir, '.pcos', 'local.yaml');
      const local = parsePcosYaml(fs.readFileSync(localPath, 'utf8'));
      (local['bindings'] as Record<string, string>)['bad_path'] = palaceDir;
      fs.writeFileSync(localPath, stringifyPcosYaml(local), 'utf8');

      const blocked = await execCli(
        ['unmount', '--palace', palaceDir, '--id', 'bad-mount', '--purge', '--delete-files', '--json'],
        tmp
      );
      assert.equal(blocked.code, CLI_EXIT_CODES.INVALID_ARGS);
      assert.equal(fs.existsSync(palaceDir), true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('routes bootstrap --mount, ingest --zone/--rel-path/--project-slug/--repo-id, and renders doctor mount_stats & cross-ring warnings', async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-route-doctor-'));
    const palaceDir = path.join(tmp, 'palace');
    const rwPackDir = path.join(palaceDir, 'packs', 'rw-pack');
    const roPackDir = path.join(palaceDir, 'packs', 'ro-pack');
    const repoDir = path.join(tmp, 'my-repo');
    const kitsRoot = path.join(tmp, 'kits');
    const kitDir = path.join(kitsRoot, 'demo-kit');
    const noteFile = path.join(tmp, 'incoming-note.md');

    fs.mkdirSync(rwPackDir, { recursive: true });
    fs.mkdirSync(roPackDir, { recursive: true });
    fs.mkdirSync(repoDir, { recursive: true });
    fs.mkdirSync(kitDir, { recursive: true });
    fs.writeFileSync(path.join(kitDir, 'rule.md'), '# Rule\n', 'utf8');
    fs.writeFileSync(
      path.join(roPackDir, 'ro-target.md'),
      '---\nid: ro-target\ntype: domain\ntitle: RO Target\nstatus: active\nupdated: 2026-12-15\nsummary: Read-only target.\n---\n\nBody.\n',
      'utf8'
    );
    fs.writeFileSync(
      noteFile,
      '---\ntype: research\ntitle: Routed Note\nsummary: Routed by repo-id and zone.\n---\n\nContent.\n',
      'utf8'
    );

    try {
      await execCli(['init', '--dir', palaceDir, '--json'], tmp);
      const rwMount = await execCli(
        [
          'mount',
          '--palace',
          palaceDir,
          '--id',
          'rw-pack',
          '--rel-path',
          'packs/rw-pack',
          '--mode',
          'gated-rw',
          '--whitelist',
          '**/*',
          '--validator',
          'core-frontmatter',
          '--repo-ids',
          'my-repo',
          '--projects-dir',
          'proj',
          '--json',
        ],
        tmp
      );
      assert.equal(rwMount.code, CLI_EXIT_CODES.OK);
      await execCli(
        ['mount', '--palace', palaceDir, '--id', 'ro-pack', '--rel-path', 'packs/ro-pack', '--mode', 'ro', '--json'],
        tmp
      );

      // bootstrap --mount ro-pack -> blocked
      const roBoot = await execCli(
        ['bootstrap', '--repo', repoDir, '--kit', 'demo-kit', '--kits-root', kitsRoot, '--palace', palaceDir, '--mount', 'ro-pack', '--no-hooks', '--json'],
        tmp
      );
      assert.equal(roBoot.code, CLI_EXIT_CODES.GATE_BLOCKED);

      // bootstrap without --mount resolves rw-pack via repo_ids: ['my-repo']
      const rwBoot = await execCli(
        ['bootstrap', '--repo', repoDir, '--kit', 'demo-kit', '--kits-root', kitsRoot, '--palace', palaceDir, '--no-hooks', '--json'],
        tmp
      );
      assert.equal(rwBoot.code, CLI_EXIT_CODES.OK);
      assert.equal(rwBoot.json?.data['target_mount'], 'rw-pack');
      const expectedStatePath = path.join(rwPackDir, 'proj', 'my-repo', 'PROJECT_STATE.md');
      assert.equal(fs.existsSync(expectedStatePath), true);

      // ingest with --repo-id, --zone, --rel-path, --project-slug (without --mount)
      const ing = await execCli(
        [
          'ingest',
          noteFile,
          '--palace',
          palaceDir,
          '--repo-id',
          'my-repo',
          '--zone',
          '30-Architecture',
          '--rel-path',
          'arch/routed-note.md',
          '--project-slug',
          'my-repo',
          '--auto',
          '--json',
        ],
        tmp
      );
      assert.equal(ing.code, CLI_EXIT_CODES.OK);
      assert.equal(ing.json?.data['doc_key'], 'rw-pack:incoming-note');
      assert.equal(fs.existsSync(path.join(rwPackDir, 'arch', 'routed-note.md')), true);

      // Add a ring0 doc linking to ro-pack:ro-target to trigger cross-ring dependency finding
      fs.mkdirSync(path.join(palaceDir, '20-Domain'), { recursive: true });
      fs.writeFileSync(
        path.join(palaceDir, '20-Domain', 'cross-ref.md'),
        '---\nid: cross-ref\ntype: domain\ntitle: Cross Ref\nstatus: active\nupdated: 2026-12-15\nsummary: References ro-pack.\n---\n\nSee [[ro-pack:ro-target]].\n',
        'utf8'
      );

      const docJson = await execCli(['doctor', '--palace', palaceDir, '--json'], tmp);
      assert.equal(docJson.code, CLI_EXIT_CODES.OK);
      assert.ok((docJson.json?.data['mount_stats'] as Record<string, unknown>)['rw-pack']);
      const crossDeps = docJson.json?.data['cross_ring_dependencies'] as unknown[];
      assert.ok(crossDeps.length >= 1);

      const docHuman = await execCli(['doctor', '--palace', palaceDir], tmp);
      assert.equal(docHuman.code, CLI_EXIT_CODES.OK);
      assert.match(docHuman.stdout, /rw-pack/);
      assert.match(docHuman.stdout, /\[cross-ring\]/);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
