import { auditGate1_5 } from '../abstraction-scanner.js';
import { compareRuleClauses, extractActionableClauses } from '../clause-preservation.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

const REUSABLE_DOMAIN_TYPES = new Set(['rule', 'skill', 'principle', 'domain', 'tool']);

function shouldAuditGate1_5(ctx: GateExecutionContext, zone: string, posixRel: string): boolean {
  if (zone === '70-Projects' || zone === '05-Inbox' || zone === '10-Self') return false;
  if (ctx.frontmatter.status === 'inbox') return false;
  if (zone === '90-Capabilities') return true;
  if (ctx.is_kit_target || ctx.ring === 'ring-1' || posixRel.startsWith('kits/')) return true;
  if (zone === '80-Domains' && REUSABLE_DOMAIN_TYPES.has(ctx.frontmatter.type)) return true;
  return false;
}

export function createAbstractionGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'abstraction-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const posixRel = ctx.rel_path.replace(/\\/g, '/').replace(/^\/+/, '');
      const zone = (ctx.target_zone || posixRel.split('/')[0] || '').replace(/\/+$/, '');
      if (!shouldAuditGate1_5(ctx, zone, posixRel)) {
        return { gate_name: 'abstraction-gate', decision: 'pass' };
      }

      const violations = auditGate1_5({
        frontmatter: ctx.frontmatter,
        body: ctx.body,
        targetZone: zone,
        ...(ctx.is_kit_target !== undefined ? { isKitTarget: ctx.is_kit_target } : {}),
      });
      if (violations.length > 0) {
        return {
          gate_name: 'abstraction-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_GATE_1_5_ABSTRACTION',
          message: violations.map((v) => `[${v.code}] ${v.message}`).join('; '),
          detail: { violations },
        };
      }

      const prevBody = ctx.existing_doc?.body ?? ctx.superseded_doc?.body;
      if (
        prevBody &&
        !ctx.owner_override &&
        (ctx.frontmatter.type === 'rule' || ctx.frontmatter.type === 'skill')
      ) {
        const diff = compareRuleClauses(extractActionableClauses(prevBody), extractActionableClauses(ctx.body));
        if (diff.removed.length > 0) {
          return {
            gate_name: 'abstraction-gate',
            decision: options.strictClausePreservation ? 'block' : 'warn',
            reason_code: 'PCOS_ERR_GATE_1_5_ABSTRACTION',
            message: `Rule update drops ${diff.removed.length} orthogonal clause(s): ${diff.removed.slice(0, 2).join(' | ')}`,
            detail: { removed_clauses: diff.removed },
          };
        }
      }

      return { gate_name: 'abstraction-gate', decision: 'pass' };
    },
  };
}
