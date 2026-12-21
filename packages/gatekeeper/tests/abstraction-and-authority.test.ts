import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import type { CoreFrontmatter } from '@pcos/contracts';
import {
  GatePipeline,
  compareRuleClauses,
  extractActionableClauses,
  type GateExecutionContext,
} from '@pcos/gatekeeper';
import { MountRegistry, type ResolvedMount } from '@pcos/palace-fs';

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
      id: 'emp-ro',
      ring: 'ring-2',
      mode: 'ro',
      visibility: 'employer',
      root_path: '/tmp/emp-ro',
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
        doc_key: 'emp-ro:ro-doc',
        mount_id: 'emp-ro',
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
      makeBaseContext({ body: 'Applies to INV-X100 and UPS-X200 inverter firmware.' })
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
          '- INV-X100 tripped at 420V on `wBusVolt` in `calcPwmDuty()`.',
        ].join('\n'),
      })
    );
    assert.equal(caseAnchorIsolated.verdict.passed, true);

    const ring3Allowed = await pipeline.run(
      makeBaseContext({
        ring: 'ring-3',
        rel_path: '70-Projects/demo/notes.md',
        target_zone: '70-Projects',
        body: 'Project INV-X100 bus limit is 420V on `wBusVolt`.',
      })
    );
    assert.equal(ring3Allowed.verdict.passed, true);

    const clauseDiff = compareRuleClauses(
      extractActionableClauses('1. Validate schema first.\n2. Snapshot before write.'),
      extractActionableClauses('1. Validate schema first.')
    );
    assert.equal(clauseDiff.removed.length, 1);
  });

  it('enforces Two-Stage Gate 1.5 (Stage A mode matrix + independent Stage B clause check)', async () => {
    const strictPipeline = GatePipeline.createDefault({
      requireSnapshotOnMutate: false,
      strictClausePreservation: true,
    });

    // Ring 0 type: 'domain' in 80-Domains/ is Stage A exempt
    const domainExempt = await strictPipeline.run(
      makeBaseContext({
        rel_path: '80-Domains/inverter-domain.md',
        target_zone: '80-Domains',
        body: 'Applies to INV-X100 bus limit 420V on `wBusVolt`.',
        frontmatter: {
          id: 'inverter-domain',
          type: 'domain',
          title: 'Inverter Domain',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Domain card allowed to mention concrete models.',
        },
      })
    );
    assert.equal(domainExempt.verdict.passed, true);

    // Anti-spoof: 90-Capabilities/rules/ with type: 'domain' is still Stage A full
    const antiSpoof = await strictPipeline.run(
      makeBaseContext({
        rel_path: '90-Capabilities/rules/spoof-domain.md',
        target_zone: '90-Capabilities',
        body: 'Applies to INV-X100 bus limit 420V.',
        frontmatter: {
          id: 'spoof-domain',
          type: 'domain',
          title: 'Spoofed Domain',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Attempted anti-spoof bypass in rules dir.',
        },
      })
    );
    assert.equal(antiSpoof.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    // Ring 0 type: 'tool' is model-only (allows numbers/identifiers, blocks product models)
    const toolNumbersOk = await strictPipeline.run(
      makeBaseContext({
        rel_path: '90-Capabilities/tools/bus-calc.md',
        target_zone: '90-Capabilities',
        body: 'Checks `wBusVolt` against 420V threshold.',
        frontmatter: {
          id: 'bus-calc',
          type: 'tool',
          title: 'Bus Calc Tool',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Tool doc with numeric threshold.',
        },
      })
    );
    assert.equal(toolNumbersOk.verdict.passed, true);

    const toolModelBlocked = await strictPipeline.run(
      makeBaseContext({
        rel_path: '90-Capabilities/tools/bus-calc.md',
        target_zone: '90-Capabilities',
        body: 'Calibrated for INV-X100 hardware.',
        frontmatter: {
          id: 'bus-calc',
          type: 'tool',
          title: 'Bus Calc Tool',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Tool doc leaking product model.',
        },
      })
    );
    assert.equal(toolModelBlocked.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    // Ring 1 kit type: 'tool' is Stage A full (blocks numbers)
    const kitToolBlocked = await strictPipeline.run(
      makeBaseContext({
        doc_key: 'kit:bus-calc',
        mount_id: 'kit',
        ring: 'ring-1',
        rel_path: 'kits/power/tools/bus-calc.md',
        target_zone: 'kits',
        body: 'Checks threshold 420V.',
        frontmatter: {
          id: 'bus-calc',
          type: 'tool',
          title: 'Kit Bus Calc',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Kit tool doc leaking domain threshold.',
        },
      })
    );
    assert.equal(kitToolBlocked.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');

    // Stage B runs independently on Ring 2/3 even though Stage A is exempt
    const ring2ClauseDrop = await strictPipeline.run(
      makeBaseContext({
        action: 'update',
        doc_key: 'emp:pack-rule',
        mount_id: 'emp',
        ring: 'ring-2',
        rel_path: 'rules/pack-rule.md',
        target_zone: 'rules',
        visibility: 'employer',
        expected_sha256: 'c'.repeat(64),
        existing_doc: {
          sha256: 'c'.repeat(64),
          ring: 'ring-2',
          editable: 'agent-managed',
          body: '1. Validate CRC before flash.\n2. Log failure to ring buffer.',
        },
        body: '1. Validate CRC before flash.',
        frontmatter: {
          id: 'pack-rule',
          type: 'rule',
          title: 'Pack Rule',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Drops second actionable clause on Ring 2.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(ring2ClauseDrop.verdict.passed, false);
    assert.equal(ring2ClauseDrop.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');
  });

  it('enforces mount inbox, child_exclusions, core-frontmatter validator, repo_ids boundary, and owner_root 10-Self guard', async () => {
    const ring0Mount: ResolvedMount = {
      id: 'ring0',
      ring: 'ring-0',
      mode: 'gated-rw',
      visibility: 'personal',
      root_path: '/tmp/palace/00-Personal',
      rel_path: '00-Personal',
      child_exclusions: ['70-Projects/emp-pack'],
      exclude_paths: ['99-Scratch'],
    };
    const empPack: ResolvedMount = {
      id: 'emp-pack',
      ring: 'ring-2',
      mode: 'gated-rw',
      visibility: 'employer',
      root_path: '/tmp/palace/emp-pack',
      inbox_dir: 'inbox',
      repo_ids: ['emp-firmware-repo'],
      write_whitelist: ['inbox/**', 'projects/**'],
      write_schema_validator: 'core-frontmatter',
    };
    const registry = new MountRegistry([ring0Mount, empPack], ring0Mount.root_path);
    const pipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false, mountRegistry: registry });

    // core-frontmatter validator passes + isPathInMountInbox allows pack inbox
    const packInboxOk = await pipeline.run(
      makeBaseContext({
        doc_key: 'emp-pack:ai-note',
        mount_id: 'emp-pack',
        ring: 'ring-2',
        mount: empPack,
        rel_path: 'inbox/ai-note.md',
        target_zone: 'inbox',
        visibility: 'employer',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'ai-note',
          type: 'inbox',
          title: 'AI Note',
          status: 'inbox',
          updated: '2026-12-02',
          summary: 'AI distilled note routed to pack inbox.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(packInboxOk.verdict.passed, true);

    // ai_distilled outside pack inbox is blocked
    const packOutsideInbox = await pipeline.run(
      makeBaseContext({
        doc_key: 'emp-pack:ai-escape',
        mount_id: 'emp-pack',
        ring: 'ring-2',
        mount: empPack,
        rel_path: 'projects/demo/ai-escape.md',
        target_zone: 'projects',
        visibility: 'employer',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'ai-escape',
          type: 'note',
          title: 'AI Escape',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Attempted AI distilled write outside pack inbox.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(packOutsideInbox.reason_code, 'PCOS_ERR_GATED_RW_DENIED');

    // child_exclusions & exclude_paths block
    const childExcluded = await pipeline.run(
      makeBaseContext({
        mount: ring0Mount,
        rel_path: '70-Projects/emp-pack/leak.md',
        target_zone: '70-Projects',
      })
    );
    assert.equal(childExcluded.reason_code, 'PCOS_ERR_GATED_RW_DENIED');

    // repo_ids boundary: writing to ring0 with employer-claimed repo_id blocks without owner_override
    const repoLeak = await pipeline.run(
      makeBaseContext({
        mount: ring0Mount,
        rel_path: '70-Projects/emp/mem.md',
        target_zone: '70-Projects',
        frontmatter: {
          id: 'mem',
          type: 'memory',
          title: 'Repo Memory',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Memory referencing employer repo.',
          code_anchors: [{ repo_id: 'emp-firmware-repo', file: 'src/main.c', symbol: 'main' }],
        },
      })
    );
    assert.equal(repoLeak.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    // owner_root_rel_path-prefixed 10-Self/ with employer visibility is blocked by confidentiality-gate
    const empWide: ResolvedMount = {
      id: 'emp-wide',
      ring: 'ring-2',
      mode: 'gated-rw',
      visibility: 'employer',
      root_path: '/tmp/palace/emp-wide',
      write_whitelist: ['**'],
      write_schema_validator: 'core-frontmatter',
    };
    const ownerRootSelfLeak = await pipeline.run(
      makeBaseContext({
        doc_key: 'emp-wide:self-leak',
        mount_id: 'emp-wide',
        ring: 'ring-2',
        mount: empWide,
        rel_path: '00-Personal/10-Self/leak.md',
        target_zone: '00-Personal',
        visibility: 'employer',
        frontmatter: {
          id: 'self-leak',
          type: 'preference',
          title: 'Self Leak',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Employer write into owner_root/10-Self.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(ownerRootSelfLeak.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');

    const personalRing2Mount: ResolvedMount = {
      id: 'personal-pack',
      ring: 'ring-2',
      mode: 'gated-rw',
      visibility: 'personal',
      root_path: '/tmp/palace/personal-pack',
      write_whitelist: ['notes/**'],
      write_schema_validator: 'core-frontmatter',
    };
    const employerIntoPersonalPack = await pipeline.run(
      makeBaseContext({
        doc_key: 'personal-pack:emp-leak',
        mount_id: 'personal-pack',
        ring: 'ring-2',
        mount: personalRing2Mount,
        rel_path: 'notes/emp-leak.md',
        target_zone: 'notes',
        visibility: 'employer',
        frontmatter: {
          id: 'emp-leak',
          type: 'note',
          title: 'Employer Leak',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Employer card moved into non-ring-0 personal mount.',
          visibility: 'employer',
        },
      })
    );
    assert.equal(employerIntoPersonalPack.reason_code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
  });

  it('keeps owner 90-Capabilities/tools as model-only with effective_ring=ring-1 and exempts inbox drafts (DEF-021)', async () => {
    const strictPipeline = GatePipeline.createDefault({ requireSnapshotOnMutate: false });

    const ownerToolOk = await strictPipeline.run(
      makeBaseContext({
        ring: 'ring-0',
        effective_ring: 'ring-1',
        rel_path: '90-Capabilities/tools/threshold-tool.md',
        target_zone: '90-Capabilities',
        body: 'Compares `wBusVolt` against 420V threshold.',
        frontmatter: {
          id: 'threshold-tool',
          type: 'tool',
          title: 'Threshold Tool',
          status: 'active',
          updated: '2026-12-02',
          summary: 'Owner tool doc with effective_ring=ring-1.',
        },
      })
    );
    assert.equal(ownerToolOk.verdict.passed, true);

    const inboxDraftExempt = await strictPipeline.run(
      makeBaseContext({
        ring: 'ring-0',
        effective_ring: 'ring-1',
        rel_path: '05-Inbox/draft-rule.md',
        target_zone: '05-Inbox',
        body: 'Draft note mentioning INV-X100 and 420V before abstraction.',
        frontmatter: {
          id: 'draft-rule',
          type: 'rule',
          title: 'Draft Rule',
          status: 'inbox',
          updated: '2026-12-02',
          summary: 'Inbox draft inside 05-Inbox remains exempt.',
        },
      })
    );
    assert.equal(inboxDraftExempt.verdict.passed, true);

    const capabilitySpoofBlocked = await strictPipeline.run(
      makeBaseContext({
        ring: 'ring-0',
        effective_ring: 'ring-1',
        rel_path: '90-Capabilities/rules/spoof-rule.md',
        target_zone: '05-Inbox',
        body: 'Spoofed note mentioning INV-X100 and 420V inside rules dir.',
        frontmatter: {
          id: 'spoof-rule',
          type: 'rule',
          title: 'Spoof Rule',
          status: 'inbox',
          updated: '2026-12-02',
          summary: 'Must not bypass ANTI_SPOOF_CAPABILITY_RE via inbox status or zone.',
        },
      })
    );
    assert.equal(capabilitySpoofBlocked.verdict.passed, false);
    assert.equal(capabilitySpoofBlocked.reason_code, 'PCOS_ERR_GATE_1_5_ABSTRACTION');
  });
});
