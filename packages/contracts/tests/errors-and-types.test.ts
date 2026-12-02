import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import {
  DOC_TYPES,
  MCP_ERROR_CODES,
  MCP_TOOL_NAMES,
  PcosError,
  isDocStatus,
  isDocType,
  isPcosError,
  isRing,
  isVisibility,
  loadFrozenSchema,
  validateErrorEnvelope,
} from '@pcos/contracts';

test('PcosError preserves code, detail, and maps non-MCP codes safely', () => {
  const err = new PcosError('PCOS_ERR_CONFLICT_SHA256', 'SHA mismatch', { expected: 'abc' });
  assert.equal(isPcosError(err), true);
  assert.equal(isPcosError(new Error('plain')), false);
  const env = err.toErrorEnvelope();
  assert.equal(env.code, 'PCOS_ERR_CONFLICT_SHA256');
  assert.equal(validateErrorEnvelope(env).ok, true);

  const portability = new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', 'Absolute path in palace.yaml', {
    field: 'mounts[0]',
  });
  const mapped = portability.toErrorEnvelope();
  assert.equal(mapped.code, 'PCOS_ERR_SCHEMA_INVALID');
  assert.equal(mapped.detail?.['original_code'], 'PCOS_ERR_PORTABILITY_VIOLATION');
  assert.equal(validateErrorEnvelope(mapped).ok, true);
});

test('Runtime constants stay 1:1 with frozen JSON schemas', () => {
  const mcpSchema = JSON.parse(
    fs.readFileSync(new URL('../../../schemas/mcp-tools.schema.json', import.meta.url), 'utf8')
  ) as {
    properties: { tools: { required: string[] } };
    $defs: { ErrorEnvelope: { properties: { code: { enum: string[] } } } };
  };
  assert.deepEqual([...MCP_TOOL_NAMES], mcpSchema.properties.tools.required);
  assert.deepEqual([...MCP_ERROR_CODES], mcpSchema.$defs.ErrorEnvelope.properties.code.enum);

  const fmSchema = loadFrozenSchema('coreFrontmatter');
  const typeEnum = fmSchema.properties?.['type']?.enum ?? [];
  assert.deepEqual([...DOC_TYPES], typeEnum);
});

test('Primitive type guards validate known and unknown values', () => {
  assert.equal(isRing('ring-0'), true);
  assert.equal(isRing('ring-9'), false);
  assert.equal(isDocStatus('active'), true);
  assert.equal(isDocStatus('deleted'), false);
  assert.equal(isDocType('adr'), true);
  assert.equal(isDocType('unknown'), false);
  assert.equal(isVisibility('employer'), true);
  assert.equal(isVisibility('secret'), false);
});
