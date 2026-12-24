import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, it } from 'node:test';
import { CuratorEngine } from '@pcos/curator';

const tempDirs: string[] = [];

function writeCard(filePath: string, fmLines: readonly string[], body: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, ['---', ...fmLines, '---', body, ''].join('\n'), 'utf8');
}

function createRing2Fixture(): { root: string; repoRoots: Record<string, string> } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-ring2-suggester-'));
  tempDirs.push(dir);
  const root = path.join(dir, 'palace');
  const ring0Root = path.join(root, '00-Personal');
  const empRoot = path.join(root, '20-Employer');
  const pubRoot = path.join(root, '30-Public');
  const personalRepo = path.join(dir, 'personal-repo');
  const empRepo = path.join(dir, 'emp-repo');
  const pubRepo = path.join(dir, 'pub-repo');

  for (const d of [
    path.join(ring0Root, '05-Inbox'),
    path.join(ring0Root, '10-Self'),
    path.join(ring0Root, '70-Projects', 'personal-repo', 'memories'),
    path.join(ring0Root, '80-Domains'),
    path.join(empRoot, 'inbox'),
    path.join(empRoot, 'domains'),
    path.join(empRoot, 'projects', 'emp-repo', 'memories'),
    path.join(pubRoot, 'inbox'),
    path.join(pubRoot, 'domains'),
    path.join(pubRoot, 'projects', 'pub-repo', 'memories'),
    path.join(root, '.pcos'),
    path.join(personalRepo, 'src'),
    path.join(empRepo, 'src'),
    path.join(pubRepo, 'src'),
  ]) {
    fs.mkdirSync(d, { recursive: true });
  }

  for (const repo of [personalRepo, empRepo, pubRepo]) {
    fs.writeFileSync(
      path.join(repo, 'src', 'dma.ts'),
      'export function flushDmaCache(len: number): number {\n  return len;\n}\n',
      'utf8'
    );
  }

  fs.writeFileSync(
    path.join(root, 'palace.yaml'),
    [
      'schema_version: 1',
      'palace_id: ring2-suggester-test',
      'owner_ring: ring-0',
      'owner_root_rel_path: 00-Personal',
      'asset_policy:',
      '  employer_allowed_schemes:',
      '    - local',
      '  personal_allowed_schemes:',
      '    - local',
      '  max_git_file_bytes: 2097152',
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
      '      - emp-repo',
      '    write_whitelist:',
      '      - inbox/**',
      '      - domains/**',
      '      - projects/**',
      '    write_schema_validator: core-frontmatter',
      '  - id: pub-pack',
      '    enabled: true',
      '    ring: ring-2',
      '    mode: gated-rw',
      '    visibility: public',
      '    rel_path: 30-Public',
      '    inbox_dir: inbox',
      '    projects_dir: projects',
      '    repo_ids:',
      '      - pub-repo',
      '    write_whitelist:',
      '      - inbox/**',
      '      - domains/**',
      '      - projects/**',
      '    write_schema_validator: core-frontmatter',
      'indexing:',
      '  auto_hydrate_human_notes: true',
      '  strict_validate_agent_writes: true',
      '  trash_retention_days: 30',
      '  decay_audit_days: 180',
      '',
    ].join('\n'),
    'utf8'
  );

  // Personal ring-2 cards: 2 matching principles, 1 weaker matching principle, 1 MOC hub, 1 home hub, 1 preference
  writeCard(
    path.join(ring0Root, '80-Domains', 'dma-cache-rules.md'),
    [
      'id: dma-cache-rules',
      'type: domain',
      'title: DMA Cache Coherency Rules',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [dma, cache, coherency]',
      'summary: Rules for flushing DMA cache lines before peripheral transfers.',
    ],
    '# DMA Cache Coherency Rules\n'
  );
  writeCard(
    path.join(ring0Root, '80-Domains', 'buffer-alignment.md'),
    [
      'id: buffer-alignment',
      'type: domain',
      'title: DMA Buffer Alignment Guide',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [dma, buffer]',
      'summary: Alignment rules for DMA cache buffers.',
    ],
    '# DMA Buffer Alignment Guide\n'
  );
  writeCard(
    path.join(ring0Root, '80-Domains', 'dma-minor-notes.md'),
    [
      'id: dma-minor-notes',
      'type: domain',
      'title: Peripheral Notes',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [peripheral]',
      'summary: General peripheral notes mentioning dma once alongside uart gpio timer pwm spi.',
    ],
    '# Peripheral Notes\n'
  );
  writeCard(
    path.join(ring0Root, '80-Domains', 'dma-moc.md'),
    [
      'id: dma-moc',
      'type: moc',
      'title: DMA Cache MOC Hub',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [dma, cache]',
      'summary: Hub index for DMA cache coherency docs.',
    ],
    '# DMA Cache MOC Hub\n'
  );
  writeCard(
    path.join(ring0Root, '80-Domains', 'home.md'),
    [
      'id: domain-home',
      'type: domain',
      'title: DMA Cache Home',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [dma, cache]',
      'summary: Home entry for DMA cache coherency.',
    ],
    '# Home\n'
  );
  writeCard(
    path.join(ring0Root, '80-Domains', 'dma-pref.md'),
    [
      'id: dma-pref',
      'type: preference',
      'title: DMA Cache Preference',
      'status: active',
      'updated: 2026-12-20',
      'visibility: personal',
      'tags: [dma, cache]',
      'summary: Personal preference for DMA cache coherency.',
    ],
    '# Preference\n'
  );
  writeCard(
    path.join(empRoot, 'domains', 'emp-dma-guide.md'),
    [
      'id: emp-dma-guide',
      'type: domain',
      'title: Employer DMA Cache Standard',
      'status: active',
      'updated: 2026-12-20',
      'visibility: employer',
      'tags: [dma, cache, coherency]',
      'summary: Internal employer DMA cache flush and coherency standard.',
    ],
    '# Employer DMA Cache Standard\n'
  );
  writeCard(
    path.join(pubRoot, 'domains', 'pub-dma-primer.md'),
    [
      'id: pub-dma-primer',
      'type: domain',
      'title: Public DMA Primer',
      'status: active',
      'updated: 2026-12-20',
      'visibility: public',
      'tags: [dma]',
      'summary: Public primer covering DMA peripheral transfer basics.',
    ],
    '# Public DMA Primer\n'
  );

  return {
    root,
    repoRoots: {
      'personal-repo': personalRepo,
      'emp-repo': empRepo,
      'pub-repo': pubRepo,
    },
  };
}

function makeMemoryInput(overrides: {
  id: string;
  repoId: string;
  targetMount?: string;
  visibility?: 'personal' | 'employer' | 'public';
  links?: string[];
  body?: string;
  autoConfirm?: boolean;
}) {
  return {
    op: 'create' as const,
    source_channel: 'verified_code_memory' as const,
    ...(overrides.autoConfirm !== undefined ? { auto_confirm: overrides.autoConfirm } : {}),
    ...(overrides.targetMount !== undefined ? { target_mount: overrides.targetMount } : {}),
    repo_id: overrides.repoId,
    frontmatter: {
      id: overrides.id,
      type: 'memory' as const,
      title: 'Flush DMA Cache Before Transfer',
      summary: 'Verified DMA cache coherency buffer flush fix.',
      tags: ['dma', 'cache', 'coherency'],
      ...(overrides.visibility !== undefined ? { visibility: overrides.visibility } : {}),
      ...(overrides.links !== undefined ? { links: overrides.links } : {}),
      code_anchors: [{ repo_id: overrides.repoId, file: 'src/dma.ts', symbol: 'flushDmaCache' }],
      ext: { memory: { evidence: 'Before: stale DMA cache buffer; After: flushDmaCache restores coherency.' } },
    },
    body: overrides.body ?? 'Before: stale DMA cache buffer.\nAfter: flushDmaCache restores coherency.\n',
  };
}

afterEach(() => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe('@pcos/curator ring-2 weave hints (EXT-005)', () => {
  it('appends non-blocking Top-2 ring2_weave_hint warnings for unlinked verified_code_memory and preview mode', async () => {
    const { root, repoRoots } = createRing2Fixture();
    const curator = CuratorEngine.open(root, { enableWatcher: false, repoRoots });
    try {
      const preview = await curator.propose(
        makeMemoryInput({ id: 'dma-preview', repoId: 'personal-repo', targetMount: 'ring0', autoConfirm: false })
      );
      assert.equal(preview.status, 'pending_confirmation');
      const previewHints = preview.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:'));
      assert.equal(previewHints.length, 2);
      assert.ok(previewHints[0]?.includes('[[ring0:dma-cache-rules]]'));

      const applied = await curator.propose(
        makeMemoryInput({ id: 'dma-fix-1', repoId: 'personal-repo', targetMount: 'ring0' })
      );
      assert.equal(applied.status, 'applied');
      const hints = applied.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:'));
      assert.equal(hints.length, 2);
      assert.ok(hints[0]?.includes('[[ring0:dma-cache-rules]]'));
      assert.ok(hints[1]?.includes('[[ring0:buffer-alignment]]'));
      assert.ok(hints.every((h) => !h.includes('dma-moc') && !h.includes('domain-home') && !h.includes('dma-pref') && !h.includes('dma-minor-notes') && !h.includes('emp-dma-guide')));
    } finally {
      curator.close();
    }
  });

  it('suppresses hints when explicitly linked to an active non-hub ring-2 card, but not when only linked to a hub MOC', async () => {
    const { root, repoRoots } = createRing2Fixture();
    const curator = CuratorEngine.open(root, { enableWatcher: false, repoRoots });
    try {
      const byBody = await curator.propose(
        makeMemoryInput({
          id: 'dma-linked-body',
          repoId: 'personal-repo',
          targetMount: 'ring0',
          body: 'Before: stale DMA cache.\nAfter: aligned with [[dma-cache-rules#Overview|DMA Rules]].\n',
        })
      );
      assert.equal(byBody.status, 'applied');
      assert.equal(byBody.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);

      const byFm = await curator.propose(
        makeMemoryInput({
          id: 'dma-linked-fm',
          repoId: 'personal-repo',
          targetMount: 'ring0',
          links: ['ring0:dma-cache-rules'],
        })
      );
      assert.equal(byFm.status, 'applied');
      assert.equal(byFm.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);

      const onlyMoc = await curator.propose(
        makeMemoryInput({
          id: 'dma-linked-moc',
          repoId: 'personal-repo',
          targetMount: 'ring0',
          body: 'Before: stale DMA cache.\nAfter: listed in [[dma-moc]] and [[domain-home]].\n',
        })
      );
      assert.equal(onlyMoc.status, 'applied');
      const mocHints = onlyMoc.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:'));
      assert.equal(mocHints.length, 2);
      assert.ok(mocHints[0]?.includes('[[ring0:dma-cache-rules]]'));
    } finally {
      curator.close();
    }
  });

  it('enforces strict cross-visibility isolation across personal, employer, and public tiers', async () => {
    const { root, repoRoots } = createRing2Fixture();
    const curator = CuratorEngine.open(root, { enableWatcher: false, repoRoots });
    try {
      const emp = await curator.propose(
        makeMemoryInput({ id: 'emp-dma-fix', repoId: 'emp-repo', targetMount: 'emp-pack', visibility: 'employer' })
      );
      assert.equal(emp.status, 'applied');
      const empHints = emp.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:'));
      assert.equal(empHints.length, 2);
      assert.ok(empHints.some((h) => h.includes('[[emp-pack:emp-dma-guide]]')));
      assert.ok(empHints.some((h) => h.includes('[[pub-pack:pub-dma-primer]]')));
      assert.ok(empHints.every((h) => !h.includes('ring0:')));

      const pub = await curator.propose(
        makeMemoryInput({ id: 'pub-dma-fix', repoId: 'pub-repo', targetMount: 'pub-pack', visibility: 'public' })
      );
      assert.equal(pub.status, 'applied');
      const pubHints = pub.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:'));
      assert.equal(pubHints.length, 1);
      assert.ok(pubHints[0]?.includes('[[pub-pack:pub-dma-primer]]'));
      assert.ok(pubHints.every((h) => !h.includes('ring0:') && !h.includes('emp-pack:')));
    } finally {
      curator.close();
    }
  });

  it('does not emit ring2_weave_hint for human_fed, ai_distilled, or explicit_preference channels', async () => {
    const { root, repoRoots } = createRing2Fixture();
    const curator = CuratorEngine.open(root, { enableWatcher: false, repoRoots });
    try {
      const human = await curator.propose({
        op: 'create',
        source_channel: 'human_fed',
        auto_confirm: true,
        frontmatter: {
          id: 'human-dma-note',
          type: 'note',
          title: 'DMA Cache Note',
          summary: 'Human DMA cache coherency note.',
          tags: ['dma', 'cache', 'coherency'],
          ext: { routing: { zone: '60-Learning' } },
        },
        body: 'Human note on DMA cache coherency.\n',
      });
      assert.equal(human.status, 'applied');
      assert.equal(human.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);

      const ai = await curator.propose({
        op: 'create',
        source_channel: 'ai_distilled',
        auto_confirm: true,
        frontmatter: {
          id: 'ai-dma-note',
          type: 'inbox',
          title: 'AI DMA Cache Draft',
          summary: 'AI distilled DMA cache coherency note.',
          tags: ['dma', 'cache', 'coherency'],
        },
        body: 'AI draft about DMA cache coherency.\n',
      });
      assert.equal(ai.status, 'quarantined_inbox');
      assert.equal(ai.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);

      const pref = await curator.propose({
        op: 'create',
        source_channel: 'explicit_preference',
        auto_confirm: true,
        frontmatter: {
          id: 'pref-dma-style',
          type: 'preference',
          title: 'DMA Cache Preference Rule',
          summary: 'Always check DMA cache coherency.',
          tags: ['dma', 'cache', 'coherency'],
        },
        body: 'Prefer checking DMA cache coherency before transfers.\n',
      });
      assert.equal(pref.status, 'applied');
      assert.equal(pref.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);
    } finally {
      curator.close();
    }
  });

  it('resolves bare wikilinks consistently between auto_confirm:false preview and commit when doc_id collides across visibilities', async () => {
    const { root, repoRoots } = createRing2Fixture();
    // Create colliding doc_id "shared-dma-id" in both ring0 (personal) and emp-pack (employer)
    writeCard(
      path.join(root, '00-Personal', '80-Domains', 'shared-dma-id.md'),
      [
        'id: shared-dma-id',
        'type: domain',
        'title: Personal Shared DMA Principle',
        'status: active',
        'updated: 2026-12-01',
        'visibility: personal',
        'summary: Personal DMA principle sharing bare id.',
        'tags: [dma, cache]',
      ],
      '# Personal Shared DMA\n'
    );
    writeCard(
      path.join(root, '20-Employer', 'domains', 'shared-dma-id.md'),
      [
        'id: shared-dma-id',
        'type: domain',
        'title: Employer Shared DMA Principle',
        'status: active',
        'updated: 2026-12-01',
        'visibility: employer',
        'summary: Employer DMA principle sharing bare id.',
        'tags: [dma, cache]',
      ],
      '# Employer Shared DMA\n'
    );

    const curator = CuratorEngine.open(root, { enableWatcher: false, repoRoots });
    try {
      const preview = await curator.propose(
        makeMemoryInput({
          id: 'emp-bare-link-collision',
          repoId: 'emp-repo',
          targetMount: 'emp-pack',
          visibility: 'employer',
          autoConfirm: false,
          body: 'Before: stale DMA.\nAfter: aligned with [[shared-dma-id]].\n',
        })
      );
      assert.equal(preview.status, 'pending_confirmation');
      assert.equal(preview.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);

      const committed = await curator.propose(
        makeMemoryInput({
          id: 'emp-bare-link-collision',
          repoId: 'emp-repo',
          targetMount: 'emp-pack',
          visibility: 'employer',
          body: 'Before: stale DMA.\nAfter: aligned with [[shared-dma-id]].\n',
        })
      );
      assert.equal(committed.status, 'applied');
      assert.equal(committed.gate_verdict.warnings.filter((w) => w.startsWith('ring2_weave_hint:')).length, 0);
    } finally {
      curator.close();
    }
  });
});
