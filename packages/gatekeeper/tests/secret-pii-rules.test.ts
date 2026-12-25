import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CoreFrontmatter } from '@pcos/contracts';
import {
  GatePipeline,
  PUBLIC_PII_RULES,
  STRONG_PREFIX_SECRET_RULES,
  createConfidentialityGate,
  findPublicPiiMatch,
  hasUnsafeRegex,
  isReservedPublicEmail,
  isValidCnResidentId,
  scanPublicPiiViolations,
  type GateExecutionContext,
} from '@pcos/gatekeeper';

function makeContext(overrides: Partial<GateExecutionContext> = {}): GateExecutionContext {
  const fm: CoreFrontmatter = {
    id: 'secret-pii-test',
    type: 'rule',
    title: 'Secret and PII Rule Test',
    status: 'active',
    updated: '2026-12-25',
    summary: 'Validates strong-prefix secret blocking and visibility-scoped PII rules.',
    visibility: 'personal',
    editable: 'agent-managed',
    policy_level: 'default-preference',
    ...(overrides.frontmatter ?? {}),
  };
  return {
    doc_key: `ring0:${fm.id}`,
    mount_id: 'ring0',
    ring: 'ring-0',
    rel_path: '90-Capabilities/rules/secret-pii-test.md',
    target_zone: '90-Capabilities',
    visibility: fm.visibility ?? 'personal',
    body: 'Clean documentation content without leaks.',
    skip_snapshot: true,
    ...overrides,
    frontmatter: fm,
  };
}

// Construct all synthetic vectors dynamically so this file never self-matches under pre-push-guard.
const SECRET_VECTORS: ReadonlyArray<{ readonly id: string; readonly positive: string; readonly negative: string }> = [
  { id: 'secret-private-key-block', positive: `-----BEGIN RSA PRIVATE${' '}KEY-----\nabc`, negative: `-----BEGIN PUBLIC${' '}KEY-----` },
  { id: 'secret-openai-api-sk', positive: `${'sk'}-ant-api03-abcdefghijklmnopqrstuv`, negative: 'disk-proj-abcdefghijklmnopqrstuv' },
  { id: 'secret-github-token', positive: `${'ghp'}_1234567890abcdefghij1234`, negative: `${'ghx'}_1234567890abcdefghij1234` },
  { id: 'secret-github-pat', positive: `${'github'}_pat_1234567890abcdefghij1234`, negative: `my_${'github'}_pat_short` },
  { id: 'secret-aws-access-key', positive: `${'AS' + 'IA'}1234567890ABCDEF`, negative: `${'AK' + 'IA'}1234567890ABCDE` },
  { id: 'secret-feishu-app-secret', positive: `${'app_sec' + 'ret'}: "AbCdEfGh1234567890"`, negative: `${'app_sec' + 'ret'}: "short"` },
  { id: 'secret-feishu-cli-secret', positive: `${'cli'}_123456abcdef: "AbCdEfGhIj1234567890"`, negative: `${'cli'}_short: "abc"` },
  { id: 'secret-google-api-key', positive: `${'AI' + 'za'}SyA1234567890abcdefghijklmnopqrstuv`, negative: `${'AI' + 'za'}short_key` },
  { id: 'secret-slack-token', positive: `${'xox' + 'b'}-1234567890-1234567890-abcdefgh`, negative: `${'xox' + 'b'}-short` },
  {
    id: 'secret-slack-webhook',
    positive: `https://hooks.slack.com/ser${'vices'}/T12345678/B12345678/abcdefghijklmnopqrstuv`,
    negative: `https://hooks.slack.com/ser${'vices'}/T12/B34/short`,
  },
  {
    id: 'secret-feishu-webhook',
    positive: `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/11111111-2222-3333-4444-555555555555`,
    negative: `https://open.feishu.cn/open-apis/bot/v2/ho${'ok'}/short`,
  },
  { id: 'secret-gitlab-pat', positive: `${'gl' + 'pat-'}1234567890abcdefghij`, negative: `${'gl' + 'pat-'}short` },
  { id: 'secret-huggingface-token', positive: `${'h' + 'f_'}${'aB12'.repeat(9)}`, negative: `${'h' + 'f_'}some_long_snake_case_identifier_here` },
  { id: 'secret-npm-token', positive: `${'np' + 'm_'}${'A1b2C3d4E5'.repeat(3)}`, negative: `${'np' + 'm_'}config_short_value` },
  { id: 'secret-pypi-token', positive: `${'pyp' + 'i-AgE'}IcHlwaS5vcmc1234567890abcdefghij`, negative: `${'pyp' + 'i-'}not-a-token` },
  { id: 'secret-stripe-live-key', positive: `${'rk_li' + 've_'}1234567890abcdefghij`, negative: `${'sk_te' + 'st_'}1234567890abcdefghij` },
  { id: 'secret-sendgrid-key', positive: `${'S' + 'G.'}${'a'.repeat(22)}.${'b'.repeat(43)}`, negative: `${'S' + 'G.'}short.value` },
  { id: 'secret-digitalocean-token', positive: `${'dop' + '_v1_'}${'a1b2c3d4'.repeat(8)}`, negative: `${'dop' + '_v1_'}short` },
];

const SYNTHETIC_PII = {
  email: `${'alice'}@${'acme-corp'}.${'io'}`,
  cnMobile: `${'138'}${'0013'}${'8000'}`,
  cnMobilePrefixed: `+86-${'139'}${'1234'}${'5678'}`,
  ip10: `${'10'}.${'0'}.${'1'}.${'5'}`,
  ip172: `${'172'}.${'16'}.${'0'}.${'1'}`,
  ip192: `${'192'}.${'168'}.${'1'}.${'42'}`,
  cnId0: `${'110105'}${'19900101'}${'0010'}`,
  cnIdX: `${'110105'}${'19491231'}${'002x'}`,
  cnIdBadChk: `${'110105'}${'19900101'}${'0011'}`,
  cnIdBadDate: `${'110105'}${'19900230'}${'0010'}`,
};

describe('@pcos/gatekeeper strong-prefix secrets & public PII rules', () => {
  const pipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false });
  const confGate = createConfidentialityGate();

  it('registers 18 strong-prefix secret rules and 4 PII rules that all pass hasUnsafeRegex()', () => {
    assert.equal(STRONG_PREFIX_SECRET_RULES.length, 18);
    assert.equal(PUBLIC_PII_RULES.length, 4);
    assert.deepEqual(STRONG_PREFIX_SECRET_RULES.map((r) => r.id), SECRET_VECTORS.map((v) => v.id));
    for (const rule of [...STRONG_PREFIX_SECRET_RULES, ...PUBLIC_PII_RULES]) {
      assert.equal(hasUnsafeRegex(rule.pattern.source), false, `Unsafe regex detected in rule ${rule.id}`);
    }
    assert.equal(isReservedPublicEmail('dev@example.com'), true);
    assert.equal(isReservedPublicEmail('123+u@users.noreply.github.com'), true);
    assert.equal(isReservedPublicEmail(SYNTHETIC_PII.email), false);
    assert.equal(isValidCnResidentId(SYNTHETIC_PII.cnId0), true);
    assert.equal(isValidCnResidentId(SYNTHETIC_PII.cnIdX), true);
    assert.equal(isValidCnResidentId(SYNTHETIC_PII.cnIdBadChk), false);
    assert.equal(isValidCnResidentId(SYNTHETIC_PII.cnIdBadDate), false);
  });

  it('blocks all 18 strong-prefix secrets across personal, employer, and public visibility', async () => {
    for (const vec of SECRET_VECTORS) {
      const rule = STRONG_PREFIX_SECRET_RULES.find((r) => r.id === vec.id);
      assert.ok(rule);
      assert.equal(rule.pattern.test(vec.positive), true, `Expected positive match for ${vec.id}`);
      assert.equal(rule.pattern.test(vec.negative), false, `Expected negative non-match for ${vec.id}`);

      for (const vis of ['personal', 'employer', 'public'] as const) {
        const res = await pipeline.run(makeContext({
          visibility: vis,
          ring: vis === 'employer' ? 'ring-2' : 'ring-0',
          mount_id: vis === 'employer' ? 'employer-docs' : 'ring0',
          rel_path: vis === 'employer' ? '30-Playbooks/secret.md' : '90-Capabilities/rules/secret-pii-test.md',
          frontmatter: {
            id: `sec-${vis}`,
            type: 'rule',
            title: 'Secret Check',
            status: 'active',
            updated: '2026-12-25',
            summary: 'Checks secret gate across visibility tiers.',
            visibility: vis,
            editable: 'agent-managed',
            policy_level: 'default-preference',
          },
          body: `value: ${vec.positive}`,
        }));
        assert.equal(res.verdict.passed, false, `Expected block for ${vec.id} (${vis})`);
        assert.equal(res.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
        assert.deepEqual(res.verdict.blocked_by, ['security-secrets-gate']);
      }
    }
  });

  it('blocks PII only when effective visibility is public with structured detail payload', async () => {
    const publicCases: Array<{
      label: string;
      ruleId: string;
      location: 'frontmatter' | 'body';
      overrides: Partial<GateExecutionContext>;
    }> = [
      { label: 'body email', ruleId: 'pii-email', location: 'body', overrides: { body: `Contact ${SYNTHETIC_PII.email}` } },
      { label: 'trailing dot email', ruleId: 'pii-email', location: 'body', overrides: { body: `Mail ${SYNTHETIC_PII.email}.` } },
      { label: 'mixed placeholder + real email', ruleId: 'pii-email', location: 'body', overrides: { body: `dev@example.com and ${SYNTHETIC_PII.email}` } },
      { label: 'body CN mobile', ruleId: 'pii-cn-mobile', location: 'body', overrides: { body: `Call ${SYNTHETIC_PII.cnMobile}` } },
      { label: 'body +86 CN mobile', ruleId: 'pii-cn-mobile', location: 'body', overrides: { body: `Tel ${SYNTHETIC_PII.cnMobilePrefixed}` } },
      { label: 'body 10.x IPv4', ruleId: 'pii-rfc1918-ipv4', location: 'body', overrides: { body: `http://${SYNTHETIC_PII.ip10}:8080` } },
      { label: 'body 172.16.x IPv4', ruleId: 'pii-rfc1918-ipv4', location: 'body', overrides: { body: `peer ${SYNTHETIC_PII.ip172}` } },
      { label: 'body 192.168.x IPv4', ruleId: 'pii-rfc1918-ipv4', location: 'body', overrides: { body: `gw ${SYNTHETIC_PII.ip192}` } },
      { label: 'body CN resident ID (0)', ruleId: 'pii-cn-id-18', location: 'body', overrides: { body: `id ${SYNTHETIC_PII.cnId0}` } },
      { label: 'body CN resident ID (x)', ruleId: 'pii-cn-id-18', location: 'body', overrides: { body: `id ${SYNTHETIC_PII.cnIdX}` } },
      { label: 'mixed bad + valid CN ID', ruleId: 'pii-cn-id-18', location: 'body', overrides: { body: `${SYNTHETIC_PII.cnIdBadChk} ${SYNTHETIC_PII.cnId0}` } },
      {
        label: 'title email',
        ruleId: 'pii-email',
        location: 'frontmatter',
        overrides: { frontmatter: { id: 'p-title', type: 'rule', title: `Owner ${SYNTHETIC_PII.email}`, status: 'active', updated: '2026-12-25', summary: 'Clean summary.', visibility: 'public' } },
      },
      {
        label: 'summary phone',
        ruleId: 'pii-cn-mobile',
        location: 'frontmatter',
        overrides: { frontmatter: { id: 'p-sum', type: 'rule', title: 'Clean Title', status: 'active', updated: '2026-12-25', summary: `Tel ${SYNTHETIC_PII.cnMobile}`, visibility: 'public' } },
      },
      {
        label: 'ext RFC1918 IPv4',
        ruleId: 'pii-rfc1918-ipv4',
        location: 'frontmatter',
        overrides: { frontmatter: { id: 'p-ext', type: 'rule', title: 'Clean Title', status: 'active', updated: '2026-12-25', summary: 'Clean summary.', visibility: 'public', ext: { net: { addr: SYNTHETIC_PII.ip192 } } } },
      },
    ];
    for (const tc of publicCases) {
      const fm = tc.overrides.frontmatter ?? {
        id: 'pub-pii-test',
        type: 'rule' as const,
        title: 'Public Rule',
        status: 'active' as const,
        updated: '2026-12-25',
        summary: 'Clean public summary.',
        visibility: 'public' as const,
      };
      const ctx = makeContext({ ...tc.overrides, visibility: 'public', frontmatter: fm });
      const gateOut = await confGate.run(ctx);
      assert.equal(gateOut.decision, 'block', `Expected gate block for ${tc.label}`);
      assert.equal(gateOut.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
      assert.deepEqual(gateOut.detail, { category: 'public_pii', rule_id: tc.ruleId, location: tc.location });

      const res = await pipeline.run(ctx);
      assert.equal(res.verdict.passed, false, `Expected pipeline block for ${tc.label}`);
      assert.equal(res.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
      assert.deepEqual(res.verdict.blocked_by, ['confidentiality-gate']);
    }
    assert.equal(findPublicPiiMatch(`dev@example.com and ${SYNTHETIC_PII.email}`)?.id, 'pii-email');
    assert.equal(findPublicPiiMatch(`${'bob'}@myexample.com`)?.id, 'pii-email');
    assert.equal(findPublicPiiMatch(`Connect to ${SYNTHETIC_PII.ip192}.`)?.id, 'pii-rfc1918-ipv4');
    assert.equal(scanPublicPiiViolations({ frontmatterText: `id ${SYNTHETIC_PII.cnId0}`, body: 'ok' })?.location, 'frontmatter');

    // Red-team regressions: JSON quoted app_secret, trailing-hyphen Google key, and public frontmatter tags PII
    const jsonSecretRes = await pipeline.run(makeContext({
      frontmatter: {
        id: 'json-secret-ext',
        type: 'rule',
        title: 'JSON Secret Ext',
        status: 'active',
        updated: '2026-12-25',
        summary: 'Clean summary.',
        ext: { feishu: { [`app_${'secret'}`]: 'AbCdEfGh1234567890' } },
      },
      body: 'Clean body.',
    }));
    assert.equal(jsonSecretRes.verdict.passed, false);
    assert.equal(jsonSecretRes.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    const hyphenGoogleKey = `${'AI' + 'za'}${'1234567890abcdefghijklmnopqrstuvwx'}-`;
    const googleHyphenRes = await pipeline.run(makeContext({ body: `key="${hyphenGoogleKey}"` }));
    assert.equal(googleHyphenRes.verdict.passed, false);
    assert.equal(googleHyphenRes.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    const tagPiiRes = await pipeline.run(makeContext({
      visibility: 'public',
      frontmatter: {
        id: 'pub-tag-pii',
        type: 'rule',
        title: 'Public Tag PII',
        status: 'active',
        updated: '2026-12-25',
        summary: 'Clean public summary.',
        tags: [SYNTHETIC_PII.ip192],
        visibility: 'public',
      },
      body: 'Clean public body.',
    }));
    assert.equal(tagPiiRes.verdict.passed, false);
    assert.equal(tagPiiRes.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
    assert.deepEqual(tagPiiRes.verdict.blocked_by, ['confidentiality-gate']);
  });

  it('allows PII in personal/employer visibility and allows reserved placeholders, hashes, and invalid CN IDs in public', async () => {
    const sha256 = 'a'.repeat(64);
    const richBody = [
      `mail: ${SYNTHETIC_PII.email}`,
      `mobile: ${SYNTHETIC_PII.cnMobile}`,
      `ip: ${SYNTHETIC_PII.ip192}`,
      `id: ${SYNTHETIC_PII.cnId0}`,
      `digest: ${sha256}`,
      `short: ${'sk'}-1234567890`,
    ].join('\n');

    for (const vis of ['personal', 'employer'] as const) {
      const res = await pipeline.run(makeContext({
        visibility: vis,
        ring: vis === 'employer' ? 'ring-2' : 'ring-0',
        mount_id: vis === 'employer' ? 'employer-docs' : 'ring0',
        rel_path: vis === 'employer' ? '30-Playbooks/note.md' : '90-Capabilities/rules/secret-pii-test.md',
        frontmatter: {
          id: `allow-${vis}`,
          type: 'rule',
          title: `Allow ${vis}`,
          status: 'active',
          updated: '2026-12-25',
          summary: `Owner ${SYNTHETIC_PII.email}`,
          visibility: vis,
          editable: 'agent-managed',
          policy_level: 'default-preference',
        },
        body: richBody,
      }));
      assert.equal(res.verdict.passed, true, `Expected ${vis} write to allow PII & hashes, got ${res.reason_code}`);
    }

    const benignPublic = [
      'docs: dev@example.com ops@example.org test@example.net a@foo.invalid b@sub.localhost c@unit.test bench@pcos.local 123+u@users.noreply.github.com',
      'epochs: 20261225014650 1735000000 1735000000000',
      'non-phone: 12345678901 138123456789 a13812345678',
      'ips: 10.256.0.1 172.15.0.1 172.32.0.1 192.169.1.1 127.0.0.1 8.8.8.8 1.192.168.1 192.168.1.1.2',
      `bad-cn-id: ${SYNTHETIC_PII.cnIdBadChk} ${SYNTHETIC_PII.cnIdBadDate} ${SYNTHETIC_PII.cnId0}9 a${SYNTHETIC_PII.cnId0}`,
      `sha256: ${sha256}`,
      `publishable: ${'pk_li' + 've_'}1234567890abcdefghij ${'sk_te' + 'st_'}1234567890abcdefghij`,
    ].join('\n');
    const pubOk = await pipeline.run(makeContext({
      visibility: 'public',
      frontmatter: {
        id: 'pub-benign',
        type: 'rule',
        title: 'Public Benign Examples',
        status: 'active',
        updated: '2026-12-25',
        summary: 'Allowed RFC examples and non-PII values.',
        visibility: 'public',
      },
      body: benignPublic,
    }));
    assert.equal(pubOk.verdict.passed, true, `Expected benign public doc to pass, got ${pubOk.reason_code}`);
  });
});
