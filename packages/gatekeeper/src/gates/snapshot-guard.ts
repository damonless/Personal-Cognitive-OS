import { resolveContainedPath } from '@pcos/palace-fs';
import { captureWriteSnapshot } from '@pcos/telemetry';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

function resolveAbsPath(ctx: GateExecutionContext, options: GatePipelineOptions): string | undefined {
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

export function createSnapshotGuard(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'snapshot-guard',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const action = ctx.action ?? (ctx.expected_sha256 ? 'update' : 'create');
      if (action === 'validate' || ctx.skip_snapshot === true) {
        return { gate_name: 'snapshot-guard', decision: 'pass' };
      }

      const absPath = resolveAbsPath(ctx, options);
      if (!options.telemetryDb || !absPath) {
        if (options.requireSnapshotOnMutate !== false) {
          return {
            gate_name: 'snapshot-guard',
            decision: 'block',
            reason_code: 'PCOS_ERR_GATED_RW_DENIED',
            message: 'Mutating write requires telemetryDb and target abs_path for pre-write snapshot',
          };
        }
        return { gate_name: 'snapshot-guard', decision: 'pass' };
      }

      const snap = captureWriteSnapshot(options.telemetryDb, {
        doc_key: ctx.doc_key,
        abs_path: absPath,
        op_type: action,
      });

      return {
        gate_name: 'snapshot-guard',
        decision: 'pass',
        snapshot_id: snap.snapshot_id,
      };
    },
  };
}
