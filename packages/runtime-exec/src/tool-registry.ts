import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  PcosError,
  type ErrorEnvelope,
  type KitManifest,
  type RunOutput,
  type Sha256,
} from '@pcos/contracts';
import {
  EXTRACTOR_TIMEOUT_MS,
  MAX_SANDBOX_TIMEOUT_MS,
  MIN_SANDBOX_TIMEOUT_MS,
  TOOL_ID_PATTERN,
  type RegisteredToolSpec,
} from './types.js';

export function computeFileSha256(absPath: string): Sha256 {
  return createHash('sha256').update(fs.readFileSync(absPath)).digest('hex');
}

function isPathContained(rootReal: string, targetReal: string): boolean {
  const normRoot = process.platform === 'win32' ? rootReal.toLowerCase() : rootReal;
  const normTarget = process.platform === 'win32' ? targetReal.toLowerCase() : targetReal;
  return normTarget.startsWith(`${normRoot}${path.sep}`);
}

/**
 * Resolve a registered tool entrypoint and enforce rootDir containment when configured.
 */
export function resolveContainedEntrypoint(spec: RegisteredToolSpec): string {
  if (!spec.rootDir && !path.isAbsolute(spec.entrypoint)) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Relative entrypoint "${spec.entrypoint}" requires rootDir for "${spec.id}"`
    );
  }
  const absEntrypoint = spec.rootDir
    ? path.resolve(spec.rootDir, spec.entrypoint)
    : path.resolve(spec.entrypoint);

  let stat: fs.Stats;
  try {
    stat = fs.statSync(absEntrypoint);
  } catch {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Tool entrypoint not found: ${spec.entrypoint}`, {
      tool_id: spec.id,
    });
  }
  if (!stat.isFile()) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Tool entrypoint is not a file: ${spec.entrypoint}`, {
      tool_id: spec.id,
    });
  }

  if (spec.rootDir) {
    const realRoot = fs.realpathSync(spec.rootDir);
    const realEntry = fs.realpathSync(absEntrypoint);
    if (!isPathContained(realRoot, realEntry)) {
      throw new PcosError(
        'PCOS_ERR_GATED_RW_DENIED',
        `Tool "${spec.id}" entrypoint escapes rootDir`,
        { reason: 'entrypoint_escapes_root', tool_id: spec.id }
      );
    }
    return realEntry;
  }
  return absEntrypoint;
}

export function assertValidToolSpec(spec: RegisteredToolSpec): void {
  if (!TOOL_ID_PATTERN.test(spec.id)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid tool_id "${spec.id}"`);
  }
  if (spec.selfTestArg !== '--self-test') {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Tool "${spec.id}" must declare selfTestArg "--self-test"`
    );
  }
  if (
    spec.timeoutMs !== undefined &&
    (!Number.isInteger(spec.timeoutMs) ||
      spec.timeoutMs < MIN_SANDBOX_TIMEOUT_MS ||
      spec.timeoutMs > MAX_SANDBOX_TIMEOUT_MS)
  ) {
    throw new PcosError(
      'PCOS_ERR_SCHEMA_INVALID',
      `Invalid timeoutMs ${spec.timeoutMs} for "${spec.id}" (allowed ${MIN_SANDBOX_TIMEOUT_MS}..${MAX_SANDBOX_TIMEOUT_MS})`
    );
  }
}

export function extractKitToolSpecs(
  kitRootDir: string,
  manifest: KitManifest
): readonly RegisteredToolSpec[] {
  const specs: RegisteredToolSpec[] = [];
  for (const t of manifest.tools ?? []) {
    specs.push({
      id: t.id,
      entrypoint: t.entrypoint,
      rootDir: kitRootDir,
      runtime: t.runtime,
      selfTestArg: t.self_test_arg,
      kind: 'tool',
      timeoutMs: t.timeout_ms,
      ...(t.description !== undefined ? { description: t.description } : {}),
    });
  }
  for (const e of manifest.extractors ?? []) {
    specs.push({
      id: e.id,
      entrypoint: e.entrypoint,
      rootDir: kitRootDir,
      runtime: e.runtime,
      selfTestArg: e.self_test_arg,
      kind: 'extractor',
      timeoutMs: e.timeout_ms ?? EXTRACTOR_TIMEOUT_MS,
    });
  }
  return specs;
}

export function buildErrorRunOutput(
  toolId: string,
  exitCode: number,
  selfTestVerified: boolean,
  durationMs: number,
  error: ErrorEnvelope,
  stderr?: string
): RunOutput {
  return {
    tool_id: toolId,
    exit_code: exitCode,
    self_test_verified: selfTestVerified,
    duration_ms: durationMs,
    stdout: '',
    ...(stderr ? { stderr } : {}),
    truncated: false,
    error,
  };
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function firstNonEmptyString(candidates: readonly unknown[]): string | undefined {
  for (const candidate of candidates) {
    if (typeof candidate === 'string' && candidate.trim().length > 0) {
      return candidate.trim();
    }
  }
  return undefined;
}

/**
 * Parse a palace-local `90-Capabilities/tools/<id>/manifest.json` object into a `RegisteredToolSpec`.
 */
export function parsePalaceToolManifest(toolDir: string, raw: unknown): RegisteredToolSpec | null {
  if (!isPlainObject(raw)) return null;
  const id = raw['id'];
  if (typeof id !== 'string' || !TOOL_ID_PATTERN.test(id)) return null;

  const runtime = raw['runtime'];
  if (runtime !== 'node' && runtime !== 'python') return null;

  const entrypoint = firstNonEmptyString([raw['entrypoint'], raw['entry_script']]);
  if (!entrypoint) return null;

  const selfTestArg = raw['self_test_arg'] === undefined ? '--self-test' : raw['self_test_arg'];
  if (selfTestArg !== '--self-test') return null;

  const rawTimeout = raw['timeout_ms'];
  let timeoutMs: number | undefined;
  if (rawTimeout !== undefined) {
    if (
      typeof rawTimeout !== 'number' ||
      !Number.isInteger(rawTimeout) ||
      rawTimeout < MIN_SANDBOX_TIMEOUT_MS ||
      rawTimeout > MAX_SANDBOX_TIMEOUT_MS
    ) {
      return null;
    }
    timeoutMs = rawTimeout;
  }

  const description = firstNonEmptyString([raw['description'], raw['l0_summary'], raw['title']]);
  return {
    id,
    entrypoint,
    rootDir: path.resolve(toolDir),
    runtime,
    selfTestArg: '--self-test',
    kind: 'tool',
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
    ...(description !== undefined ? { description } : {}),
  };
}

/**
 * Check whether `childDir` is located inside `parentDir` (case-insensitive on Windows).
 */
export function isDirWithin(parentDir: string, childDir: string): boolean {
  const normParent = process.platform === 'win32' ? path.resolve(parentDir).toLowerCase() : path.resolve(parentDir);
  const normChild = process.platform === 'win32' ? path.resolve(childDir).toLowerCase() : path.resolve(childDir);
  return normChild.startsWith(`${normParent}${path.sep}`);
}

/**
 * Load and validate a single `<palaceToolsDir>/<id>/manifest.json` without following symlinks.
 */
export function loadSinglePalaceToolSpec(toolDir: string): RegisteredToolSpec | null {
  try {
    const dirStat = fs.lstatSync(toolDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return null;
    const manifestPath = path.join(toolDir, 'manifest.json');
    const fileStat = fs.lstatSync(manifestPath);
    if (fileStat.isSymbolicLink() || !fileStat.isFile()) return null;
    const parsed: unknown = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    return parsePalaceToolManifest(toolDir, parsed);
  } catch {
    return null;
  }
}

/**
 * Scan `<palaceRoot>/90-Capabilities/tools/<id>/manifest.json` and return valid tool specs.
 */
export function extractPalaceToolSpecs(palaceToolsDir: string): readonly RegisteredToolSpec[] {
  const absRoot = path.resolve(palaceToolsDir);
  try {
    if (!fs.statSync(absRoot).isDirectory()) return [];
  } catch {
    return [];
  }

  const specs: RegisteredToolSpec[] = [];
  const entries = fs
    .readdirSync(absRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const spec = loadSinglePalaceToolSpec(path.join(absRoot, entry.name));
    if (spec) specs.push(spec);
  }
  return specs;
}
