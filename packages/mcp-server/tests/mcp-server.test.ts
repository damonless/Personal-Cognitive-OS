import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { describe, it } from 'node:test';
import {
  MCP_TOOL_NAMES,
  loadFrozenSchema,
  validateAgainstSchema,
  validateMcpToolOutput,
  type CodeAnchor,
} from '@pcos/contracts';
import { extractSymbolFingerprint } from '@pcos/anchor-ast';
import {
  PCOS_MCP_TOOLS,
  PcosMcpServer,
} from '@pcos/mcp-server';
import { computeSha256, stringifyPcosYaml } from '@pcos/palace-fs';
import { listGateEvents, listRecallEvents } from '@pcos/telemetry';

function makeTempPalace(): { root: string; repoRoot: string; geminiPath: string; assetsDir: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-test-'));
  const root = path.join(base, 'palace');
  const repoRoot = path.join(base, 'repo');
  const assetsDir = path.join(base, 'assets');
  const geminiPath = path.join(base, 'GEMINI.md');

  for (const zone of ['00-Atlas', '05-Inbox', '10-Self', '50-Research', '70-Projects', '80-Domains', '90-Capabilities', '99-Archive']) {
    fs.mkdirSync(path.join(root, zone), { recursive: true });
  }
  fs.mkdirSync(path.join(root, '.pcos'), { recursive: true });
  fs.mkdirSync(path.join(root, '70-Projects', 'demo', 'memories'), { recursive: true });
  fs.mkdirSync(path.join(repoRoot, 'src'), { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(assetsDir, 'spec.pdf'), 'pdf-stub', 'utf8');
  fs.writeFileSync(geminiPath, '# Global Host Rules\n', 'utf8');

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    stringifyPcosYaml({
      schema_version: 1,
      palace_id: 'mcp-test-palace',
      owner_ring: 'ring-0',
      asset_policy: {
        employer_allowed_schemes: ['local', 'feishu'],
        personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
        public_allowed_schemes: ['local', 'feishu', 'gdrive'],
        max_git_file_bytes: 2097152,
      },
      mounts: [],
      indexing: {
        auto_hydrate_human_notes: true,
        strict_validate_agent_writes: true,
        trash_retention_days: 30,
        decay_audit_days: 180,
        lazy_sync_budget_ms: 5,
      },
    }),
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, '.pcos', 'local.yaml'),
    stringifyPcosYaml({
      schema_version: 1,
      machine_id: 'test-win-node',
      bindings: {
        ASSETS_ROOT: assetsDir,
      },
      host_targets: {
        antigravity: geminiPath,
      },
    }),
    'utf8'
  );

  return { root, repoRoot, geminiPath, assetsDir };
}

function writeCard(
  palaceRoot: string,
  relPath: string,
  fm: Record<string, unknown>,
  body: string
): string {
  const abs = path.join(palaceRoot, relPath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const text = `---\n${stringifyPcosYaml(fm, { frontmatterOrder: true })}---\n\n${body}`;
  fs.writeFileSync(abs, text, 'utf8');
  return computeSha256(text);
}

describe('@pcos/mcp-server 5-tool Meta-MCP', () => {
  it('exposes strictly 5 orthogonal tools matching mcp-tools.schema.json and rejects 6th tool', async () => {
    const { root } = makeTempPalace();
    try {
      const server = PcosMcpServer.open({ palaceRoot: root });
      try {
        assert.equal(PCOS_MCP_TOOLS.length, 5);
        assert.deepEqual(
          server.listTools().map((t) => t.name),
          [...MCP_TOOL_NAMES]
        );
        const sampleEnvelope = {
          tool_count: 5,
          tools: {
            pcos_search: {
              input: { level: 'L0' },
              output: { level: 'L0', token_estimate: 10, lazy_sync_ms: 1, results: [] },
            },
            pcos_inspect: {
              input: { id: 'ring0:sample' },
              output: { doc_key: 'ring0:sample', rel_path: '50-Research/sample.md', sha256: 'a'.repeat(64), token_estimate: 10, content: 'ok' },
            },
            pcos_run: {
              input: { tool_id: 'math/double', args: { n: 1 } },
              output: { tool_id: 'math/double', exit_code: 0, self_test_verified: true, duration_ms: 5, stdout: '2', truncated: false },
            },
            pcos_propose: {
              input: { op: 'create', source_channel: 'human_fed' },
              output: { status: 'pending_confirmation', gate_verdict: { passed: true, blocked_by: [], warnings: [] } },
            },
            pcos_curate: {
              input: { action: 'health_score' },
              output: { action: 'health_score', dry_run: true, summary: 'ok' },
            },
          },
        };
        const check = validateAgainstSchema(loadFrozenSchema('mcpTools'), sampleEnvelope);
        assert.equal(check.ok, true, JSON.stringify(check.issues));

        const listRes = await server.handleJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
        assert.ok(listRes && 'result' in listRes);
        const tools = (listRes.result as { tools: unknown[] }).tools;
        assert.equal(tools.length, 5);

        const sixthToolRes = await server.handleJsonRpc({
          jsonrpc: '2.0',
          id: 2,
          method: 'tools/call',
          params: { name: 'pcos_compact', arguments: {} },
        });
        assert.equal(sixthToolRes?.error?.code, -32602);
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('handles pcos_search L0/L1 within token budgets and resolves L1 assets', async () => {
    const { root } = makeTempPalace();
    try {
      writeCard(
        root,
        '50-Research/ocp-study.md',
        {
          id: 'ocp-study',
          type: 'research',
          title: 'Overcurrent Protection OCP Study',
          status: 'active',
          updated: '2026-12-03',
          summary: 'Summary of OCP threshold and blanking time.',
          tags: ['ocp', 'protection'],
          asset_refs: ['local://${ASSETS_ROOT}/spec.pdf'],
        },
        '# Overview\n\nOCP trips when current exceeds limit.\n'
      );

      const server = PcosMcpServer.open({ palaceRoot: root });
      try {
        const l0 = await server.callTool('pcos_search', { level: 'L0', query: 'OCP' });
        assert.equal(validateMcpToolOutput('pcos_search', l0).ok, true);
        assert.ok(l0.token_estimate <= 500);
        assert.equal(l0.results.length, 1);

        const l1 = await server.callTool('pcos_search', { level: 'L1', query: 'OCP' });
        assert.equal(validateMcpToolOutput('pcos_search', l1).ok, true);
        assert.ok(l1.token_estimate <= 2000);
        const hit = l1.results[0] as Record<string, unknown>;
        const assets = hit['resolved_assets'] as { status: string; scheme: string }[];
        assert.equal(assets[0]?.scheme, 'local');
        assert.equal(assets[0]?.status, 'resolved');

        const invalidL1 = await server.callTool('pcos_search', { level: 'L1' });
        assert.equal(validateMcpToolOutput('pcos_search', invalidL1).ok, true);
        assert.equal(invalidL1.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
        assert.ok(listRecallEvents(server.context.curator.context.telemetry).length >= 2);
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('handles pcos_inspect section/line slicing, sha256, AST drift warning, and 1500-token cap', async () => {
    const { root, repoRoot } = makeTempPalace();
    try {
      const tsFile = path.join(repoRoot, 'src', 'calc.ts');
      fs.writeFileSync(tsFile, 'export function computeOcp(limit: number): number {\n  return limit * 2;\n}\n', 'utf8');
      const fp = extractSymbolFingerprint(repoRoot, 'src/calc.ts#computeOcp');
      assert.ok(fp);
      const anchor: CodeAnchor = {
        repo_id: 'default',
        file: 'src/calc.ts',
        symbol: 'computeOcp',
        line_start: fp.start_line,
        line_end: fp.end_line,
        signature_hash: fp.ast_hash,
      };

      const bigLines = Array.from({ length: 160 }, (_, i) => `Line ${i + 1}: detailed cognitive payload text for budget cap verification.`);
      const expectedSha = writeCard(
        root,
        '70-Projects/demo/memories/ocp-code-mem.md',
        {
          id: 'ocp-code-mem',
          type: 'memory',
          title: 'Compute OCP Anchor Memory',
          status: 'active',
          updated: '2026-12-03',
          summary: 'Anchored to computeOcp in src/calc.ts.',
          code_anchors: [anchor],
          asset_refs: ['local://${ASSETS_ROOT}/spec.pdf'],
        },
        ['# Summary', 'Short intro.', '', '# Details', ...bigLines].join('\n')
      );

      const server = PcosMcpServer.open({
        palaceRoot: root,
        curatorOptions: { defaultRepoRoot: repoRoot },
      });
      try {
        const sliced = await server.callTool('pcos_inspect', {
          id: 'ring0:ocp-code-mem',
          section: 'Summary',
          line_range: { start: 1, end: 2 },
        });
        assert.equal(validateMcpToolOutput('pcos_inspect', sliced).ok, true);
        assert.equal(sliced.sha256, expectedSha);
        assert.equal(sliced.anchor_freshness?.[0]?.status, 'fresh');
        assert.equal(sliced.resolved_assets?.[0]?.status, 'resolved');
        assert.match(sliced.content, /# Summary/);

        // Mutate function signature to trigger stale detection + gate_events warning
        fs.writeFileSync(
          tsFile,
          'export function computeOcp(limit: number, scale: number): number {\n  return limit * scale;\n}\n',
          'utf8'
        );
        const staleOut = await server.callTool('pcos_inspect', { id: 'ring0:ocp-code-mem' });
        assert.equal(validateMcpToolOutput('pcos_inspect', staleOut).ok, true);
        assert.equal(staleOut.anchor_freshness?.[0]?.status, 'stale');
        assert.ok(staleOut.token_estimate <= 1500);
        assert.match(staleOut.content, /AST Freshness Warning/);
        assert.ok(
          listGateEvents(server.context.curator.context.telemetry).some((e) => e.gate_name === 'anchor-ast' && e.verdict === 'warn')
        );

        const missingSec = await server.callTool('pcos_inspect', { id: 'ring0:ocp-code-mem', section: 'NonExistent' });
        assert.equal(missingSec.error?.code, 'PCOS_ERR_NOT_FOUND');
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('handles pcos_run sandboxed micro-tools and self-test failures', async () => {
    const { root, repoRoot } = makeTempPalace();
    try {
      const okTool = path.join(repoRoot, 'ok-tool.mjs');
      const badTool = path.join(repoRoot, 'bad-tool.mjs');
      fs.writeFileSync(
        okTool,
        [
          "if (process.argv.includes('--self-test')) process.exit(0);",
          "const args = JSON.parse(process.argv[2] || '{}');",
          "process.stdout.write(JSON.stringify({ doubled: Number(args.n || 0) * 2 }));",
        ].join('\n'),
        'utf8'
      );
      fs.writeFileSync(
        badTool,
        "if (process.argv.includes('--self-test')) { process.stderr.write('self-test boom'); process.exit(2); }\n",
        'utf8'
      );

      const server = PcosMcpServer.open({
        palaceRoot: root,
        registeredTools: [
          { id: 'math/double', kind: 'tool', runtime: 'node', entrypoint: okTool, rootDir: repoRoot, selfTestArg: '--self-test' },
          { id: 'broken/tool', kind: 'tool', runtime: 'node', entrypoint: badTool, rootDir: repoRoot, selfTestArg: '--self-test' },
        ],
      });
      try {
        const okRes = await server.callTool('pcos_run', { tool_id: 'math/double', args: { n: 21 } });
        assert.equal(validateMcpToolOutput('pcos_run', okRes).ok, true);
        assert.equal(okRes.exit_code, 0);
        assert.equal(okRes.self_test_verified, true);
        assert.deepEqual(JSON.parse(okRes.stdout), { doubled: 42 });

        const missing = await server.callTool('pcos_run', { tool_id: 'no/such-tool', args: {} });
        assert.equal(missing.error?.code, 'PCOS_ERR_NOT_FOUND');

        const badRes = await server.callTool('pcos_run', { tool_id: 'broken/tool', args: {} });
        assert.equal(badRes.error?.code, 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED');
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('handles pcos_propose and pcos_curate 5-state evolution and preference undo', async () => {
    const { root, geminiPath } = makeTempPalace();
    try {
      const server = PcosMcpServer.open({ palaceRoot: root });
      try {
        // 1. human_fed confirmation flow + auto_confirm
        const pending = await server.callTool('pcos_propose', {
          op: 'create',
          source_channel: 'human_fed',
          frontmatter: { id: 'note-alpha', type: 'note', title: 'Alpha Note', summary: 'First note summary.' },
          body: '# Alpha\n\nInitial body.\n',
        });
        assert.equal(validateMcpToolOutput('pcos_propose', pending).ok, true);
        assert.equal(pending.status, 'pending_confirmation');
        assert.ok(pending.catalog_card?.target_rel_path);

        const created = await server.callTool('pcos_propose', {
          op: 'create',
          source_channel: 'human_fed',
          auto_confirm: true,
          frontmatter: { id: 'note-alpha', type: 'note', title: 'Alpha Note', summary: 'First note summary.' },
          body: '# Alpha\n\nInitial body.\n',
        });
        assert.equal(created.status, 'applied');
        assert.ok(created.new_sha256);

        // 2. Conflict sha256 on update
        const conflict = await server.callTool('pcos_propose', {
          op: 'update',
          source_channel: 'human_fed',
          target_id: 'ring0:note-alpha',
          expected_sha256: 'f'.repeat(64),
          body: '# Alpha\n\nConflicting edit.\n',
        });
        assert.equal(conflict.status, 'rejected');
        assert.equal(conflict.error?.code, 'PCOS_ERR_CONFLICT_SHA256');

        // 3. explicit_preference + host sync + undo_pref
        const pref = await server.callTool('pcos_propose', {
          op: 'create',
          source_channel: 'explicit_preference',
          frontmatter: {
            id: 'pref-concise-reply',
            type: 'preference',
            title: 'Concise Replies',
            summary: 'Keep engineering replies concise and bulleted.',
          },
          body: 'Always keep technical answers concise.\n',
        });
        assert.equal(pref.status, 'applied');
        assert.ok(pref.undo_id);
        assert.match(fs.readFileSync(geminiPath, 'utf8'), /PCOS-MANAGED-BEGIN/);

        const undone = await server.callTool('pcos_curate', {
          action: 'undo_pref',
          undo_id: pref.undo_id,
          dry_run: false,
        });
        assert.equal(validateMcpToolOutput('pcos_curate', undone).ok, true);
        assert.doesNotMatch(fs.readFileSync(geminiPath, 'utf8'), /Always keep technical answers concise/);

        // 4. health_score
        const health = await server.callTool('pcos_curate', { action: 'health_score' });
        assert.equal(validateMcpToolOutput('pcos_curate', health).ok, true);
        assert.match(health.summary, /Palace health score/);
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('streams initialize, tools/list, and tools/call over NDJSON and Content-Length stdio framing', async () => {
    const { root } = makeTempPalace();
    try {
      const server = PcosMcpServer.open({ palaceRoot: root });
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks: string[] = [];
      output.on('data', (d: Buffer | string) => chunks.push(d.toString('utf8')));
      const transport = server.attachStdio(input, output);

      try {
        const initReq = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05' } });
        input.write(`${initReq}\n`);
        const notify = JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' });
        input.write(`${notify}\n`);
        const listBody = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
        input.write(`Content-Length: ${Buffer.byteLength(listBody, 'utf8')}\r\n\r\n${listBody}`);

        await new Promise((r) => setTimeout(r, 60));
        const combined = chunks.join('');
        assert.match(combined, /"serverInfo":\{"name":"pcos-mcp-server"/);
        assert.match(combined, /Content-Length:\s*\d+/);
        assert.match(combined, /"pcos_curate"/);
      } finally {
        transport.close();
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('drains in-flight tools/list before invoking onEnd once and cleans up all stdio listeners on close', async () => {
    const { root } = makeTempPalace();
    try {
      const server = PcosMcpServer.open({ palaceRoot: root });
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks: string[] = [];
      output.on('data', (d: Buffer | string) => chunks.push(d.toString('utf8')));

      let endCalls = 0;
      let sawToolsBeforeEnd = false;
      let resolveEnd!: () => void;
      const ended = new Promise<void>((resolve) => {
        resolveEnd = resolve;
      });

      const transport = server.attachStdio(input, output, {
        onEnd: () => {
          endCalls += 1;
          sawToolsBeforeEnd = chunks.join('').includes('"pcos_curate"');
          transport.close();
          resolveEnd();
        },
      });

      try {
        input.write(`${JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' })}\n`);
        input.end();

        await Promise.race([
          ended,
          new Promise((_, reject) => setTimeout(() => reject(new Error('onEnd timed out')), 3000)),
        ]);
        assert.equal(sawToolsBeforeEnd, true);
        assert.equal(endCalls, 1);

        input.emit('close');
        await new Promise((r) => setTimeout(r, 20));
        assert.equal(endCalls, 1);
        for (const evt of ['data', 'end', 'close', 'error'] as const) {
          assert.equal(input.listenerCount(evt), 0, `Expected 0 listeners for "${evt}" after close()`);
        }

        const input2 = new PassThrough();
        let leakedEndCalls = 0;
        const transport2 = server.attachStdio(input2, new PassThrough(), {
          onEnd: () => {
            leakedEndCalls += 1;
          },
        });
        input2.write(`${JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
        input2.end();
        transport2.close();
        await new Promise((r) => setTimeout(r, 30));
        assert.equal(leakedEndCalls, 0);
        for (const evt of ['data', 'end', 'close', 'error'] as const) {
          assert.equal(input2.listenerCount(evt), 0, `Expected 0 listeners for "${evt}" after immediate close()`);
        }
      } finally {
        transport.close();
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('skips queued frames after transport.close() and server.close() without emitting database is not open', async () => {
    const { root } = makeTempPalace();
    try {
      const server = PcosMcpServer.open({ palaceRoot: root });
      const input = new PassThrough();
      const output = new PassThrough();
      const chunks: string[] = [];
      output.on('data', (d: Buffer | string) => chunks.push(d.toString('utf8')));
      const transport = server.attachStdio(input, output);
      const req1 = JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'pcos_search', arguments: { level: 'L0' } } });
      const req2 = JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'pcos_search', arguments: { level: 'L1', query: 'demo' } } });
      input.write(`${req1}\n${req2}\n`);
      transport.close();
      server.close();
      await new Promise((r) => setTimeout(r, 40));
      const combined = chunks.join('');
      assert.equal(combined.includes('database is not open'), false, `Unexpected closed-DB error: ${combined}`);
      assert.equal(combined, '');
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('auto-registers palace 90-Capabilities/tools manifests for pcos_run unless disabled', async () => {
    const { root } = makeTempPalace();
    try {
      const toolDir = path.join(root, '90-Capabilities', 'tools', 'demo-calc');
      fs.mkdirSync(toolDir, { recursive: true });
      fs.writeFileSync(
        path.join(toolDir, 'manifest.json'),
        JSON.stringify({
          id: 'demo-calc',
          l0_summary: 'Demo calculator tool',
          runtime: 'node',
          entry_script: 'run.mjs',
          timeout_ms: 5000,
        }),
        'utf8'
      );
      fs.writeFileSync(
        path.join(toolDir, 'run.mjs'),
        `if (process.argv.includes('--self-test')) process.exit(0);\nconst args = JSON.parse(process.argv[2] || '{}');\nprocess.stdout.write(String((args.a || 0) + (args.b || 0)));\n`,
        'utf8'
      );

      const server = PcosMcpServer.open({ palaceRoot: root });
      try {
        const res = await server.callTool('pcos_run', {
          tool_id: 'demo-calc',
          args: { a: 7, b: 5 },
        });
        assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);
        assert.equal(res.exit_code, 0);
        assert.equal(res.self_test_verified, true);
        assert.equal(res.stdout, '12');
      } finally {
        server.close();
      }

      const disabledServer = PcosMcpServer.open({ palaceRoot: root, loadPalaceTools: false });
      try {
        const disabledRes = await disabledServer.callTool('pcos_run', {
          tool_id: 'demo-calc',
          args: { a: 1, b: 2 },
        });
        assert.equal(disabledRes.error?.code, 'PCOS_ERR_NOT_FOUND');
      } finally {
        disabledServer.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('discovers newly added 90-Capabilities/tools at runtime without MCP restart and keeps loadPalaceTools:false disabled (DEF-008)', async () => {
    const { root } = makeTempPalace();
    try {
      // Server opens BEFORE 90-Capabilities/tools exists
      const server = PcosMcpServer.open({ palaceRoot: root });
      const disabledServer = PcosMcpServer.open({ palaceRoot: root, loadPalaceTools: false });
      try {
        const lateDir = path.join(root, '90-Capabilities', 'tools', 'late-mul');
        fs.mkdirSync(lateDir, { recursive: true });
        fs.writeFileSync(
          path.join(lateDir, 'manifest.json'),
          JSON.stringify({ id: 'late-mul', runtime: 'node', entrypoint: 'run.mjs', self_test_arg: '--self-test' }),
          'utf8'
        );
        fs.writeFileSync(
          path.join(lateDir, 'run.mjs'),
          `if (process.argv.includes('--self-test')) process.exit(0);\nconst args = JSON.parse(process.argv[2] || '{}');\nprocess.stdout.write(String((args.a || 0) * (args.b || 0)));\n`,
          'utf8'
        );

        const okRes = await server.callTool('pcos_run', { tool_id: 'late-mul', args: { a: 6, b: 7 } });
        assert.equal(validateMcpToolOutput('pcos_run', okRes).ok, true);
        assert.equal(okRes.exit_code, 0);
        assert.equal(okRes.self_test_verified, true);
        assert.equal(okRes.stdout, '42');

        const disRes = await disabledServer.callTool('pcos_run', { tool_id: 'late-mul', args: { a: 6, b: 7 } });
        assert.equal(disRes.error?.code, 'PCOS_ERR_NOT_FOUND');
      } finally {
        server.close();
        disabledServer.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });

  it('soft-prefers active defaultRepoRoot without blocking cross-repo memories unless repo_id is explicit (DEF-020)', async () => {
    const { root, repoRoot } = makeTempPalace();
    try {
      const repoAlphaDir = path.join(path.dirname(repoRoot), 'repo-alpha');
      const repoBetaDir = path.join(path.dirname(repoRoot), 'repo-beta');
      fs.mkdirSync(repoAlphaDir, { recursive: true });
      fs.mkdirSync(repoBetaDir, { recursive: true });

      writeCard(
        root,
        '70-Projects/repo-alpha/memories/alpha-thermal.md',
        {
          id: 'alpha-thermal',
          type: 'memory',
          title: 'Thermal Guard Threshold',
          status: 'active',
          updated: '2026-12-20',
          summary: 'Thermal guard threshold in repo-alpha.',
          code_anchors: [{ repo_id: 'repo-alpha', file: 'src/thermal.ts', symbol: 'checkThermal' }],
        },
        '# Thermal Guard\n\nThermal guard threshold notes.\n'
      );
      writeCard(
        root,
        '70-Projects/repo-beta/memories/beta-thermal.md',
        {
          id: 'beta-thermal',
          type: 'memory',
          title: 'Thermal Guard Threshold',
          status: 'active',
          updated: '2026-12-20',
          summary: 'Thermal guard threshold in repo-beta.',
          code_anchors: [{ repo_id: 'repo-beta', file: 'src/thermal.ts', symbol: 'checkThermal' }],
        },
        '# Thermal Guard\n\nThermal guard threshold notes.\n'
      );

      const server = PcosMcpServer.open({
        palaceRoot: root,
        curatorOptions: {
          repoRoots: { 'repo-alpha': repoAlphaDir, 'repo-beta': repoBetaDir },
          defaultRepoRoot: repoAlphaDir,
        },
      });
      try {
        const globalRes = await server.callTool('pcos_search', { level: 'L1', query: 'Thermal Guard Threshold' });
        assert.equal(validateMcpToolOutput('pcos_search', globalRes).ok, true);
        const globalKeys = globalRes.results.map((r) => String(r['doc_key']));
        assert.ok(globalKeys.includes('ring0:alpha-thermal'));
        assert.ok(globalKeys.includes('ring0:beta-thermal'));
        assert.ok(globalKeys.indexOf('ring0:alpha-thermal') < globalKeys.indexOf('ring0:beta-thermal'));

        const scopedRes = await server.callTool('pcos_search', {
          level: 'L1',
          query: 'Thermal Guard Threshold',
          repo_id: 'repo-alpha',
        });
        assert.equal(validateMcpToolOutput('pcos_search', scopedRes).ok, true);
        const scopedKeys = scopedRes.results.map((r) => String(r['doc_key']));
        assert.ok(scopedKeys.includes('ring0:alpha-thermal'));
        assert.equal(scopedKeys.includes('ring0:beta-thermal'), false);
      } finally {
        server.close();
      }
    } finally {
      fs.rmSync(path.dirname(root), { recursive: true, force: true });
    }
  });
});
