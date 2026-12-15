import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { validateMcpToolOutput } from '@pcos/contracts';
import { PcosMcpServer, computeConfigStatSignature } from '@pcos/mcp-server';
import { stringifyPcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

function writeToolScript(dir: string, id: string, scriptBody: string): void {
  const toolDir = path.join(dir, id);
  fs.mkdirSync(toolDir, { recursive: true });
  fs.writeFileSync(
    path.join(toolDir, 'manifest.json'),
    JSON.stringify({ id, runtime: 'node', entrypoint: 'run.mjs', self_test_arg: '--self-test' }),
    'utf8'
  );
  fs.writeFileSync(path.join(toolDir, 'run.mjs'), scriptBody, 'utf8');
}

function createWorkspace(): { root: string; empDir: string; wsDir: string; repoRoot: string; geminiMd: string } {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-mcp-mm-'));
  tempDirs.push(base);
  const root = path.join(base, 'palace');
  const ring0Root = path.join(root, '00-Personal');
  const empDir = path.join(root, '20-Employer');
  const wsDir = path.join(base, 'ws-external');
  const repoRoot = path.join(base, 'demo-repo');
  const geminiMd = path.join(base, 'GEMINI.md');

  for (const d of [
    path.join(ring0Root, '05-Inbox'),
    path.join(ring0Root, '10-Self'),
    path.join(ring0Root, '70-Projects'),
    path.join(ring0Root, '90-Capabilities', 'tools'),
    path.join(empDir, 'inbox'),
    path.join(empDir, 'projects', 'demo-repo', 'memories'),
    path.join(empDir, 'notes'),
    path.join(empDir, 'tools'),
    path.join(wsDir, 'notes'),
    path.join(wsDir, 'custom-tools'),
    path.join(root, '.pcos'),
    path.join(repoRoot, 'src'),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  fs.writeFileSync(geminiMd, '# Global Rules\n', 'utf8');
  fs.writeFileSync(
    path.join(repoRoot, 'src', 'crc.ts'),
    'export function calcCrc(buf: number[]): number {\n  return buf.length;\n}\n',
    'utf8'
  );
  return { root, empDir, wsDir, repoRoot, geminiMd };
}

function buildPalaceYaml(mountsYaml: string): string {
  return [
    'schema_version: 1',
    'palace_id: mcp-mm-test',
    'owner_ring: ring-0',
    'owner_root_rel_path: 00-Personal',
    'asset_policy:',
    '  employer_allowed_schemes: [local, feishu]',
    '  personal_allowed_schemes: [local, feishu, gdrive]',
    '  max_git_file_bytes: 2097152',
    mountsYaml,
    'indexing:',
    '  auto_hydrate_human_notes: true',
    '  strict_validate_agent_writes: true',
    '  trash_retention_days: 30',
    '  decay_audit_days: 180',
    '',
  ].join('\n');
}

function writeAndBumpMtime(filePath: string, content: string, offsetSeconds: number): void {
  fs.writeFileSync(filePath, content, 'utf8');
  const t = new Date(Date.now() + offsetSeconds * 1000);
  fs.utimesSync(filePath, t, t);
}

describe('@pcos/mcp-server multi-mount tools, 2-stat hot reload, and routing', () => {
  it('discovers and executes <mount_id>/<tool_id> tools across Ring 0 and mounted packs via pcos_run', async () => {
    const { root, empDir, wsDir, repoRoot } = createWorkspace();
    writeToolScript(
      path.join(root, '00-Personal', '90-Capabilities', 'tools'),
      'ring0-only',
      `if (process.argv.includes('--self-test')) process.exit(0);\nprocess.stdout.write('r0');\n`
    );
    writeToolScript(
      path.join(empDir, 'tools'),
      'calc',
      `if (process.argv.includes('--self-test')) process.exit(0);\nconst a = JSON.parse(process.argv[2] || '{}');\nprocess.stdout.write('emp:' + ((a.x || 0) + 1));\n`
    );
    writeToolScript(
      path.join(wsDir, 'custom-tools'),
      'calc',
      `if (process.argv.includes('--self-test')) process.exit(0);\nconst a = JSON.parse(process.argv[2] || '{}');\nprocess.stdout.write('ws:' + ((a.x || 0) * 2));\n`
    );

    fs.writeFileSync(
      path.join(root, 'palace.yaml'),
      buildPalaceYaml(
        [
          'mounts:',
          '  - id: emp-pack',
          '    enabled: true',
          '    ring: ring-2',
          '    mode: gated-rw',
          '    visibility: employer',
          '    rel_path: 20-Employer',
          '    write_whitelist:',
          '      - notes/**',
          '    write_schema_validator: core-frontmatter',
          '  - id: ws-pack',
          '    enabled: true',
          '    ring: ring-3',
          '    mode: gated-rw',
          '    visibility: employer',
          '    local_binding_key: ws_dir',
          '    tools_dir: custom-tools',
          '    write_whitelist:',
          '      - notes/**',
          '    write_schema_validator: core-frontmatter',
        ].join('\n')
      ),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, '.pcos', 'local.yaml'),
      stringifyPcosYaml({ schema_version: 1, machine_id: 'win-test', bindings: { ws_dir: wsDir }, repo_roots: { 'demo-repo': repoRoot } }),
      'utf8'
    );

    const server = PcosMcpServer.open({ palaceRoot: root, curatorOptions: { enableWatcher: false } });
    try {
      const r0 = await server.callTool('pcos_run', { tool_id: 'ring0-only', args: {} });
      assert.equal(r0.exit_code, 0);
      assert.equal(r0.stdout, 'r0');

      const emp = await server.callTool('pcos_run', { tool_id: 'emp-pack/calc', args: { x: 10 } });
      assert.equal(validateMcpToolOutput('pcos_run', emp).ok, true);
      assert.equal(emp.exit_code, 0);
      assert.equal(emp.stdout, 'emp:11');

      const ws = await server.callTool('pcos_run', { tool_id: 'ws-pack/calc', args: { x: 10 } });
      assert.equal(ws.exit_code, 0);
      assert.equal(ws.stdout, 'ws:20');

      const ambiguous = await server.callTool('pcos_run', { tool_id: 'calc', args: { x: 1 } });
      assert.equal(ambiguous.error?.code, 'PCOS_ERR_SCHEMA_INVALID');
    } finally {
      server.close();
    }
  });

  it('performs 2-stat build-before-swap hot reload on palace.yaml & local.yaml changes and preserves healthy context on corrupt YAML', async () => {
    const { root, empDir, wsDir } = createWorkspace();
    const wsAltDir = path.join(path.dirname(wsDir), 'ws-alt');
    fs.mkdirSync(path.join(wsAltDir, 'tools'), { recursive: true });
    writeToolScript(
      path.join(empDir, 'tools'),
      'greet',
      `if (process.argv.includes('--self-test')) process.exit(0);\nconst a = JSON.parse(process.argv[2] || '{}');\nprocess.stdout.write('hello-' + (a.name || 'world'));\n`
    );
    writeToolScript(
      path.join(wsAltDir, 'tools'),
      'ping',
      `if (process.argv.includes('--self-test')) process.exit(0);\nprocess.stdout.write('pong-alt');\n`
    );

    const palaceYamlPath = path.join(root, 'palace.yaml');
    const localYamlPath = path.join(root, '.pcos', 'local.yaml');
    fs.writeFileSync(palaceYamlPath, buildPalaceYaml('mounts: []'), 'utf8');
    fs.writeFileSync(
      localYamlPath,
      stringifyPcosYaml({ schema_version: 1, machine_id: 'win-test', bindings: { ws_dir: wsDir } }),
      'utf8'
    );

    const sigBefore = computeConfigStatSignature(root);
    assert.match(sigBefore, /^\d+:\d+\|\d+:\d+$/);

    const server = PcosMcpServer.open({ palaceRoot: root, curatorOptions: { enableWatcher: false } });
    try {
      const missing = await server.callTool('pcos_run', { tool_id: 'emp-pack/greet', args: {} });
      assert.equal(missing.error?.code, 'PCOS_ERR_NOT_FOUND');

      // 1. Update palace.yaml to enable emp-pack & ws-pack
      const ctx1 = server.context;
      let ctx1Closed = 0;
      const origClose1 = ctx1.close.bind(ctx1);
      ctx1.close = () => {
        ctx1Closed += 1;
        origClose1();
      };

      writeAndBumpMtime(
        palaceYamlPath,
        buildPalaceYaml(
          [
            'mounts:',
            '  - id: emp-pack',
            '    enabled: true',
            '    ring: ring-2',
            '    mode: gated-rw',
            '    visibility: employer',
            '    rel_path: 20-Employer',
            '    write_whitelist:',
            '      - notes/**',
            '    write_schema_validator: core-frontmatter',
            '  - id: ws-pack',
            '    enabled: true',
            '    ring: ring-3',
            '    mode: gated-rw',
            '    visibility: employer',
            '    local_binding_key: ws_dir',
            '    write_whitelist:',
            '      - notes/**',
            '    write_schema_validator: core-frontmatter',
          ].join('\n')
        ),
        5
      );

      const greeted = await server.callTool('pcos_run', { tool_id: 'emp-pack/greet', args: { name: 'PCOS' } });
      assert.equal(greeted.exit_code, 0);
      assert.equal(greeted.stdout, 'hello-PCOS');
      assert.notEqual(server.context, ctx1);
      assert.equal(ctx1Closed, 1);

      // 2. Corrupt palace.yaml mid-edit: must NOT swap or close ctx2
      const ctx2 = server.context;
      let ctx2Closed = 0;
      const origClose2 = ctx2.close.bind(ctx2);
      ctx2.close = () => {
        ctx2Closed += 1;
        origClose2();
      };

      writeAndBumpMtime(palaceYamlPath, 'schema_version: [\ninvalid_yaml', 10);
      const searchDuringCorrupt = await server.callTool('pcos_search', { level: 'L0' });
      assert.equal(searchDuringCorrupt.error, undefined);
      assert.equal(server.context, ctx2);
      assert.equal(ctx2Closed, 0);

      // 3. Restore valid palace.yaml and mutate .pcos/local.yaml binding ws_dir -> wsAltDir
      writeAndBumpMtime(
        palaceYamlPath,
        buildPalaceYaml(
          [
            'mounts:',
            '  - id: emp-pack',
            '    enabled: true',
            '    ring: ring-2',
            '    mode: gated-rw',
            '    visibility: employer',
            '    rel_path: 20-Employer',
            '    write_whitelist:',
            '      - notes/**',
            '    write_schema_validator: core-frontmatter',
            '  - id: ws-pack',
            '    enabled: true',
            '    ring: ring-3',
            '    mode: gated-rw',
            '    visibility: employer',
            '    local_binding_key: ws_dir',
            '    write_whitelist:',
            '      - notes/**',
            '    write_schema_validator: core-frontmatter',
          ].join('\n')
        ),
        15
      );
      writeAndBumpMtime(
        localYamlPath,
        stringifyPcosYaml({ schema_version: 1, machine_id: 'win-test', bindings: { ws_dir: wsAltDir } }),
        15
      );

      const pingRes = await server.callTool('pcos_run', { tool_id: 'ws-pack/ping', args: {} });
      assert.equal(pingRes.exit_code, 0);
      assert.equal(pingRes.stdout, 'pong-alt');
      assert.notEqual(server.context, ctx2);
      assert.equal(ctx2Closed, 1);
    } finally {
      server.close();
    }
  });

  it('routes pcos_propose via repo_id without forcing ring0 and supports pcos_curate destination_mount', async () => {
    const { root, repoRoot, wsDir } = createWorkspace();
    fs.writeFileSync(
      path.join(root, 'palace.yaml'),
      buildPalaceYaml(
        [
          'mounts:',
          '  - id: emp-pack',
          '    enabled: true',
          '    ring: ring-2',
          '    mode: gated-rw',
          '    visibility: employer',
          '    rel_path: 20-Employer',
          '    inbox_dir: inbox',
          '    projects_dir: projects',
          '    repo_ids:',
          '      - demo-repo',
          '    write_whitelist:',
          '      - projects/**',
          '      - notes/**',
          '      - inbox/**',
          '    write_schema_validator: core-frontmatter',
          '  - id: ws-pack',
          '    enabled: true',
          '    ring: ring-3',
          '    mode: gated-rw',
          '    visibility: employer',
          '    local_binding_key: ws_dir',
          '    write_whitelist:',
          '      - notes/**',
          '    write_schema_validator: core-frontmatter',
        ].join('\n')
      ),
      'utf8'
    );
    fs.writeFileSync(
      path.join(root, '.pcos', 'local.yaml'),
      stringifyPcosYaml({
        schema_version: 1,
        machine_id: 'win-test',
        bindings: { ws_dir: wsDir },
        repo_roots: { 'demo-repo': repoRoot },
      }),
      'utf8'
    );

    const server = PcosMcpServer.open({
      palaceRoot: root,
      curatorOptions: { enableWatcher: false, defaultRepoRoot: repoRoot },
    });
    try {
      // 1. repo_id auto-routing (target_mount omitted)
      const mem = await server.callTool('pcos_propose', {
        op: 'create',
        source_channel: 'verified_code_memory',
        repo_id: 'demo-repo',
        frontmatter: {
          id: 'crc-route-test',
          type: 'memory',
          title: 'CRC Route Test',
          summary: 'Auto-routed by repo_id via MCP pcos_propose.',
          code_anchors: [{ repo_id: 'demo-repo', file: 'src/crc.ts', symbol: 'calcCrc' }],
          ext: { memory: { evidence: 'Before: unverified; After: src/crc.ts calcCrc passes.' } },
        },
        body: 'Before: unverified; After: src/crc.ts calcCrc passes.\n',
      });
      assert.equal(mem.status, 'applied', JSON.stringify(mem.error));
      assert.equal(mem.doc_key, 'emp-pack:crc-route-test');
      assert.ok(fs.existsSync(path.join(root, '20-Employer', 'projects', 'demo-repo', 'memories', 'crc-route-test.md')));

      // 2. target_rel_path & target_zone forwarding + cross-mount curate move via destination_mount
      const note = await server.callTool('pcos_propose', {
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'emp-pack',
        target_rel_path: 'notes/movable-note.md',
        frontmatter: {
          id: 'movable-note',
          type: 'note',
          title: 'Movable Note',
          summary: 'Note to move across mounts.',
        },
        body: 'Initial mount note.\n',
      });
      assert.equal(note.status, 'applied', JSON.stringify(note.error));
      assert.equal(note.doc_key, 'emp-pack:movable-note');

      const moved = await server.callTool('pcos_curate', {
        action: 'move',
        target_id: 'emp-pack:movable-note',
        expected_sha256: note.new_sha256!,
        destination_zone: 'notes',
        destination_mount: 'ws-pack',
        dry_run: false,
      });
      assert.equal(validateMcpToolOutput('pcos_curate', moved).ok, true);
      assert.equal(moved.error, undefined, JSON.stringify(moved.error));
      assert.equal(moved.findings?.[0]?.['doc_key'], 'ws-pack:movable-note');
      assert.ok(moved.affected_keys?.includes('emp-pack:movable-note'));
      assert.ok(fs.existsSync(path.join(wsDir, 'notes', 'movable-note.md')));
      assert.equal(fs.existsSync(path.join(root, '20-Employer', 'notes', 'movable-note.md')), false);

      // 3. pcos_search finds across active mounts
      const searchRes = await server.callTool('pcos_search', { level: 'L1', query: 'Movable' });
      assert.equal(searchRes.error, undefined);
      assert.ok(searchRes.results.some((r) => r['doc_key'] === 'ws-pack:movable-note'));
    } finally {
      server.close();
    }
  });
});
