import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CoreFrontmatter } from '@pcos/contracts';
import {
  GatePipeline,
  compareRuleClauses,
  extractActionableClauses,
  type GateExecutionContext,
} from '@pcos/gatekeeper';
import type { ResolvedMount } from '@pcos/palace-fs';

function makeBaseContext(overrides: Partial<GateExecutionContext> = {}): GateExecutionContext {
  const fm: CoreFrontmatter = {
    id: 'clean-architecture-rule',
    type: 'rule',
    title: 'Clean Architecture Rule',
    status: 'active',
    updated: '2026-12-02',
    summary: 'Abstracts subsystem invariants without concrete model names.',
    visibility: 'personal',
    editable: 'agent-managed',
    policy_level: 'default-preference',
    ...(overrides.frontmatter ?? {}),
  };
  return {
    doc_key: `ring0:${fm.id}`,
    mount_id: 'ring0',
    ring: 'ring-0',
    rel_path: '90-Capabilities/rules/clean-architecture-rule.md',
    target_zone: '90-Capabilities',
    visibility: fm.visibility ?? 'personal',
    body: 'Validate schema boundaries before mutating any persistent store.',
    skip_snapshot: true,
    ...overrides,
    frontmatter: fm,
  };
}

describe('@pcos/gatekeeper schema, confidentiality, authority, and Gate 1.5', () => {
  it('blocks summary > 120 chars at schema-gate', async () => {
    const pipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false });
    const res = await pipeline.run(
      makeBaseContext({
        frontmatter: {
          id: 'long-summary',
          type: 'rule',
          title: 'Long Summary',
          status: 'active',
          updated: '2026-12-02',
          summary: 'x'.repeat(121),
        },
      })
    );
    assert.equal(res.verdict.passed, false);
    assert.equal(res.reason_code, 'PCOS_ERR_SCHEMA_INVALID');
    assert.deepEqual(res.verdict.blocked_by, ['schema-gate']);
  });

  it('enforces employer confidentiality isolation (gdrive:// and 10-Self/)', async () => {
    const pipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false });

    const gdriveAsset = await pipeline.run(
      makeBaseContext({
        doc_key: 'emp:emp-doc',
        mount_id: 'emp',
        ring: 'ring-2',
        rel_path: 'docs/emp-doc.md',
        target_zone: 'docs',
        visibility: 'employer',
        frontmatter: {
          id: 'emp-doc',
          type: 'note',
          title: 'Employer Note',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Employer note with forbidden gdrive ref.',
          visibility: 'employer',
          asset_refs: ['gdrive://team-folder/spec.pdf'],
        },
      })
    );
    assert.equal(gdriveAsset.verdict.passed, false);
    assert.equal(gdriveAsset.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
    assert.deepEqual(gdriveAsset.verdict.blocked_by, ['confidentiality-gate']);

    const intoSelf = await pipeline.run(
      makeBaseContext({
        rel_path: '10-Self/employer-leak.md',
        target_zone: '10-Self',
        visibility: 'employer',
        frontmatter: {
          id: 'employer-leak',
          type: 'preference',
          title: 'Employer Leak',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Attempted employer write into Ring 0 10-Self.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(intoSelf.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    const personalOk = await pipeline.run(
      makeBaseContext({
        rel_path: '60-Learning/personal-note.md',
        target_zone: '60-Learning',
        frontmatter: {
          id: 'personal-note',
          type: 'learning',
          title: 'Personal Note',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Personal learning note with gdrive asset.',
          visibility: 'personal',
          asset_refs: ['gdrive://study/paper.pdf'],
        },
      })
    );
    assert.equal(personalOk.verdict.passed, true);
  });

  it('enforces ro mounts, Ring 2 gated-rw whitelist & validator, and 3-tier editable', async () => {
    const roMount: ResolvedMount = {
      id: 'employer-kb',
      ring: 'ring-2',
      mode: 'ro',
      visibility: 'employer',
      root_path: '/tmp/employer-kb',
    };
    const gatedMount: ResolvedMount = {
      id: 'pack',
      ring: 'ring-2',
      mode: 'gated-rw',
      visibility: 'employer',
      root_path: '/tmp/pack',
      write_whitelist: ['notes/**'],
      write_schema_validator: 'pack-check',
    };
    const pipeline = GatePipeline.createDefault({
      requireSnapshotOnMutate: false,
      writeValidators: {
        'pack-check': (ctx) => ctx.frontmatter.tags?.includes('approved') ?? false,
      },
    });

    const roRes = await pipeline.run(
      makeBaseContext({
        doc_key: 'employer-kb:ro-doc',
        mount_id: 'employer-kb',
        ring: 'ring-2',
        mount: roMount,
        rel_path: 'notes/ro-doc.md',
        target_zone: 'notes',
        visibility: 'employer',
        frontmatter: {
          id: 'ro-doc',
          type: 'note',
          title: 'RO Doc',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Read-only mount write attempt.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(roRes.reason_code, 'PCOS_ERR_MOUNT_READONLY');

    const outOfWhitelist = await pipeline.run(
      makeBaseContext({
        doc_key: 'pack:bad-path',
        mount_id: 'pack',
        ring: 'ring-2',
        mount: gatedMount,
        rel_path: 'core/bad-path.md',
        target_zone: 'core',
        visibility: 'employer',
        frontmatter: {
          id: 'bad-path',
          type: 'note',
          title: 'Bad Path',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Outside gated-rw whitelist.',
          visibility: 'employer',
          tags: ['approved'],
        },
      })
    );
    assert.equal(outOfWhitelist.reason_code, 'PCOS_ERR_GATED_RW_DENIED');

    const failedValidator = await pipeline.run(
      makeBaseContext({
        doc_key: 'pack:unapproved',
        mount_id: 'pack',
        ring: 'ring-2',
        mount: gatedMount,
        rel_path: 'notes/unapproved.md',
        target_zone: 'notes',
        visibility: 'employer',
        frontmatter: {
          id: 'unapproved',
          type: 'note',
          title: 'Unapproved',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Missing required approved tag.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(failedValidator.reason_code, 'PCOS_ERR_GATED_RW_DENIED');

    const gatedOk = await pipeline.run(
      makeBaseContext({
        doc_key: 'pack:approved-note',
        mount_id: 'pack',
        ring: 'ring-2',
        mount: gatedMount,
        rel_path: 'notes/approved-note.md',
        target_zone: 'notes',
        visibility: 'employer',
        frontmatter: {
          id: 'approved-note',
          type: 'note',
          title: 'Approved Note',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Passes whitelist and custom validator.',
          visibility: 'employer',
          tags: ['approved'],
        },
      })
    );
    assert.equal(gatedOk.verdict.passed, true);

    const humanOwnedBlocked = await pipeline.run(
      makeBaseContext({
        action: 'update',
        expected_sha256: 'a'.repeat(64),
        existing_doc: { sha256: 'a'.repeat(64), editable: 'human-owned' },
      })
    );
    assert.equal(humanOwnedBlocked.reason_code, 'PCOS_ERR_GATED_RW_DENIED');

    const humanConfirmedOk = await pipeline.run(
      makeBaseContext({
        action: 'update',
        expected_sha256: 'a'.repeat(64),
        human_confirmed: true,
        existing_doc: { sha256: 'a'.repeat(64), editable: 'human-owned' },
      })
    );
    assert.equal(humanConfirmedOk.verdict.passed, true);
  });

  it('protects Ring 0 hard-invariant from lower rings while permitting Ring 0 owner override/retire', async () => {
    const pipeline = GatePipeline.createDefault({
      requireSnapshotOnMutate: false,
      ring0InvariantIds: new Set(['no-hook-bypass']),
    });

    const lowerOverride = await pipeline.run(
      makeBaseContext({
        doc_key: 'ws:no-hook-bypass',
        mount_id: 'ws',
        ring: 'ring-3',
        rel_path: '70-Projects/demo/no-hook-bypass.md',
        target_zone: '70-Projects',
        owner_override: true,
        frontmatter: {
          id: 'no-hook-bypass',
          type: 'rule',
          title: 'Override Attempt',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Ring 3 cannot override Ring 0 hard-invariant.',
          policy_level: 'default-preference',
        },
      })
    );
    assert.equal(lowerOverride.reason_code, 'PCOS_ERR_INVARIANT_OVERRIDE');

    const ring2Declare = await pipeline.run(
      makeBaseContext({
        doc_key: 'pack:new-inv',
        mount_id: 'pack',
        ring: 'ring-2',
        rel_path: 'notes/new-inv.md',
        target_zone: 'notes',
        frontmatter: {
          id: 'new-inv',
          type: 'rule',
          title: 'Ring 2 Invariant',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Ring 2 cannot declare hard-invariant.',
          policy_level: 'hard-invariant',
        },
      })
    );
    assert.equal(ring2Declare.reason_code, 'PCOS_ERR_INVARIANT_OVERRIDE');

    const ring0NoOwner = await pipeline.run(
      makeBaseContext({
        action: 'retire',
        expected_sha256: 'b'.repeat(64),
        existing_doc: { sha256: 'b'.repeat(64), ring: 'ring-0', policy_level: 'hard-invariant', editable: 'human-owned' },
        frontmatter: {
          id: 'no-hook-bypass',
          type: 'rule',
          title: 'Retire Invariant',
          status: 'archived',
          updated: '2026-12-02',
          summary: 'Retire without owner_override must fail.',
          policy_level: 'default-preference',
        },
      })
    );
    assert.equal(ring0NoOwner.reason_code, 'PCOS_ERR_INVARIANT_OVERRIDE');

    const ring0OwnerRetire = await pipeline.run(
      makeBaseContext({
        action: 'retire',
        expected_sha256: 'b'.repeat(64),
        owner_override: true,
        existing_doc: { sha256: 'b'.repeat(64), ring: 'ring-0', policy_level: 'hard-invariant', editable: 'human-owned' },
        frontmatter: {
          id: 'no-hook-bypass',
          type: 'rule',
          title: 'Retire Invariant',
          status: 'archived',
          updated: '2026-12-02',
          summary: 'Owner explicitly retires Ring 0 hard-invariant.',
          policy_level: 'default-preference',
        },
      })
    );
    assert.equal(ring0OwnerRetire.verdict.passed, true);
  });

  it('enforces Gate 1.5 anti-pseudo-abstraction while exempting Case Anchors and Ring 3 / Inbox', async () => {
    const pipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false });

    const productLeak = await pipeline.run(
      makeBaseContext({ body: 'Applies to MODEL-3A and 12KU inverter firmware.' })
    );
    assert.equal(productLeak.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    const thresholdLeak = await pipeline.run(
      makeBaseContext({ body: 'Trip overcurrent protection when bus reaches 420V or 15.5A.' })
    );
    assert.equal(thresholdLeak.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    const symbolLeak = await pipeline.run(
      makeBaseContext({ body: 'Check `wBusVolt` against `INV_OCP_TRIP_THRES` in `calcPwmDuty()`.' })
    );
    assert.equal(symbolLeak.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    const caseAnchorIsolated = await pipeline.run(
      makeBaseContext({
        body: [
          'Parameterize protection thresholds in device configuration.',
          '',
          '## Case Anchor',
          '- MODEL-3A tripped at 420V on `wBusVolt` in `calcPwmDuty()`.',
        ].join('\n'),
      })
    );
    assert.equal(caseAnchorIsolated.verdict.passed, true);

    const ring3Allowed = await pipeline.run(
      makeBaseContext({
        ring: 'ring-3',
        rel_path: '70-Projects/demo/notes.md',
        target_zone: '70-Projects',
        body: 'Project MODEL-3A bus limit is 420V on `wBusVolt`.',
      })
    );
    assert.equal(ring3Allowed.verdict.passed, true);

    const clauseDiff = compareRuleClauses(
      extractActionableClauses('1. Validate schema first.\n2. Snapshot before write.'),
      extractActionableClauses('1. Validate schema first.')
    );
    assert.equal(clauseDiff.removed.length, 1);
  });
});
