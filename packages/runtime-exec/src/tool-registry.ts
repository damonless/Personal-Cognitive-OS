import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  PcosError,
  validateMcpToolInput,
  type ErrorEnvelope,
  type KitManifest,
  type RunInput,
  type RunOutput,
  type Sha256,
} from '@pcos/contracts';
import {
  EXTRACTOR_TIMEOUT_MS,
  MAX_SANDBOX_TIMEOUT_MS,
  MIN_SANDBOX_TIMEOUT_MS,
  TOOL_ID_PATTERN,
  type ProcessExecutionResult,
  type RegisteredToolSpec,
} from './types.js';

export type SelfTestVerificationResult =
  | { readonly ok: true; readonly sha256: Sha256; readonly cached: boolean }
  | {
      readonly ok: false;
      readonly error: ErrorEnvelope;
      readonly durationMs: number;
      readonly stderr?: string;
    };

/**
 * Format a failed or timed-out `--self-test` execution as a `SelfTestVerificationResult`.
 */
export function buildSelfTestFailedResult(
  toolId: string,
  res: ProcessExecutionResult
): SelfTestVerificationResult {
  return {
    ok: false,
    durationMs: res.durationMs,
    ...(res.stderr ? { stderr: res.stderr } : {}),
    error: {
      code: 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED',
      message: `Tool "${toolId}" failed --self-test (exit_code=${res.exitCode})`,
      detail: { tool_id: toolId, exit_code: res.exitCode, timed_out: res.timedOut },
    },
  };
}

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

/**
 * Format a completed or timed-out bounded process result as a `RunOutput`.
 */
export function formatProcessRunOutput(
  toolId: string,
  timeoutMs: number,
  res: ProcessExecutionResult
): RunOutput {
  if (res.timedOut) {
    return {
      tool_id: toolId,
      exit_code: 124,
      self_test_verified: true,
      duration_ms: res.durationMs,
      stdout: res.stdout,
      ...(res.stderr ? { stderr: res.stderr } : {}),
      truncated: res.stdoutTruncated,
      error: {
        code: 'PCOS_ERR_SANDBOX_TIMEOUT',
        message: `Tool "${toolId}" timed out after ${timeoutMs}ms`,
        detail: { tool_id: toolId, timeout_ms: timeoutMs },
      },
    };
  }
  return {
    tool_id: toolId,
    exit_code: res.exitCode,
    self_test_verified: true,
    duration_ms: res.durationMs,
    stdout: res.stdout,
    ...(res.stderr ? { stderr: res.stderr } : {}),
    truncated: res.stdoutTruncated,
  };
}

/**
 * Validate raw MCP `pcos_run` input against `mcp-tools.schema.json` and execute in a sandbox.
 */
export async function executeMcpRun(
  sandbox: { run(input: RunInput): Promise<RunOutput> },
  rawInput: unknown
): Promise<RunOutput> {
  const validated = validateMcpToolInput('pcos_run', rawInput);
  if (!validated.ok) {
    const toolId =
      isPlainObject(rawInput) && typeof rawInput['tool_id'] === 'string'
        ? rawInput['tool_id']
        : 'unknown';
    const first = validated.issues[0];
    return buildErrorRunOutput(toolId, 1, false, 0, {
      code: 'PCOS_ERR_SCHEMA_INVALID',
      message: first ? `Invalid pcos_run input: ${first.path} — ${first.message}` : 'Invalid pcos_run input',
      detail: { issues: validated.issues },
    });
  }
  return sandbox.run(validated.value);
}

export function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Validate a `ToolSandbox.run` request envelope before tool lookup or process launch.
 */
export function validateRunRequest(input: RunInput): ErrorEnvelope | null {
  if (!TOOL_ID_PATTERN.test(input.tool_id)) {
    return { code: 'PCOS_ERR_SCHEMA_INVALID', message: `Invalid tool_id "${input.tool_id}"` };
  }
  if (!isPlainObject(input.args)) {
    return { code: 'PCOS_ERR_SCHEMA_INVALID', message: 'RunInput.args must be a plain object' };
  }
  if (
    input.timeout_ms !== undefined &&
    (!Number.isInteger(input.timeout_ms) ||
      input.timeout_ms < MIN_SANDBOX_TIMEOUT_MS ||
      input.timeout_ms > MAX_SANDBOX_TIMEOUT_MS)
  ) {
    return {
      code: 'PCOS_ERR_SCHEMA_INVALID',
      message: `timeout_ms must be between ${MIN_SANDBOX_TIMEOUT_MS} and ${MAX_SANDBOX_TIMEOUT_MS}`,
    };
  }
  return null;
}

export {
  discoverMountToolSpecs,
  extractPalaceToolSpecs,
  isDirWithin,
  loadSinglePalaceToolSpec,
  parsePalaceToolManifest,
  type MountToolDiscoveryResult,
  type MountToolSpec,
  type MountToolsSource,
} from './tool-discovery.js';
