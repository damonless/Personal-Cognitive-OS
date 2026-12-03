import {
  formatFreshnessWarningBanner,
  hasVerifiableCodeAnchors,
  verifyCardFreshnessAsync,
} from '@pcos/anchor-ast';
import {
  PcosError,
  assertValid,
  validateMcpToolInput,
  validateMcpToolOutput,
  type AnchorFreshness,
  type CoreFrontmatter,
  type InspectInput,
  type InspectOutput,
  type ResolvedAsset,
  type Sha256,
} from '@pcos/contracts';
import { extractMarkdownSections, sliceMarkdownSection } from '@pcos/index-engine';
import { recordGateEvent, recordRecallEvent } from '@pcos/telemetry';
import {
  safeQualifiedFallbackId,
  toErrorEnvelope,
  truncateToTokenBudget,
  type McpRuntimeContext,
} from './context.js';

const L2_TOKEN_BUDGET = 1500;
const ZERO_SHA256 = '0'.repeat(64) as Sha256;

function buildErrorInspectOutput(
  docKey: InspectOutput['doc_key'],
  code: 'PCOS_ERR_SCHEMA_INVALID' | 'PCOS_ERR_NOT_FOUND',
  message: string,
  extra?: Partial<Pick<InspectOutput, 'rel_path' | 'sha256' | 'sections'>>
): InspectOutput {
  return assertValid(
    validateMcpToolOutput('pcos_inspect', {
      doc_key: docKey,
      rel_path: extra?.rel_path ?? '',
      sha256: extra?.sha256 ?? ZERO_SHA256,
      token_estimate: 0,
      content: '',
      ...(extra?.sections !== undefined ? { sections: extra.sections } : {}),
      error: new PcosError(code, message).toErrorEnvelope(),
    }),
    'Invalid error InspectOutput'
  );
}

async function verifyAnchorsIfNeeded(
  ctx: McpRuntimeContext,
  input: InspectInput,
  docKey: InspectOutput['doc_key'],
  frontmatter: CoreFrontmatter
): Promise<{
  anchorFreshness?: readonly AnchorFreshness[];
  warningBanner?: string;
}> {
  if (input.verify_anchors === false || !hasVerifiableCodeAnchors({ code_anchors: frontmatter.code_anchors ?? [] })) {
    return {};
  }
  const report = await verifyCardFreshnessAsync(
    { doc_key: docKey, frontmatter },
    {
      ...(ctx.curator.context.repoRoots !== undefined ? { repoRoots: ctx.curator.context.repoRoots } : {}),
      defaultRepoRoot: ctx.curator.context.defaultRepoRoot ?? ctx.palaceRoot,
      fallbackToDefaultRepo: true,
    }
  );
  if (report.has_drift) {
    recordGateEvent(ctx.curator.context.telemetry, {
      doc_key: docKey,
      action: 'pcos_inspect',
      verdict: 'warn',
      gate_name: 'anchor-ast',
      reason_code: report.overall_status,
      detail: { warnings: report.stale_warnings },
    });
  }
  const warningBanner = formatFreshnessWarningBanner(report);
  return {
    anchorFreshness: report.anchor_freshness,
    ...(warningBanner ? { warningBanner } : {}),
  };
}

/**
 * Execute `pcos_inspect` with section/line slicing, sha256 verification, asset resolution, and on-demand AST freshness.
 */
export async function handlePcosInspect(ctx: McpRuntimeContext, rawArgs: unknown): Promise<InspectOutput> {
  const validated = validateMcpToolInput('pcos_inspect', rawArgs);
  if (!validated.ok) {
    const rawId =
      rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
        ? (rawArgs as Record<string, unknown>)['id']
        : undefined;
    const msg = validated.issues[0]
      ? `Invalid pcos_inspect input: ${validated.issues[0].path} — ${validated.issues[0].message}`
      : 'Invalid pcos_inspect input';
    return buildErrorInspectOutput(safeQualifiedFallbackId(rawId), 'PCOS_ERR_SCHEMA_INVALID', msg);
  }

  const input = validated.value;
  const started = performance.now();
  try {
    await ctx.curator.context.index.sync();
    const row = ctx.curator.context.index.getDocument(input.id);
    if (!row) {
      return buildErrorInspectOutput(
        safeQualifiedFallbackId(input.id),
        'PCOS_ERR_NOT_FOUND',
        `Document not found: ${input.id}`
      );
    }

    const doc = ctx.curator.context.index.palace.readDocument(row.mount_id, row.rel_path);
    const headings = extractMarkdownSections(doc.body).map((s) => s.heading);

    if (input.section !== undefined) {
      const needle = input.section.trim().toLowerCase();
      if (!headings.some((h) => h.toLowerCase().includes(needle))) {
        return buildErrorInspectOutput(
          doc.doc_key,
          'PCOS_ERR_NOT_FOUND',
          `Section "${input.section}" not found in ${doc.doc_key}`,
          { rel_path: doc.rel_path, sha256: doc.sha256, sections: headings }
        );
      }
    }

    const sliced = sliceMarkdownSection(doc.body, input.section, input.line_range);
    const resolvedAssets: ResolvedAsset[] | undefined = doc.frontmatter.asset_refs?.length
      ? doc.frontmatter.asset_refs.map((u) => ctx.curator.context.index.palace.locateAsset(u, doc.mount_id, false))
      : undefined;

    const ast = await verifyAnchorsIfNeeded(ctx, input, doc.doc_key, doc.frontmatter);
    const rawContent = ast.warningBanner
      ? `${ast.warningBanner}\n\n${sliced.content}`
      : sliced.content;
    const budgeted = truncateToTokenBudget(rawContent, L2_TOKEN_BUDGET);

    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    recordRecallEvent(ctx.curator.context.telemetry, {
      tool_name: 'pcos_inspect',
      query_text: input.section ? `${doc.doc_key}#${input.section}` : doc.doc_key,
      token_cost: budgeted.tokenEstimate,
      latency_ms: latencyMs,
      hits: [{ doc_key: doc.doc_key, rank: 1 }],
    });

    const output: InspectOutput = {
      doc_key: doc.doc_key,
      rel_path: doc.rel_path,
      sha256: doc.sha256,
      token_estimate: budgeted.tokenEstimate,
      content: budgeted.content,
      sections: headings,
      ...(resolvedAssets !== undefined ? { resolved_assets: resolvedAssets } : {}),
      ...(ast.anchorFreshness !== undefined ? { anchor_freshness: ast.anchorFreshness } : {}),
    };
    return assertValid(validateMcpToolOutput('pcos_inspect', output), 'Invalid InspectOutput');
  } catch (err) {
    return assertValid(
      validateMcpToolOutput('pcos_inspect', {
        doc_key: safeQualifiedFallbackId(input.id),
        rel_path: '',
        sha256: ZERO_SHA256,
        token_estimate: 0,
        content: '',
        error: toErrorEnvelope(err),
      }),
      'Invalid InspectOutput'
    );
  }
}
