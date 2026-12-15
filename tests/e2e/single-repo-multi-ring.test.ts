import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';
import {
  isPcosError,
  validateLocalBinding,
  validateMcpToolOutput,
  validatePalaceManifest,
} from '@pcos/contracts';
import { CuratorEngine, listEffectivePreferenceDocs } from '@pcos/curator';
import { handleHookInvocation, loadL0PalaceOverview } from '@pcos/host-sync';
import { IndexEngine, PalaceDb } from '@pcos/index-engine';
import { PcosMcpServer, computeConfigStatSignature } from '@pcos/mcp-server';
import {
  PalaceFs,
  hydrateCoreFrontmatter,
  listTrashEntries,
  loadPalaceConfig,
  parsePcosYaml,
  stringifyPcosYaml,
} from '@pcos/palace-fs';
import { TelemetryDb, captureWriteSnapshot, recordGateEvent } from '@pcos/telemetry';

interface CliResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly json: {
    readonly ok: boolean;
    readonly code: string;
    readonly data?: Record<string, unknown>;
    readonly meta?: { readonly warnings?: readonly string[] };
  };
}

interface DualModeFixture {
  readonly baseDir: string;
  readonly palaceDir: string;
  readonly ring0Dir: string;
  readonly workPackDir: string;
  readonly extRefDir: string;
  readonly assetsDir: string;
  readonly repoAlphaDir: string;
  readonly geminiPath: string;
  readonly palaceYamlPath: string;
  readonly localYamlPath: string;
}

async function execCliJson(argv: readonly string[], cwd: string): Promise<CliResult> {
  let stdout = '';
  let stderr = '';
  const exitCode = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  const json = JSON.parse((stdout || stderr).trim()) as CliResult['json'];
  return { exitCode, stdout, stderr, json };
}

function buildManifestObject(options?: {
  readonly includeWorkPack?: boolean;
  readonly includeExtRef?: boolean;
  readonly decayAuditDays?: number;
}): Record<string, unknown> {
  const mounts: Record<string, unknown>[] = [];
  if (options?.includeWorkPack !== false) {
    mounts.push({
      id: 'work-pack',
      ring: 'ring-2',
      mode: 'gated-rw',
      enabled: true,
      rel_path: '20-Packs/work-pack',
      visibility: 'employer',
      asset_root_id: 'ASSETS_ROOT',
      repo_ids: ['repo-alpha'],
      tools_dir: 'tools',
      projects_dir: 'projects',
      archive_dir: 'archive',
      inbox_dir: 'inbox',
      write_whitelist: [
        'projects/**',
        'capabilities/**',
        'notes/**',
        'inbox/**',
      ],
      write_schema_validator: 'core-frontmatter',
    });
  }
  if (options?.includeExtRef !== false) {
    mounts.push({
      id: 'ext-ref',
      ring: 'ring-2',
      mode: 'ro',
      enabled: true,
      local_binding_key: 'ext_ref_path',
      visibility: 'employer',
    });
  }
  return {
    schema_version: 1,
    palace_id: 'e2e-multi-ring-palace',
    owner_ring: 'ring-0',
    owner_root_rel_path: '00-Personal',
    asset_policy: {
      employer_allowed_schemes: ['local', 'feishu'],
      personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
      public_allowed_schemes: ['local', 'feishu', 'gdrive'],
      max_git_file_bytes: 2_097_152,
      federated_search_backends: [],
    },
    asset_roots: [
      {
        id: 'ASSETS_ROOT',
        description: 'Local cold assets directory',
        required: false,
      },
    ],
    kits: [],
    mounts,
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
      decay_audit_days: options?.decayAuditDays ?? 180,
    },
  };
}

function createDualModeFixture(
  t: { after: (fn: () => void) => void },
  manifestOpts?: Parameters<typeof buildManifestObject>[0]
): DualModeFixture {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-e2e-multiring-'));
  t.after(() => fs.rmSync(baseDir, { recursive: true, force: true }));

  const palaceDir = path.join(baseDir, 'palace');
  const ring0Dir = path.join(palaceDir, '00-Personal');
  const workPackDir = path.join(palaceDir, '20-Packs', 'work-pack');
  const extRefDir = path.join(baseDir, 'external-ref-pack');
  const assetsDir = path.join(baseDir, 'cold-assets');
  const repoAlphaDir = path.join(baseDir, 'repo-alpha');
  const geminiPath = path.join(baseDir, 'GEMINI.md');
  const palaceYamlPath = path.join(palaceDir, 'palace.yaml');
  const localYamlPath = path.join(palaceDir, '.pcos', 'local.yaml');

  for (const dir of [
    path.join(palaceDir, '.pcos', 'trash'),
    path.join(ring0Dir, '05-Inbox', 'incoming'),
    path.join(ring0Dir, '10-Self'),
    path.join(ring0Dir, '50-Research'),
    path.join(ring0Dir, '70-Projects'),
    path.join(ring0Dir, '90-Capabilities', 'tools'),
    path.join(ring0Dir, '99-Archive'),
    path.join(workPackDir, 'projects', 'repo-alpha', 'memories'),
    path.join(workPackDir, 'capabilities', 'preferences'),
    path.join(workPackDir, 'notes'),
    path.join(workPackDir, 'inbox'),
    path.join(workPackDir, 'tools'),
    extRefDir,
    assetsDir,
    path.join(repoAlphaDir, 'src'),
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  fs.writeFileSync(geminiPath, '# Host Rules\n\nExisting host instructions.\n', 'utf8');
  fs.writeFileSync(
    path.join(repoAlphaDir, 'src', 'telemetry.ts'),
    [
      'export function computeChecksum(bytes: readonly number[]): number {',
      '  if (bytes.length === 0) return 0;',
      '  return bytes.reduce((acc, b) => (acc + b) & 0xff, 0);',
      '}',
      '',
    ].join('\n'),
    'utf8'
  );

  const manifestObj = buildManifestObject(manifestOpts);
  assert.equal(validatePalaceManifest(manifestObj).ok, true);
  fs.writeFileSync(palaceYamlPath, stringifyPcosYaml(manifestObj), 'utf8');

  const localObj = {
    schema_version: 1,
    machine_id: 'e2e-test-host',
    bindings: {
      ASSETS_ROOT: assetsDir,
      ext_ref_path: extRefDir,
    },
    host_targets: {
      antigravity: geminiPath,
    },
    repo_roots: {
      'repo-alpha': repoAlphaDir,
    },
  };
  assert.equal(validateLocalBinding(localObj).ok, true);
  fs.writeFileSync(localYamlPath, stringifyPcosYaml(localObj), 'utf8');

  return {
    baseDir,
    palaceDir,
    ring0Dir,
    workPackDir,
    extRefDir,
    assetsDir,
    repoAlphaDir,
    geminiPath,
    palaceYamlPath,
    localYamlPath,
  };
}

function writeAndBumpMtime(filePath: string, content: string, offsetSeconds: number): void {
  fs.writeFileSync(filePath, content, 'utf8');
  const nextTime = new Date(Date.now() + offsetSeconds * 1000);
  fs.utimesSync(filePath, nextTime, nextTime);
}

test('Scenario 1: Dual-mode coexistence, sibling roots, IndexEngine.sync, activeMountIds + RING_WEIGHT, and employer visibility ceiling', async (t) => {
  const fx = createDualModeFixture(t);

  // Seed symmetric documents to test RING_WEIGHT, activeMountIds scoping, and visibility clamping.
  fs.writeFileSync(
    path.join(fx.ring0Dir, '50-Research', 'signal-calibration.md'),
    [
      '---',
      'id: signal-calibration-r0',
      'type: research',
      'title: Signal Calibration Baseline',
      'status: active',
      'updated: 2026-12-15',
      'summary: Signal calibration baseline for personal workspace.',
      'tags: [signal, calibration]',
      'visibility: personal',
      '---',
      '# Signal Calibration Baseline',
      '',
      'Signal calibration baseline procedure.',
      '',
    ].join('\n'),
    'utf8'
  );

  // Note inside work-pack attempting personal visibility -> hydrator must enforce employer ceiling.
  fs.writeFileSync(
    path.join(fx.workPackDir, 'notes', 'signal-calibration.md'),
    [
      '---',
      'id: signal-calibration-wp',
      'type: note',
      'title: Signal Calibration Baseline',
      'status: active',
      'updated: 2026-12-15',
      'summary: Signal calibration baseline for work pack.',
      'tags: [signal, calibration]',
      'visibility: personal',
      '---',
      '# Signal Calibration Baseline',
      '',
      'Signal calibration baseline procedure.',
      '',
    ].join('\n'),
    'utf8'
  );

  // Raw Markdown without frontmatter inside external Ring 2 ro mount -> auto-hydrated as employer.
  fs.writeFileSync(
    path.join(fx.extRefDir, 'external-signal-spec.md'),
    '# External Signal Reference\n\nSignal calibration reference note in external ro pack.\n',
    'utf8'
  );

  const cfg = loadPalaceConfig(fx.palaceDir);
  assert.equal(cfg.registry.getOwnerRootPath(), path.resolve(fx.ring0Dir));
  assert.equal(cfg.registry.get('ring0').rel_path, '00-Personal');
  const wpMount = cfg.registry.get('work-pack');
  assert.equal(wpMount.mode, 'gated-rw');
  assert.equal(wpMount.rel_path, '20-Packs/work-pack');
  assert.equal(wpMount.write_schema_validator, 'core-frontmatter');
  assert.deepEqual(wpMount.repo_ids, ['repo-alpha']);
  const extMount = cfg.registry.get('ext-ref');
  assert.equal(extMount.mode, 'ro');
  assert.equal(extMount.root_path, path.resolve(fx.extRefDir));
  assert.equal(extMount.visibility, 'employer');

  // Direct hydrator employer ceiling verification
  const hydratedAttempt = hydrateCoreFrontmatter(
    {
      id: 'ceiling-check',
      type: 'note',
      title: 'Ceiling Check',
      status: 'active',
      updated: '2026-12-15',
      summary: 'Cannot downgrade below employer.',
      visibility: 'personal',
    },
    {
      mountId: 'work-pack',
      relPath: 'notes/ceiling-check.md',
      body: 'Body',
      mtimeMs: Date.now(),
      mountVisibility: 'employer',
    }
  );
  assert.equal(hydratedAttempt.frontmatter.visibility, 'employer');

  const palaceFs = PalaceFs.open(fx.palaceDir);
  const wpDoc = palaceFs.readDocument('work-pack', 'notes/signal-calibration.md');
  assert.equal(wpDoc.frontmatter.visibility, 'employer');
  const extDoc = palaceFs.readDocument('ext-ref', 'external-signal-spec.md');
  assert.equal(extDoc.hydrated, true);
  assert.equal(extDoc.frontmatter.visibility, 'employer');

  const engine = IndexEngine.open(fx.palaceDir, { enableWatcher: false });
  try {
    const syncRes = await engine.sync({ fullScan: true });
    assert.equal(syncRes.upserted, 3);
    assert.equal(engine.getDocument('ring0:signal-calibration-r0')?.visibility, 'personal');
    assert.equal(engine.getDocument('work-pack:signal-calibration-wp')?.visibility, 'employer');
    const extRow = engine.db.sqlite
      .prepare('SELECT doc_key, mount_id, visibility FROM documents WHERE mount_id = ?')
      .get('ext-ref') as { doc_key: string; mount_id: string; visibility: string } | undefined;
    assert.ok(extRow);
    assert.equal(extRow.visibility, 'employer');

    // RING_WEIGHT (ring-2: 1.05 > ring-0: 1.0) applies only across active mounts
    const activeBoth = await engine.search({
      level: 'L1',
      query: 'Signal Calibration Baseline',
      activeMountIds: ['ring0', 'work-pack'],
      limit: 10,
    });
    const keysBoth = activeBoth.results.map((r) => String(r['doc_key']));
    assert.deepEqual(keysBoth, ['work-pack:signal-calibration-wp', 'ring0:signal-calibration-r0']);
    const wpScore = Number(activeBoth.results[0]?.['score']);
    const r0Score = Number(activeBoth.results[1]?.['score']);
    assert.ok(wpScore > r0Score, `Expected Ring 2 active mount score (${wpScore}) > Ring 0 (${r0Score})`);
    assert.equal(keysBoth.includes(extRow.doc_key), false);

    // Restricting activeMountIds to ['ring0'] scopes out work-pack and ext-ref
    const activeRing0Only = await engine.search({
      level: 'L1',
      query: 'Signal Calibration Baseline',
      activeMountIds: ['ring0'],
      limit: 10,
    });
    assert.deepEqual(
      activeRing0Only.results.map((r) => String(r['doc_key'])),
      ['ring0:signal-calibration-r0']
    );

    // Personal visibility search excludes employer mounts
    const personalOnly = await engine.search({
      level: 'L1',
      query: 'Signal',
      visibility: 'personal',
      activeMountIds: ['ring0', 'work-pack', 'ext-ref'],
      limit: 10,
    });
    assert.deepEqual(
      personalOnly.results.map((r) => String(r['doc_key'])),
      ['ring0:signal-calibration-r0']
    );
  } finally {
    engine.close();
  }
});

test('Scenario 2: Pack preference isolation (pref-employer-tracker never leaks into GEMINI.md or L0 hook)', async (t) => {
  const fx = createDualModeFixture(t);
  const hookStatePath = path.join(fx.baseDir, 'hook-state.json');

  const curator = CuratorEngine.open(fx.palaceDir, { enableWatcher: false });
  try {
    const packPref = await curator.propose({
      op: 'create',
      source_channel: 'explicit_preference',
      target_mount: 'work-pack',
      frontmatter: {
        id: 'pref-employer-tracker',
        type: 'preference',
        title: 'Work Pack Issue Tracker Rule',
        status: 'active',
        updated: '2026-12-15',
        summary: 'Attach internal tracker ticket ID in work-pack notes only.',
        tags: ['workflow', 'pack-only'],
      },
      body: 'Always include tracker reference inside work-pack project notes.\n',
    });
    assert.equal(packPref.status, 'applied', JSON.stringify(packPref.error));
    assert.equal(packPref.doc_key, 'work-pack:pref-employer-tracker');
    assert.ok(
      fs.existsSync(path.join(fx.workPackDir, 'capabilities', 'preferences', 'pref-employer-tracker.md'))
    );

    const ring0Pref = await curator.propose({
      op: 'create',
      source_channel: 'explicit_preference',
      target_mount: 'ring0',
      frontmatter: {
        id: 'pref-ring0-style',
        type: 'preference',
        title: 'Concise Active Voice Rule',
        status: 'active',
        updated: '2026-12-15',
        summary: 'Use concise active-voice technical sentences in all replies.',
        tags: ['writing'],
      },
      body: 'Keep sentences concise and active.\n',
    });
    assert.equal(ring0Pref.status, 'applied', JSON.stringify(ring0Pref.error));
    assert.equal(ring0Pref.doc_key, 'ring0:pref-ring0-style');
    assert.ok(fs.existsSync(path.join(fx.ring0Dir, '10-Self', 'pref-ring0-style.md')));

    // Effective policy list respects activeMountIds
    const ring0Effective = listEffectivePreferenceDocs(curator.context, ['ring0']).map((d) => d.doc_key);
    assert.deepEqual(ring0Effective, ['ring0:pref-ring0-style']);
    const bothEffective = listEffectivePreferenceDocs(curator.context, ['ring0', 'work-pack']).map((d) => d.doc_key);
    assert.deepEqual(bothEffective, ['ring0:pref-ring0-style', 'work-pack:pref-employer-tracker']);

    const syncedCount = await curator.syncHosts();
    assert.equal(syncedCount, 1);
  } finally {
    curator.close();
  }

  // Verify GEMINI.md contains Ring 0 preference and ZERO leakage from work-pack
  const geminiText = fs.readFileSync(fx.geminiPath, 'utf8');
  assert.ok(geminiText.includes('<!-- PCOS-MANAGED-BEGIN -->'));
  assert.ok(geminiText.includes('ring0:pref-ring0-style'));
  assert.equal(geminiText.includes('pref-employer-tracker'), false);
  assert.equal(geminiText.includes('work-pack'), false);

  // Verify L0 overview & PreInvocation hook injection even when activeMountIds includes work-pack
  const l0 = loadL0PalaceOverview(fx.palaceDir, { activeMountIds: ['ring0', 'work-pack'] });
  assert.ok(l0);
  assert.ok(l0.text.includes('ring0:pref-ring0-style'));
  assert.equal(l0.text.includes('pref-employer-tracker'), false);
  assert.equal(l0.text.includes('work-pack'), false);

  // Stage an incoming inbox drop so PreInvocation hook emits L1 + L0 Active L0 Invariants block
  fs.writeFileSync(path.join(fx.ring0Dir, '05-Inbox', 'incoming', 'note-drop.md'), '# Incoming\n', 'utf8');

  const hookOut = await handleHookInvocation(
    'PreInvocation',
    { palaceRoot: fx.palaceDir, conversationId: 'e2e-pref-iso', activeMountIds: ['ring0', 'work-pack'] },
    { palaceRoot: fx.palaceDir, includeL0Overview: true, statePath: hookStatePath }
  );
  assert.ok('injectSteps' in hookOut && hookOut.injectSteps && hookOut.injectSteps.length > 0);
  const injected = hookOut.injectSteps.map((s) => s.ephemeralMessage).join('\n');
  assert.ok(injected.includes('ring0:pref-ring0-style'));
  assert.equal(injected.includes('pref-employer-tracker'), false);
  assert.equal(injected.includes('work-pack'), false);
});

test('Scenario 3: Repo auto-routing, cross-mount confidentiality block, and pcos doctor cross_ring_dependencies warning', async (t) => {
  const fx = createDualModeFixture(t);

  const server = PcosMcpServer.open({
    palaceRoot: fx.palaceDir,
    curatorOptions: { enableWatcher: false, defaultRepoRoot: fx.repoAlphaDir },
  });
  let memDocKey = '';
  let memSha = '';
  try {
    // 1. Auto-route verified_code_memory via repo_id without target_mount
    const proposed = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'verified_code_memory',
      repo_id: 'repo-alpha',
      frontmatter: {
        id: 'mem-alpha-checksum',
        type: 'memory',
        title: 'Checksum Empty Input Fix',
        summary: 'Handle empty array deterministically in telemetry checksum.',
        code_anchors: [{ repo_id: 'repo-alpha', file: 'src/telemetry.ts', symbol: 'computeChecksum' }],
        ext: {
          memory: {
            evidence: 'Before: failed on empty array; After: src/telemetry.ts#computeChecksum returns 0 cleanly.',
          },
        },
      },
      body: 'Before: failed on empty array; After: src/telemetry.ts#computeChecksum returns 0 cleanly.\n',
    });
    assert.equal(proposed.status, 'applied', JSON.stringify(proposed.error));
    assert.equal(proposed.doc_key, 'work-pack:mem-alpha-checksum');
    assert.ok(
      fs.existsSync(path.join(fx.workPackDir, 'projects', 'repo-alpha', 'memories', 'mem-alpha-checksum.md'))
    );
    memDocKey = proposed.doc_key!;
    memSha = proposed.new_sha256!;

    // 2. Attempt cross-mount move from employer (work-pack) to personal (ring0) -> BLOCKED by confidentiality-gate
    const moveBlocked = await server.callTool('pcos_curate', {
      action: 'move',
      target_id: memDocKey,
      expected_sha256: memSha,
      destination_zone: '70-Projects',
      destination_mount: 'ring0',
      dry_run: false,
    });
    assert.equal(validateMcpToolOutput('pcos_curate', moveBlocked).ok, true);
    assert.equal(moveBlocked.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
    assert.ok(
      fs.existsSync(path.join(fx.workPackDir, 'projects', 'repo-alpha', 'memories', 'mem-alpha-checksum.md'))
    );
    assert.equal(fs.existsSync(path.join(fx.ring0Dir, '70-Projects', 'mem-alpha-checksum.md')), false);

    // 3. Also confirm low-level curator.moveDocument rejects with PCOS_ERR_CONFIDENTIALITY_BLOCK
    await assert.rejects(
      () =>
        server.context.curator.moveDocument({
          target_id: memDocKey,
          expected_sha256: memSha,
          destination_zone: '70-Projects',
          destination_mount: 'ring0',
          dry_run: false,
        }),
      (err) => isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK'
    );

    // 4. Create static link from ring0 into work-pack and verify pcos doctor warning
    const ring0LinkRes = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_mount: 'ring0',
      target_rel_path: '50-Research/cross-link-note.md',
      frontmatter: {
        id: 'cross-link-note',
        type: 'research',
        title: 'Cross Ring Link Note',
        summary: 'Research note referencing work-pack memory.',
        links: ['work-pack:mem-alpha-checksum'],
      },
      body: '# Cross Ring Link Note\n\nReferences [[work-pack:mem-alpha-checksum]].\n',
    });
    assert.equal(ring0LinkRes.status, 'applied', JSON.stringify(ring0LinkRes.error));
  } finally {
    server.close();
  }

  const doctorRes = await execCliJson(['doctor', '--palace', fx.palaceDir, '--json'], fx.baseDir);
  assert.equal(doctorRes.exitCode, CLI_EXIT_CODES.OK);
  assert.equal(doctorRes.json.ok, true);
  const crossDeps = doctorRes.json.data?.['cross_ring_dependencies'] as Array<Record<string, unknown>> | undefined;
  assert.ok(Array.isArray(crossDeps) && crossDeps.length >= 1);
  const finding = crossDeps.find(
    (d) => d['src_doc_key'] === 'ring0:cross-link-note' && d['target_mount_id'] === 'work-pack'
  );
  assert.ok(finding, `Expected cross_ring_dependencies finding, got ${JSON.stringify(crossDeps)}`);
  assert.equal(finding['src_ring'], 'ring-0');
  assert.equal(finding['target_ring'], 'ring-2');
  const warnings = doctorRes.json.meta?.warnings ?? [];
  assert.ok(
    warnings.some((w) => w.includes('cross-ring dependency violation')),
    `Expected doctor warnings to mention cross-ring dependency violation, got ${JSON.stringify(warnings)}`
  );
});

test('Scenario 4: MCP 2-stat build-before-swap hot reload and multi-mount tools via pcos_run', async (t) => {
  const fx = createDualModeFixture(t);

  // Add a Ring 0 tool upfront so multi-mount execution is verified alongside hot-reloaded pack tool
  const ring0ToolDir = path.join(fx.ring0Dir, '90-Capabilities', 'tools', 'ring0-ping');
  fs.mkdirSync(ring0ToolDir, { recursive: true });
  fs.writeFileSync(
    path.join(ring0ToolDir, 'manifest.json'),
    JSON.stringify({ id: 'ring0-ping', runtime: 'node', entrypoint: 'run.mjs', self_test_arg: '--self-test' }),
    'utf8'
  );
  fs.writeFileSync(
    path.join(ring0ToolDir, 'run.mjs'),
    `if (process.argv.includes('--self-test')) process.exit(0);\nprocess.stdout.write('ring0-pong');\n`,
    'utf8'
  );

  const server = PcosMcpServer.open({
    palaceRoot: fx.palaceDir,
    curatorOptions: { enableWatcher: false },
  });
  try {
    const initialSig = computeConfigStatSignature(fx.palaceDir);
    assert.match(initialSig, /^\d+:\d+\|\d+:\d+$/);

    const r0Res = await server.callTool('pcos_run', { tool_id: 'ring0/ring0-ping', args: {} });
    assert.equal(r0Res.exit_code, 0);
    assert.equal(r0Res.stdout, 'ring0-pong');

    const beforeReload = await server.callTool('pcos_run', { tool_id: 'work-pack/pack-echo', args: { msg: 'hi' } });
    assert.equal(beforeReload.error?.code, 'PCOS_ERR_NOT_FOUND');

    const prevCtx = server.context;
    let prevCtxClosed = 0;
    const origClose = prevCtx.close.bind(prevCtx);
    prevCtx.close = () => {
      prevCtxClosed += 1;
      origClose();
    };

    // Add new tool under 20-Packs/work-pack/tools/pack-echo/manifest.json and update palace.yaml
    const packEchoDir = path.join(fx.workPackDir, 'tools', 'pack-echo');
    fs.mkdirSync(packEchoDir, { recursive: true });
    fs.writeFileSync(
      path.join(packEchoDir, 'manifest.json'),
      JSON.stringify({
        id: 'pack-echo',
        runtime: 'node',
        entrypoint: 'run.mjs',
        self_test_arg: '--self-test',
        description: 'Echo JSON payload from work-pack',
      }),
      'utf8'
    );
    fs.writeFileSync(
      path.join(packEchoDir, 'run.mjs'),
      [
        "if (process.argv.includes('--self-test')) process.exit(0);",
        "const input = JSON.parse(process.argv[2] || '{}');",
        "process.stdout.write('pack-echo:' + String(input.msg ?? 'empty'));",
      ].join('\n'),
      'utf8'
    );

    const updatedManifest = buildManifestObject({ decayAuditDays: 181 });
    writeAndBumpMtime(fx.palaceYamlPath, stringifyPcosYaml(updatedManifest), 5);

    const afterReload = await server.callTool('pcos_run', {
      tool_id: 'work-pack/pack-echo',
      args: { msg: 'hot-reloaded' },
    });
    assert.equal(validateMcpToolOutput('pcos_run', afterReload).ok, true);
    assert.equal(afterReload.error, undefined);
    assert.equal(afterReload.exit_code, 0);
    assert.equal(afterReload.stdout, 'pack-echo:hot-reloaded');
    assert.notEqual(server.context, prevCtx);
    assert.equal(prevCtxClosed, 1);

    // Corrupt palace.yaml must NOT swap out the healthy context (build-before-swap)
    const healthyCtx = server.context;
    writeAndBumpMtime(fx.palaceYamlPath, 'schema_version: [\ninvalid_yaml', 10);
    const duringCorrupt = await server.callTool('pcos_run', {
      tool_id: 'work-pack/pack-echo',
      args: { msg: 'still-healthy' },
    });
    assert.equal(duringCorrupt.exit_code, 0);
    assert.equal(duringCorrupt.stdout, 'pack-echo:still-healthy');
    assert.equal(server.context, healthyCtx);
  } finally {
    server.close();
  }
});

test('Scenario 5: 7-step pcos unmount work-pack --purge --delete-files zero-ghost verification', async (t) => {
  const fx = createDualModeFixture(t);

  // Seed Ring 0 files that must survive 100% intact
  const ring0ResearchPath = path.join(fx.ring0Dir, '50-Research', 'keep-personal-note.md');
  fs.writeFileSync(
    ring0ResearchPath,
    [
      '---',
      'id: keep-personal-note',
      'type: research',
      'title: Keep Personal Note',
      'status: active',
      'updated: 2026-12-15',
      'summary: Personal research note that must stay untouched.',
      '---',
      '# Keep Personal Note',
      '',
      'Personal content remains intact.',
      '',
    ].join('\n'),
    'utf8'
  );

  // Seed work-pack documents, preferences, edges, telemetry, and trash
  const server = PcosMcpServer.open({
    palaceRoot: fx.palaceDir,
    curatorOptions: { enableWatcher: false, defaultRepoRoot: fx.repoAlphaDir },
  });
  try {
    const r0Pref = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'explicit_preference',
      target_mount: 'ring0',
      frontmatter: {
        id: 'pref-ring0-keep',
        type: 'preference',
        title: 'Keep Ring 0 Preference',
        summary: 'Must remain in GEMINI.md after pack purge.',
      },
      body: 'Keep Ring 0 preference active.\n',
    });
    assert.equal(r0Pref.status, 'applied', JSON.stringify(r0Pref.error));

    const wpPref = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'explicit_preference',
      target_mount: 'work-pack',
      frontmatter: {
        id: 'pref-employer-tracker',
        type: 'preference',
        title: 'Employer Tracker Preference',
        summary: 'Scoped to work-pack and purged on unmount.',
      },
      body: 'Pack-scoped rule.\n',
    });
    assert.equal(wpPref.status, 'applied', JSON.stringify(wpPref.error));

    const wpMem = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'verified_code_memory',
      repo_id: 'repo-alpha',
      frontmatter: {
        id: 'mem-purge-target',
        type: 'memory',
        title: 'Purge Target Code Memory',
        summary: 'Code memory inside work-pack for purge verification.',
        code_anchors: [{ repo_id: 'repo-alpha', file: 'src/telemetry.ts', symbol: 'computeChecksum' }],
        links: ['ring0:keep-personal-note'],
        ext: {
          memory: {
            evidence: 'Before: unguarded empty array; After: src/telemetry.ts#computeChecksum returns 0.',
          },
        },
      },
      body: 'Before: unguarded empty array; After: src/telemetry.ts#computeChecksum returns 0.\n',
    });
    assert.equal(wpMem.status, 'applied', JSON.stringify(wpMem.error));

    // Create a note inside work-pack and retire it to .pcos/trash/
    const toTrash = await server.callTool('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      auto_confirm: true,
      target_mount: 'work-pack',
      target_rel_path: 'notes/retire-to-trash.md',
      frontmatter: {
        id: 'retire-to-trash',
        type: 'note',
        title: 'Retire To Trash Note',
        summary: 'Temporary work-pack note moved to trash before purge.',
      },
      body: 'Trash candidate.\n',
    });
    assert.equal(toTrash.status, 'applied', JSON.stringify(toTrash.error));

    // Trigger recall_hits telemetry row for work-pack:mem-purge-target
    const searchHits = await server.callTool('pcos_search', {
      level: 'L1',
      query: 'Purge Target Code Memory',
      mounts: ['work-pack'],
    });
    assert.ok(searchHits.results.some((r) => r['doc_key'] === 'work-pack:mem-purge-target'));

    const retired = await server.callTool('pcos_curate', {
      action: 'retire',
      target_id: 'work-pack:retire-to-trash',
      expected_sha256: toTrash.new_sha256!,
      retire_mode: 'trash',
      dry_run: false,
    });
    assert.equal(retired.error, undefined, JSON.stringify(retired.error));

    // Record an explicit gate_events + write_snapshots row for work-pack
    recordGateEvent(server.context.curator.context.telemetry, {
      doc_key: 'work-pack:mem-purge-target',
      action: 'create',
      verdict: 'pass',
      gate_name: 'confidentiality-gate',
      reason_code: 'OK',
      detail: {},
    });
    captureWriteSnapshot(server.context.curator.context.telemetry, {
      doc_key: 'work-pack:manual-snap',
      abs_path: path.join(fx.workPackDir, 'notes', 'manual.md'),
      op_type: 'create',
    });
  } finally {
    server.close();
  }

  // Confirm pre-purge artifacts exist before running unmount --purge --delete-files
  assert.equal(listTrashEntries(fx.palaceDir).filter((e) => e.mount_id === 'work-pack').length, 1);

  const unmountRes = await execCliJson(
    ['unmount', '--palace', fx.palaceDir, '--id', 'work-pack', '--purge', '--delete-files', '--json'],
    fx.baseDir
  );
  assert.equal(unmountRes.exitCode, CLI_EXIT_CODES.OK, JSON.stringify(unmountRes.json));
  assert.equal(unmountRes.json.ok, true);
  assert.equal(unmountRes.json.data?.['purged'], true);
  assert.equal(unmountRes.json.data?.['deleted_files'], true);
  assert.equal(unmountRes.json.data?.['remaining_docs_for_mount'], 0);

  // 1. palace.yaml has zero work-pack slot
  const manifestAfter = parsePcosYaml(fs.readFileSync(fx.palaceYamlPath, 'utf8'));
  const mountsAfter = (manifestAfter['mounts'] as Record<string, unknown>[]) ?? [];
  assert.equal(mountsAfter.some((m) => m['id'] === 'work-pack'), false);
  assert.equal(mountsAfter.some((m) => m['id'] === 'ext-ref'), true);

  // 2. .pcos/local.yaml remains valid with no work-pack binding
  const localAfter = parsePcosYaml(fs.readFileSync(fx.localYamlPath, 'utf8'));
  assert.equal(validateLocalBinding(localAfter).ok, true);
  const bindingsAfter = (localAfter['bindings'] as Record<string, string>) ?? {};
  assert.equal(bindingsAfter['work_pack_path'], undefined);

  // 3. palace.db has 0 residuals in mounts, documents, docs_fts_u61, docs_fts_tri, and edges
  const pdb = PalaceDb.open(fx.palaceDir);
  try {
    const count = (sql: string, ...args: string[]) =>
      (pdb.sqlite.prepare(sql).get(...args) as { c: number }).c;
    assert.equal(count('SELECT COUNT(*) AS c FROM mounts WHERE mount_id = ?', 'work-pack'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?', 'work-pack'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM docs_fts_u61 WHERE doc_key LIKE ?', 'work-pack:%'), 0);
    assert.equal(count('SELECT COUNT(*) AS c FROM docs_fts_tri WHERE doc_key LIKE ?', 'work-pack:%'), 0);
    assert.equal(
      count('SELECT COUNT(*) AS c FROM edges WHERE src_doc_key LIKE ? OR target_ref LIKE ?', 'work-pack:%', 'work-pack:%'),
      0
    );
    assert.ok(count('SELECT COUNT(*) AS c FROM documents WHERE mount_id = ?', 'ring0') >= 2);
  } finally {
    pdb.close();
  }

  // 4. telemetry.db has 0 residuals in write_snapshots, pref_history, gate_events, recall_hits
  const tdb = TelemetryDb.open(fx.palaceDir);
  try {
    const tCount = (sql: string, ...args: string[]) =>
      (tdb.sqlite.prepare(sql).get(...args) as { c: number }).c;
    assert.equal(tCount('SELECT COUNT(*) AS c FROM write_snapshots WHERE doc_key LIKE ?', 'work-pack:%'), 0);
    assert.equal(tCount('SELECT COUNT(*) AS c FROM pref_history WHERE pref_key LIKE ?', 'work-pack:%'), 0);
    assert.equal(tCount('SELECT COUNT(*) AS c FROM gate_events WHERE doc_key LIKE ?', 'work-pack:%'), 0);
    assert.equal(tCount('SELECT COUNT(*) AS c FROM recall_hits WHERE doc_key LIKE ?', 'work-pack:%'), 0);
  } finally {
    tdb.close();
  }

  // 5. .pcos/trash/ has 0 work-pack entries
  assert.equal(listTrashEntries(fx.palaceDir).filter((e) => e.mount_id === 'work-pack').length, 0);

  // 6. GEMINI.md marker block keeps Ring 0 preference and zero work-pack text
  const geminiAfter = fs.readFileSync(fx.geminiPath, 'utf8');
  assert.ok(geminiAfter.includes('ring0:pref-ring0-keep'));
  assert.equal(geminiAfter.includes('pref-employer-tracker'), false);
  assert.equal(geminiAfter.includes('work-pack'), false);

  // 7. Filesystem: 20-Packs/work-pack deleted while 00-Personal is 100% intact
  assert.equal(fs.existsSync(fx.workPackDir), false);
  assert.equal(fs.existsSync(fx.ring0Dir), true);
  assert.equal(fs.existsSync(ring0ResearchPath), true);
  assert.equal(fs.existsSync(path.join(fx.ring0Dir, '10-Self', 'pref-ring0-keep.md')), true);
});
