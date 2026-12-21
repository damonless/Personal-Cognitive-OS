import { PcosError, type GateMiddlewareResult, type PcosErrorCode } from '@pcos/contracts';
import { recordGateEvent } from '@pcos/telemetry';
import { createAbstractionGate } from './gates/abstraction-gate.js';
import { createConfidentialityGate } from './gates/confidentiality-gate.js';
import { createEvidenceLockGate } from './gates/evidence-lock-gate.js';
import { createFidelityGate } from './gates/fidelity-gate.js';
import { createMountAuthorityGate } from './gates/mount-authority-gate.js';
import { createRedosGate } from './gates/redos-gate.js';
import { createSchemaGate } from './gates/schema-gate.js';
import { createSecuritySecretsGate } from './gates/security-secrets-gate.js';
import { createSnapshotGuard } from './gates/snapshot-guard.js';
import type {
  GateExecutionContext,
  GateMiddlewareOutput,
  GateMiddlewarePlugin,
  GatePipelineOptions,
  GatePipelineResult,
} from './types.js';

function toPublicResult(out: GateMiddlewareOutput): GateMiddlewareResult {
  return {
    gate_name: out.gate_name,
    decision: out.decision,
    ...(out.reason_code !== undefined ? { reason_code: out.reason_code } : {}),
    ...(out.message !== undefined ? { message: out.message } : {}),
  };
}

function recordTelemetryEvent(
  options: GatePipelineOptions,
  ctx: GateExecutionContext,
  verdict: 'pass' | 'warn' | 'block',
  gateName: string,
  reasonCode: string,
  detail?: Record<string, unknown>
): void {
  if (!options.telemetryDb) return;
  recordGateEvent(options.telemetryDb, {
    doc_key: ctx.doc_key,
    action: ctx.action ?? 'create',
    verdict,
    gate_name: gateName,
    reason_code: reasonCode,
    ...(detail !== undefined ? { detail } : {}),
  });
}

/**
 * Pluggable serial security & anti-poisoning pipeline (replaces monolithic evaluator).
 * Any `'block'` decision short-circuits immediately before subsequent stages (including snapshot-guard).
 */
export class GatePipeline {
  private readonly middlewares: readonly GateMiddlewarePlugin[];
  private readonly options: GatePipelineOptions;

  constructor(middlewares: readonly GateMiddlewarePlugin[], options: GatePipelineOptions = {}) {
    this.middlewares = [...middlewares];
    this.options = options;
  }

  static createDefault(options: GatePipelineOptions = {}): GatePipeline {
    return new GatePipeline(
      [
        createSchemaGate(options),
        createMountAuthorityGate(options),
        createConfidentialityGate(options),
        createSecuritySecretsGate(options),
        createRedosGate(),
        createAbstractionGate(options),
        createEvidenceLockGate(options),
        createFidelityGate(),
        createSnapshotGuard(options),
      ],
      options
    );
  }

  listGates(): readonly string[] {
    return this.middlewares.map((m) => m.name);
  }

  use(middleware: GateMiddlewarePlugin): GatePipeline {
    return new GatePipeline([...this.middlewares, middleware], this.options);
  }

  insertBefore(targetName: string, middleware: GateMiddlewarePlugin): GatePipeline {
    const idx = this.middlewares.findIndex((m) => m.name === targetName);
    if (idx === -1) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Gate middleware "${targetName}" not found`);
    }
    const next = [...this.middlewares.slice(0, idx), middleware, ...this.middlewares.slice(idx)];
    return new GatePipeline(next, this.options);
  }

  replace(targetName: string, middleware: GateMiddlewarePlugin): GatePipeline {
    const idx = this.middlewares.findIndex((m) => m.name === targetName);
    if (idx === -1) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Gate middleware "${targetName}" not found`);
    }
    const next = this.middlewares.map((m, i) => (i === idx ? middleware : m));
    return new GatePipeline(next, this.options);
  }

  async run(ctx: GateExecutionContext): Promise<GatePipelineResult> {
    const steps: GateMiddlewareResult[] = [];
    const warnings: string[] = [];
    let snapshotId: string | undefined;

    for (const middleware of this.middlewares) {
      const out = await middleware.run(ctx);
      const step = toPublicResult(out);
      steps.push(step);

      if (out.snapshot_id) snapshotId = out.snapshot_id;

      if (out.decision === 'warn') {
        const msg = out.message ?? `${out.gate_name}: warning`;
        warnings.push(msg);
        recordTelemetryEvent(
          this.options,
          ctx,
          'warn',
          out.gate_name,
          out.reason_code ?? 'WARN',
          { message: msg, ...(out.detail ?? {}) }
        );
        continue;
      }

      if (out.decision === 'block') {
        const reasonCode: PcosErrorCode = out.reason_code ?? 'PCOS_ERR_SCHEMA_INVALID';
        const message = out.message ?? `Blocked by ${out.gate_name}`;
        recordTelemetryEvent(this.options, ctx, 'block', out.gate_name, reasonCode, {
          message,
          ...(out.detail ?? {}),
        });
        return {
          verdict: { passed: false, blocked_by: [out.gate_name], warnings },
          steps,
          blocked_result: step,
          reason_code: reasonCode,
          error: new PcosError(reasonCode, message, out.detail),
        };
      }
    }

    recordTelemetryEvent(this.options, ctx, 'pass', 'gate-pipeline', 'PASS', {
      warnings_count: warnings.length,
      ...(snapshotId !== undefined ? { snapshot_id: snapshotId } : {}),
    });

    return {
      verdict: { passed: true, blocked_by: [], warnings },
      steps,
      ...(snapshotId !== undefined ? { snapshot_id: snapshotId } : {}),
    };
  }
}

export function assertGatePassed(result: GatePipelineResult): void {
  if (!result.verdict.passed) {
    throw (
      result.error ??
      new PcosError(
        result.reason_code ?? 'PCOS_ERR_SCHEMA_INVALID',
        `Gate pipeline blocked by ${result.verdict.blocked_by.join(', ')}`
      )
    );
  }
}
