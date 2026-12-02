export const MCP_ERROR_CODES = [
  'PCOS_ERR_YAML_UNSUPPORTED',
  'PCOS_ERR_SCHEMA_INVALID',
  'PCOS_ERR_CONFLICT_SHA256',
  'PCOS_ERR_MOUNT_READONLY',
  'PCOS_ERR_GATED_RW_DENIED',
  'PCOS_ERR_CONFIDENTIALITY_BLOCK',
  'PCOS_ERR_INVARIANT_OVERRIDE',
  'PCOS_ERR_GATE_1_5_ABSTRACTION',
  'PCOS_ERR_REDOS_REJECTED',
  'PCOS_ERR_SANDBOX_SELF_TEST_FAILED',
  'PCOS_ERR_SANDBOX_TIMEOUT',
  'PCOS_ERR_TOKEN_BUDGET_EXCEEDED',
  'PCOS_ERR_IO_LOCKED',
  'PCOS_ERR_NOT_FOUND',
] as const;

export type McpErrorCode = (typeof MCP_ERROR_CODES)[number];

export const PCOS_ERROR_CODES = [
  ...MCP_ERROR_CODES,
  'PCOS_ERR_PORTABILITY_VIOLATION',
] as const;

export type PcosErrorCode = (typeof PCOS_ERROR_CODES)[number];

export interface ErrorEnvelope {
  readonly code: McpErrorCode;
  readonly message: string;
  readonly detail?: Record<string, unknown>;
}

const MCP_ERROR_CODE_SET: ReadonlySet<string> = new Set(MCP_ERROR_CODES);

/**
 * Standard PCOS domain error carrying a deterministic `PCOS_ERR_*` code.
 */
export class PcosError extends Error {
  readonly code: PcosErrorCode;
  readonly detail?: Record<string, unknown>;

  constructor(code: PcosErrorCode, message: string, detail?: Record<string, unknown>) {
    super(message);
    this.name = 'PcosError';
    this.code = code;
    if (detail !== undefined) {
      this.detail = detail;
    }
  }

  toErrorEnvelope(): ErrorEnvelope {
    if (MCP_ERROR_CODE_SET.has(this.code)) {
      return {
        code: this.code as McpErrorCode,
        message: this.message,
        ...(this.detail !== undefined ? { detail: this.detail } : {}),
      };
    }
    return {
      code: 'PCOS_ERR_SCHEMA_INVALID',
      message: this.message,
      detail: {
        original_code: this.code,
        ...(this.detail ?? {}),
      },
    };
  }
}

export function isPcosError(value: unknown): value is PcosError {
  return value instanceof PcosError;
}
