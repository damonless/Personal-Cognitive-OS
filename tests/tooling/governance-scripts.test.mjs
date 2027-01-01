import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { renderBrief } from '../../scripts/git-context-render.mjs';
import { computeKnowledgeState } from '../../scripts/git-context.mjs';
import {
  PLACEHOLDER_EMAIL_DOMAIN_RE as GUARD_PLACEHOLDER_EMAIL_RE,
  PUBLIC_PII_PATTERNS as GUARD_PII_RULES,
  SECRET_PATTERNS as GUARD_SECRET_RULES,
  findPublicPiiMatch as guardFindPublicPiiMatch,
  isReservedPublicEmail as guardIsReservedPublicEmail,
  isValidCnResidentId as guardIsValidCnResidentId,
} from '../../scripts/guard-patterns.mjs';
import { assertCleanBundleSourceTree } from '../../scripts/pack-npm-bundle.mjs';
import { gatherCandidateFiles, validateFiles } from '../../scripts/pre-push-guard.mjs';
import { renderReleaseNotes } from '../../scripts/render-release-notes.mjs';
import { validateCommitMessage } from '../../scripts/validate-commit-msg.mjs';
import {
  PLACEHOLDER_EMAIL_DOMAIN_RE as GK_PLACEHOLDER_EMAIL_RE,
  PUBLIC_PII_RULES as GK_PII_RULES,
  STRONG_PREFIX_SECRET_RULES as GK_SECRET_RULES,
  createConfidentialityGate,
  findPublicPiiMatch as gkFindPublicPiiMatch,
  hasUnsafeRegex,
  isReservedPublicEmail as gkIsReservedPublicEmail,
  isValidCnResidentId as gkIsValidCnResidentId,
  scanSecurityViolations,
} from '../../packages/gatekeeper/dist/index.js';

const REPO_ROOT = path.resolve(import.meta.dirname, '../..');

test('git hooks use pure LF without CRLF bytes and executable 100755 index mode', () => {
  for (const rel of ['.githooks/commit-msg', '.githooks/pre-push']) {
    const buf = fs.readFileSync(path.join(REPO_ROOT, rel));
    assert.equal(buf.includes(0x0d), false, `${rel} must not contain CR bytes`);
    const lsOut = execFileSync('git', ['ls-files', '-s', rel], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
    assert.ok(lsOut.startsWith('100755 '), `${rel} must have git index mode 100755, got: ${lsOut}`);
  }
});

test('validate-commit-msg, check-file-limits, pre-push-guard, and render-release-notes --self-test pass', () => {
  for (const script of [
    'scripts/validate-commit-msg.mjs',
    'scripts/check-file-limits.mjs',
    'scripts/pre-push-guard.mjs',
    'scripts/render-release-notes.mjs',
  ]) {
    const out = execFileSync(process.execPath, [path.join(REPO_ROOT, script), '--self-test'], {
      cwd: REPO_ROOT,
      encoding: 'utf8',
    });
    assert.match(out, /passed/i);
  }
});

test('renderReleaseNotes transforms RELEASE-v1.6.0.md into GitHub-ready notes without mutating source', () => {
  const releaseFilePath = path.join(REPO_ROOT, 'docs', 'releases', 'RELEASE-v1.6.0.md');
  const before = fs.readFileSync(releaseFilePath, 'utf8');
  const rendered = renderReleaseNotes({ releaseFilePath, version: '1.6.0', repoRoot: REPO_ROOT });
  const detailsIdx = rendered.indexOf('<details>');
  assert.equal(rendered.startsWith('# '), false, 'Rendered notes must not start with H1');
  assert.equal(rendered.includes('](../'), false, 'Rendered notes must have 0 ](../ links');
  assert.equal(rendered.includes('](./'), false, 'Rendered notes must have 0 ](./ links');
  assert.ok(detailsIdx > 0, 'Expected <details> block for internal release metadata');
  const topBlock = rendered.slice(0, detailsIdx);
  assert.equal(topBlock.includes('Step 0 Spec Commit'), false, 'Internal commits must not be exposed above <details>');
  assert.equal(topBlock.includes('Release acceptance record'), false, 'Internal acceptance summary must not appear in Highlights');
  assert.equal(topBlock.split('\n').filter((l) => l.startsWith('- ')).length, 4, 'Expected 4 user-facing highlight bullets');
  assert.equal(rendered.includes('<summary>Release Commits & Governance Anchors</summary>'), true);
  assert.equal(rendered.includes('https://github.com/damonless/palacekernel/blob/v1.6.0/docs/plans/PLAN-0011'), true);
  assert.equal(rendered.includes('https://github.com/damonless/palacekernel/blob/v1.6.0/docs/adr/ADR-0003'), true);
  assert.equal(rendered.includes('npx -y palacekernel'), true);
  assert.equal(rendered.includes('https://damonless.github.io/palacekernel/'), true);
  assert.equal(fs.readFileSync(releaseFilePath, 'utf8'), before, 'Source release doc must remain unmodified');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-rn-regress-'));
  try {
    const edgePath = path.join(tmpDir, 'docs', 'releases', 'EDGE.md');
    fs.mkdirSync(path.dirname(edgePath), { recursive: true });
    fs.writeFileSync(edgePath, [
      '# Edge', '', '- **Breaking**: Keep visible without separator.', '',
      '## 1. Changes', '',
      '1. **First Change**: <img src="../assets/x.png" />',
      '```md', '## Fake Heading', '```',
      '2. **Second Change**: ok.', '',
    ].join('\n'), 'utf8');
    const edgeOut = renderReleaseNotes({ releaseFilePath: edgePath, version: '1.6.0', repoRoot: tmpDir });
    assert.equal(edgeOut.includes('<details>'), false, 'Leading list without --- must not fold');
    assert.equal(edgeOut.includes('- First Change\n- Second Change\n'), true, 'Fenced ## Fake Heading must not truncate highlights');
    assert.equal(edgeOut.includes('<img src="https://raw.githubusercontent.com/damonless/palacekernel/v1.6.0/docs/assets/x.png" />'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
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

test('gatekeeper and scripts/guard-patterns maintain 1:1 rule ID, regex, ReDoS safety, and vector equivalence', () => {
  assert.equal(GK_SECRET_RULES.length, 18);
  assert.equal(GK_PII_RULES.length, 4);
  assert.deepEqual(
    GUARD_SECRET_RULES.map((r) => ({ id: r.id, label: r.label, reason: r.reason, source: r.re.source, flags: r.re.flags })),
    GK_SECRET_RULES.map((r) => ({ id: r.id, label: r.label, reason: r.reason, source: r.pattern.source, flags: r.pattern.flags }))
  );
  assert.deepEqual(
    GUARD_PII_RULES.map((r) => ({ id: r.id, label: r.label, reason: r.reason, source: r.re.source, flags: r.re.flags })),
    GK_PII_RULES.map((r) => ({ id: r.id, label: r.label, reason: r.reason, source: r.pattern.source, flags: r.pattern.flags }))
  );
  assert.equal(GUARD_PLACEHOLDER_EMAIL_RE.source, GK_PLACEHOLDER_EMAIL_RE.source);
  assert.equal(GUARD_PLACEHOLDER_EMAIL_RE.flags, GK_PLACEHOLDER_EMAIL_RE.flags);

  for (const rule of [...GUARD_SECRET_RULES, ...GUARD_PII_RULES]) {
    assert.equal(hasUnsafeRegex(rule.re.source), false, `Unsafe regex in guard-patterns rule ${rule.id}`);
  }
  for (const rule of [...GK_SECRET_RULES, ...GK_PII_RULES]) {
    assert.equal(hasUnsafeRegex(rule.pattern.source), false, `Unsafe regex in gatekeeper rule ${rule.id}`);
  }

  const secretVectors = [
    { id: 'secret-private-key-block', pos: `-----BEGIN RSA PRIVATE${' '}KEY-----`, neg: `-----BEGIN PUBLIC${' '}KEY-----` },
    { id: 'secret-openai-api-sk', pos: `${'sk'}-ant-api03-abcdefghijklmnopqrstuv`, neg: 'disk-proj-abcdefghijklmnopqrstuv' },
    { id: 'secret-github-token', pos: `${'ghp'}_1234567890abcdefghij1234`, neg: `${'ghx'}_1234567890abcdefghij1234` },
    { id: 'secret-github-pat', pos: `${'github'}_pat_1234567890abcdefghij1234`, neg: `my_${'github'}_pat_short` },
    { id: 'secret-aws-access-key', pos: `${'AS' + 'IA'}1234567890ABCDEF`, neg: `${'AK' + 'IA'}1234567890ABCDE` },
    { id: 'secret-feishu-app-secret', pos: `${'app_sec' + 'ret'}: "AbCdEfGh1234567890"`, neg: `${'app_sec' + 'ret'}: "short"` },
    { id: 'secret-feishu-cli-secret', pos: `${'cli'}_123456abcdef: "AbCdEfGhIj1234567890"`, neg: `${'cli'}_short: "abc"` },
    { id: 'secret-google-api-key', pos: `${'AI' + 'za'}SyA1234567890abcdefghijklmnopqrstuv`, neg: `${'AI' + 'za'}short_key` },
    { id: 'secret-slack-token', pos: `${'xox' + 'b'}-1234567890-1234567890-abcdefgh`, neg: `${'xox' + 'b'}-short` },
    { id: 'secret-slack-webhook', pos: `https://hooks.slack.com/ser${'vices'}/T12345678/B12345678/abcdefghijklmnopqrstuv`, neg: `https://hooks.slack.com/ser${'vices'}/T12/B34/short` },
    { id: 'secret-feishu-webhook', pos: `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/11111111-2222-3333-4444-555555555555`, neg: `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/short` },
    { id: 'secret-gitlab-pat', pos: `${'gl' + 'pat-'}1234567890abcdefghij`, neg: `${'gl' + 'pat-'}short` },
    { id: 'secret-huggingface-token', pos: `${'h' + 'f_'}${'aB12'.repeat(9)}`, neg: `${'h' + 'f_'}snake_case_identifier_name_here` },
    { id: 'secret-npm-token', pos: `${'np' + 'm_'}${'A1b2C3d4E5'.repeat(3)}`, neg: `${'np' + 'm_'}config_short_value` },
    { id: 'secret-pypi-token', pos: `${'pyp' + 'i-AgE'}IcHlwaS5vcmc1234567890abcdefghij`, neg: `${'pyp' + 'i-'}not-a-token` },
    { id: 'secret-stripe-live-key', pos: `${'rk_li' + 've_'}1234567890abcdefghij`, neg: `${'sk_te' + 'st_'}1234567890abcdefghij` },
    { id: 'secret-sendgrid-key', pos: `${'S' + 'G.'}${'a'.repeat(22)}.${'b'.repeat(43)}`, neg: `${'S' + 'G.'}short.value` },
    { id: 'secret-digitalocean-token', pos: `${'dop' + '_v1_'}${'a1b2c3d4'.repeat(8)}`, neg: `${'dop' + '_v1_'}short` },
  ];
  assert.deepEqual(secretVectors.map((v) => v.id), GK_SECRET_RULES.map((r) => r.id));

  const cnId0 = `${'110105'}${'19900101'}${'0010'}`;
  const cnIdX = `${'110105'}${'19491231'}${'002x'}`;
  const cnIdBadChk = `${'110105'}${'19900101'}${'0011'}`;
  const cnIdBadDate = `${'110105'}${'19900230'}${'0010'}`;
  const piiVectors = [
    { id: 'pii-email', text: `contact: ${'alice'}@${'acme-corp'}.${'io'}` },
    { id: 'pii-email', text: `dev@example.com then ${'bob'}@myexample.com` },
    { id: 'pii-cn-mobile', text: `mobile: ${'138'}${'0013'}${'8000'}` },
    { id: 'pii-cn-mobile', text: `tel: +86-${'139'}${'1234'}${'5678'}` },
    { id: 'pii-rfc1918-ipv4', text: `ip: ${'10'}.${'0'}.${'1'}.${'5'}` },
    { id: 'pii-rfc1918-ipv4', text: `ip: ${'172'}.${'16'}.${'0'}.${'1'}` },
    { id: 'pii-rfc1918-ipv4', text: `ip: ${'192'}.${'168'}.${'1'}.${'42'}` },
    { id: 'pii-cn-id-18', text: `id: ${cnId0}` },
    { id: 'pii-cn-id-18', text: `id: ${cnIdX}` },
    { id: null, text: `dev@example.com ops@example.org a@example.net u@foo.invalid b@sub.localhost t@unit.test bench@pcos.local 123+u@users.noreply.github.com 1735000000000 127.0.0.1 8.8.8.8 172.15.0.1 172.32.0.1 ${cnIdBadChk} ${cnIdBadDate} ${'a'.repeat(64)}` },
  ];
  assert.deepEqual(
    [...new Set(piiVectors.filter((v) => v.id !== null).map((v) => v.id))],
    GK_PII_RULES.map((r) => r.id)
  );
  for (const addr of ['dev@example.com', '123+u@users.noreply.github.com', `${'alice'}@${'acme-corp'}.${'io'}`]) {
    assert.equal(guardIsReservedPublicEmail(addr), gkIsReservedPublicEmail(addr));
  }
  for (const cid of [cnId0, cnIdX, cnIdBadChk, cnIdBadDate]) {
    assert.equal(guardIsValidCnResidentId(cid), gkIsValidCnResidentId(cid));
  }

  const confGate = createConfidentialityGate();
  const makeGateCtx = (vis, body) => ({
    doc_key: `ring0:parity-${vis}`,
    mount_id: vis === 'employer' ? 'employer-docs' : 'ring0',
    ring: vis === 'employer' ? 'ring-2' : 'ring-0',
    rel_path: vis === 'employer' ? '30-Playbooks/parity.md' : '90-Capabilities/rules/parity.md',
    target_zone: vis === 'employer' ? '30-Playbooks' : '90-Capabilities',
    visibility: vis,
    body,
    frontmatter: {
      id: `parity-${vis}`,
      type: 'rule',
      title: 'Parity Check',
      status: 'active',
      updated: '2026-12-25',
      summary: 'Clean parity check summary.',
      visibility: vis,
    },
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-parity-'));
  try {
    const sample = path.join(tmpDir, 'sample.md');
    for (const v of secretVectors) {
      for (const [text, expected] of [[v.pos, true], [v.neg, false]]) {
        fs.writeFileSync(sample, `${text}\n`, 'utf8');
        const gkHit = Boolean(scanSecurityViolations({ frontmatterText: '', body: text }));
        const guardPub = validateFiles([{ rel: 'docs/sample.md', abs: sample }], { publicRepo: true }).some((e) => e.includes('Potential secret'));
        const guardPriv = validateFiles([{ rel: 'docs/sample.md', abs: sample }], { publicRepo: false }).some((e) => e.includes('Potential secret'));
        assert.equal(gkHit, expected, `gatekeeper secret mismatch (${v.id}): ${text}`);
        assert.equal(guardPub, expected, `guard public secret mismatch (${v.id}): ${text}`);
        assert.equal(guardPriv, expected, `guard private secret mismatch (${v.id}): ${text}`);
      }
    }
    for (const v of piiVectors) {
      fs.writeFileSync(sample, `${v.text}\n`, 'utf8');
      const gkHit = gkFindPublicPiiMatch(v.text);
      const guardHit = guardFindPublicPiiMatch(v.text);
      assert.deepEqual(guardHit, gkHit, `findPublicPiiMatch parity mismatch: ${v.text}`);
      assert.equal(gkHit?.id ?? null, v.id, `Unexpected PII rule id for: ${v.text}`);
      const guardPub = validateFiles([{ rel: 'docs/sample.md', abs: sample }], { publicRepo: true }).some((e) => e.includes('Public PII'));
      const guardPriv = validateFiles([{ rel: 'docs/sample.md', abs: sample }], { publicRepo: false }).length > 0;
      assert.equal(guardPub, v.id !== null, `guard public PII mismatch: ${v.text}`);
      assert.equal(guardPriv, false, `guard private must not block PII: ${v.text}`);
      assert.equal(confGate.run(makeGateCtx('public', v.text)).decision, v.id !== null ? 'block' : 'pass');
      assert.equal(confGate.run(makeGateCtx('personal', v.text)).decision, 'pass');
      assert.equal(confGate.run(makeGateCtx('employer', v.text)).decision, 'pass');
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('pre-push-guard --include-untracked blocks untracked scratch/ in temp git repo', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-guard-untracked-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: tmpRepo });
    fs.mkdirSync(path.join(tmpRepo, 'scratch'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'docs'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'scratch', 'dirty.md'), '# dirty\n', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'docs', 'clean.md'), '# clean\n', 'utf8');
    const trackedOnly = gatherCandidateFiles(tmpRepo, false);
    assert.equal(trackedOnly.some((e) => e.rel === 'scratch/dirty.md'), false);
    const withUntracked = gatherCandidateFiles(tmpRepo, true);
    assert.equal(withUntracked.some((e) => e.rel === 'scratch/dirty.md'), true);
    const errs = validateFiles(withUntracked);
    assert.equal(errs.some((e) => e.includes('Forbidden local/runtime path') && e.includes('scratch/dirty.md')), true);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});

test('assertCleanBundleSourceTree blocks root scratch/ and gitignored forbidden files in bundled dirs', () => {
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-bundle-clean-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: tmpRepo });
    fs.writeFileSync(path.join(tmpRepo, '.gitignore'), '*.db\nlocal.yaml\n.pcos/\ntests/.tmp/\n', 'utf8');
    for (const dir of ['schemas', 'kits', 'palace-template', 'assets-template', '.pcos/dist-npm', 'tests/.tmp']) {
      fs.mkdirSync(path.join(tmpRepo, dir), { recursive: true });
    }
    fs.writeFileSync(path.join(tmpRepo, 'palace-template', 'README.md'), '# Template\n', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, '.pcos', 'dist-npm', 'ignored.db'), 'ok', 'utf8');
    fs.writeFileSync(path.join(tmpRepo, 'tests', '.tmp', 'ignored.db'), 'ok', 'utf8');
    assert.doesNotThrow(() => assertCleanBundleSourceTree(tmpRepo));

    fs.mkdirSync(path.join(tmpRepo, 'scratch'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'scratch', 'dirty.md'), '# dirty\n', 'utf8');
    assert.throws(() => assertCleanBundleSourceTree(tmpRepo), /scratch/i);
    fs.rmSync(path.join(tmpRepo, 'scratch'), { recursive: true, force: true });

    const leakDb = path.join(tmpRepo, 'palace-template', 'leak.db');
    fs.writeFileSync(leakDb, 'sqlite', 'utf8');
    assert.throws(() => assertCleanBundleSourceTree(tmpRepo), /palace-template\/leak\.db/);
    fs.rmSync(leakDb, { force: true });

    const leakCfg = path.join(tmpRepo, 'kits', 'local.yaml');
    fs.writeFileSync(leakCfg, 'secret: true\n', 'utf8');
    assert.throws(() => assertCleanBundleSourceTree(tmpRepo), /kits\/local\.yaml/);
    fs.rmSync(leakCfg, { force: true });

    assert.doesNotThrow(() => assertCleanBundleSourceTree(tmpRepo));
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
  }
});
