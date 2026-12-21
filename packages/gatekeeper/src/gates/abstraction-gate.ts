import {
  auditGate1_5,
  detectConcreteProductModels,
  stripCaseAnchorLines,
  type Gate1_5Violation,
} from '../abstraction-scanner.js';
import { compareRuleClauses, extractActionableClauses } from '../clause-preservation.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

type StageAMode = 'full' | 'model-only' | 'exempt';

const ANTI_SPOOF_CAPABILITY_RE = /^90-Capabilities\/(?:rules|skills)\//i;

export function classifyStageAMode(ctx: GateExecutionContext): StageAMode {
  const posixRel = ctx.rel_path.replace(/\\/g, '/').replace(/^\/+/, '');
  const zone = (ctx.target_zone || posixRel.split('/')[0] || '').replace(/\/+$/, '');
  const docType = ctx.frontmatter.type;
  const effRing = ctx.effective_ring ?? ctx.ring;
  const isKit = Boolean(ctx.is_kit_target) || posixRel.startsWith('kits/') || effRing === 'ring-1';

  if ((effRing === 'ring-0' || effRing === 'ring-1') && ANTI_SPOOF_CAPABILITY_RE.test(posixRel)) {
    return 'full';
  }
  if ((effRing === 'ring-2' || effRing === 'ring-3') && !(ctx.is_kit_target || posixRel.startsWith('kits/'))) {
    return 'exempt';
  }
  if (!isKit && (ctx.frontmatter.status === 'inbox' || zone === '05-Inbox' || zone === '70-Projects' || zone === '10-Self')) {
    return 'exempt';
  }
  if (!isKit && docType === 'domain') {
    return 'exempt';
  }
  if (isKit) {
    return docType === 'rule' || docType === 'skill' || docType === 'principle' || docType === 'tool'
      ? 'full'
      : 'exempt';
  }
  if (docType === 'rule' || docType === 'skill' || docType === 'principle') return 'full';
  if (docType === 'tool') return 'model-only';
  return 'exempt';
}

function runStageA(ctx: GateExecutionContext, zone: string): GateMiddlewareOutput | null {
  const mode = classifyStageAMode(ctx);
  if (mode === 'exempt') return null;

  if (mode === 'model-only') {
    const bodyModels = detectConcreteProductModels(stripCaseAnchorLines(ctx.body));
    const metaModels = detectConcreteProductModels(`${ctx.frontmatter.title}\n${ctx.frontmatter.summary}`);
    const models = [...new Set([...metaModels, ...bodyModels])];
    if (models.length > 0) {
      const violations: Gate1_5Violation[] = [
        {
          code: 'ERR_CONCRETE_PRODUCT_MODEL',
          message: `Gate 1.5 blocked concrete product model(s): ${models.slice(0, 4).join(', ')}`,
          details: models,
        },
      ];
      return {
        gate_name: 'abstraction-gate',
        decision: 'block',
        reason_code: 'PCOS_ERR_GATE_1_5_ABSTRACTION',
        message: violations.map((v) => `[${v.code}] ${v.message}`).join('; '),
        detail: { violations },
      };
    }
    return null;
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
  return null;
}

export function createAbstractionGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'abstraction-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const posixRel = ctx.rel_path.replace(/\\/g, '/').replace(/^\/+/, '');
      const zone = (ctx.target_zone || posixRel.split('/')[0] || '').replace(/\/+$/, '');

      const stageABlock = runStageA(ctx, zone);
      if (stageABlock) return stageABlock;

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
