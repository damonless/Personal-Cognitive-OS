import { validateCoreFrontmatter } from '@pcos/contracts';
import { formatMarkdownDocument } from '@pcos/palace-fs';
import type { GateExecutionContext, GateMiddlewareOutput, GateMiddlewarePlugin, GatePipelineOptions } from '../types.js';

const DEFAULT_MAX_BYTES = 2 * 1024 * 1024;

function isEmployerGdriveAssetOnlyFailure(
  raw: unknown,
  issues: readonly { readonly path: string; readonly message: string }[]
): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false;
  const obj = raw as Record<string, unknown>;
  if (obj['visibility'] !== 'employer') return false;
  if (issues.length === 0 || !issues.every((i) => i.path.startsWith('$.asset_refs'))) return false;
  const probe = validateCoreFrontmatter({ ...obj, visibility: 'personal' });
  return probe.ok;
}

export function createSchemaGate(options: GatePipelineOptions = {}): GateMiddlewarePlugin {
  return {
    name: 'schema-gate',
    run(ctx: GateExecutionContext): GateMiddlewareOutput {
      const candidate = ctx.raw_frontmatter ?? ctx.frontmatter;
      const result = validateCoreFrontmatter(candidate);
      if (!result.ok && !isEmployerGdriveAssetOnlyFailure(candidate, result.issues)) {
        const first = result.issues[0];
        return {
          gate_name: 'schema-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_SCHEMA_INVALID',
          message: `Frontmatter schema validation failed${first ? `: ${first.path} — ${first.message}` : ''}`,
          detail: { issues: result.issues },
        };
      }

      const fm = result.ok ? result.value : ctx.frontmatter;
      const docIdPart = ctx.doc_key.includes(':') ? ctx.doc_key.split(':').slice(1).join(':') : ctx.doc_key;
      if (docIdPart !== fm.id) {
        return {
          gate_name: 'schema-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_SCHEMA_INVALID',
          message: `doc_key "${ctx.doc_key}" does not match frontmatter.id "${fm.id}"`,
        };
      }

      const maxBytes = options.assetPolicy?.max_git_file_bytes ?? DEFAULT_MAX_BYTES;
      const rendered = formatMarkdownDocument(fm as unknown as Record<string, unknown>, ctx.body);
      const byteLen = Buffer.byteLength(rendered, 'utf8');
      if (byteLen > maxBytes) {
        return {
          gate_name: 'schema-gate',
          decision: 'block',
          reason_code: 'PCOS_ERR_SCHEMA_INVALID',
          message: `Document exceeds max_git_file_bytes (${byteLen} > ${maxBytes})`,
        };
      }

      return { gate_name: 'schema-gate', decision: 'pass' };
    },
  };
}
