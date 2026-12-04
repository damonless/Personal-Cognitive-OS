import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { runCli } from '@pcos/cli';
import { extractSymbolFingerprint, toCodeAnchor } from '@pcos/anchor-ast';
import { WINDSURF_MAX_CHARS, checkRing3Workspace, handleHookInvocation } from '@pcos/host-sync';
import { PcosMcpServer } from '@pcos/mcp-server';
import { listTrashEntries } from '@pcos/palace-fs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

async function cliJson(
  argv: readonly string[],
  cwd: string
): Promise<{ exitCode: number; json: { ok: boolean; code: string; data?: Record<string, unknown> } }> {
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
  const json = JSON.parse((stdout || stderr).trim()) as {
    ok: boolean;
    code: string;
    data?: Record<string, unknown>;
  };
  return { exitCode, json };
}

async function rpcToolCall<T = Record<string, unknown>>(
  server: PcosMcpServer,
  id: number,
  name: string,
  args: Record<string, unknown>
): Promise<T> {
  const resp = await server.handleJsonRpc({
    jsonrpc: '2.0',
    id,
    method: 'tools/call',
    params: { name, arguments: args },
  });
  assert.ok(resp && !resp.error, `JSON-RPC ${name} failed: ${JSON.stringify(resp?.error)}`);
  const result = resp.result as { content?: { text?: string }[]; structuredContent?: T };
  if (result.structuredContent) return result.structuredContent;
  return JSON.parse(result.content?.[0]?.text ?? '{}') as T;
}

function walkFiles(dir: string): string[] {
  const out: string[] = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walkFiles(full));
    else if (ent.isFile()) out.push(full);
  }
  return out;
}

test('Real-project full-lifecycle E2E drill (Bootstrap -> PRD/ADR -> Librarian -> AST -> Pref Undo -> Unmount)', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-lifecycle-e2e-'));
  const palaceDir = path.join(root, 'palace');
  const ring2Dir = path.join(root, 'ring2-ref-pack');
  const repoDir = path.join(root, 'demo-edge-gateway');
  const hostGemini = path.join(root, 'hosts', 'antigravity', 'GEMINI.md');
  const hostClaude = path.join(root, 'hosts', 'claude', 'CLAUDE.md');
  const hostWindsurf = path.join(root, 'hosts', 'windsurf', '.windsurfrules');

  try {
    // 1. Bootstrap: pcos init + Ring 2 RO mount + temp Git repo + pcos bootstrap
    const initOut = await cliJson(['init', palaceDir, '--json'], root);
    assert.equal(initOut.exitCode, 0);

    fs.mkdirSync(ring2Dir, { recursive: true });
    fs.writeFileSync(
      path.join(ring2Dir, 'ref-gateway-spec.md'),
      [
        '---',
        'id: ref-gateway-spec',
        'type: reference',
        'title: Edge Gateway Reference Spec',
        'status: active',
        'updated: 2026-12-03',
        'summary: Read-only reference spec for edge gateway telemetry.',
        'tags: [gateway, reference]',
        '---',
        '# Edge Gateway Reference Spec',
        '',
        'Read-only reference specification.',
        '',
      ].join('\n'),
      'utf8'
    );
    const mountOut = await cliJson(
      ['mount', 'add', '--id', 'ref-pack', '--path', ring2Dir, '--mode', 'ro', '--visibility', 'personal', '--palace', palaceDir, '--json'],
      root
    );
    assert.equal(mountOut.exitCode, 0);

    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.mkdirSync(path.dirname(hostGemini), { recursive: true });
    fs.mkdirSync(path.dirname(hostClaude), { recursive: true });
    fs.mkdirSync(path.dirname(hostWindsurf), { recursive: true });
    fs.writeFileSync(hostGemini, '# Antigravity Host\n', 'utf8');
    fs.writeFileSync(hostClaude, '# Claude Host\n', 'utf8');
    fs.writeFileSync(hostWindsurf, '# Windsurf Host\n', 'utf8');

    const localYamlPath = path.join(palaceDir, '.pcos', 'local.yaml');
    const esc = (p: string) => p.replace(/\\/g, '\\\\');
    const localExisting = fs.readFileSync(localYamlPath, 'utf8');
    fs.writeFileSync(
      localYamlPath,
      [
        localExisting.trimEnd(),
        'host_targets:',
        `  antigravity: "${esc(hostGemini)}"`,
        `  claude-code: "${esc(hostClaude)}"`,
        `  windsurf: "${esc(hostWindsurf)}"`,
        '',
      ].join('\n'),
      'utf8'
    );

    execFileSync('git', ['init', '-b', 'main'], { cwd: repoDir, stdio: 'ignore' });
    const controllerPath = path.join(repoDir, 'src', 'controller.ts');
    fs.writeFileSync(
      controllerPath,
      [
        'export function dispatchTelemetryBatch(batchSize: number, dryRun: boolean): number {',
        '  return dryRun ? 0 : batchSize;',
        '}',
        '',
      ].join('\n'),
      'utf8'
    );

    const bootOut = await cliJson(
      ['bootstrap', '--repo', repoDir, '--palace', palaceDir, '--kit', 'software-engineering', '--slug', 'demo-edge-gateway', '--json'],
      root
    );
    assert.equal(bootOut.exitCode, 0);
    assert.equal(fs.existsSync(path.join(repoDir, '.agents', 'PROFILE.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '70-Projects', 'demo-edge-gateway', 'PROJECT_STATE.md')), true);
    assert.equal(fs.existsSync(path.join(repoDir, '.githooks', 'commit-msg')), true);
    const kitMirrorDir = path.join(repoDir, '.agents', 'kits', 'software-engineering');
    for (const f of walkFiles(kitMirrorDir)) {
      assert.equal(fs.lstatSync(f).isSymbolicLink(), false);
    }
    const drift = checkRing3Workspace({
      sourceDir: path.join(REPO_ROOT, 'kits', 'software-engineering'),
      workspaceRoot: repoDir,
      targetSubdir: 'kits/software-engineering',
    });
    assert.equal(drift.clean, true);

    const repoFilesBeforeMemory = new Set(walkFiles(repoDir));

    const server = PcosMcpServer.open({
      palaceRoot: palaceDir,
      curatorOptions: { enableWatcher: false, defaultRepoRoot: repoDir },
      kitRoots: [path.join(REPO_ROOT, 'kits')],
    });
    try {
      // 2. Cyclic PRD <-> ADR Backflow via pcos_propose + pcos_run
      const prdRes = await rpcToolCall<{ status: string; doc_key: string }>(server, 1, 'pcos_propose', {
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'prd-demo-gateway',
          type: 'prd',
          title: 'Demo Edge Gateway PRD',
          status: 'active',
          updated: '2026-12-03',
          summary: 'PRD for deterministic telemetry batching.',
          tags: ['prd', 'gateway'],
        },
        body: '# Demo Edge Gateway PRD\n\nBatch size default is 32.\n',
      });
      assert.equal(prdRes.status, 'applied', JSON.stringify(prdRes));

      const adrRes = await rpcToolCall<{ status: string; doc_key: string }>(server, 2, 'pcos_propose', {
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'adr-001-batch',
          type: 'adr',
          title: 'ADR 001 Bounded Batch Size',
          status: 'active',
          updated: '2026-12-03',
          summary: 'Bound batch size to 64 to keep latency predictable.',
          tags: ['adr', 'gateway'],
          caused_by: ['ring0:prd-demo-gateway'],
        },
        body: '# ADR 001\n\nBackflow to [[ring0:prd-demo-gateway]].\n',
      });
      assert.equal(adrRes.status, 'applied', JSON.stringify(adrRes));

      const runRes = await rpcToolCall<{ exit_code: number; stdout: string }>(server, 3, 'pcos_run', {
        tool_id: 'software-engineering/adr-backflow-check',
        args: { root_dir: palaceDir },
      });
      assert.equal(runRes.exit_code, 0, JSON.stringify(runRes));

      // 3. Dual-Brain Librarian + AI Quarantine + Optimistic-Lock Promotion
      const incomingNote = path.join(palaceDir, '05-Inbox', 'incoming', 'field-note.md');
      fs.writeFileSync(
        incomingNote,
        '# Gateway Field Note\n\nObserved packet burst under cold boot.\n',
        'utf8'
      );
      const hookOut = await handleHookInvocation('PreInvocation', { palaceRoot: palaceDir, budgetMs: 5 });
      assert.ok('injectSteps' in hookOut && Array.isArray(hookOut.injectSteps) && hookOut.injectSteps.length >= 1);

      const ingestOut = await cliJson(
        ['ingest', incomingNote, '--type', 'research', '--auto', '--palace', palaceDir, '--json'],
        root
      );
      assert.equal(ingestOut.exitCode, 0, JSON.stringify(ingestOut));
      assert.equal(fs.existsSync(path.join(palaceDir, '50-Research', 'field-note.md')), true);

      const aiRule = await rpcToolCall<{ status: string; doc_key: string; new_sha256?: string }>(
        server,
        4,
        'pcos_propose',
        {
          op: 'create',
          source_channel: 'ai_distilled',
          frontmatter: {
            id: 'rule-bounded-batch-flush',
            type: 'domain',
            title: 'Bounded Batch Flush Principle',
            status: 'active',
            updated: '2026-12-03',
            summary: 'Always bound queue flush batch sizes to avoid tail-latency spikes.',
            tags: ['architecture', 'batching'],
          },
          body: '# Bounded Batch Flush Principle\n\nCap batch flush sizes consistently.\n',
        }
      );
      assert.equal(aiRule.status, 'quarantined_inbox', JSON.stringify(aiRule));
      assert.ok(fs.existsSync(path.join(palaceDir, '05-Inbox', 'rule-bounded-batch-flush.md')));

      const promoted = await rpcToolCall<{ dry_run: boolean; results: { status: string; sha256?: string }[] }>(
        server,
        5,
        'pcos_curate',
        {
          action: 'move',
          target_id: aiRule.doc_key,
          expected_sha256: aiRule.new_sha256!,
          destination_zone: '80-Domains',
          dry_run: false,
        }
      );
      assert.equal(promoted.dry_run, false);
      assert.equal(fs.existsSync(path.join(palaceDir, '80-Domains', 'rule-bounded-batch-flush.md')), true);

      // 4. Code-Anchored Memory & AST Freshness (fresh -> stale -> supersede)
      const fp1 = extractSymbolFingerprint(repoDir, 'src/controller.ts#dispatchTelemetryBatch');
      assert.ok(fp1);
      const anchor1 = toCodeAnchor('default', fp1);
      const memRes = await rpcToolCall<{ status: string; doc_key: string; new_sha256?: string }>(
        server,
        6,
        'pcos_propose',
        {
          op: 'create',
          source_channel: 'verified_code_memory',
          auto_confirm: true,
          frontmatter: {
            id: 'mem-dispatch-batch',
            type: 'memory',
            title: 'dispatchTelemetryBatch Dry-Run Behavior',
            status: 'active',
            updated: '2026-12-03',
            summary: 'dispatchTelemetryBatch returns 0 when dryRun is true.',
            tags: ['memory', 'gateway'],
            code_anchors: [anchor1],
          },
          body: '# dispatchTelemetryBatch\n\nVerified in src/controller.ts#dispatchTelemetryBatch: before fix returned batchSize, after fix returns 0 when dryRun is true.\n',
        }
      );
      assert.equal(memRes.status, 'applied', JSON.stringify(memRes));
      assert.deepEqual(new Set(walkFiles(repoDir)), repoFilesBeforeMemory);

      const inspectFresh = await rpcToolCall<{ anchor_freshness?: { status?: string }[] }>(server, 7, 'pcos_inspect', {
        id: memRes.doc_key,
      });
      assert.equal(inspectFresh.anchor_freshness?.[0]?.status, 'fresh', JSON.stringify(inspectFresh));

      fs.writeFileSync(
        controllerPath,
        [
          'export function dispatchTelemetryBatch(batchSize: number, dryRun: boolean, priority: number): number {',
          '  return dryRun ? 0 : batchSize + priority;',
          '}',
          '',
        ].join('\n'),
        'utf8'
      );
      const inspectStale = await rpcToolCall<{ anchor_freshness?: { status?: string }[] }>(server, 8, 'pcos_inspect', {
        id: memRes.doc_key,
      });
      assert.equal(inspectStale.anchor_freshness?.[0]?.status, 'stale', JSON.stringify(inspectStale));

      const fp2 = extractSymbolFingerprint(repoDir, 'src/controller.ts#dispatchTelemetryBatch');
      assert.ok(fp2);
      const anchor2 = toCodeAnchor('default', fp2);
      const supRes = await rpcToolCall<{ status: string; doc_key: string }>(server, 9, 'pcos_propose', {
        op: 'supersede',
        source_channel: 'verified_code_memory',
        auto_confirm: true,
        target_id: memRes.doc_key,
        supersedes_id: memRes.doc_key,
        expected_sha256: memRes.new_sha256!,
        frontmatter: {
          id: 'mem-dispatch-batch-v2',
          type: 'memory',
          title: 'dispatchTelemetryBatch Priority Signature',
          status: 'active',
          updated: '2026-12-03',
          summary: 'dispatchTelemetryBatch now accepts priority parameter.',
          tags: ['memory', 'gateway'],
          code_anchors: [anchor2],
        },
        body: '# dispatchTelemetryBatch v2\n\nVerified in src/controller.ts#dispatchTelemetryBatch: before v2 omitted priority, after v2 adds priority parameter.\n',
      });
      assert.equal(supRes.status, 'applied', JSON.stringify(supRes));
      const inspectV2 = await rpcToolCall<{ anchor_freshness?: { status?: string }[] }>(server, 10, 'pcos_inspect', {
        id: 'ring0:mem-dispatch-batch-v2',
      });
      assert.equal(inspectV2.anchor_freshness?.[0]?.status, 'fresh', JSON.stringify(inspectV2));

      // 5. Preference Capture, Multi-Host Sync & <=1s Rollback
      const prefRes = await rpcToolCall<{ status: string; undo_id?: string }>(server, 11, 'pcos_propose', {
        op: 'create',
        source_channel: 'explicit_preference',
        frontmatter: {
          id: 'pref-concise-tables',
          type: 'preference',
          title: 'Use Concise Markdown Tables',
          status: 'active',
          updated: '2026-12-03',
          summary: 'Prefer concise Markdown tables for parameter comparisons.',
          tags: ['preference', 'style'],
        },
        body: 'Prefer concise Markdown tables for parameter comparisons.\n',
      });
      assert.equal(prefRes.status, 'applied', JSON.stringify(prefRes));
      assert.ok(prefRes.undo_id);
      assert.ok(fs.readFileSync(hostClaude, 'utf8').includes('Use Concise Markdown Tables'));
      assert.ok(fs.readFileSync(hostWindsurf, 'utf8').length <= WINDSURF_MAX_CHARS);

      const syncCheck = await cliJson(['sync', '--check', '--palace', palaceDir, '--json'], root);
      assert.equal(syncCheck.exitCode, 0);

      const undoT0 = performance.now();
      const undoOut = await cliJson(['undo-pref', prefRes.undo_id!, '--palace', palaceDir, '--json'], root);
      const undoMs = performance.now() - undoT0;
      assert.equal(undoOut.exitCode, 0);
      assert.ok(undoMs <= 1000, `Expected <=1000ms undo-pref, got ${undoMs.toFixed(1)}ms`);
      assert.equal(fs.readFileSync(hostClaude, 'utf8').includes('Use Concise Markdown Tables'), false);

      // 6. Health Audit, 30-Day Soft Delete & Clean Ring 2 Unmount
      const doctorOut = await cliJson(['doctor', '--palace', palaceDir, '--json'], root);
      assert.equal(doctorOut.exitCode, 0);
      const statsOut = await cliJson(['stats', '--palace', palaceDir, '--json'], root);
      assert.equal(statsOut.exitCode, 0);

      const retDoc = await rpcToolCall<{ sha256: string }>(server, 12, 'pcos_inspect', {
        id: 'ring0:prd-demo-gateway',
      });
      await rpcToolCall(server, 13, 'pcos_curate', {
        action: 'retire',
        target_id: 'ring0:prd-demo-gateway',
        expected_sha256: retDoc.sha256,
        retire_mode: 'trash',
        dry_run: false,
      });
      assert.ok(listTrashEntries(palaceDir).length >= 1);
    } finally {
      server.close();
    }

    const unmountOut = await cliJson(['unmount', 'ref-pack', '--palace', palaceDir, '--json'], root);
    assert.equal(unmountOut.exitCode, 0);
    const searchAfterUnmount = await cliJson(
      ['search', 'Edge Gateway Reference Spec', '--mount', 'ref-pack', '--palace', palaceDir, '--json'],
      root
    );
    assert.equal(searchAfterUnmount.exitCode, 0);
    const searchResults = (searchAfterUnmount.json.data?.['results'] as unknown[] | undefined) ?? [];
    assert.equal(searchResults.length, 0);
    assert.ok(fs.existsSync(path.join(ring2Dir, 'ref-gateway-spec.md')));
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
