import path from 'node:path';
import {
  PcosError,
  type ErrorEnvelope,
  type KitManifest,
  type RunInput,
  type RunOutput,
} from '@pcos/contracts';
import { recordGateEvent } from '@pcos/telemetry';
import { buildChildSandboxEnv, sanitizeSandboxEnv } from './env-sanitizer.js';
import { resolvePythonBinaryAsync, spawnBoundedProcess } from './process-runner.js';
import {
  assertValidMountId,
  discoverMountToolSpecs,
  loadSinglePalaceToolSpec,
  type MountToolsSource,
} from './tool-discovery.js';
import {
  assertValidToolSpec,
  buildErrorRunOutput,
  buildSelfTestFailedResult,
  computeFileSha256,
  executeMcpRun,
  extractKitToolSpecs,
  formatProcessRunOutput,
  resolveContainedEntrypoint,
  validateRunRequest,
  type SelfTestVerificationResult,
} from './tool-registry.js';
import { formatToolSuggestionHint } from './tool-suggestions.js';
import {
  DEFAULT_TOOL_TIMEOUT_MS,
  EXTRACTOR_TIMEOUT_MS,
  MAX_SANDBOX_TIMEOUT_MS,
  type RegisteredToolSpec,
  type SandboxRunOverrides,
  type SelfTestCacheEntry,
  type ToolSandboxOptions,
} from './types.js';

export { computeFileSha256, executeMcpRun, type SelfTestVerificationResult };

function toSandboxErrorEnvelope(err: unknown, fallbackCode: ErrorEnvelope['code']): ErrorEnvelope {
  return err instanceof PcosError ? err.toErrorEnvelope() : { code: fallbackCode, message: String(err) };
}

/**
 * Controlled micro-tool sandbox enforcing whitelist registration, sha256-cached --self-test,
 * environment sanitization, 5s/30s timeouts, process-tree cleanup, and 64KB output truncation.
 */
export class ToolSandbox {
  private readonly tools = new Map<string, RegisteredToolSpec>();
  private readonly mountToolsDirs = new Map<string, string>();
  private readonly palaceToolBareIds = new Map<string, string>();
  private readonly ambiguousBareIds = new Set<string>();
  private readonly selfTestCache = new Map<string, SelfTestCacheEntry>();
  private readonly options: ToolSandboxOptions;

  constructor(options: ToolSandboxOptions = {}) {
    this.options = options;
  }

  registerTool(spec: RegisteredToolSpec): void {
    assertValidToolSpec(spec);
    this.tools.set(spec.id, spec);
    this.palaceToolBareIds.delete(spec.id);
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
      if (opts?.registerBareIds && (!this.tools.has(item.id) || this.palaceToolBareIds.has(item.id))) {
        this.registerTool(item);
        registered.push(item.id);
      }
    }
    return registered;
  }

  private registerMountEntry(
    key: string,
    spec: RegisteredToolSpec,
    bareId: string,
    desiredKeys: Set<string>
  ): void {
    if (this.tools.has(key) && !this.palaceToolBareIds.has(key)) return;
    assertValidToolSpec(spec);
    this.tools.set(key, spec);
    this.palaceToolBareIds.set(key, bareId);
    desiredKeys.add(key);
  }

  private syncMountTools(): void {
    const sources: MountToolsSource[] = [...this.mountToolsDirs.entries()].map(
      ([mountId, toolsDir]) => ({ mountId, toolsDir })
    );
    const { specs, ambiguousBareIds } = discoverMountToolSpecs(sources);
    this.ambiguousBareIds.clear();
    for (const id of ambiguousBareIds) this.ambiguousBareIds.add(id);

    const desiredKeys = new Set<string>();
    for (const item of specs) {
      this.registerMountEntry(item.qualifiedId, { ...item.spec, id: item.qualifiedId }, item.bareId, desiredKeys);
      if (!ambiguousBareIds.has(item.bareId)) {
        this.registerMountEntry(item.bareId, item.spec, item.bareId, desiredKeys);
      }
    }
    for (const key of [...this.palaceToolBareIds.keys()]) {
      if (!desiredKeys.has(key)) {
        this.tools.delete(key);
        this.palaceToolBareIds.delete(key);
      }
    }
  }

  registerMountToolsDir(mountId: string, dir: string): void {
    assertValidMountId(mountId);
    this.mountToolsDirs.set(mountId, path.resolve(dir));
    this.syncMountTools();
  }

  registerPalaceToolsDir(palaceToolsDir: string): string[] {
    const prev = new Set(this.palaceToolBareIds.keys());
    this.registerMountToolsDir('ring0', palaceToolsDir);
    const added: string[] = [];
    for (const [key, bareId] of this.palaceToolBareIds) {
      if (!prev.has(key) && key === bareId) added.push(key);
    }
    return added;
  }

  private refreshPalaceToolBeforeRun(toolId: string): void {
    if (this.mountToolsDirs.size === 0) return;
    if (!this.tools.has(toolId)) {
      this.syncMountTools();
      if (this.ambiguousBareIds.has(toolId) && !this.tools.has(toolId)) {
        throw new PcosError(
          'PCOS_ERR_SCHEMA_INVALID',
          `Ambiguous tool_id "${toolId}" defined in multiple mounts; use "<mount_id>/${toolId}"`,
          { tool_id: toolId, reason: 'ambiguous_bare_tool_id' }
        );
      }
      return;
    }
    if (!this.palaceToolBareIds.has(toolId)) return;
    const spec = this.tools.get(toolId);
    if (!spec?.rootDir) return;
    const expectedBareId = this.palaceToolBareIds.get(toolId) ?? toolId;
    const fresh = loadSinglePalaceToolSpec(spec.rootDir);
    if (!fresh || fresh.id !== expectedBareId) {
      this.tools.delete(toolId);
      this.palaceToolBareIds.delete(toolId);
      this.syncMountTools();
      return;
    }
    assertValidToolSpec(fresh);
    this.tools.set(toolId, fresh.id === toolId ? fresh : { ...fresh, id: toolId });
  }

  unregisterTool(toolId: string): boolean {
    this.palaceToolBareIds.delete(toolId);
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

  private prepareContainedSpec(
    toolId: string
  ): { ok: true; spec: RegisteredToolSpec; absEntrypoint: string } | { ok: false; exitCode: number; error: ErrorEnvelope } {
    try {
      this.refreshPalaceToolBeforeRun(toolId);
    } catch (err) {
      return { ok: false, exitCode: 1, error: toSandboxErrorEnvelope(err, 'PCOS_ERR_SCHEMA_INVALID') };
    }
    const spec = this.tools.get(toolId);
    if (!spec) {
      const hint = formatToolSuggestionHint(toolId, this.tools.keys());
      return {
        ok: false,
        exitCode: 127,
        error: {
          code: 'PCOS_ERR_NOT_FOUND',
          message: `Tool "${toolId}" is not registered in sandbox whitelist${hint}`,
        },
      };
    }
    try {
      return { ok: true, spec, absEntrypoint: resolveContainedEntrypoint(spec) };
    } catch (err) {
      return { ok: false, exitCode: 1, error: toSandboxErrorEnvelope(err, 'PCOS_ERR_NOT_FOUND') };
    }
  }

  async verifySelfTest(
    toolId: string,
    overrides?: SandboxRunOverrides
  ): Promise<SelfTestVerificationResult> {
    const prep = this.prepareContainedSpec(toolId);
    if (!prep.ok) {
      const error =
        prep.error.code === 'PCOS_ERR_NOT_FOUND' && !this.tools.has(toolId)
          ? {
              code: 'PCOS_ERR_NOT_FOUND' as const,
              message: `Unregistered tool "${toolId}"${formatToolSuggestionHint(toolId, this.tools.keys())}`,
            }
          : prep.error;
      return { ok: false, durationMs: 0, error };
    }
    const { spec, absEntrypoint } = prep;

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
      return buildSelfTestFailedResult(spec.id, res);
    }

    this.selfTestCache.set(cacheKey, {
      sha256: currentSha,
      verifiedAt: new Date().toISOString(),
      durationMs: res.durationMs,
    });
    return { ok: true, sha256: currentSha, cached: false };
  }

  async run(input: RunInput, overrides?: SandboxRunOverrides): Promise<RunOutput> {
    const reqErr = validateRunRequest(input);
    if (reqErr) {
      this.recordAudit(input.tool_id || 'invalid', 'block', reqErr.code);
      return buildErrorRunOutput(input.tool_id, 1, false, 0, reqErr);
    }

    const prep = this.prepareContainedSpec(input.tool_id);
    if (!prep.ok) {
      this.recordAudit(input.tool_id, 'block', prep.error.code, prep.error.detail);
      return buildErrorRunOutput(input.tool_id, prep.exitCode, false, 0, prep.error);
    }
    const { spec, absEntrypoint } = prep;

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
    } else if (res.stdoutTruncated) {
      this.recordAudit(spec.id, 'warn', 'STDOUT_TRUNCATED', { exit_code: res.exitCode, duration_ms: res.durationMs });
    } else if (res.exitCode !== 0) {
      this.recordAudit(spec.id, 'warn', 'SANDBOX_NONZERO_EXIT', { exit_code: res.exitCode, duration_ms: res.durationMs });
    } else {
      this.recordAudit(spec.id, 'pass', 'SANDBOX_OK', { exit_code: res.exitCode, duration_ms: res.durationMs });
    }
    return formatProcessRunOutput(spec.id, timeoutMs, res);
  }

  async runOrThrow(input: RunInput, overrides?: SandboxRunOverrides): Promise<RunOutput> {
    const out = await this.run(input, overrides);
    if (out.error) {
      throw new PcosError(out.error.code, out.error.message, out.error.detail);
    }
    return out;
  }
}
