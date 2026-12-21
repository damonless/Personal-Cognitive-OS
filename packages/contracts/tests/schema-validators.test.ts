import assert from 'node:assert/strict';
import test from 'node:test';
import {
  PcosError,
  assertValid,
  validateCoreFrontmatter,
  validateGitCommitPolicy,
  validateKitManifest,
  validateLocalBinding,
  validateMcpToolInput,
  validatePalaceManifest,
  validateSchemaAdapter,
} from '@pcos/contracts';

const VALID_SHA = 'a'.repeat(64);

test('validateCoreFrontmatter accepts Core 6 + depth-2 ext and rejects violations', () => {
  const valid = validateCoreFrontmatter({
    id: 'pcos-sample-doc',
    type: 'architecture',
    title: 'Sample Doc',
    status: 'active',
    updated: '2026-12-02',
    summary: 'Concise summary within 120 characters.',
    visibility: 'personal',
    asset_refs: ['local://${ASSETS_ROOT}/docs/spec.pdf', 'gdrive://file/123'],
    code_anchors: [{ repo_id: 'pcos', file: 'src/index.ts', symbol: 'main', line_start: 1, line_end: 10 }],
    ext: { embedded_power: { raw_type: 'topology', tags: ['buck', 'llc'] } },
  });
  assert.equal(valid.ok, true);

  const missingCore = validateCoreFrontmatter({ id: 'x', type: 'note' });
  assert.equal(missingCore.ok, false);
  assert.throws(() => assertValid(missingCore), (err) => err instanceof PcosError && err.code === 'PCOS_ERR_SCHEMA_INVALID');

  const employerGdrive = validateCoreFrontmatter({
    id: 'emp-doc',
    type: 'domain',
    title: 'Employer Doc',
    status: 'active',
    updated: '2026-12-02',
    summary: 'Employer asset must block gdrive.',
    visibility: 'employer',
    asset_refs: ['gdrive://forbidden'],
  });
  assert.equal(employerGdrive.ok, false);

  const deepExt = validateCoreFrontmatter({
    id: 'deep-ext',
    type: 'note',
    title: 'Deep Ext',
    status: 'active',
    updated: '2026-12-02',
    summary: 'Depth 3 ext object must fail.',
    ext: { demo: { nested: { illegal: true } } },
  });
  assert.equal(deepExt.ok, false);
});

test('validatePalaceManifest and validateLocalBinding enforce gated-rw and bounds', () => {
  const validManifest = validatePalaceManifest({
    schema_version: 1,
    palace_id: 'my-palace',
    owner_ring: 'ring-0',
    asset_policy: {
      employer_allowed_schemes: ['local', 'feishu'],
      personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
      max_git_file_bytes: 2097152,
    },
    mounts: [
      {
        id: 'employer-kb',
        ring: 'ring-2',
        mode: 'ro',
        enabled: true,
        local_binding_key: 'employer_kb_root',
        visibility: 'employer',
      },
    ],
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
    },
  });
  assert.equal(validManifest.ok, true);

  const missingGatedRwFields = validatePalaceManifest({
    schema_version: 1,
    palace_id: 'my-palace',
    owner_ring: 'ring-0',
    asset_policy: {
      employer_allowed_schemes: ['local'],
      personal_allowed_schemes: ['local'],
      max_git_file_bytes: 1024,
    },
    mounts: [
      {
        id: 'rw-pack',
        ring: 'ring-2',
        mode: 'gated-rw',
        enabled: true,
        local_binding_key: 'rw_root',
        visibility: 'employer',
      },
    ],
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
    },
  });
  assert.equal(missingGatedRwFields.ok, false);

  const localBinding = validateLocalBinding({
    schema_version: 1,
    machine_id: 'win-dev-01',
    bindings: { ASSETS_ROOT: '/var/tmp/assets' },
    host_targets: { antigravity: '/var/tmp/demo/.gemini/GEMINI.md' },
  });
  assert.equal(localBinding.ok, true);
});

test('validateSchemaAdapter, validateKitManifest, and validateGitCommitPolicy work', () => {
  const adapter = validateSchemaAdapter({
    id_field: 'id',
    type_field: 'type',
    ext_namespace: 'ext.embedded_power',
    value_maps: ['editable:auto-generated=generated'],
  });
  assert.equal(adapter.ok, true);
  assert.equal(validateSchemaAdapter({ id_field: 'id', type_field: 'type', ext_namespace: 'bad' }).ok, false);

  const kit = validateKitManifest({
    schema_version: 1,
    id: 'software-engineering',
    version: '0.1.0',
    ring: 'ring-1',
    title: 'Software Engineering Kit',
    description: 'Core engineering templates and validators.',
    tools: [
      {
        id: 'check-links',
        entrypoint: 'tools/check-links.mjs',
        runtime: 'node',
        self_test_arg: '--self-test',
        timeout_ms: 5000,
      },
    ],
  });
  assert.equal(kit.ok, true);
  assert.equal(
    validateKitManifest({
      schema_version: 1,
      id: 'bad-kit',
      version: '0.1.0',
      ring: 'ring-1',
      title: 'Bad Kit',
      description: 'Traversal test',
      rules: [{ id: 'r1', path: '../escape.md' }],
    }).ok,
    false
  );

  const policy = validateGitCommitPolicy({
    schema_version: 1,
    header: {
      max_length: 72,
      pattern: '^(feat|fix|refactor|perf|docs|test|chore|build|ci|revert)\\(([a-z-]+)\\)(!)?: [a-z0-9].{1,60}[^.]$',
      language: 'en',
      disallow_trailing_period: true,
    },
    canonical_scopes: [
      'contracts', 'palace', 'index', 'ast', 'gatekeeper', 'telemetry', 'exec',
      'curator', 'host-sync', 'mcp', 'cli', 'kits', 'docs', 'tooling', 'multi',
    ],
    tiers: {
      tier1: { types: ['fix', 'docs', 'test', 'chore', 'build', 'ci', 'revert'], required_trailers: ['Why', 'Verify'] },
      tier2: {
        types: ['feat', 'refactor', 'perf'],
        min_decision_trailers: 1,
        decision_trailer_keys: ['Decision', 'Rejected', 'Invariant', 'Supersedes'],
        kebab_key_pattern: '^\\[[a-z0-9][a-z0-9-]{1,63}\\] .+',
        multi_scope_trailer: 'Scopes',
      },
    },
    forbidden_trailers: ['Model', 'Assisted-by', 'Co-authored-by', 'Generated-by'],
    hooks: {
      commit_msg_hook: '.githooks/commit-msg',
      pre_push_hook: '.githooks/pre-push',
      line_endings: 'lf',
      disallow_no_verify: true,
    },
    milestone_tags: { cadence_min_commits: 25, cadence_max_commits: 30, max_annotation_lines: 20 },
    git_context: { max_brief_chars: 8000, max_brief_latency_ms: 1000 },
  });
  assert.equal(policy.ok, true);
});

test('validateMcpToolInput enforces 5-tool conditional requirements', () => {
  assert.equal(validateMcpToolInput('pcos_search', { level: 'L0' }).ok, true);
  assert.equal(validateMcpToolInput('pcos_search', { level: 'L1' }).ok, false);
  assert.equal(validateMcpToolInput('pcos_inspect', { id: 'ring0:doc-1', line_range: { start: 10, end: 5 } }).ok, false);
  assert.equal(validateMcpToolInput('pcos_run', { tool_id: 'check-links', args: {} }).ok, true);
  assert.equal(validateMcpToolInput('pcos_propose', { op: 'update', source_channel: 'human_fed', target_id: 'ring0:x' }).ok, false);
  assert.equal(
    validateMcpToolInput('pcos_propose', {
      op: 'supersede',
      source_channel: 'human_fed',
      target_id: 'ring0:new',
      supersedes_id: 'ring0:old',
      expected_sha256: VALID_SHA,
    }).ok,
    true
  );
  assert.equal(validateMcpToolInput('pcos_curate', { action: 'move', target_id: 'ring0:a', expected_sha256: VALID_SHA }).ok, false);
  assert.equal(validateMcpToolInput('pcos_curate', { action: 'undo_pref', undo_id: 'undo-1' }).ok, true);
});

test('validateCoreFrontmatter validates optional code_anchors[].branch patterns', () => {
  const mkDoc = (branch?: string) => ({
    id: 'branch-test-doc',
    type: 'memory',
    title: 'Branch Anchor Test',
    status: 'active',
    updated: '2026-12-09',
    summary: 'Verify optional branch field validation.',
    code_anchors: [{ repo_id: 'demo-repo', file: 'src/Worker.cs', symbol: 'Worker.Run', ...(branch !== undefined ? { branch } : {}) }],
  });

  for (const validBranch of [undefined, 'main', 'feature/v2-ast', 'release/1.2.0']) {
    assert.equal(validateCoreFrontmatter(mkDoc(validBranch)).ok, true, `expected valid branch: ${String(validBranch)}`);
  }
  for (const invalidBranch of ['', '--flag', 'feat..bad', 'has space', 'bad~1']) {
    assert.equal(validateCoreFrontmatter(mkDoc(invalidBranch)).ok, false, `expected invalid branch: ${invalidBranch}`);
  }
});

test('validatePalaceManifest enforces oneOf[rel_path, local_binding_key] and new single-repo fields', () => {
  const base = {
    schema_version: 1,
    palace_id: 'single-repo-palace',
    owner_ring: 'ring-0',
    owner_root_rel_path: '00-Personal',
    asset_policy: {
      employer_allowed_schemes: ['local', 'feishu'],
      personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
      max_git_file_bytes: 2097152,
    },
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
    },
  };

  const withRelPath = validatePalaceManifest({
    ...base,
    mounts: [
      {
        id: 'pack-a',
        ring: 'ring-2',
        mode: 'gated-rw',
        enabled: true,
        rel_path: '20-Packs/pack-a',
        visibility: 'employer',
        asset_root_id: 'ASSETS_ROOT',
        repo_ids: ['repo-alpha', 'repo-beta'],
        tools_dir: 'tools',
        projects_dir: 'projects',
        archive_dir: 'archive',
        inbox_dir: 'inbox',
        exclude_paths: ['tmp', 'drafts'],
        write_whitelist: ['**'],
        write_schema_validator: 'core-frontmatter',
      },
    ],
  });
  assert.equal(withRelPath.ok, true, JSON.stringify(withRelPath));

  const bothLocationFields = validatePalaceManifest({
    ...base,
    mounts: [
      {
        id: 'pack-both',
        ring: 'ring-2',
        mode: 'ro',
        enabled: true,
        rel_path: '20-Packs/pack-both',
        local_binding_key: 'pack_both_path',
        visibility: 'employer',
      },
    ],
  });
  assert.equal(bothLocationFields.ok, false);

  const neitherLocationField = validatePalaceManifest({
    ...base,
    mounts: [
      {
        id: 'pack-neither',
        ring: 'ring-2',
        mode: 'ro',
        enabled: true,
        visibility: 'employer',
      },
    ],
  });
  assert.equal(neitherLocationField.ok, false);

  assert.equal(
    validateMcpToolInput('pcos_propose', {
      op: 'create',
      source_channel: 'verified_code_memory',
      target_rel_path: 'projects/demo/note.md',
      target_zone: 'projects',
      repo_id: 'repo-alpha',
    }).ok,
    true
  );
  assert.equal(
    validateMcpToolInput('pcos_curate', {
      action: 'move',
      target_id: 'ring0:doc-1',
      expected_sha256: VALID_SHA,
      destination_zone: 'projects',
      destination_mount: 'pack-a',
    }).ok,
    true
  );
});

test('ADR-0002 contract extensions validate ring_routes, repo_id, peers, batch ops, and fact_ledger', () => {
  const manifest = validatePalaceManifest({
    schema_version: 1,
    palace_id: 'ortho-palace',
    owner_ring: 'ring-0',
    owner_root_rel_path: '00-Personal',
    ring_routes: ['10-Self=ring-0', '90-Capabilities=ring-1', '80-Domains=ring-2', '70-Projects=ring-3'],
    asset_policy: {
      employer_allowed_schemes: ['local', 'feishu'],
      personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
      max_git_file_bytes: 2097152,
    },
    mounts: [
      {
        id: 'pack-alpha',
        ring: 'ring-2',
        mode: 'gated-rw',
        enabled: true,
        rel_path: '20-Packs/pack-alpha',
        visibility: 'employer',
        ring_routes: ['domains=ring-2', 'capabilities=ring-2', 'projects=ring-3'],
        write_whitelist: ['**'],
        write_schema_validator: 'core-frontmatter',
      },
    ],
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
    },
  });
  assert.equal(manifest.ok, true, JSON.stringify(manifest));

  const badRoute = validatePalaceManifest({
    schema_version: 1,
    palace_id: 'bad-route',
    owner_ring: 'ring-0',
    ring_routes: ['10-Self=ring-9'],
    asset_policy: {
      employer_allowed_schemes: ['local'],
      personal_allowed_schemes: ['local'],
      max_git_file_bytes: 2097152,
    },
    mounts: [],
    indexing: {
      auto_hydrate_human_notes: true,
      strict_validate_agent_writes: true,
      trash_retention_days: 30,
    },
  });
  assert.equal(badRoute.ok, false);

  assert.equal(
    validateMcpToolInput('pcos_search', {
      level: 'L1',
      query: 'power loop',
      repo_id: 'demo-repo',
      ext_filter: { domain: 'control' },
    }).ok,
    true
  );

  assert.equal(
    validateMcpToolInput('pcos_propose', {
      op: 'create',
      source_channel: 'human_fed',
      target_mount: 'pack-alpha',
      operations: [
        { op: 'create', target_rel_path: 'domains/a.md', body: 'A' },
        { op: 'update', target_id: 'pack-alpha:peer-b', expected_sha256: VALID_SHA, body: 'B' },
      ],
      fact_ledger: {
        asset_id: 'asset-001',
        items: [{ token: 'limit_w', comparator: '<=', value: '60', unit: 'W', required: true }],
      },
    }).ok,
    true
  );
});

test('DEF-030 pcos_propose allows operations without top-level op and validates per-item allOf', () => {
  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      target_mount: 'pack-alpha',
      operations: [
        { op: 'create', target_rel_path: 'domains/a.md', body: 'Card A' },
      ],
    }).ok,
    true
  );

  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      target_mount: 'pack-alpha',
    }).ok,
    false
  );

  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      operations: [{ op: 'update', target_id: 'pack-alpha:a' }],
    }).ok,
    false
  );
  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      operations: [{ op: 'update', expected_sha256: VALID_SHA }],
    }).ok,
    false
  );

  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      operations: [{ op: 'supersede', supersedes_id: 'pack-alpha:old', expected_sha256: VALID_SHA, body: 'New' }],
    }).ok,
    true
  );
  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      operations: [{ op: 'supersede', expected_sha256: VALID_SHA }],
    }).ok,
    false
  );
  assert.equal(
    validateMcpToolInput('pcos_propose', {
      source_channel: 'human_fed',
      operations: [{ op: 'supersede', supersedes_id: 'pack-alpha:old' }],
    }).ok,
    false
  );
});
