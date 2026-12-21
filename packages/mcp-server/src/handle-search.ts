import path from 'node:path';
import {
  PcosError,
  assertValid,
  validateMcpToolInput,
  validateMcpToolOutput,
  type ResolvedAsset,
  type SearchInput,
  type SearchOutput,
} from '@pcos/contracts';
import { estimateTokens, fitFederatedResultsToBudget, type ToolRecommendationSource } from '@pcos/index-engine';
import { recordGateEvent, recordRecallEvent } from '@pcos/telemetry';
import { toErrorEnvelope, type McpRuntimeContext } from './context.js';

const L1_TOKEN_BUDGET = 2000;

function resolveHitAssets(ctx: McpRuntimeContext, docKey: string): readonly ResolvedAsset[] {
  const row = ctx.curator.context.index.getDocument(docKey);
  if (!row) return [];
  let refs: unknown;
  try {
    refs = JSON.parse(row.asset_refs_json);
  } catch {
    return [];
  }
  if (!Array.isArray(refs) || refs.length === 0) return [];
  return refs
    .filter((u): u is string => typeof u === 'string' && u.length > 0)
    .map((uri) => ctx.curator.context.index.palace.locateAsset(uri, row.mount_id, false));
}

function attachAssetsWithinBudget(ctx: McpRuntimeContext, out: SearchOutput): SearchOutput {
  if (out.level !== 'L1') return out;
  if (out.results.length === 0) {
    return out.federated_results !== undefined
      ? fitFederatedResultsToBudget(out, out.federated_results, L1_TOKEN_BUDGET)
      : out;
  }
  const enriched: Record<string, unknown>[] = [];
  for (const hit of out.results) {
    const docKey = typeof hit['doc_key'] === 'string' ? hit['doc_key'] : '';
    const assets = docKey ? resolveHitAssets(ctx, docKey) : [];
    const candidateHit = assets.length > 0 ? { ...hit, resolved_assets: assets } : { ...hit };
    const probe: SearchOutput = {
      ...out,
      results: [...enriched, candidateHit],
      ...(out.federated_results !== undefined ? { federated_results: out.federated_results } : {}),
    };
    if (estimateTokens(JSON.stringify(probe)) <= L1_TOKEN_BUDGET) {
      enriched.push(candidateHit);
    } else {
      enriched.push(hit);
    }
  }
  const baseWithAssets: SearchOutput = {
    ...out,
    results: enriched,
    token_estimate: Math.min(L1_TOKEN_BUDGET, estimateTokens(JSON.stringify({ ...out, results: enriched }))),
  };
  return out.federated_results !== undefined
    ? fitFederatedResultsToBudget(baseWithAssets, out.federated_results, L1_TOKEN_BUDGET)
    : baseWithAssets;
}

function invalidSearchOutput(rawArgs: unknown, issues: readonly { path: string; message: string }[]): SearchOutput {
  const rawLevel =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs)
      ? (rawArgs as Record<string, unknown>)['level']
      : undefined;
  const level = rawLevel === 'L0' ? 'L0' : 'L1';
  const msg = issues[0] ? `Invalid pcos_search input: ${issues[0].path} — ${issues[0].message}` : 'Invalid pcos_search input';
  return assertValid(
    validateMcpToolOutput('pcos_search', {
      level,
      token_estimate: 0,
      lazy_sync_ms: 0,
      results: [],
      error: new PcosError('PCOS_ERR_SCHEMA_INVALID', msg, { issues }).toErrorEnvelope(),
    }),
    'Invalid SearchOutput envelope'
  );
}

function inferActiveRepoId(ctx: McpRuntimeContext): string | undefined {
  const defaultRoot = ctx.curator.context.defaultRepoRoot;
  const repoRoots = ctx.curator.context.repoRoots;
  if (!defaultRoot || !repoRoots) return undefined;
  const normDef = path.resolve(defaultRoot).toLowerCase();
  for (const [id, root] of Object.entries(repoRoots)) {
    const normRoot = path.resolve(root).toLowerCase();
    if (normDef === normRoot || normDef.startsWith(`${normRoot}${path.sep}`)) return id;
  }
  return undefined;
}

function buildToolSources(ctx: McpRuntimeContext): ToolRecommendationSource[] {
  return ctx.sandbox.listTools().map((spec) => ({
    tool_id: spec.id,
    ...(spec.description !== undefined ? { description: spec.description } : {}),
    ...(spec.rootDir !== undefined ? { rootDir: spec.rootDir } : {}),
  }));
}

function buildSearchErrorOutput(ctx: McpRuntimeContext, level: 'L0' | 'L1', err: unknown): SearchOutput {
  if (err instanceof PcosError && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK') {
    recordGateEvent(ctx.curator.context.telemetry, {
      action: 'search',
      verdict: 'block',
      gate_name: 'federated-confidentiality',
      reason_code: err.code,
      detail: err.detail ?? { message: err.message },
    });
  }
  return assertValid(
    validateMcpToolOutput('pcos_search', {
      level,
      token_estimate: 0,
      lazy_sync_ms: 0,
      results: [],
      error: toErrorEnvelope(err),
    }),
    'Invalid SearchOutput'
  );
}

/**
 * Execute `pcos_search` with incremental FTS5, asset resolution, token budget, and recall telemetry.
 */
export async function handlePcosSearch(ctx: McpRuntimeContext, rawArgs: unknown): Promise<SearchOutput> {
  const validated = validateMcpToolInput('pcos_search', rawArgs);
  if (!validated.ok) {
    return invalidSearchOutput(rawArgs, validated.issues);
  }
  const input: SearchInput = validated.value;
  const started = performance.now();
  try {
    const preferredRepoId = input.repo_id === undefined ? inferActiveRepoId(ctx) : undefined;
    const rawOut = await ctx.curator.context.index.search({
      ...input,
      statuses: input.statuses && input.statuses.length > 0 ? input.statuses : ['active'],
      ...(input.repo_id !== undefined ? { repo_id: input.repo_id } : {}),
      ...(preferredRepoId !== undefined ? { preferredRepoId } : {}),
      toolSources: buildToolSources(ctx),
      activeMountIds: ctx.curator.context.index.palace.config.registry.getActiveMountIds(),
      federatedProvider: ctx.federatedProvider,
    });
    const out = attachAssetsWithinBudget(ctx, rawOut);
    const latencyMs = Math.max(0, Math.round(performance.now() - started));
    const hits = out.results
      .map((item, idx) => ({ doc_key: typeof item['doc_key'] === 'string' ? item['doc_key'] : '', rank: idx + 1 }))
      .filter((h) => h.doc_key.length > 0);
    recordRecallEvent(ctx.curator.context.telemetry, {
      tool_name: 'pcos_search',
      query_text: input.query ?? `[${input.level}]`,
      token_cost: out.token_estimate,
      latency_ms: latencyMs,
      hits,
    });
    return assertValid(validateMcpToolOutput('pcos_search', out), 'Invalid SearchOutput');
  } catch (err) {
    return buildSearchErrorOutput(ctx, input.level, err);
  }
}
