import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PcosError, type ErrorEnvelope } from './errors.js';
import {
  validateAgainstSchema,
  type JsonSchema,
  type SchemaRegistry,
  type ValidationResult,
} from './schema-engine.js';
import type { CoreFrontmatter } from './types/frontmatter.js';
import type { GitCommitPolicy } from './types/governance.js';
import type { KitManifest, LocalBinding, PalaceManifest, SchemaAdapterConfig } from './types/manifest.js';
import type { McpToolContractMap, McpToolName } from './types/mcp-tools.js';

export const SCHEMA_FILES = {
  coreFrontmatter: 'core-frontmatter.schema.json',
  palaceManifest: 'palace-manifest.schema.json',
  schemaAdapter: 'schema-adapter.schema.json',
  kitManifest: 'kit-manifest.schema.json',
  mcpTools: 'mcp-tools.schema.json',
  gitCommitPolicy: 'git-commit-policy.schema.json',
} as const;

export type SchemaKey = keyof typeof SCHEMA_FILES;

function resolveSchemasDir(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    const envDir = path.resolve(envRoot.trim(), 'schemas');
    if (fs.existsSync(path.join(envDir, SCHEMA_FILES.coreFrontmatter))) {
      return envDir;
    }
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    const candidate = path.join(dir, 'schemas');
    if (fs.existsSync(path.join(candidate, SCHEMA_FILES.coreFrontmatter))) {
      return candidate;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return fileURLToPath(new URL('../../../schemas', import.meta.url));
}

const SCHEMAS_DIR = resolveSchemasDir();
const cachedSchemas = new Map<SchemaKey, JsonSchema>();
let cachedRegistry: SchemaRegistry | undefined;

export function loadFrozenSchema(key: SchemaKey): JsonSchema {
  const existing = cachedSchemas.get(key);
  if (existing) return existing;
  const filePath = path.join(SCHEMAS_DIR, SCHEMA_FILES[key]);
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8')) as JsonSchema;
  cachedSchemas.set(key, parsed);
  return parsed;
}

function getSchemaRegistry(): SchemaRegistry {
  if (cachedRegistry) return cachedRegistry;
  const map = new Map<string, JsonSchema>();
  for (const key of Object.keys(SCHEMA_FILES) as SchemaKey[]) {
    const filename = SCHEMA_FILES[key];
    const schema = loadFrozenSchema(key);
    map.set(filename, schema);
    map.set(`./${filename}`, schema);
  }
  cachedRegistry = map;
  return map;
}

function resolveDefSchema(root: JsonSchema, defName: string): JsonSchema {
  const def = root.$defs?.[defName];
  if (!def) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Missing schema $defs.${defName}`);
  }
  return def;
}

export function validateCoreFrontmatter(value: unknown): ValidationResult<CoreFrontmatter> {
  return validateAgainstSchema<CoreFrontmatter>(loadFrozenSchema('coreFrontmatter'), value, {
    registry: getSchemaRegistry(),
  });
}

export function validatePalaceManifest(value: unknown): ValidationResult<PalaceManifest> {
  return validateAgainstSchema<PalaceManifest>(loadFrozenSchema('palaceManifest'), value, {
    registry: getSchemaRegistry(),
  });
}

export function validateLocalBinding(value: unknown): ValidationResult<LocalBinding> {
  const root = loadFrozenSchema('palaceManifest');
  return validateAgainstSchema<LocalBinding>(resolveDefSchema(root, 'LocalBinding'), value, {
    registry: getSchemaRegistry(),
    rootSchema: root,
  });
}

export function validateSchemaAdapter(value: unknown): ValidationResult<SchemaAdapterConfig> {
  return validateAgainstSchema<SchemaAdapterConfig>(loadFrozenSchema('schemaAdapter'), value, {
    registry: getSchemaRegistry(),
  });
}

export function validateKitManifest(value: unknown): ValidationResult<KitManifest> {
  return validateAgainstSchema<KitManifest>(loadFrozenSchema('kitManifest'), value, {
    registry: getSchemaRegistry(),
  });
}

export function validateGitCommitPolicy(value: unknown): ValidationResult<GitCommitPolicy> {
  return validateAgainstSchema<GitCommitPolicy>(loadFrozenSchema('gitCommitPolicy'), value, {
    registry: getSchemaRegistry(),
  });
}

export function validateErrorEnvelope(value: unknown): ValidationResult<ErrorEnvelope> {
  const root = loadFrozenSchema('mcpTools');
  return validateAgainstSchema<ErrorEnvelope>(resolveDefSchema(root, 'ErrorEnvelope'), value, {
    registry: getSchemaRegistry(),
    rootSchema: root,
  });
}

const MCP_INPUT_DEFS: Record<McpToolName, string> = {
  pcos_search: 'SearchInput',
  pcos_inspect: 'InspectInput',
  pcos_run: 'RunInput',
  pcos_propose: 'ProposeInput',
  pcos_curate: 'CurateInput',
};

const MCP_OUTPUT_DEFS: Record<McpToolName, string> = {
  pcos_search: 'SearchOutput',
  pcos_inspect: 'InspectOutput',
  pcos_run: 'RunOutput',
  pcos_propose: 'ProposeOutput',
  pcos_curate: 'CurateOutput',
};

export function validateMcpToolInput<K extends McpToolName>(
  tool: K,
  value: unknown
): ValidationResult<McpToolContractMap[K]['input']> {
  const root = loadFrozenSchema('mcpTools');
  const result = validateAgainstSchema<McpToolContractMap[K]['input']>(
    resolveDefSchema(root, MCP_INPUT_DEFS[tool]),
    value,
    { registry: getSchemaRegistry(), rootSchema: root }
  );
  if (!result.ok) return result;
  if (tool === 'pcos_inspect') {
    const inspect = result.value as McpToolContractMap['pcos_inspect']['input'];
    if (inspect.line_range && inspect.line_range.start > inspect.line_range.end) {
      return {
        ok: false,
        issues: [{ path: '$.line_range', message: 'line_range.start must be <= line_range.end' }],
      };
    }
  }
  return result;
}

export function validateMcpToolOutput<K extends McpToolName>(
  tool: K,
  value: unknown
): ValidationResult<McpToolContractMap[K]['output']> {
  const root = loadFrozenSchema('mcpTools');
  return validateAgainstSchema<McpToolContractMap[K]['output']>(
    resolveDefSchema(root, MCP_OUTPUT_DEFS[tool]),
    value,
    { registry: getSchemaRegistry(), rootSchema: root }
  );
}

/**
 * Unwrap a ValidationResult or throw `PcosError('PCOS_ERR_SCHEMA_INVALID')`.
 */
export function assertValid<T>(result: ValidationResult<T>, context = 'Schema validation failed'): T {
  if (result.ok) return result.value;
  const first = result.issues[0];
  const suffix = first ? `: ${first.path} — ${first.message}` : '';
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${context}${suffix}`, {
    issues: result.issues,
  });
}
