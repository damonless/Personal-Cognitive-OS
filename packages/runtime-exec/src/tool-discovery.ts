import fs from 'node:fs';
import path from 'node:path';
import { PcosError } from '@pcos/contracts';
import {
  MAX_SANDBOX_TIMEOUT_MS,
  MIN_SANDBOX_TIMEOUT_MS,
  TOOL_ID_PATTERN,
  type RegisteredToolSpec,
} from './types.js';

const MOUNT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,63}$/;

export interface MountToolsSource {
  readonly mountId: string;
  readonly toolsDir: string;
}

export interface MountToolSpec {
  readonly bareId: string;
  readonly qualifiedId: string;
  readonly mountId: string;
  readonly spec: RegisteredToolSpec;
}

export interface MountToolDiscoveryResult {
  readonly specs: readonly MountToolSpec[];
  readonly ambiguousBareIds: ReadonlySet<string>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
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
 * Validate a mount identifier used to namespace discovered mount tools.
 */
export function assertValidMountId(mountId: string): void {
  if (!MOUNT_ID_PATTERN.test(mountId)) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid mount_id "${mountId}"`);
  }
}

/**
 * Parse a palace-local `90-Capabilities/tools/<id>/manifest.json` object into a `RegisteredToolSpec`.
 */
export function parsePalaceToolManifest(toolDir: string, raw: unknown): RegisteredToolSpec | null {
  if (!isRecord(raw)) return null;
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
  const resolvedParent = path.resolve(parentDir);
  const resolvedChild = path.resolve(childDir);
  const normParent = process.platform === 'win32' ? resolvedParent.toLowerCase() : resolvedParent;
  const normChild = process.platform === 'win32' ? resolvedChild.toLowerCase() : resolvedChild;
  const prefix = normParent.endsWith(path.sep) ? normParent : `${normParent}${path.sep}`;
  return normChild.startsWith(prefix);
}

/**
 * Load and validate a single `<palaceToolsDir>/<id>/manifest.json` without following symlinks.
 */
export function loadSinglePalaceToolSpec(
  toolDir: string,
  expectedParentDir?: string
): RegisteredToolSpec | null {
  try {
    const dirStat = fs.lstatSync(toolDir);
    if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) return null;
    if (expectedParentDir !== undefined) {
      const realParent = fs.realpathSync(expectedParentDir);
      const realToolDir = fs.realpathSync(toolDir);
      if (!isDirWithin(realParent, realToolDir)) return null;
    }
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
  let realRoot: string;
  try {
    const rootStat = fs.lstatSync(absRoot);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return [];
    realRoot = fs.realpathSync(absRoot);
  } catch {
    return [];
  }

  const specs: RegisteredToolSpec[] = [];
  const entries = fs
    .readdirSync(absRoot, { withFileTypes: true })
    .filter((d) => d.isDirectory() && !d.isSymbolicLink())
    .sort((a, b) => a.name.localeCompare(b.name));

  for (const entry of entries) {
    const spec = loadSinglePalaceToolSpec(path.join(absRoot, entry.name), realRoot);
    if (spec) specs.push(spec);
  }
  return specs;
}

/**
 * Discover mount-local tools across multiple mount directories and track bare ID collisions.
 */
export function discoverMountToolSpecs(
  sources: readonly MountToolsSource[]
): MountToolDiscoveryResult {
  const specs: MountToolSpec[] = [];
  const mountsByBareId = new Map<string, Set<string>>();

  for (const source of sources) {
    assertValidMountId(source.mountId);
    for (const spec of extractPalaceToolSpecs(source.toolsDir)) {
      const qualifiedId = `${source.mountId}/${spec.id}`;
      if (!TOOL_ID_PATTERN.test(qualifiedId)) continue;
      specs.push({
        bareId: spec.id,
        qualifiedId,
        mountId: source.mountId,
        spec,
      });
      let mountIds = mountsByBareId.get(spec.id);
      if (!mountIds) {
        mountIds = new Set<string>();
        mountsByBareId.set(spec.id, mountIds);
      }
      mountIds.add(source.mountId);
    }
  }

  const ambiguousBareIds = new Set<string>();
  for (const [bareId, mountIds] of mountsByBareId) {
    if (mountIds.size >= 2) {
      ambiguousBareIds.add(bareId);
    }
  }

  return { specs, ambiguousBareIds };
}
