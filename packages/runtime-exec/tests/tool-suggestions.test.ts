import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { PcosError, validateMcpToolOutput } from '@pcos/contracts';
import { ToolSandbox } from '@pcos/runtime-exec';

const tempDirs: string[] = [];

function makeSandboxWithTools(ids: string[]): ToolSandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-suggest-test-'));
  tempDirs.push(root);
  const entry = path.join(root, 'noop.mjs');
  fs.writeFileSync(entry, 'process.exit(0);\n', 'utf8');
  const sandbox = new ToolSandbox({ defaultCwd: root });
  for (const id of ids) {
    sandbox.registerTool({ id, entrypoint: entry, rootDir: root, runtime: 'node', selfTestArg: '--self-test' });
  }
  return sandbox;
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/runtime-exec PCOS_ERR_NOT_FOUND tool_id suggestions', () => {
  it('suggests close matches for 1-2 char typos, transpositions, and case mismatches', async () => {
    const sandbox = makeSandboxWithTools(['json-fmt', 'doc-check', 'sandbox-run', 'alpha-tool']);

    const cases: Array<[string, string]> = [
      ['json-fm', 'json-fmt'],
      ['json-fmts', 'json-fmt'],
      ['json-fnt', 'json-fmt'],
      ['jsno-fmt', 'json-fmt'],
      ['doc-chk', 'doc-check'],
      ['sandbxo-rnu', 'sandbox-run'],
    ];

    for (const [query, expected] of cases) {
      const res = await sandbox.run({ tool_id: query, args: {} });
      assert.equal(res.error?.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(res.exit_code, 127);
      assert.equal(validateMcpToolOutput('pcos_run', res).ok, true);
      assert.equal(
        res.error?.message,
        `Tool "${query}" is not registered in sandbox whitelist. Did you mean: ${expected}?`
      );
    }

    for (const [query, expected] of [['jsno-fmt', 'json-fmt'], ['DOC-CHECK', 'doc-check']] as const) {
      const st = await sandbox.verifySelfTest(query);
      assert.equal(st.ok, false);
      if (!st.ok) {
        assert.equal(st.error.code, 'PCOS_ERR_NOT_FOUND');
        assert.equal(st.error.message, `Unregistered tool "${query}". Did you mean: ${expected}?`);
      }
    }

    await assert.rejects(
      () => sandbox.runOrThrow({ tool_id: 'doc-chk', args: {} }),
      (err: unknown) =>
        err instanceof PcosError &&
        err.code === 'PCOS_ERR_NOT_FOUND' &&
        err.message.includes('Did you mean: doc-check?')
    );
  });

  it('matches missing namespace prefixes, substrings, prefixes, and reverse containment', async () => {
    const sandbox = makeSandboxWithTools([
      'ring0/doc-check',
      'doc-checker',
      'doc-chk',
      'kit/json-validator',
      'format-cli',
      'json-format',
      'pdf-parser',
    ]);

    const nsRes = await sandbox.run({ tool_id: 'doc-check', args: {} });
    assert.equal(nsRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.match(nsRes.error?.message ?? '', /Did you mean: ring0\/doc-check, doc-checker, doc-chk\?$/);

    const nsTypo = await sandbox.run({ tool_id: 'doc-chek', args: {} });
    assert.equal(nsTypo.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.match(nsTypo.error?.message ?? '', /ring0\/doc-check/);

    const subRes = await sandbox.run({ tool_id: 'validator', args: {} });
    assert.equal(subRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.match(subRes.error?.message ?? '', /Did you mean: kit\/json-validator\?$/);

    const preRes = await sandbox.run({ tool_id: 'format', args: {} });
    assert.equal(preRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.match(preRes.error?.message ?? '', /Did you mean: format-cli, json-format\?$/);

    const revRes = await sandbox.run({ tool_id: 'pdf-parser-v2', args: {} });
    assert.equal(revRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.match(revRes.error?.message ?? '', /Did you mean: pdf-parser\?$/);
  });

  it('caps suggestions at 3 with deterministic score and lexicographic ordering', async () => {
    const s1 = makeSandboxWithTools(['missing-e', 'missing-c', 'missing-a', 'missing-d', 'missing-b']);
    const s2 = makeSandboxWithTools(['missing-b', 'missing-d', 'missing-a', 'missing-c', 'missing-e']);

    const r1 = await s1.run({ tool_id: 'missing', args: {} });
    const r2 = await s2.run({ tool_id: 'missing', args: {} });
    const expected = 'Tool "missing" is not registered in sandbox whitelist. Did you mean: missing-a, missing-b, missing-c?';
    assert.equal(r1.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.equal(r1.error?.message, expected);
    assert.equal(r2.error?.message, expected);
  });

  it('omits suggestions for empty registry, unrelated queries, short IDs, and missing entrypoints', async () => {
    const empty = new ToolSandbox();
    const emptyRes = await empty.run({ tool_id: 'missing-tool', args: {} });
    assert.equal(emptyRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.equal(emptyRes.error?.message, 'Tool "missing-tool" is not registered in sandbox whitelist');

    const emptySt = await empty.verifySelfTest('missing-tool');
    assert.equal(emptySt.ok, false);
    if (!emptySt.ok) {
      assert.equal(emptySt.error.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(emptySt.error.message, 'Unregistered tool "missing-tool"');
    }

    const sandbox = makeSandboxWithTools(['alpha-tool', 'beta-runner', 'xy', 'ac', 'xyz']);
    for (const query of ['completely-unrelated', 'ab', 'totally-unrelated-xyz']) {
      const res = await sandbox.run({ tool_id: query, args: {} });
      assert.equal(res.error?.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(res.error?.message, `Tool "${query}" is not registered in sandbox whitelist`);
    }
    const shortSt = await sandbox.verifySelfTest('a');
    assert.equal(shortSt.ok, false);
    if (!shortSt.ok) {
      assert.equal(shortSt.error.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(shortSt.error.message, 'Unregistered tool "a"');
    }

    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-suggest-missing-entry-'));
    tempDirs.push(root);
    sandbox.registerTool({
      id: 'broken-tool',
      entrypoint: path.join(root, 'does-not-exist.mjs'),
      rootDir: root,
      runtime: 'node',
      selfTestArg: '--self-test',
    });
    const broken = await sandbox.verifySelfTest('broken-tool');
    assert.equal(broken.ok, false);
    if (!broken.ok) {
      assert.equal(broken.error.code, 'PCOS_ERR_NOT_FOUND');
      assert.doesNotMatch(broken.error.message, /Did you mean/);
    }
  });

  it('does not falsely match unrelated bare names sharing a mount prefix and prefers same prefix on ties', async () => {
    const sandbox = makeSandboxWithTools([
      'ring0/cd',
      'ring0/foo',
      'ring1/ef',
      'ring0/doc-check',
      'work/doc-check',
      'ring0/other-tool',
    ]);

    for (const query of ['ring0/ab', 'ring0/bar', 'ring0/xx', 'ring0/completely-different']) {
      const res = await sandbox.run({ tool_id: query, args: {} });
      assert.equal(res.error?.code, 'PCOS_ERR_NOT_FOUND');
      assert.equal(res.error?.message, `Tool "${query}" is not registered in sandbox whitelist`);
    }

    const samePrefixTypo = await sandbox.run({ tool_id: 'ring0/doc-chek', args: {} });
    assert.equal(samePrefixTypo.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.equal(
      samePrefixTypo.error?.message,
      'Tool "ring0/doc-chek" is not registered in sandbox whitelist. Did you mean: ring0/doc-check, work/doc-check?'
    );

    const nsPrefixTypo = await sandbox.run({ tool_id: 'rign0/doc-check', args: {} });
    assert.equal(nsPrefixTypo.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.equal(
      nsPrefixTypo.error?.message,
      'Tool "rign0/doc-check" is not registered in sandbox whitelist. Did you mean: ring0/doc-check, work/doc-check?'
    );

    // Long prefix match must strictly outrank shorter mid-string substring match across tier boundary
    const tierSandbox = makeSandboxWithTools([
      'x-query-y',
      'query-very-long-descriptive-tool-identifier-exceeding-twenty-chars',
    ]);
    const tierRes = await tierSandbox.run({ tool_id: 'query', args: {} });
    assert.equal(tierRes.error?.code, 'PCOS_ERR_NOT_FOUND');
    assert.equal(
      tierRes.error?.message,
      'Tool "query" is not registered in sandbox whitelist. Did you mean: query-very-long-descriptive-tool-identifier-exceeding-twenty-chars, x-query-y?'
    );
  });
});
