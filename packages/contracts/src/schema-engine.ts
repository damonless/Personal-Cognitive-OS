export interface JsonSchema {
  readonly $id?: string;
  readonly $schema?: string;
  readonly $ref?: string;
  readonly $defs?: Readonly<Record<string, JsonSchema>>;
  readonly type?: string | readonly string[];
  readonly const?: unknown;
  readonly enum?: readonly unknown[];
  readonly required?: readonly string[];
  readonly properties?: Readonly<Record<string, JsonSchema>>;
  readonly additionalProperties?: boolean | JsonSchema;
  readonly propertyNames?: JsonSchema;
  readonly items?: JsonSchema;
  readonly minItems?: number;
  readonly maxItems?: number;
  readonly uniqueItems?: boolean;
  readonly minLength?: number;
  readonly maxLength?: number;
  readonly pattern?: string;
  readonly minimum?: number;
  readonly maximum?: number;
  readonly allOf?: readonly JsonSchema[];
  readonly anyOf?: readonly JsonSchema[];
  readonly oneOf?: readonly JsonSchema[];
  readonly not?: JsonSchema;
  readonly if?: JsonSchema;
  readonly then?: JsonSchema;
}

export type SchemaRegistry = ReadonlyMap<string, JsonSchema>;

export interface ValidationIssue {
  readonly path: string;
  readonly message: string;
}

export type ValidationResult<T> =
  | { readonly ok: true; readonly value: T; readonly issues: readonly [] }
  | { readonly ok: false; readonly issues: readonly ValidationIssue[] };

interface EvalContext {
  readonly root: JsonSchema;
  readonly registry?: SchemaRegistry;
}

function getJsonType(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

function matchesSingleType(value: unknown, expected: string): boolean {
  if (expected === 'integer') {
    return typeof value === 'number' && Number.isInteger(value);
  }
  if (expected === 'number') {
    return typeof value === 'number' && Number.isFinite(value);
  }
  return getJsonType(value) === expected;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function resolvePointer(root: JsonSchema, pointer: string): JsonSchema | undefined {
  if (!pointer.startsWith('#/')) return undefined;
  let current: unknown = root;
  for (const rawSeg of pointer.slice(2).split('/')) {
    const seg = rawSeg.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isPlainObject(current)) return undefined;
    current = current[seg];
  }
  return isPlainObject(current) ? (current as JsonSchema) : undefined;
}

function resolveRef(ref: string, ctx: EvalContext): { schema: JsonSchema; root: JsonSchema } | undefined {
  if (ref.startsWith('#/')) {
    const target = resolvePointer(ctx.root, ref);
    return target ? { schema: target, root: ctx.root } : undefined;
  }
  const hashIdx = ref.indexOf('#');
  const filePart = hashIdx === -1 ? ref : ref.slice(0, hashIdx);
  const fragPart = hashIdx === -1 ? '' : ref.slice(hashIdx);
  const external = ctx.registry?.get(filePart);
  if (!external) return undefined;
  if (!fragPart || fragPart === '#') return { schema: external, root: external };
  const target = resolvePointer(external, fragPart);
  return target ? { schema: target, root: external } : undefined;
}

function validatePrimitives(schema: JsonSchema, value: unknown, path: string, issues: ValidationIssue[]): void {
  if (schema.type !== undefined) {
    const allowed = Array.isArray(schema.type) ? schema.type : [schema.type];
    if (!allowed.some((t) => matchesSingleType(value, t))) {
      issues.push({ path, message: `Expected type ${allowed.join(' | ')}, got ${getJsonType(value)}` });
      return;
    }
  }
  if (schema.const !== undefined && value !== schema.const) {
    issues.push({ path, message: `Expected constant ${JSON.stringify(schema.const)}` });
  }
  if (schema.enum !== undefined && !schema.enum.includes(value)) {
    issues.push({ path, message: `Value must be one of [${schema.enum.map((v) => JSON.stringify(v)).join(', ')}]` });
  }
  if (typeof value === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      issues.push({ path, message: `String length ${value.length} < minLength ${schema.minLength}` });
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      issues.push({ path, message: `String length ${value.length} > maxLength ${schema.maxLength}` });
    }
    if (schema.pattern !== undefined && !new RegExp(schema.pattern, 'u').test(value)) {
      issues.push({ path, message: `String does not match pattern ${schema.pattern}` });
    }
  }
  if (typeof value === 'number') {
    if (schema.minimum !== undefined && value < schema.minimum) {
      issues.push({ path, message: `Number ${value} < minimum ${schema.minimum}` });
    }
    if (schema.maximum !== undefined && value > schema.maximum) {
      issues.push({ path, message: `Number ${value} > maximum ${schema.maximum}` });
    }
  }
}

function validateArray(schema: JsonSchema, arr: readonly unknown[], path: string, ctx: EvalContext, issues: ValidationIssue[]): void {
  if (schema.minItems !== undefined && arr.length < schema.minItems) {
    issues.push({ path, message: `Array length ${arr.length} < minItems ${schema.minItems}` });
  }
  if (schema.maxItems !== undefined && arr.length > schema.maxItems) {
    issues.push({ path, message: `Array length ${arr.length} > maxItems ${schema.maxItems}` });
  }
  if (schema.uniqueItems) {
    const seen = new Set<string>();
    for (let i = 0; i < arr.length; i++) {
      const key = JSON.stringify(arr[i]);
      if (seen.has(key)) {
        issues.push({ path: `${path}[${i}]`, message: 'Duplicate item violates uniqueItems' });
        break;
      }
      seen.add(key);
    }
  }
  const itemSchema = schema.items;
  if (itemSchema) {
    for (let i = 0; i < arr.length; i++) {
      validateNode(itemSchema, arr[i], `${path}[${i}]`, ctx, issues);
    }
  }
}

function validateObject(schema: JsonSchema, obj: Record<string, unknown>, path: string, ctx: EvalContext, issues: ValidationIssue[]): void {
  if (schema.required) {
    for (const key of schema.required) {
      if (!Object.prototype.hasOwnProperty.call(obj, key) || obj[key] === undefined) {
        issues.push({ path: `${path}.${key}`, message: `Missing required property "${key}"` });
      }
    }
  }
  for (const key of Object.keys(obj)) {
    const childPath = `${path}.${key}`;
    if (schema.propertyNames) {
      validateNode(schema.propertyNames, key, `${childPath}(key)`, ctx, issues);
    }
    const propSchema = schema.properties?.[key];
    if (propSchema) {
      validateNode(propSchema, obj[key], childPath, ctx, issues);
    } else if (schema.additionalProperties === false) {
      issues.push({ path: childPath, message: `Unexpected additional property "${key}"` });
    } else if (isPlainObject(schema.additionalProperties)) {
      validateNode(schema.additionalProperties, obj[key], childPath, ctx, issues);
    }
  }
}

function validateCombinators(schema: JsonSchema, value: unknown, path: string, ctx: EvalContext, issues: ValidationIssue[]): void {
  if (schema.allOf) {
    for (const sub of schema.allOf) validateNode(sub, value, path, ctx, issues);
  }
  if (schema.not) {
    const notIssues: ValidationIssue[] = [];
    validateNode(schema.not, value, path, ctx, notIssues);
    if (notIssues.length === 0) {
      issues.push({ path, message: 'Value must not match excluded schema' });
    }
  }
  if (schema.anyOf) {
    let matched = false;
    for (const branch of schema.anyOf) {
      const branchIssues: ValidationIssue[] = [];
      validateNode(branch, value, path, ctx, branchIssues);
      if (branchIssues.length === 0) {
        matched = true;
        break;
      }
    }
    if (!matched) {
      issues.push({ path, message: 'Value must match at least 1 anyOf branch' });
    }
  }
  if (schema.if && schema.then) {
    const probe: ValidationIssue[] = [];
    validateNode(schema.if, value, path, ctx, probe);
    if (probe.length === 0) validateNode(schema.then, value, path, ctx, issues);
  }
  if (schema.oneOf) {
    let matches = 0;
    for (const branch of schema.oneOf) {
      const branchIssues: ValidationIssue[] = [];
      validateNode(branch, value, path, ctx, branchIssues);
      if (branchIssues.length === 0) matches += 1;
    }
    if (matches !== 1) {
      issues.push({ path, message: `Value must match exactly 1 oneOf branch (matched ${matches})` });
    }
  }
}

function validateNode(schema: JsonSchema, value: unknown, path: string, ctx: EvalContext, issues: ValidationIssue[]): void {
  if (schema.$ref !== undefined) {
    const resolved = resolveRef(schema.$ref, ctx);
    if (!resolved) {
      issues.push({ path, message: `Unresolved $ref "${schema.$ref}"` });
      return;
    }
    validateNode(resolved.schema, value, path, { ...ctx, root: resolved.root }, issues);
    return;
  }
  validatePrimitives(schema, value, path, issues);
  if (Array.isArray(value)) validateArray(schema, value, path, ctx, issues);
  else if (isPlainObject(value)) validateObject(schema, value, path, ctx, issues);
  validateCombinators(schema, value, path, ctx, issues);
}

/**
 * Validate an unknown value against a Draft 2020-12 JSON Schema subset.
 */
export function validateAgainstSchema<T>(
  schema: JsonSchema,
  value: unknown,
  opts?: { readonly registry?: SchemaRegistry; readonly rootPath?: string; readonly rootSchema?: JsonSchema }
): ValidationResult<T> {
  const issues: ValidationIssue[] = [];
  const ctx: EvalContext = {
    root: opts?.rootSchema ?? schema,
    ...(opts?.registry !== undefined ? { registry: opts.registry } : {}),
  };
  validateNode(schema, value, opts?.rootPath ?? '$', ctx, issues);
  if (issues.length === 0) {
    return { ok: true, value: value as T, issues: [] };
  }
  return { ok: false, issues };
}
