import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MCP_TOOL_NAMES,
  loadFrozenSchema,
  validateMcpToolInput,
  type CurateInput,
  type DecayMode,
} from '@pcos/contracts';

const VALID_SHA = 'a'.repeat(64);

test('reflect_brief and decay options validate per Wave 2 CurateInput contract', () => {
  const mode: DecayMode = 'recall_only';
  const typedBrief: CurateInput = { action: 'reflect_brief', target_mount: 'ring0' };
  const typedDecay: CurateInput = { action: 'decay_audit', decay_mode: mode, grace_days: 14 };

  assert.equal(validateMcpToolInput('pcos_curate', { action: 'reflect_brief' }).ok, true);
  assert.equal(validateMcpToolInput('pcos_curate', typedBrief).ok, true);
  assert.equal(validateMcpToolInput('pcos_curate', typedDecay).ok, true);
  assert.equal(validateMcpToolInput('pcos_curate', { action: 'decay_audit', decay_mode: 'activity' }).ok, true);
  assert.equal(validateMcpToolInput('pcos_curate', { action: 'decay_audit', grace_days: 0 }).ok, true);
  assert.equal(validateMcpToolInput('pcos_curate', { action: 'decay_audit', grace_days: 365 }).ok, true);
});

test('CurateInput rejects invalid target_mount, decay_mode, grace_days, and extra fields', () => {
  for (const target_mount of ['UPPER_CASE', '', '../x']) {
    assert.equal(
      validateMcpToolInput('pcos_curate', { action: 'reflect_brief', target_mount }).ok,
      false,
      `expected target_mount rejection: ${target_mount}`
    );
  }

  assert.equal(
    validateMcpToolInput('pcos_curate', { action: 'decay_audit', decay_mode: 'invalid' }).ok,
    false
  );

  for (const grace_days of [-1, 366, 14.5]) {
    assert.equal(
      validateMcpToolInput('pcos_curate', { action: 'decay_audit', grace_days }).ok,
      false,
      `expected grace_days rejection: ${String(grace_days)}`
    );
  }

  assert.equal(
    validateMcpToolInput('pcos_curate', { action: 'reflect_brief', unknown_field: true }).ok,
    false
  );
});

test('all 10 existing CurateAction variants remain compatible under strict 5-tool MCP', () => {
  assert.equal(MCP_TOOL_NAMES.length, 5);
  assert.deepEqual([...MCP_TOOL_NAMES], [
    'pcos_search',
    'pcos_inspect',
    'pcos_run',
    'pcos_propose',
    'pcos_curate',
  ]);

  const schema = loadFrozenSchema('mcpTools');
  const toolProps = schema.properties?.['tools']?.properties;
  assert.deepEqual(Object.keys(toolProps ?? {}), [...MCP_TOOL_NAMES]);

  const existingValidInputs: readonly Record<string, unknown>[] = [
    { action: 'move', target_id: 'ring0:doc-a', expected_sha256: VALID_SHA, destination_zone: '20-Knowledge' },
    { action: 'retire', target_id: 'ring0:doc-a', expected_sha256: VALID_SHA, retire_mode: 'archive' },
    { action: 'inbox_triage' },
    { action: 'decay_audit' },
    { action: 'dedup_scan' },
    { action: 'anchor_audit' },
    { action: 'health_score' },
    { action: 'resolve_pref_conflict', conflict_choice: 'keep_old' },
    { action: 'undo_pref', undo_id: 'undo-1' },
    { action: 'restore', trash_id: 'trash-1' },
  ];

  for (const input of existingValidInputs) {
    assert.equal(
      validateMcpToolInput('pcos_curate', input).ok,
      true,
      `expected existing action valid: ${String(input['action'])}`
    );
  }

  assert.equal(
    validateMcpToolInput('pcos_curate', { action: 'move', target_id: 'ring0:doc-a', expected_sha256: VALID_SHA }).ok,
    false
  );
});
