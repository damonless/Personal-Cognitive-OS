import fs from 'node:fs';
import {
  isPcosError,
  validateCoreFrontmatter,
  type EditableMode,
  type PolicyLevel,
} from '@pcos/contracts';
import { splitFrontmatter, type ResolvedMount } from '@pcos/palace-fs';
import type {
  GateExecutionContext,
  GateMiddlewareOutput,
  GateMiddlewarePlugin,
  GatePipelineOptions,
  WriteSchemaValidator,
} from '../types.js';

function globToRegExp(glob: string): RegExp {
  const norm = glob.replace(/\\/g, '/').replace(/^\/+/, '');
  let regex = '^';
  for (let i = 0; i < norm.length; i += 1) {
    const ch = norm[i] ?? '';
    if (ch === '*' && norm[i + 1] === '*') {
      const hasSlash = norm[i + 2] === '/';
      regex += hasSlash ? '(?:.+/)?' : '.*';
      i += hasSlash ? 2 : 1;
    } else if (ch === '*') regex += '[^/]*';
    else if (ch === '?') regex += '[^/]';
    else regex += ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return new RegExp(`${regex}$`);
}

function bareIdFromRef(ref: string): string {
  const noSection = ref.split('#')[0] ?? ref;
  const colonIdx = noSection.indexOf(':');
  return colonIdx === -1 ? noSection : noSection.slice(colonIdx + 1);
}

function readDiskMeta(absPath: string | undefined): {
  readonly exists: boolean;
  readonly editable?: EditableMode;
  readonly policy_level?: PolicyLevel;
} {
  if (!absPath || !fs.existsSync(absPath)) return { exists: false };
  try {
    const { frontmatter } = splitFrontmatter(fs.readFileSync(absPath, 'utf8'));
    const editable = typeof frontmatter?.['editable'] === 'string' ? (frontmatter['editable'] as EditableMode) : undefined;
    const policy =
      typeof frontmatter?.['policy_level'] === 'string' ? (frontmatter['policy_level'] as PolicyLevel) : undefined;
    return {
      exists: true,
      ...(editable !== undefined ? { editable } : {}),
      ...(policy !== undefined ? { policy_level: policy } : {}),
    };
  } catch {
    return { exists: true };
  }
}

function checkHardInvariantProtection(
  ctx: GateExecutionContext,
  knownInvariants: ReadonlySet<string>,
  diskPolicy?: PolicyLevel
): GateMiddlewareOutput | null {
  const supersedingRing0 = (ctx.frontmatter.supersedes ?? []).some((ref) =>
    knownInvariants.has(bareIdFromRef(ref))
  );
  const touchesRing0Invariant =
    knownInvariants.has(ctx.frontmatter.id) ||
    supersedingRing0 ||
    (ctx.existing_doc?.ring === 'ring-0' && ctx.existing_doc.policy_level === 'hard-invariant') ||
    (ctx.superseded_doc?.ring === 'ring-0' && ctx.superseded_doc.policy_level === 'hard-invariant');

  if (ctx.ring !== 'ring-0') {
    if (ctx.frontmatter.policy_level === 'hard-invariant' || touchesRing0Invariant) {
      return {
        gate_name: 'mount-authority-gate',
        decision: 'block',
        reason_code: 'PCOS_ERR_INVARIANT_OVERRIDE',
        message: `Ring "${ctx.ring}" cannot declare or override Ring 0 hard-invariant "${ctx.frontmatter.id}"`,
      };
    }
    return null;
  }

  const existingIsInvariant =
    ctx.existing_doc?.policy_level === 'hard-invariant' ||
    ctx.superseded_doc?.policy_level === 'hard-invariant' ||
    diskPolicy === 'hard-invariant' ||
    ((ctx.action ?? 'create') !== 'create' && knownInvariants.has(ctx.frontmatter.id)) ||
    supersedingRing0;

  if (existingIsInvariant && ctx.owner_override !== true) {
    return {
      gate_name: 'mount-authority-gate',
      decision: 'block',
      reason_code: 'PCOS_ERR_INVARIANT_OVERRIDE',
      message: `Modifying or retiring Ring 0 hard-invariant "${ctx.frontmatter.id}" requires explicit owner_override`,
    };
  }
  return null;
}

function checkGatedRwMount(
  ctx: GateExecutionContext,
  mount: ResolvedMount,
  validators: Readonly<Record<string, WriteSchemaValidator>>
): GateMiddlewareOutput | null {
  if (ctx.ring === 'ring-0' || mount.mode !== 'gated-rw') return null;
  const posixRel = ctx.rel_path.replace(/\\/g, '/').replace(/^\/+/, '');
  const whitelist = mount.write_whitelist ?? [];
  if (whitelist.length === 0 || !whitelist.some((pat) => globToRegExp(pat).test(posixRel))) {
    return {
      gate_name: 'mount-authority-gate',
      decision: 'block',
      reason_code: 'PCOS_ERR_GATED_RW_DENIED',
      message: `Path "${posixRel}" is outside write_whitelist of mount "${mount.id}"`,
    };
  }
  const validatorId = mount.write_schema_validator;
  const validator = validatorId ? validators[validatorId] : undefined;
  if (!validatorId || !validator) {
    return {
      gate_name: 'mount-authority-gate',
      decision: 'block',
      reason_code: 'PCOS_ERR_GATED_RW_DENIED',
      message: `Mount "${mount.id}" lacks a registered write_schema_validator (${validatorId ?? 'none'})`,
    };
  }
  const res = validator(ctx);
  const ok = typeof res === 'boolean' ? res : res.ok;
  if (!ok) {
    return {
      gate_name: 'mount-authority-gate',
      decision: 'block',
      reason_code: 'PCOS_ERR_GATED_RW_DENIED',
      message: `Mount "${mount.id}" write_schema_validator "${validatorId}" rejected document`,
    };
  }
  return null;
}

export function createMountAuthorityGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  const validators: Record<string, WriteSchemaValidator> = {
    'core-frontmatter': (c) => validateCoreFrontmatter(c.raw_frontmatter ?? c.frontmatter),
    ...(options.writeValidators ?? {}),
  };

  return {
    name: 'mount-authority-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      let mount = ctx.mount;
      if (!mount && options.mountRegistry) {
        try {
          mount = options.mountRegistry.get(ctx.mount_id);
        } catch (err) {
          if (isPcosError(err)) {
            return {
              gate_name: 'mount-authority-gate',
              decision: 'block',
              reason_code: err.code,
              message: err.message,
            };
          }
          throw err;
        }
      }

      if (mount?.mode === 'ro') {
        return {
          gate_name: 'mount-authority-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_MOUNT_READONLY',
          message: `Mount "${mount.id}" is strictly read-only`,
        };
      }

      const knownInvariants = new Set<string>([
        ...(options.ring0InvariantIds ?? []),
        ...(ctx.ring0_invariant_ids ?? []),
      ]);
      const diskMeta = ctx.action === 'validate' ? { exists: false } : readDiskMeta(ctx.abs_path);
      const invariantBlock = checkHardInvariantProtection(ctx, knownInvariants, diskMeta.policy_level);
      if (invariantBlock) return invariantBlock;

      if (mount) {
        const gatedBlock = checkGatedRwMount(ctx, mount, validators);
        if (gatedBlock) return gatedBlock;
      }

      const hasExisting = Boolean(ctx.existing_doc) || diskMeta.exists;
      const existingEditable = ctx.existing_doc?.editable ?? diskMeta.editable;
      if (
        hasExisting &&
        (existingEditable ?? 'human-owned') === 'human-owned' &&
        !ctx.owner_override &&
        !ctx.human_confirmed
      ) {
        return {
          gate_name: 'mount-authority-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_GATED_RW_DENIED',
          message: `Cannot overwrite human-owned document "${ctx.doc_key}" without owner confirmation`,
        };
      }

      const zone = (ctx.target_zone || ctx.rel_path.split('/')[0] || '').replace(/\/+$/, '');
      if (ctx.source_channel === 'ai_distilled' && zone !== '05-Inbox') {
        return {
          gate_name: 'mount-authority-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_GATED_RW_DENIED',
          message: `AI-distilled content must be quarantined in 05-Inbox/, not "${zone}"`,
        };
      }

      return { gate_name: 'mount-authority-gate', decision: 'pass' };
    },
  };
}
