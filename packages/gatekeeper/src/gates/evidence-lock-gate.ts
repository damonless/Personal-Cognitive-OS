import fs from 'node:fs';
import { computeSha256, resolveContainedPath } from '@pcos/palace-fs';
import { isValidContrastiveEvidence } from '../evidence-verifier.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

const MUTATION_REQUIRING_LOCK = new Set(['update', 'supersede', 'move', 'retire']);

function resolveTargetPath(ctx: GateExecutionContext, options: GatePipelineOptions): string | undefined {
  if (ctx.abs_path) return ctx.abs_path;
  if (ctx.mount) return resolveContainedPath(ctx.mount.root_path, ctx.rel_path).absPath;
  if (options.mountRegistry) {
    try {
      const mount = options.mountRegistry.get(ctx.mount_id);
      return resolveContainedPath(mount.root_path, ctx.rel_path).absPath;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

function resolveActualSha256(ctx: GateExecutionContext, absPath: string | undefined): string | undefined {
  if (ctx.existing_doc?.sha256) return ctx.existing_doc.sha256;
  if (absPath && fs.existsSync(absPath)) {
    return computeSha256(fs.readFileSync(absPath));
  }
  return undefined;
}

export function createEvidenceLockGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'evidence-lock-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const action = ctx.action ?? 'create';
      const absPath = resolveTargetPath(ctx, options);
      const actualSha = resolveActualSha256(ctx, absPath);

      if (action === 'create' && actualSha !== undefined && !ctx.expected_sha256) {
        return {
          gate_name: 'evidence-lock-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_CONFLICT_SHA256',
          message: `Create target already exists on disk without expected_sha256: ${ctx.doc_key}`,
        };
      }

      if (MUTATION_REQUIRING_LOCK.has(action) || ctx.expected_sha256 !== undefined) {
        if (!ctx.expected_sha256 || actualSha === undefined || actualSha !== ctx.expected_sha256) {
          return {
            gate_name: 'evidence-lock-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_CONFLICT_SHA256',
            message: `Optimistic lock mismatch for ${ctx.doc_key}: expected ${ctx.expected_sha256 ?? 'missing'}, actual ${actualSha ?? 'missing'}`,
          };
        }
      }

      if (ctx.frontmatter.type === 'memory' || ctx.source_channel === 'verified_code_memory') {
        if (ctx.source_channel === 'verified_code_memory' || ctx.rel_path.includes('memories/')) {
          if ((ctx.frontmatter.code_anchors?.length ?? 0) < 1) {
            return {
              gate_name: 'evidence-lock-gate',
              decision: 'block',
              reason_code: 'PCOS_ERR_SCHEMA_INVALID',
              message: `Code memory "${ctx.doc_key}" requires at least one code_anchor`,
            };
          }
        }
        const extEvidence = ctx.frontmatter.ext?.['memory']?.['evidence'];
        const rawEvidence =
          ctx.contrastive_evidence ?? (typeof extEvidence === 'string' ? extEvidence : ctx.body);
        if (!isValidContrastiveEvidence(rawEvidence, ctx.workspace_root)) {
          return {
            gate_name: 'evidence-lock-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_SCHEMA_INVALID',
            message: `Code memory "${ctx.doc_key}" lacks grounded contrastive empirical evidence`,
          };
        }
      }

      return { gate_name: 'evidence-lock-gate', decision: 'pass' };
    },
  };
}
