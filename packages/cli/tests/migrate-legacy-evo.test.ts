import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CLI_EXIT_CODES, runCli } from '@pcos/cli';
import { computeSha256, parsePcosYaml } from '@pcos/palace-fs';

const tempDirs: string[] = [];

function mkTmp(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function execCliJson(argv: readonly string[], cwd: string) {
  let stdout = '';
  let stderr = '';
  const code = await runCli(argv, {
    stdout: (s) => {
      stdout += s;
    },
    stderr: (s) => {
      stderr += s;
    },
    cwd,
  });
  return {
    code,
    stderr,
    json: JSON.parse(stdout.trim()) as { ok: boolean; code: string; data: Record<string, unknown> },
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('R4: pcos migrate legacy parser, recursive harvesting, AST routing, and confidentiality gate (D-01, D-02)', () => {
  it('parses flow-JSON ast_fingerprints, harvests 4 buckets recursively, routes by AST freshness, handles collisions, and leaves source untouched', async () => {
    const tmp = mkTmp('pcos-r4-mig-');
    const palaceDir = path.join(tmp, 'palace');
    const repoDir = path.join(tmp, 'sample-repo');
    const evoDir = path.join(tmp, 'legacy-evo');

    fs.mkdirSync(path.join(repoDir, 'src'), { recursive: true });
    fs.writeFileSync(
      path.join(repoDir, 'src', 'parser.ts'),
      'export function parsePacket(buf: Uint8Array): number {\n  return buf.length;\n}\n',
      'utf8'
    );

    fs.mkdirSync(path.join(evoDir, 'memories'), { recursive: true });
    fs.mkdirSync(path.join(evoDir, 'rules', 'scoped'), { recursive: true });
    fs.mkdirSync(path.join(evoDir, 'skills', 'debug-sop'), { recursive: true });
    fs.mkdirSync(path.join(evoDir, 'tools', 'sample-checker'), { recursive: true });

    const freshMemPath = path.join(evoDir, 'memories', 'fresh-packet-check.md');
    fs.writeFileSync(
      freshMemPath,
      [
        '---',
        'id: fresh-packet-check',
        'title: "Packet length validation in parsePacket"',
        'l0_summary: "parsePacket validates buffer length without mutating caller slice."',
        'supersedes_id: "fresh-packet-check"',
        'ast_fingerprints: {"src/parser.ts#parsePacket":{"symbol":"src/parser.ts#parsePacket","file_path":"src/parser.ts","start_line":1,"end_line":3}}',
        'tags: ["parser","protocol"]',
        'updated_at: "2026-11-15T10:00:00.000Z"',
        '---',
        '',
        '## Root Cause',
        'Before: parsePacket skipped length check and crashed. After: returns buf.length safely in src/parser.ts.',
        '',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(evoDir, 'memories', 'stale-missing-file.md'),
      [
        '---',
        'id: stale-missing-file',
        'title: "Removed helper timeout fix"',
        'l0_summary: "Old timeout fix whose target source file was removed."',
        'ast_fingerprints: {"src/deleted.ts":{"file_path":"src/deleted.ts","ast_hash":"abc123"}}',
        'updated_at: "2026-10-01T00:00:00.000Z"',
        '---',
        '',
        'Before: timeout was 100ms and failed. After: raised to 500ms in src/deleted.ts.',
        '',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(evoDir, 'memories', 'disabled-legacy.md'),
      [
        '---',
        'id: disabled-legacy',
        'title: "Disabled historical note"',
        'l0_summary: "Legacy disabled memory entry."',
        'enabled: false',
        'ast_fingerprints: {}',
        'updated_at: "2026-09-01T00:00:00.000Z"',
        '---',
        '',
        'Before: old behavior failed. After: superseded by newer pipeline.',
        '',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(evoDir, 'rules', 'scoped', 'ts-esm.md'),
      [
        '---',
        'id: ts-esm',
        'title: "Use explicit .js extensions"',
        'l0_summary: "Always include .js extensions in ESM relative imports."',
        'scope_glob: "**/*.ts"',
        'updated_at: "2026-10-20T00:00:00.000Z"',
        '---',
        '',
        'Always append .js on relative TypeScript ESM imports.',
        '',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(evoDir, 'skills', 'debug-sop', 'SKILL.md'),
      [
        '---',
        'id: debug-sop',
        'title: "Root Cause Triage SOP"',
        'l0_summary: "Reproduce defect before patching."',
        'updated_at: "2026-10-22T00:00:00.000Z"',
        '---',
        '',
        'Always reproduce with a deterministic test before editing code.',
        '',
      ].join('\n'),
      'utf8'
    );

    fs.writeFileSync(
      path.join(evoDir, 'tools', 'sample-checker', 'manifest.json'),
      JSON.stringify({
        id: 'sample-checker',
        title: 'Sample Checker',
        l0_summary: 'Checks sample invariants.',
        runtime: 'node',
        entry_script: 'run.mjs',
        updated_at: '2026-10-25T00:00:00.000Z',
      }),
      'utf8'
    );
    fs.writeFileSync(path.join(evoDir, 'tools', 'sample-checker', 'run.mjs'), 'process.exit(0);\n', 'utf8');

    const beforeHash = computeSha256(fs.readFileSync(freshMemPath));
    await execCliJson(['init', '--dir', palaceDir, '--json'], tmp);

    // Dry-run first
    const dryRes = await execCliJson(
      ['migrate', '--source', evoDir, '--palace', palaceDir, '--slug', 'demo-app', '--repo', repoDir, '--dry-run', '--json'],
      tmp
    );
    assert.equal(dryRes.code, CLI_EXIT_CODES.OK);
    assert.equal(dryRes.json.data['scanned'], 6);
    assert.equal(dryRes.json.data['passed_gate'], 6);
    assert.equal(dryRes.json.data['blocked_gate'], 0);
    assert.equal(dryRes.json.data['source_bytes_written'], 0);
    const entries = dryRes.json.data['entries'] as Array<Record<string, unknown>>;
    const freshEntry = entries.find((e) => e['id'] === 'fresh-packet-check');
    assert.equal(freshEntry?.['output_type'], 'memory');
    assert.equal(freshEntry?.['channel'], 'verified_code_memory');
    assert.equal(freshEntry?.['target_rel_path'], '70-Projects/demo-app/memories/fresh-packet-check.md');
    const staleEntry = entries.find((e) => e['id'] === 'demo-app--stale-missing-file');
    assert.equal(staleEntry?.['output_type'], 'inbox');
    assert.equal(staleEntry?.['target_rel_path'], '05-Inbox/demo-app--stale-missing-file.md');

    // Apply migration
    const applyRes = await execCliJson(
      ['migrate', '--source', evoDir, '--palace', palaceDir, '--slug', 'demo-app', '--repo', repoDir, '--apply', '--json'],
      tmp
    );
    assert.equal(applyRes.code, CLI_EXIT_CODES.OK);
    assert.equal((applyRes.json.data['imported_keys'] as string[]).length, 6);
    assert.equal(fs.existsSync(path.join(palaceDir, '70-Projects', 'demo-app', 'memories', 'fresh-packet-check.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'demo-app--stale-missing-file.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'demo-app--disabled-legacy.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'demo-app--ts-esm.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'demo-app--debug-sop.md')), true);
    assert.equal(fs.existsSync(path.join(palaceDir, '05-Inbox', 'demo-app--sample-checker.md')), true);

    // Source directory must remain untouched (0 bytes written)
    assert.equal(computeSha256(fs.readFileSync(freshMemPath)), beforeHash);

    // Self-loop supersedes_id must be stripped from output frontmatter
    const writtenMem = fs.readFileSync(
      path.join(palaceDir, '70-Projects', 'demo-app', 'memories', 'fresh-packet-check.md'),
      'utf8'
    );
    assert.equal(writtenMem.includes('supersedes:'), false);

    // Re-running with same slug handles ID collisions deterministically without crashing
    const secondRun = await execCliJson(
      ['migrate', '--source', evoDir, '--palace', palaceDir, '--slug', 'demo-app', '--repo', repoDir, '--dry-run', '--json'],
      tmp
    );
    assert.equal(secondRun.code, CLI_EXIT_CODES.OK);
    const secondEntries = secondRun.json.data['entries'] as Array<Record<string, unknown>>;
    assert.equal(secondEntries.some((e) => e['id'] === 'demo-app--fresh-packet-check'), true);

    // Employer visibility targeting ring0 must be blocked by confidentiality-gate
    const empBlocked = await execCliJson(
      ['migrate', '--source', evoDir, '--palace', palaceDir, '--slug', 'emp-app', '--visibility', 'employer', '--apply', '--json'],
      tmp
    );
    assert.equal(empBlocked.code, CLI_EXIT_CODES.OK);
    assert.equal(empBlocked.json.data['passed_gate'], 0);
    assert.equal(empBlocked.json.data['blocked_gate'], 6);
    assert.equal((empBlocked.json.data['imported_keys'] as string[]).length, 0);

    // Strict PCOS-YAML-1.0 remains unrelaxed
    assert.throws(() => parsePcosYaml('ast_fingerprints: {"a": 1}\n'), /PCOS_ERR_YAML_UNSUPPORTED|Flow/i);
  });
});
