import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { validateMcpToolOutput } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { rollbackFromSnapshot } from '@pcos/telemetry';

const tempDirs: string[] = [];

function createEvolutionPalace(): { root: string; roDir: string; gatedDir: string } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-curator-evo-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const roDir = path.join(dir, 'ring2-ro');
  const gatedDir = path.join(dir, 'ring2-gated');
  for (const zone of ['05-Inbox', '10-Self', '80-Domains', '90-Capabilities', '99-Archive', '.pcos']) {
    fs.mkdirSync(path.join(root, zone), { recursive: true });
  }
  fs.mkdirSync(path.join(roDir, 'notes'), { recursive: true });
  fs.mkdirSync(path.join(gatedDir, '30-Field-Cases'), { recursive: true });
  fs.mkdirSync(path.join(gatedDir, '00-Locked'), { recursive: true });

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: evo-test-palace',
      'owner_ring: ring-0',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '    - feishu',
      '  personal_allowed_schemes:',
      '    - local',
      '    - feishu',
      '    - gdrive',
      '  max_git_file_bytes: 2097152',
      'mounts:',
      '  - id: ext-ro',
      '    ring: ring-2',
      '    mode: ro',
      '    enabled: true',
      '    local_binding_key: ext_ro_dir',
      '    visibility: personal',
      '  - id: ext-gated',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    enabled: true',
      '    local_binding_key: ext_gated_dir',
      '    visibility: employer',
      '    write_whitelist:',
      '      - "30-Field-Cases/**"',
      '    write_schema_validator: field-case-v1',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '  decay_audit_days: 180',
      '',
    ].join('\n'),
    'utf8'
  );

  fs.writeFileSync(
    path.join(root, '.pcos', 'local.yaml'),
    [
      'schema_version: 1',
      'machine_id: test-box',
      'bindings:',
      `  ext_ro_dir: ${JSON.stringify(roDir)}`,
      `  ext_gated_dir: ${JSON.stringify(gatedDir)}`,
      '',
    ].join('\n'),
    'utf8'
  );

  return { root, roDir, gatedDir };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator 5-state evolution, optimistic locking, snapshots & Ring 2 gated-rw', () => {
  it('executes create, update with expected_sha256 lock, snapshot rollback, and supersede chain', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const created = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'cache-policy-v1',
          type: 'domain',
          title: 'Cache Policy V1',
          summary: 'Original cache TTL guidance.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Initial cache TTL is 60 seconds.\n',
      });
      assert.equal(created.status, 'applied');
      const sha1 = created.new_sha256!;

      // Duplicate create without expected_sha256 fails optimistic lock
      const dupCreate = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'cache-policy-v1',
          type: 'domain',
          title: 'Cache Policy V1',
          summary: 'Overwrite attempt.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Should fail.\n',
      });
      assert.equal(dupCreate.status, 'rejected');
      assert.equal(dupCreate.error?.code, 'PCOS_ERR_CONFLICT_SHA256');

      // Stale sha update rejects
      const staleUpd = await curator.propose({
        op: 'update',
        source_channel: 'human_fed',
        target_id: 'ring0:cache-policy-v1',
        expected_sha256: '0'.repeat(64),
        body: 'Stale write.\n',
      });
      assert.equal(staleUpd.status, 'rejected');
      assert.equal(staleUpd.error?.code, 'PCOS_ERR_CONFLICT_SHA256');

      // Valid update + snapshot rollback test
      const updated = await curator.propose({
        op: 'update',
        source_channel: 'human_fed',
        target_id: 'ring0:cache-policy-v1',
        expected_sha256: sha1,
        body: 'Updated cache TTL is 120 seconds.\n',
      });
      assert.equal(updated.status, 'applied');
      const sha2 = updated.new_sha256!;
      assert.notEqual(sha2, sha1);

      const rolledBack = await rollbackFromSnapshot(curator.context.telemetry, updated.snapshot_id!);
      assert.equal(rolledBack.restored_sha256, sha1);

      // Supersede transactional paired write
      const sup = await curator.propose({
        op: 'supersede',
        source_channel: 'human_fed',
        target_id: 'ring0:cache-policy-v2',
        supersedes_id: 'ring0:cache-policy-v1',
        expected_sha256: sha1,
        frontmatter: {
          id: 'cache-policy-v2',
          type: 'domain',
          title: 'Cache Policy V2',
          summary: 'Adaptive TTL cache policy.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Use adaptive TTL based on hit rate.\n',
      });
      assert.equal(sup.status, 'applied');
      const oldDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/cache-policy-v1.md');
      const newDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/cache-policy-v2.md');
      assert.equal(oldDoc.frontmatter.status, 'superseded');
      assert.deepEqual(newDoc.frontmatter.supersedes, ['ring0:cache-policy-v1']);
    } finally {
      curator.close();
    }
  });

  it('rolls back both cards when supersede fails mid-transaction', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const created = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'tx-old',
          type: 'domain',
          title: 'Transactional Old',
          summary: 'Must remain intact on rollback.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Original body untouched.\n',
      });
      const oldSha = created.new_sha256!;

      // Inject failure on second writeDocument call (marking old card superseded)
      const origWrite = curator.context.index.palace.writeDocument.bind(curator.context.index.palace);
      let calls = 0;
      curator.context.index.palace.writeDocument = async (input) => {
        calls += 1;
        if (calls === 2) {
          throw new Error('Simulated IO failure on old card update');
        }
        return origWrite(input);
      };

      await assert.rejects(
        () =>
          curator.propose({
            op: 'supersede',
            source_channel: 'human_fed',
            target_id: 'ring0:tx-new',
            supersedes_id: 'ring0:tx-old',
            expected_sha256: oldSha,
            frontmatter: {
              id: 'tx-new',
              type: 'domain',
              title: 'Transactional New',
              summary: 'Should roll back on IO failure.',
              ext: { routing: { zone: '80-Domains' } },
            },
            body: 'Replacement body.\n',
          }),
        /Simulated IO failure/
      );

      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'tx-new.md')), false);
      const oldAfter = curator.context.index.palace.readDocument('ring0', '80-Domains/tx-old.md');
      assert.equal(oldAfter.sha256, oldSha);
      assert.equal(oldAfter.frontmatter.status, 'active');
    } finally {
      curator.close();
    }
  });

  it('moves documents cross-zone with automatic inbound link repair and supports archive/trash/restore', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const target = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'moving-card',
          type: 'domain',
          title: 'Moving Domain Card',
          summary: 'Starts in inbox then moves to domains.',
        },
        body: 'Domain details inside moving card.\n',
      });
      assert.equal(target.status, 'quarantined_inbox');

      const refCreated = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'referencer-doc',
          type: 'domain',
          title: 'Referencing Card',
          summary: 'Links to moving card via markdown and wikilinks.',
          links: ['ring0:moving-card'],
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'See [Moving Card](../05-Inbox/moving-card.md#details) and [[05-Inbox/moving-card|Alias]].\n',
      });
      assert.equal(refCreated.status, 'applied');

      const dryMove = await curator.curate({
        action: 'move',
        target_id: 'ring0:moving-card',
        expected_sha256: target.new_sha256!,
        destination_zone: '80-Domains',
        dry_run: true,
      });
      assert.equal(validateMcpToolOutput('pcos_curate', dryMove).ok, true);
      assert.equal(dryMove.dry_run, true);
      assert.equal(dryMove.affected_keys?.includes('ring0:referencer-doc'), true);
      assert.equal(fs.existsSync(path.join(root, '05-Inbox', 'moving-card.md')), true);

      const moved = await curator.curate({
        action: 'move',
        target_id: 'ring0:moving-card',
        expected_sha256: target.new_sha256!,
        destination_zone: '80-Domains',
        dry_run: false,
      });
      assert.equal(moved.dry_run, false);
      assert.equal(fs.existsSync(path.join(root, '05-Inbox', 'moving-card.md')), false);
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'moving-card.md')), true);

      const movedDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/moving-card.md');
      assert.equal(movedDoc.frontmatter.status, 'active');

      const refDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/referencer-doc.md');
      assert.ok(refDoc.body.includes('[Moving Card](moving-card.md#details)'));
      assert.ok(refDoc.body.includes('[[80-Domains/moving-card|Alias]]'));
      assert.deepEqual(refDoc.frontmatter.links, ['ring0:moving-card']);

      // Retire to trash + restore
      const trashed = await curator.curate({
        action: 'retire',
        target_id: 'ring0:moving-card',
        expected_sha256: movedDoc.sha256,
        retire_mode: 'trash',
        dry_run: false,
      });
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'moving-card.md')), false);
      const finding = trashed.findings?.[0] as { rel_path: string };
      const trashFileName = path.posix.basename(finding.rel_path);
      const trashId = trashFileName.split('__')[0]!;

      const restored = await curator.curate({
        action: 'restore',
        trash_id: trashId,
        dry_run: false,
      });
      assert.equal(restored.affected_keys?.[0], 'ring0:moving-card');
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'moving-card.md')), true);

      // Retire to 99-Archive
      const restoredDoc = curator.context.index.palace.readDocument('ring0', '80-Domains/moving-card.md');
      const archived = await curator.curate({
        action: 'retire',
        target_id: 'ring0:moving-card',
        expected_sha256: restoredDoc.sha256,
        retire_mode: 'archive',
        dry_run: false,
      });
      assert.equal(archived.dry_run, false);
      assert.equal(fs.existsSync(path.join(root, '99-Archive', 'moving-card.md')), true);
      const archDoc = curator.context.index.palace.readDocument('ring0', '99-Archive/moving-card.md');
      assert.equal(archDoc.frontmatter.status, 'archived');
    } finally {
      curator.close();
    }
  });

  it('enforces Ring 2 ro blocks and gated-rw whitelist + write_schema_validator', async () => {
    const { root, gatedDir } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      writeValidators: {
        'field-case-v1': (ctx) => Boolean(ctx.frontmatter.ext?.['embedded_power']?.['customer']),
      },
    });
    try {
      const roReject = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ext-ro',
        frontmatter: {
          id: 'ro-note',
          type: 'domain',
          title: 'RO Note',
          summary: 'Should fail on ro mount.',
          ext: { routing: { rel_path: 'notes/ro-note.md' } },
        },
        body: 'Cannot write here.\n',
      });
      assert.equal(roReject.status, 'rejected');
      assert.equal(roReject.error?.code, 'PCOS_ERR_MOUNT_READONLY');

      const outsideWhitelist = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ext-gated',
        frontmatter: {
          id: 'locked-note',
          type: 'domain',
          title: 'Outside Whitelist',
          summary: 'Blocked outside write_whitelist.',
          ext: {
            routing: { rel_path: '00-Locked/locked-note.md' },
            embedded_power: { customer: 'acme' },
          },
        },
        body: 'Not allowed.\n',
      });
      assert.equal(outsideWhitelist.status, 'rejected');
      assert.equal(outsideWhitelist.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

      const badSchema = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ext-gated',
        frontmatter: {
          id: 'case-missing-customer',
          type: 'domain',
          title: 'Missing Customer Field',
          summary: 'Should fail custom write_schema_validator.',
          ext: { routing: { rel_path: '30-Field-Cases/case-missing-customer.md' } },
        },
        body: 'Missing customer.\n',
      });
      assert.equal(badSchema.status, 'rejected');
      assert.equal(badSchema.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

      const okWrite = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ext-gated',
        frontmatter: {
          id: 'case-001',
          type: 'domain',
          title: 'Field Case 001',
          summary: 'Validated gated-rw write back.',
          visibility: 'employer',
          ext: {
            routing: { rel_path: '30-Field-Cases/case-001.md' },
            embedded_power: { customer: 'acme-grid' },
          },
        },
        body: 'Confirmed thermal derating threshold on site.\n',
      });
      assert.equal(okWrite.status, 'applied');
      assert.equal(fs.existsSync(path.join(gatedDir, '30-Field-Cases', 'case-001.md')), true);
    } finally {
      curator.close();
    }
  });

  it('clamps ai_distilled proposals to status inbox even if caller requests active', async () => {
    const { root: palaceDir } = createEvolutionPalace();
    const curator = CuratorEngine.open(palaceDir, { enableWatcher: false });
    try {
      const res = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: {
          id: 'ai-attempt-active',
          type: 'rule',
          title: 'AI Attempted Active Rule',
          status: 'active',
          summary: 'Must stay quarantined as inbox.',
        },
        body: 'Prefer deterministic assertions over heuristics.\n',
      });
      assert.equal(res.status, 'quarantined_inbox');
      const saved = curator.context.index.palace.readDocument('ring0', '05-Inbox/ai-attempt-active.md');
      assert.equal(saved.frontmatter.status, 'inbox');
    } finally {
      curator.close();
    }
  });

  it('previews explicit auto_confirm=false update/supersede with zero disk writes (DEF-016)', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const created = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'preview-doc',
          type: 'domain',
          title: 'Preview Target',
          summary: 'Initial content.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Original body text.\n',
      });
      const sha = created.new_sha256!;

      const updPreview = await curator.propose({
        op: 'update',
        source_channel: 'human_fed',
        target_id: 'ring0:preview-doc',
        expected_sha256: sha,
        auto_confirm: false,
        body: 'Proposed update text.\n',
      });
      assert.equal(updPreview.status, 'pending_confirmation');
      assert.ok(updPreview.catalog_card);
      assert.equal(curator.context.index.palace.readDocument('ring0', '80-Domains/preview-doc.md').sha256, sha);

      const supPreview = await curator.propose({
        op: 'supersede',
        source_channel: 'human_fed',
        target_id: 'ring0:preview-doc-v2',
        supersedes_id: 'ring0:preview-doc',
        expected_sha256: sha,
        auto_confirm: false,
        frontmatter: {
          id: 'preview-doc-v2',
          type: 'domain',
          title: 'Preview Replacement',
          summary: 'Replacement preview.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Replacement body preview.\n',
      });
      assert.equal(supPreview.status, 'pending_confirmation');
      assert.ok(supPreview.catalog_card);
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'preview-doc-v2.md')), false);
      assert.equal(curator.context.index.palace.readDocument('ring0', '80-Domains/preview-doc.md').frontmatter.status, 'active');
    } finally {
      curator.close();
    }
  });

  it('blocks ai_distilled update/supersede outside inbox and previews inbox updates (DEF-016)', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, { enableWatcher: false });
    try {
      const formal = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'formal-card',
          type: 'domain',
          title: 'Formal Card',
          summary: 'Protected outside inbox.',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Formal body.\n',
      });
      const updBlock = await curator.propose({
        op: 'update',
        source_channel: 'ai_distilled',
        target_id: 'ring0:formal-card',
        expected_sha256: formal.new_sha256!,
        body: 'AI overwrite attempt.\n',
      });
      assert.equal(updBlock.status, 'rejected');
      assert.equal(updBlock.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

      const supBlock = await curator.propose({
        op: 'supersede',
        source_channel: 'ai_distilled',
        target_id: 'ring0:ai-sup-formal',
        supersedes_id: 'ring0:formal-card',
        expected_sha256: formal.new_sha256!,
        frontmatter: { id: 'ai-sup-formal', type: 'domain', title: 'AI Sup', summary: 'Blocked.' },
        body: 'AI supersede attempt.\n',
      });
      assert.equal(supBlock.status, 'rejected');
      assert.equal(supBlock.error?.code, 'PCOS_ERR_GATED_RW_DENIED');

      const inboxCard = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        frontmatter: { id: 'ai-inbox-card', type: 'inbox', title: 'Inbox Card', summary: 'Editable in inbox.' },
        body: 'Initial inbox text.\n',
      });
      const inboxPreview = await curator.propose({
        op: 'update',
        source_channel: 'ai_distilled',
        target_id: 'ring0:ai-inbox-card',
        expected_sha256: inboxCard.new_sha256!,
        body: 'Updated inbox draft.\n',
      });
      assert.equal(inboxPreview.status, 'pending_confirmation');
      assert.equal(curator.context.index.palace.readDocument('ring0', '05-Inbox/ai-inbox-card.md').sha256, inboxCard.new_sha256);
    } finally {
      curator.close();
    }
  });

  it('blocks cross-mount employer -> ring0 supersede even if caller passes visibility personal (DEF-016)', async () => {
    const { root } = createEvolutionPalace();
    const curator = CuratorEngine.open(root, {
      enableWatcher: false,
      writeValidators: {
        'field-case-v1': (ctx) => Boolean(ctx.frontmatter.ext?.['embedded_power']?.['customer']),
      },
    });
    try {
      const emp = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ext-gated',
        frontmatter: {
          id: 'emp-case-01',
          type: 'domain',
          title: 'Employer Case 01',
          summary: 'Confidential employer case.',
          visibility: 'employer',
          ext: {
            routing: { rel_path: '30-Field-Cases/emp-case-01.md' },
            embedded_power: { customer: 'acme-corp' },
          },
        },
        body: 'Internal thermal profile.\n',
      });
      assert.equal(emp.status, 'applied');

      const leak = await curator.propose({
        op: 'supersede',
        source_channel: 'human_fed',
        auto_confirm: true,
        target_mount: 'ring0',
        target_id: 'ring0:leaked-case-01',
        supersedes_id: 'ext-gated:emp-case-01',
        expected_sha256: emp.new_sha256!,
        frontmatter: {
          id: 'leaked-case-01',
          type: 'domain',
          title: 'Leaked Case',
          summary: 'Attempt downgrade to ring0.',
          visibility: 'personal',
          ext: { routing: { zone: '80-Domains' } },
        },
        body: 'Should not land in ring0.\n',
      });
      assert.equal(leak.status, 'rejected');
      assert.equal(leak.error?.code, 'PCOS_ERR_CONFIDENTIALITY_BLOCK');
      assert.equal(fs.existsSync(path.join(root, '80-Domains', 'leaked-case-01.md')), false);
      const stillActive = curator.context.index.palace.readDocument('ext-gated', '30-Field-Cases/emp-case-01.md');
      assert.equal(stillActive.frontmatter.status, 'active');
    } finally {
      curator.close();
    }
  });
});
