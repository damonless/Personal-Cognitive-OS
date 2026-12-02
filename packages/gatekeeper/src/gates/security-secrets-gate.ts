import type { PcosErrorCode } from '@pcos/contracts';
import { scanSecurityViolations, type SecurityViolationCategory } from '../security-patterns.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

function mapCategoryToErrorCode(category: SecurityViolationCategory): PcosErrorCode {
  switch (category) {
    case 'secret':
      return 'PCOS_ERR_CONFIDENTIALITY_BLOCK';
    case 'portability_path':
      return 'PCOS_ERR_PORTABILITY_VIOLATION';
    case 'governance_bypass':
      return 'PCOS_ERR_INVARIANT_OVERRIDE';
    case 'destructive_shell':
    case 'remote_exec':
    case 'dynamic_exec':
    case 'network_exfil':
      return 'PCOS_ERR_GATED_RW_DENIED';
  }
}

export function createSecuritySecretsGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'security-secrets-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const extText = ctx.frontmatter.ext ? JSON.stringify(ctx.frontmatter.ext) : '';
      const frontmatterText = `${ctx.frontmatter.title}\n${ctx.frontmatter.summary}\n${extText}`;
      const isPortableRing = ctx.ring === 'ring-0' || ctx.ring === 'ring-1' || Boolean(ctx.is_kit_target);
      const allowNetwork = ctx.allow_network_tools ?? options.allowNetworkTools ?? false;
      const checkNetwork = ctx.frontmatter.type === 'tool' && !allowNetwork;

      const violation = scanSecurityViolations({
        frontmatterText,
        body: ctx.body,
        checkPortabilityPaths: isPortableRing,
        checkNetworkPatterns: checkNetwork,
      });

      if (!violation) {
        return { gate_name: 'security-secrets-gate', decision: 'pass' };
      }

      return {
        gate_name: 'security-secrets-gate',
        decision: 'block',
        reason_code: mapCategoryToErrorCode(violation.category),
        message: violation.reason,
        detail: { category: violation.category, location: violation.location },
      };
    },
  };
}
