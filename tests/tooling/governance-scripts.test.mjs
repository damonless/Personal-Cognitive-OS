import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderBrief } from '../../scripts/git-context-render.mjs';
import { computeKnowledgeState } from '../../scripts/git-context.mjs';
import { validateFiles } from '../../scripts/pre-push-guard.mjs';
import { validateCommitMessage } from '../../scripts/validate-commit-msg.mjs';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

test('git hooks use pure LF without CRLF bytes and executable 100755 index mode', () => {
  for (const rel of ['.githooks/commit-msg', '.githooks/pre-push']) {
    const buf = fs.readFileSync(path.join(REPO_ROOT, rel));
    assert.equal(buf.includes(0x0d), false, `${rel} must not contain CR bytes`);
    const lsOut = execFileSync('git', ['ls-files', '-s', rel], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    assert.ok(lsOut.startsWith('100755 '), `${rel} must have git index mode 100755, got: ${lsOut}`);
  }
});

test('validate-commit-msg, check-file-limits, and pre-push-guard --self-test pass', () => {
  for (const script of [
    'scripts/validate-commit-msg.mjs',
    'scripts/check-file-limits.mjs',
    'scripts/pre-push-guard.mjs',
  ]) {
    const out = execFileSync(process.execPath, [path.join(REPO_ROOT, script), '--self-test'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.match(out, /passed/i);
  }
});

test('validateCommitMessage enforces PCOS scopes and forbidden trailers', () => {
  const ok = validateCommitMessage(
    'feat(contracts): add layer 0 types\n\nWhy: establish shared types\n\nDecision: [layer0-zero-deps] keep contracts dependency free\nVerify: npm test passed'
  );
  assert.equal(ok.valid, true);
  assert.equal(ok.tier, 2);

  const badScope = validateCommitMessage(
    'fix(core): wrong scope\n\nWhy: test\n\nVerify: test passed'
  );
  assert.equal(badScope.valid, false);
  assert.equal(badScope.errors.some((e) => e.code === 'header-scope-invalid'), true);
});

test('git-context computeKnowledgeState folds Supersedes and renderBrief enforces 8000 char budget', () => {
  const commits = [
    {
      sha: '1111111111111111111111111111111111111111',
      shortSha: '1111111',
      date: '2026-12-01T10:00:00Z',
      header: 'feat(contracts): initial rule',
      scope: 'contracts',
      scopes: ['contracts'],
      trailers: [{ key: 'Decision', value: '[schema-v1] initial schema layout' }],
    },
    {
      sha: '2222222222222222222222222222222222222222',
      shortSha: '2222222',
      date: '2026-12-02T10:00:00Z',
      header: 'refactor(contracts): evolve rule',
      scope: 'contracts',
      scopes: ['contracts'],
      trailers: [
        { key: 'Supersedes', value: '1111111 [schema-v1] replaced by schema-v2' },
        { key: 'Decision', value: '[schema-v2] normalized adapter layout' },
      ],
    },
  ];
  const knowledge = computeKnowledgeState(commits);
  assert.equal(knowledge.decisions[0]?.active, false);
  assert.equal(knowledge.decisions[1]?.active, true);

  const manyDecisions = Array.from({ length: 120 }, (_, i) => ({
    kind: 'Decision',
    key: `dec-${i}`,
    text: `Long architectural decision statement number ${i} `.repeat(4),
    sha: '2222222222222222222222222222222222222222',
    shortSha: '2222222',
    date: '2026-12-02T10:00:00Z',
    scope: 'contracts',
    scopes: ['contracts'],
    active: true,
    supersededBy: null,
  }));
  const brief = renderBrief({
    tags: { annotated: [], lightweight: [], all: [] },
    commits,
    knowledge: { invariants: [], decisions: manyDecisions, rejected: [], supersessions: [] },
  });
  assert.equal(brief.length <= 8000, true, `Brief exceeded 8000 chars: ${brief.length}`);
});

test('renderBrief terminates cleanly when omitting >1 invariants under tight budget', () => {
  const manyInvariants = Array.from({ length: 30 }, (_, idx) => ({
    key: `inv-tight-${idx}`,
    text: `Invariant guardrail ${idx} `.repeat(4).trim(),
    shortSha: 'abc1234',
    scope: idx % 2 === 0 ? 'palace' : 'index',
    active: true,
  }));
  const brief = renderBrief(
    {
      tags: { annotated: [], lightweight: [], all: [] },
      commits: [{ sha: 'abc1234567890', shortSha: 'abc1234', date: '2026-12-15T00:00:00Z', header: 'feat(palace): init' }],
      knowledge: { invariants: manyInvariants, decisions: [], rejected: [], supersessions: [] },
    },
    { budget: 1800 }
  );
  assert.equal(brief.length <= 1800, true, `Brief exceeded 1800 chars: ${brief.length}`);
  assert.match(brief, /- \(\.\.\. \d+ invariants omitted for budget\)/);
  assert.doesNotMatch(brief, /### (?:palace|index)\n- \(\.\.\. \d+ invariants omitted for budget\)/);
});

test('all workspace package.json, kit.yaml, and MCP serverVersion stay aligned with root package version', () => {
  const rootPkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'package.json'), 'utf8'));
  const expected = String(rootPkg.version);
  assert.match(expected, /^\d+\.\d+\.\d+$/);

  for (const dir of fs.readdirSync(path.join(REPO_ROOT, 'packages'))) {
    const pkgPath = path.join(REPO_ROOT, 'packages', dir, 'package.json');
    if (!fs.existsSync(pkgPath)) continue;
    const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(pkg.version, expected, `packages/${dir}/package.json version must match root ${expected}`);
  }

  for (const dir of fs.readdirSync(path.join(REPO_ROOT, 'kits'))) {
    const kitYaml = path.join(REPO_ROOT, 'kits', dir, 'kit.yaml');
    if (!fs.existsSync(kitYaml)) continue;
    const raw = fs.readFileSync(kitYaml, 'utf8');
    const m = /^version:\s*([^\r\n]+)/m.exec(raw);
    assert.equal(m?.[1]?.trim(), expected, `kits/${dir}/kit.yaml version must match root ${expected}`);
  }

  const mcpCtx = fs.readFileSync(path.join(REPO_ROOT, 'packages', 'mcp-server', 'src', 'context.ts'), 'utf8');
  const verMatch = /serverVersion:\s*options\.serverVersion\s*\?\?\s*'([^']+)'/.exec(mcpCtx);
  assert.equal(verMatch?.[1], expected, `mcp-server default serverVersion must match root ${expected}`);
});

test('pre-push-guard detects GitHub and API sk token variants aligned with gatekeeper', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-guard-secrets-'));
  try {
    const file = path.join(tmpDir, 'sample.txt');
    const tail = 'a1b2c3d4e5_f6g7h8i9j0';
    for (const ch of ['p', 'o', 'u', 's', 'r']) {
      const tok = `${'gh'}${ch}_${tail}`;
      fs.writeFileSync(file, `token=${tok}\n`, 'utf8');
      const errs = validateFiles([{ rel: 'docs/sample.txt', abs: file }]);
      assert.equal(errs.some((e) => e.includes('GitHub token')), true, `Expected block for gh${ch}_ token`);
    }
    const apiTail = 'a1b2c3d4e5_f6g7h8-i9j0';
    for (const variant of ['', 'proj-', 'ant-', 'svcacct-']) {
      const tok = `${'sk'}-${variant}${apiTail}`;
      fs.writeFileSync(file, `key=${tok}\n`, 'utf8');
      const errs = validateFiles([{ rel: 'docs/sample.txt', abs: file }]);
      assert.equal(errs.some((e) => e.includes('OpenAI/API sk token')), true, `Expected block for sk-${variant} token`);
    }
    const benign = [
      `prefix=my${'gh'}p_${tail}`,
      `other=${'gh'}x_${tail}`,
      `word=disk-${'proj'}-${apiTail}`,
      `short=${'sk'}-1234567890`,
    ].join('\n');
    fs.writeFileSync(file, `${benign}\n`, 'utf8');
    assert.deepEqual(validateFiles([{ rel: 'docs/sample.txt', abs: file }]), []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
