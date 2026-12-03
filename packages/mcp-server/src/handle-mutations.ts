import {
  PcosError,
  assertValid,
  validateMcpToolInput,
  validateMcpToolOutput,
  type CurateOutput,
  type ProposeOutput,
  type RunOutput,
} from '@pcos/contracts';
import { executeMcpRun } from '@pcos/runtime-exec';
import { toErrorEnvelope, type McpRuntimeContext } from './context.js';

/**
 * Execute `pcos_run` through `@pcos/runtime-exec` sandbox.
 */
export async function handlePcosRun(ctx: McpRuntimeContext, rawArgs: unknown): Promise<RunOutput> {
  const out = await executeMcpRun(ctx.sandbox, rawArgs);
  return assertValid(validateMcpToolOutput('pcos_run', out), 'Invalid RunOutput');
}

/**
 * Execute `pcos_propose` through `@pcos/curator` (5-state evolution + Gatekeeper + preference sync).
 */
export async function handlePcosPropose(ctx: McpRuntimeContext, rawArgs: unknown): Promise<ProposeOutput> {
  const validated = validateMcpToolInput('pcos_propose', rawArgs);
  if (!validated.ok) {
    const msg = validated.issues[0]
      ? `Invalid pcos_propose input: ${validated.issues[0].path} — ${validated.issues[0].message}`
      : 'Invalid pcos_propose input';
    return assertValid(
      validateMcpToolOutput('pcos_propose', {
        status: 'rejected',
        gate_verdict: { passed: false, blocked_by: ['schema-gate'], warnings: [] },
        error: new PcosError('PCOS_ERR_SCHEMA_INVALID', msg, { issues: validated.issues }).toErrorEnvelope(),
      }),
      'Invalid ProposeOutput'
    );
  }
  try {
    const out = await ctx.curator.propose(validated.value);
    return assertValid(validateMcpToolOutput('pcos_propose', out), 'Invalid ProposeOutput');
  } catch (err) {
    return assertValid(
      validateMcpToolOutput('pcos_propose', {
        status: 'rejected',
        gate_verdict: { passed: false, blocked_by: ['curator'], warnings: [] },
        error: toErrorEnvelope(err),
      }),
      'Invalid ProposeOutput'
    );
  }
}

/**
 * Execute `pcos_curate` through `@pcos/curator` (move, retire, audits, triage, undo_pref, restore).
 */
export async function handlePcosCurate(ctx: McpRuntimeContext, rawArgs: unknown): Promise<CurateOutput> {
  const validated = validateMcpToolInput('pcos_curate', rawArgs);
  if (!validated.ok) {
    const rawAction =
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) && typeof (rawArgs as Record<string, unknown>)['action'] === 'string'
        ? String((rawArgs as Record<string, unknown>)['action'])
        : 'invalid';
    const msg = validated.issues[0]
      ? `Invalid pcos_curate input: ${validated.issues[0].path} — ${validated.issues[0].message}`
      : 'Invalid pcos_curate input';
    return assertValid(
      validateMcpToolOutput('pcos_curate', {
        action: rawAction,
        dry_run: true,
        summary: msg,
        error: new PcosError('PCOS_ERR_SCHEMA_INVALID', msg, { issues: validated.issues }).toErrorEnvelope(),
      }),
      'Invalid CurateOutput'
    );
  }
  try {
    const out = await ctx.curator.curate(validated.value);
    return assertValid(validateMcpToolOutput('pcos_curate', out), 'Invalid CurateOutput');
  } catch (err) {
    return assertValid(
      validateMcpToolOutput('pcos_curate', {
        action: validated.value.action,
        dry_run: validated.value.dry_run !== false,
        summary: err instanceof Error ? err.message : String(err),
        error: toErrorEnvelope(err),
      }),
      'Invalid CurateOutput'
    );
  }
}
