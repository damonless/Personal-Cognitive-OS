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
import { recordGateEvent } from '@pcos/telemetry';
import { buildChildSandboxEnv, sanitizeSandboxEnv } from './env-sanitizer.js';
import { resolvePythonBinaryAsync, spawnBoundedProcess } from './process-runner.js';
import {
  assertValidToolSpec,
  buildErrorRunOutput,
  computeFileSha256,
  extractKitToolSpecs,
  extractPalaceToolSpecs,
  isDirWithin,
  isPlainObject,
  loadSinglePalaceToolSpec,
  resolveContainedEntrypoint,
} from './tool-registry.js';
import {
  DEFAULT_TOOL_TIMEOUT_MS,
  EXTRACTOR_TIMEOUT_MS,
  MAX_SANDBOX_TIMEOUT_MS,
  MIN_SANDBOX_TIMEOUT_MS,
  TOOL_ID_PATTERN,
  type RegisteredToolSpec,
  type SandboxRunOverrides,
  type SelfTestCacheEntry,
  type ToolSandboxOptions,
} from './types.js';

export { computeFileSha256 };

export type SelfTestVerificationResult =
  | { readonly ok: true; readonly sha256: Sha256; readonly cached: boolean }
  | {
      readonly ok: false;
      readonly error: ErrorEnvelope;
      readonly durationMs: number;
      readonly stderr?: string;
    };

/**
 * Controlled micro-tool sandbox enforcing whitelist registration, sha256-cached --self-test,
 * environment sanitization, 5s/30s timeouts, process-tree cleanup, and 64KB output truncation.
 */
export class ToolSandbox {
  private readonly tools = new Map<string, RegisteredToolSpec>();
  private readonly palaceToolIds = new Set<string>();
  private readonly palaceToolsDirs = new Set<string>();
  private readonly selfTestCache = new Map<string, SelfTestCacheEntry>();
  private readonly options: ToolSandboxOptions;

  constructor(options: ToolSandboxOptions = {}) {
    this.options = options;
  }

  registerTool(spec: RegisteredToolSpec): void {
    assertValidToolSpec(spec);
    this.tools.set(spec.id, spec);
    this.palaceToolIds.delete(spec.id);
  }

  registerKitManifest(
    kitRootDir: string,
    manifest: KitManifest,
    opts?: { readonly registerBareIds?: boolean }
  ): string[] {
    const registered: string[] = [];
    for (const item of extractKitToolSpecs(kitRootDir, manifest)) {
      const qualifiedId = `${manifest.id}/${item.id}`;
      this.registerTool({ ...item, id: qualifiedId });
      registered.push(qualifiedId);
      if (opts?.registerBareIds && !this.tools.has(item.id)) {
        this.registerTool(item);
        registered.push(item.id);
      }
    }
    return registered;
  }

  private syncSinglePalaceToolsDir(absDir: string): string[] {
    const newlyRegistered: string[] = [];
    const seenIds = new Set<string>();
    for (const spec of extractPalaceToolSpecs(absDir)) {
      if (this.tools.has(spec.id) && !this.palaceToolIds.has(spec.id)) continue;
      seenIds.add(spec.id);
      if (!this.tools.has(spec.id)) newlyRegistered.push(spec.id);
      assertValidToolSpec(spec);
      this.tools.set(spec.id, spec);
      this.palaceToolIds.add(spec.id);
    }
    for (const id of [...this.palaceToolIds]) {
      const cur = this.tools.get(id);
      if (cur?.rootDir && isDirWithin(absDir, cur.rootDir) && !seenIds.has(id)) {
        this.tools.delete(id);
        this.palaceToolIds.delete(id);
      }
    }
    return newlyRegistered;
  }

  registerPalaceToolsDir(palaceToolsDir: string): string[] {
    const absDir = path.resolve(palaceToolsDir);
    this.palaceToolsDirs.add(absDir);
    return this.syncSinglePalaceToolsDir(absDir);
  }

  private refreshPalaceToolBeforeRun(toolId: string): void {
    if (this.palaceToolsDirs.size === 0) return;
    if (!this.tools.has(toolId)) {
      for (const dir of this.palaceToolsDirs) this.syncSinglePalaceToolsDir(dir);
      return;
    }
    if (!this.palaceToolIds.has(toolId)) return;
    const spec = this.tools.get(toolId);
    if (!spec?.rootDir) return;
    const fresh = loadSinglePalaceToolSpec(spec.rootDir);
    if (!fresh || fresh.id !== toolId) {
      this.tools.delete(toolId);
      this.palaceToolIds.delete(toolId);
      return;
    }
    assertValidToolSpec(fresh);
    this.tools.set(toolId, fresh);
  }

  unregisterTool(toolId: string): boolean {
    this.palaceToolIds.delete(toolId);
    return this.tools.delete(toolId);
  }

  hasTool(toolId: string): boolean {
    return this.tools.has(toolId);
  }

  listTools(): readonly RegisteredToolSpec[] {
    return [...this.tools.values()];
  }

  getSelfTestCacheEntry(toolId: string): SelfTestCacheEntry | undefined {
    const spec = this.tools.get(toolId);
    if (!spec) return undefined;
    try {
      const abs = resolveContainedEntrypoint(spec);
      return this.selfTestCache.get(`${spec.id}::${abs}`);
    } catch {
      return undefined;
    }
  }

  clearSelfTestCache(): void {
    this.selfTestCache.clear();
  }

  private recordAudit(
    toolId: string,
    verdict: 'pass' | 'warn' | 'block',
    reasonCode: string,
    detail?: Record<string, unknown>
  ): void {
    if (!this.options.telemetryDb) return;
    recordGateEvent(this.options.telemetryDb, {
      action: `pcos_run:${toolId}`,
      verdict,
      gate_name: 'runtime-sandbox',
      reason_code: reasonCode,
      ...(detail !== undefined ? { detail } : {}),
    });
  }

  private async resolveCommand(spec: RegisteredToolSpec, absEntrypoint: string, cliArgs: string[]) {
    if (spec.runtime === 'python') {
      const bin = this.options.pythonBinary ?? (await resolvePythonBinaryAsync());
      return { cmd: bin, cmdArgs: [absEntrypoint, ...cliArgs] };
    }
    return { cmd: process.execPath, cmdArgs: [absEntrypoint, ...cliArgs] };
  }

  private buildEnvForRun(
    spec: RegisteredToolSpec,
    serializedArgs: string,
    selfTest: boolean,
    cwd: string,
    overrides?: SandboxRunOverrides
  ): Record<string, string> {
    const baseEnv = sanitizeSandboxEnv(this.options.envSource ?? process.env);
    return buildChildSandboxEnv(baseEnv, {
      toolId: spec.id,
      serializedArgs,
      selfTest,
      cwd,
      ...(overrides?.tmpDir !== undefined ? { tmpDir: overrides.tmpDir } : {}),
    });
  }

  async verifySelfTest(
    toolId: string,
    overrides?: SandboxRunOverrides
  ): Promise<SelfTestVerificationResult> {
    this.refreshPalaceToolBeforeRun(toolId);
    const spec = this.tools.get(toolId);
    if (!spec) {
      return {
        ok: false,
        durationMs: 0,
        error: { code: 'PCOS_ERR_NOT_FOUND', message: `Unregistered tool "${toolId}"` },
      };
    }
    let absEntrypoint: string;
    try {
      absEntrypoint = resolveContainedEntrypoint(spec);
    } catch (err) {
      const env =
        err instanceof PcosError
          ? err.toErrorEnvelope()
          : { code: 'PCOS_ERR_NOT_FOUND' as const, message: String(err) };
      return { ok: false, durationMs: 0, error: env };
    }

    const currentSha = computeFileSha256(absEntrypoint);
    const cacheKey = `${spec.id}::${absEntrypoint}`;
    const cached = this.selfTestCache.get(cacheKey);
    if (cached && cached.sha256 === currentSha) {
      return { ok: true, sha256: currentSha, cached: true };
    }

    const cwd = overrides?.cwd ?? spec.cwd ?? this.options.defaultCwd ?? process.cwd();
    const childEnv = this.buildEnvForRun(spec, '{}', true, cwd, overrides);
    const timeoutMs = Math.min(spec.timeoutMs ?? DEFAULT_TOOL_TIMEOUT_MS, MAX_SANDBOX_TIMEOUT_MS);
    const { cmd, cmdArgs } = await this.resolveCommand(spec, absEntrypoint, ['--self-test']);
    const res = await spawnBoundedProcess({ cmd, args: cmdArgs, cwd, env: childEnv, timeoutMs });

    if (res.timedOut || res.exitCode !== 0) {
      this.selfTestCache.delete(cacheKey);
      this.recordAudit(spec.id, 'block', 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED', {
        exit_code: res.exitCode,
        timed_out: res.timedOut,
      });
      return {
        ok: false,
        durationMs: res.durationMs,
        ...(res.stderr ? { stderr: res.stderr } : {}),
        error: {
          code: 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED',
          message: `Tool "${spec.id}" failed --self-test (exit_code=${res.exitCode})`,
          detail: { tool_id: spec.id, exit_code: res.exitCode, timed_out: res.timedOut },
        },
      };
    }

    this.selfTestCache.set(cacheKey, {
      sha256: currentSha,
      verifiedAt: new Date().toISOString(),
      durationMs: res.durationMs,
    });
    return { ok: true, sha256: currentSha, cached: false };
  }

  private validateRunRequest(input: RunInput): ErrorEnvelope | null {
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

  async run(input: RunInput, overrides?: SandboxRunOverrides): Promise<RunOutput> {
    const reqErr = this.validateRunRequest(input);
    if (reqErr) {
      this.recordAudit(input.tool_id || 'invalid', 'block', reqErr.code);
      return buildErrorRunOutput(input.tool_id, 1, false, 0, reqErr);
    }

    this.refreshPalaceToolBeforeRun(input.tool_id);
    const spec = this.tools.get(input.tool_id);
    if (!spec) {
      this.recordAudit(input.tool_id, 'block', 'PCOS_ERR_NOT_FOUND');
      return buildErrorRunOutput(input.tool_id, 127, false, 0, {
        code: 'PCOS_ERR_NOT_FOUND',
        message: `Tool "${input.tool_id}" is not registered in sandbox whitelist`,
      });
    }

    let absEntrypoint: string;
    try {
      absEntrypoint = resolveContainedEntrypoint(spec);
    } catch (err) {
      const env =
        err instanceof PcosError
          ? err.toErrorEnvelope()
          : { code: 'PCOS_ERR_NOT_FOUND' as const, message: String(err) };
      this.recordAudit(spec.id, 'block', env.code, env.detail);
      return buildErrorRunOutput(spec.id, 1, false, 0, env);
    }

    const selfTest = await this.verifySelfTest(spec.id, overrides);
    if (!selfTest.ok) {
      return buildErrorRunOutput(spec.id, 1, false, selfTest.durationMs, selfTest.error, selfTest.stderr);
    }

    const defaultTimeout = spec.kind === 'extractor' ? EXTRACTOR_TIMEOUT_MS : DEFAULT_TOOL_TIMEOUT_MS;
    const timeoutMs = input.timeout_ms ?? spec.timeoutMs ?? defaultTimeout;
    const cwd = overrides?.cwd ?? spec.cwd ?? this.options.defaultCwd ?? process.cwd();
    const serializedArgs = JSON.stringify(input.args);
    const childEnv = this.buildEnvForRun(spec, serializedArgs, false, cwd, overrides);

    const { cmd, cmdArgs } = await this.resolveCommand(spec, absEntrypoint, [serializedArgs]);
    const res = await spawnBoundedProcess({ cmd, args: cmdArgs, cwd, env: childEnv, timeoutMs });

    if (res.timedOut) {
      this.recordAudit(spec.id, 'block', 'PCOS_ERR_SANDBOX_TIMEOUT', { timeout_ms: timeoutMs });
      return {
        tool_id: spec.id,
        exit_code: 124,
        self_test_verified: true,
        duration_ms: res.durationMs,
        stdout: res.stdout,
        ...(res.stderr ? { stderr: res.stderr } : {}),
        truncated: res.stdoutTruncated,
        error: {
          code: 'PCOS_ERR_SANDBOX_TIMEOUT',
          message: `Tool "${spec.id}" timed out after ${timeoutMs}ms`,
          detail: { tool_id: spec.id, timeout_ms: timeoutMs },
        },
      };
    }

    if (res.stdoutTruncated) {
      this.recordAudit(spec.id, 'warn', 'STDOUT_TRUNCATED');
    }

    return {
      tool_id: spec.id,
      exit_code: res.exitCode,
      self_test_verified: true,
      duration_ms: res.durationMs,
      stdout: res.stdout,
      ...(res.stderr ? { stderr: res.stderr } : {}),
      truncated: res.stdoutTruncated,
    };
  }

  async runOrThrow(input: RunInput, overrides?: SandboxRunOverrides): Promise<RunOutput> {
    const out = await this.run(input, overrides);
    if (out.error) {
      throw new PcosError(out.error.code, out.error.message, out.error.detail);
    }
    return out;
  }
}

/**
 * Validate raw MCP `pcos_run` input against `mcp-tools.schema.json` and execute in `ToolSandbox`.
 */
export async function executeMcpRun(sandbox: ToolSandbox, rawInput: unknown): Promise<RunOutput> {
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
