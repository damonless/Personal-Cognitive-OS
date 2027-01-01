import { isPcosError } from '@pcos/contracts';

export const CLI_EXIT_CODES = {
  OK: 0,
  INTERNAL_IO: 1,
  INVALID_ARGS: 2,
  GATE_BLOCKED: 3,
  CONFLICT_OR_DRIFT: 4,
  SANDBOX_FAILED: 5,
} as const;

export type CliExitCode = (typeof CLI_EXIT_CODES)[keyof typeof CLI_EXIT_CODES];

export interface CliIo {
  readonly stdout: (chunk: string) => void;
  readonly stderr: (chunk: string) => void;
  readonly cwd?: string;
  readonly isTTY?: boolean;
}

export interface CliCommandOutcome {
  readonly ok: boolean;
  readonly exitCode: CliExitCode;
  readonly command: string;
  readonly code: string;
  readonly data: Record<string, unknown>;
  readonly warnings?: readonly string[];
  readonly ttyHints?: readonly string[];
  readonly forceTtyHints?: boolean;
  readonly humanLines?: readonly string[];
  readonly error?: {
    readonly code: string;
    readonly message: string;
    readonly detail?: Record<string, unknown>;
  };
}

export function mapErrorCodeToExitCode(code: string): CliExitCode {
  switch (code) {
    case 'PCOS_ERR_SCHEMA_INVALID':
    case 'PCOS_ERR_YAML_UNSUPPORTED':
    case 'PCOS_ERR_PORTABILITY_VIOLATION':
    case 'INVALID_ARGS':
      return CLI_EXIT_CODES.INVALID_ARGS;
    case 'PCOS_ERR_MOUNT_READONLY':
    case 'PCOS_ERR_GATED_RW_DENIED':
    case 'PCOS_ERR_CONFIDENTIALITY_BLOCK':
    case 'PCOS_ERR_INVARIANT_OVERRIDE':
    case 'PCOS_ERR_GATE_1_5_ABSTRACTION':
    case 'PCOS_ERR_REDOS_REJECTED':
    case 'PCOS_ERR_TOKEN_BUDGET_EXCEEDED':
      return CLI_EXIT_CODES.GATE_BLOCKED;
    case 'PCOS_ERR_CONFLICT_SHA256':
    case 'DRIFT_DETECTED':
      return CLI_EXIT_CODES.CONFLICT_OR_DRIFT;
    case 'PCOS_ERR_SANDBOX_SELF_TEST_FAILED':
    case 'PCOS_ERR_SANDBOX_TIMEOUT':
      return CLI_EXIT_CODES.SANDBOX_FAILED;
    default:
      return CLI_EXIT_CODES.INTERNAL_IO;
  }
}

export function errorToOutcome(command: string, err: unknown): CliCommandOutcome {
  if (isPcosError(err)) {
    const env = err.toErrorEnvelope();
    return {
      ok: false,
      exitCode: mapErrorCodeToExitCode(err.code),
      command,
      code: err.code,
      data: env.detail ?? {},
      error: env,
      humanLines: [`[BLOCK] ${err.code}: ${err.message}`],
    };
  }
  const msg = err instanceof Error ? err.message : String(err);
  return {
    ok: false,
    exitCode: CLI_EXIT_CODES.INTERNAL_IO,
    command,
    code: 'INTERNAL_ERROR',
    data: {},
    error: { code: 'INTERNAL_ERROR', message: msg },
    humanLines: [`[BLOCK] INTERNAL_ERROR: ${msg}`],
  };
}

export function formatAsciiTable(
  headers: readonly string[],
  rows: readonly (readonly string[])[]
): string[] {
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length))
  );
  const renderRow = (cols: readonly string[]) =>
    cols.map((c, i) => (c ?? '').padEnd(widths[i] ?? 0, ' ')).join(' | ');
  const sep = widths.map((w) => '-'.repeat(w)).join('-+-');
  return [renderRow(headers), sep, ...rows.map(renderRow)];
}

function emitHumanOutcome(outcome: CliCommandOutcome, io: CliIo): CliExitCode {
  const warnings = outcome.warnings ?? [];
  const badge =
    outcome.exitCode === CLI_EXIT_CODES.CONFLICT_OR_DRIFT && outcome.code === 'DRIFT_DETECTED'
      ? '[DRIFT]'
      : !outcome.ok
        ? '[BLOCK]'
        : warnings.length > 0
          ? '[WARN]'
          : '[OK]';

  const lines = outcome.humanLines && outcome.humanLines.length > 0
    ? outcome.humanLines
    : [`${badge} ${outcome.command} (${outcome.code})`];
  const sink = outcome.ok ? io.stdout : io.stderr;
  for (const line of lines) {
    sink(line.endsWith('\n') ? line : `${line}\n`);
  }
  for (const w of warnings) {
    io.stderr(`[WARN] ${w}\n`);
  }
  if (outcome.ttyHints && outcome.ttyHints.length > 0 && (io.isTTY || outcome.forceTtyHints)) {
    for (const hint of outcome.ttyHints) {
      io.stderr(hint.endsWith('\n') ? hint : `${hint}\n`);
    }
  }
  if (!outcome.ok && outcome.error && !lines.some((l) => l.includes(outcome.error!.message))) {
    io.stderr(`${badge} ${outcome.error.code}: ${outcome.error.message}\n`);
  }
  return outcome.exitCode;
}

export function emitOutcome(
  outcome: CliCommandOutcome,
  jsonMode: boolean,
  durationMs: number,
  io: CliIo
): CliExitCode {
  const warnings = outcome.warnings ?? [];
  if (jsonMode) {
    const envelope: Record<string, unknown> = {
      ok: outcome.ok,
      command: outcome.command,
      code: outcome.code,
      data: outcome.data,
      ...(outcome.error !== undefined ? { error: outcome.error } : {}),
      meta: {
        duration_ms: durationMs,
        warnings,
      },
    };
    io.stdout(`${JSON.stringify(envelope)}\n`);
    return outcome.exitCode;
  }

  return emitHumanOutcome(outcome, io);
}
