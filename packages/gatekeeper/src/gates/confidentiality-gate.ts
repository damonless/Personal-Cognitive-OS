import { isPcosError, type AssetPolicy } from '@pcos/contracts';
import { assertAssetAllowed } from '@pcos/palace-fs';
import { scanPublicPiiViolations } from '../secret-pii-rules.js';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

const DEFAULT_ASSET_POLICY: AssetPolicy = {
  employer_allowed_schemes: ['local', 'feishu'],
  personal_allowed_schemes: ['local', 'feishu', 'gdrive'],
  public_allowed_schemes: ['local', 'feishu', 'gdrive'],
  max_git_file_bytes: 2 * 1024 * 1024,
};

const GDRIVE_REF_RE = /\bgdrive:\/\/[^\s)\]"'>]+/i;

function resolveEffectiveVisibility(ctx: GateExecutionContext, options: GatePipelineOptions): {
  readonly visibility: 'personal' | 'employer' | 'public';
  readonly conflictReason?: string;
} {
  let mountVis = ctx.mount?.visibility;
  if (!mountVis && options.mountRegistry) {
    try {
      mountVis = options.mountRegistry.get(ctx.mount_id).visibility;
    } catch {
      mountVis = undefined;
    }
  }
  if (mountVis === 'employer' && ctx.frontmatter.visibility && ctx.frontmatter.visibility !== 'employer') {
    return {
      visibility: 'employer',
      conflictReason: `Cannot downgrade employer mount "${ctx.mount_id}" document visibility to "${ctx.frontmatter.visibility}"`,
    };
  }
  if (mountVis && mountVis !== 'employer' && ctx.frontmatter.visibility === 'employer') {
    return {
      visibility: 'employer',
      conflictReason: `Cannot place employer-visibility document inside ${mountVis} mount "${ctx.mount_id}"`,
    };
  }
  if (ctx.visibility === 'employer' || ctx.frontmatter.visibility === 'employer' || mountVis === 'employer') {
    return { visibility: 'employer' };
  }
  return { visibility: ctx.frontmatter.visibility ?? ctx.visibility };
}

function checkPublicPii(ctx: GateExecutionContext): GateMiddlewareOutput | null {
  const fm = ctx.frontmatter;
  const metaParts = [
    fm.id,
    fm.title,
    fm.summary,
    ...(fm.tags ?? []),
    fm.asset_refs ? JSON.stringify(fm.asset_refs) : '',
    fm.code_anchors ? JSON.stringify(fm.code_anchors) : '',
    fm.ext ? JSON.stringify(fm.ext) : '',
  ];
  const frontmatterText = metaParts.filter(Boolean).join('\n');
  const hit = scanPublicPiiViolations({ frontmatterText, body: ctx.body });
  if (!hit) return null;
  return {
    gate_name: 'confidentiality-gate',
    decision: 'block',
    reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
    message: `${hit.reason} (${hit.id})`,
    detail: { category: 'public_pii', rule_id: hit.id, location: hit.location },
  };
}

export function createConfidentialityGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  const policy = options.assetPolicy ?? DEFAULT_ASSET_POLICY;

  return {
    name: 'confidentiality-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const posixRel = ctx.rel_path.replace(/\\/g, '/');
      if (posixRel.split('/').includes('..')) {
        return {
          gate_name: 'confidentiality-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
          message: `Path traversal segment ".." is forbidden in "${ctx.rel_path}"`,
        };
      }

      const { visibility, conflictReason } = resolveEffectiveVisibility(ctx, options);
      if (conflictReason) {
        return {
          gate_name: 'confidentiality-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
          message: conflictReason,
        };
      }

      for (const uri of ctx.frontmatter.asset_refs ?? []) {
        if (uri.includes('..')) {
          return {
            gate_name: 'confidentiality-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
            message: `Path traversal is forbidden in asset_ref "${uri}"`,
          };
        }
        try {
          assertAssetAllowed(uri, visibility, policy);
        } catch (err) {
          if (isPcosError(err)) {
            return {
              gate_name: 'confidentiality-gate',
              decision: 'block',
              reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
              message: err.message,
            };
          }
          throw err;
        }
      }

      if (visibility === 'employer') {
        if (GDRIVE_REF_RE.test(ctx.body) || GDRIVE_REF_RE.test(ctx.frontmatter.summary)) {
          return {
            gate_name: 'confidentiality-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
            message: 'Employer-visibility content cannot reference gdrive:// URIs',
          };
        }
        const zone = (ctx.target_zone || posixRel.split('/')[0] || '').replace(/\/+$/, '');
        const isSelfPath = zone === '10-Self' || /(?:^|\/)10-Self(?:\/|$)/.test(posixRel);
        if (ctx.ring === 'ring-0' || ctx.mount_id === 'ring0' || isSelfPath) {
          return {
            gate_name: 'confidentiality-gate',
            decision: 'block',
            reason_code: 'PCOS_ERR_CONFIDENTIALITY_BLOCK',
            message: 'Employer-visibility assets are strictly forbidden in Ring 0 / 10-Self/',
          };
        }
      }

      if (visibility === 'public') {
        const piiBlock = checkPublicPii(ctx);
        if (piiBlock) return piiBlock;
      }

      return { gate_name: 'confidentiality-gate', decision: 'pass' };
    },
  };
}
