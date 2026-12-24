import { extractCandidateRegexes, hasUnsafeRegex } from '../redos-guard.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin } from '../types.js';

export function createRedosGate(): GateMiddlewarePlugin {
  return {
    name: 'redos-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const candidates = extractCandidateRegexes(ctx);
      for (const cand of candidates) {
        try {
          new RegExp(cand.pattern, cand.flags ?? '');
        } catch (err) {
          if (cand.source === 'literal' && err instanceof SyntaxError) continue;
          return {
            gate_name: 'redos-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_REDOS_REJECTED',
            message: `Invalid regex syntax in ${cand.source}: ${err instanceof Error ? err.message : String(err)}`,
            detail: { pattern: cand.pattern, source: cand.source },
          };
        }

        if (hasUnsafeRegex(cand.pattern)) {
          return {
            gate_name: 'redos-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_REDOS_REJECTED',
            message: `Catastrophic backtracking (ReDoS) pattern rejected in ${cand.source}: /${cand.pattern}/`,
            detail: { pattern: cand.pattern, source: cand.source },
          };
        }
      }
      return { gate_name: 'redos-gate', decision: 'pass' };
    },
  };
}
