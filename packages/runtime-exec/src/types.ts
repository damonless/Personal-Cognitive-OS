import type { Sha256 } from '@pcos/contracts';
import type { TelemetryDb } from '@pcos/telemetry';

export const DEFAULT_TOOL_TIMEOUT_MS = 5_000;
export const EXTRACTOR_TIMEOUT_MS = 30_000;
export const MAX_SANDBOX_TIMEOUT_MS = 30_000;
export const MIN_SANDBOX_TIMEOUT_MS = 50;
export const MAX_STDOUT_BYTES = 65_536;
export const MAX_STDERR_BYTES = 65_536;
export const TOOL_ID_PATTERN = /^[a-z0-9][a-z0-9_/-]{1,95}$/;

export type SandboxRuntime = 'node' | 'python';
export type ToolKind = 'tool' | 'extractor';

export interface RegisteredToolSpec {
  readonly id: string;
  readonly entrypoint: string;
  readonly rootDir?: string;
  readonly runtime: SandboxRuntime;
  readonly selfTestArg: '--self-test';
  readonly kind?: ToolKind;
  readonly timeoutMs?: number;
  readonly cwd?: string;
  readonly description?: string;
}

export interface SelfTestCacheEntry {
  readonly sha256: Sha256;
  readonly verifiedAt: string;
  readonly durationMs: number;
}

export interface ToolSandboxOptions {
  readonly telemetryDb?: TelemetryDb;
  readonly defaultCwd?: string;
  readonly envSource?: NodeJS.ProcessEnv;
  readonly pythonBinary?: string;
}

export interface SandboxRunOverrides {
  readonly cwd?: string;
  readonly tmpDir?: string;
}

export interface ProcessExecutionResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly durationMs: number;
  readonly timedOut: boolean;
  readonly stdoutTruncated: boolean;
  readonly stderrTruncated: boolean;
}

export type CorrectionIntent =
  | 'explicit_directive'
  | 'ambiguous_inference'
  | 'factual_correction'
  | 'none';

export type CorrectionAction =
  | 'write_preference_now'
  | 'ask_clarification'
  | 'verify_and_distill'
  | 'none';

export type CorrectionCategory =
  | 'style'
  | 'workflow'
  | 'tooling_preference'
  | 'personal_note'
  | 'bug_or_fact';

export type DetectedLanguage = 'zh' | 'en' | 'mixed';

export interface CorrectionSignalResult {
  readonly intent: CorrectionIntent;
  readonly recommended_action: CorrectionAction;
  readonly categories: readonly CorrectionCategory[];
  readonly language: DetectedLanguage;
  readonly matched_phrases: readonly string[];
  readonly should_write_preference_immediately: boolean;
  readonly should_ask_before_write: boolean;
  readonly hint_message: string;
}
