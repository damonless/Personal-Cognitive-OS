import { PcosError, type Ring, type SearchOutput, type Visibility } from '@pcos/contracts';
import { assertAssetAllowed, type PalaceFs } from '@pcos/palace-fs';
import { estimateTokens } from './search.js';

export type FederatedBackendTool = 'gwscli' | 'drivemcp';

export interface FederatedSearchRequest {
  readonly query: string;
  readonly limit: number;
  readonly timeoutMs?: number;
}

export interface FederatedL1Hit {
  readonly doc_key: string;
  readonly source: 'gdrive-fulltext';
  readonly backend: FederatedBackendTool;
  readonly visibility: 'personal';
  readonly read_only: true;
  readonly title: string;
  readonly summary: string;
  readonly snippet?: string;
  readonly mime_type?: string;
  readonly modified_time?: string;
  readonly asset_uri: string;
  readonly status: 'resolved' | 'offline_uri';
  readonly resolved_path?: string;
  readonly score: number;
}

export interface FederatedSearchOutcome {
  readonly status: 'ok' | 'offline_uri';
  readonly backend?: FederatedBackendTool;
  readonly hits: readonly FederatedL1Hit[];
  readonly warning?: string;
}

export interface FederatedSearchProvider {
  readonly backendId: 'gdrive-fulltext';
  search(request: FederatedSearchRequest): Promise<FederatedSearchOutcome>;
}

export interface FederatedProcessRequest {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly timeoutMs?: number;
}

export interface FederatedProcessResult {
  readonly exitCode: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
}

export type FederatedProcessExecutor = (req: FederatedProcessRequest) => Promise<FederatedProcessResult>;

export interface GdriveFederatedProviderOptions {
  readonly palace: PalaceFs;
  readonly executor: FederatedProcessExecutor;
  readonly backend?: 'auto' | FederatedBackendTool;
  readonly gwscliCmd?: string;
  readonly drivemcpCmd?: string;
  readonly timeoutMs?: number;
}

const MAX_FEDERATED_QUERY_CHARS = 200;
const L0_TOKEN_BUDGET = 500;
const L1_TOKEN_BUDGET = 2000;

function sanitizeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeSafePathSegments(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f\\]/g, '/')
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '.' && s !== '..')
    .map((s) => encodeURIComponent(s))
    .join('/');
}

/**
 * Enforce H3-A confidentiality isolation before any federated gdrive:// search runs.
 */
export function assertFederatedSearchAllowed(
  palace: PalaceFs,
  opts: {
    readonly visibility?: Visibility;
    readonly mounts?: readonly string[];
    readonly rings?: readonly Ring[];
  }
): 'allowed' | 'disabled' {
  if (opts.visibility === 'employer') {
    throw new PcosError(
      'PCOS_ERR_CONFIDENTIALITY_BLOCK',
      'Federated gdrive:// search is strictly forbidden under employer visibility'
    );
  }

  const manifestMounts = palace.config.manifest.mounts;
  for (const mountId of opts.mounts ?? []) {
    const declared = manifestMounts.find((m) => m.id === mountId);
    const registered = palace.config.registry.list().find((m) => m.id === mountId);
    const vis = registered?.visibility ?? declared?.visibility;
    if (vis === 'employer') {
      throw new PcosError(
        'PCOS_ERR_CONFIDENTIALITY_BLOCK',
        `Federated gdrive:// search is forbidden for employer mount "${mountId}"`
      );
    }
  }

  if (opts.rings && opts.rings.length > 0 && !opts.rings.includes('ring-0')) {
    const employerInSelectedRings = palace.config.registry
      .list()
      .some((m) => opts.rings!.includes(m.ring) && m.visibility === 'employer');
    if (employerInSelectedRings) {
      throw new PcosError(
        'PCOS_ERR_CONFIDENTIALITY_BLOCK',
        'Federated gdrive:// search is forbidden when targeting employer-scoped rings'
      );
    }
  }

  const policy = palace.config.manifest.asset_policy;
  if (!policy.personal_allowed_schemes.includes('gdrive')) {
    throw new PcosError(
      'PCOS_ERR_CONFIDENTIALITY_BLOCK',
      'gdrive:// scheme is disabled in asset_policy.personal_allowed_schemes'
    );
  }

  const backends = policy.federated_search_backends ?? [];
  return backends.includes('gdrive-fulltext') ? 'allowed' : 'disabled';
}

/**
 * Build an escaped Google Drive v3 `fullText contains '...' and trashed = false` query.
 */
export function buildDriveFullTextQuery(rawQuery: string): string {
  const clean = sanitizeText(rawQuery, MAX_FEDERATED_QUERY_CHARS);
  const escaped = clean.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
  return `fullText contains '${escaped}' and trashed = false`;
}

function extractRawItems(parsed: unknown): Record<string, unknown>[] | null {
  if (Array.isArray(parsed)) {
    return parsed.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
  }
  if (!parsed || typeof parsed !== 'object') return null;
  const obj = parsed as Record<string, unknown>;
  for (const key of ['files', 'results', 'items']) {
    const arr = obj[key];
    if (Array.isArray(arr)) {
      return arr.filter((x): x is Record<string, unknown> => Boolean(x) && typeof x === 'object' && !Array.isArray(x));
    }
  }
  const content = obj['content'];
  if (Array.isArray(content)) {
    for (const part of content) {
      if (part && typeof part === 'object' && (part as Record<string, unknown>)['type'] === 'text') {
        const text = (part as Record<string, unknown>)['text'];
        if (typeof text === 'string') {
          try {
            return extractRawItems(JSON.parse(text) as unknown);
          } catch {
            return null;
          }
        }
      }
    }
  }
  return null;
}

/**
 * Parse `gwscli` or `drivemcp` JSON stdout into strictly read-only L1 federated hits,
 * stripping any binary/raw payload fields and blocking employer-tagged items.
 */
export function parseGdriveFullTextOutput(
  stdout: string,
  backend: FederatedBackendTool,
  palace: PalaceFs,
  limit: number
): FederatedL1Hit[] | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout) as unknown;
  } catch {
    return null;
  }
  const items = extractRawItems(parsed);
  if (!items) return null;

  const hits: FederatedL1Hit[] = [];
  const cap = Math.max(1, Math.min(limit, 20));
  const assetPolicy = palace.config.manifest.asset_policy;

  for (let i = 0; i < items.length && hits.length < cap; i += 1) {
    const item = items[i]!;
    if (item['visibility'] === 'employer' || item['confidential'] === true) continue;

    const rawId = sanitizeText(item['id'] ?? item['fileId'] ?? `item-${i + 1}`, 80)
      .replace(/[^a-zA-Z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '') || `item-${i + 1}`;
    const title = sanitizeText(item['name'] ?? item['title'] ?? rawId, 120) || rawId;
    const rawUriPath = typeof item['path'] === 'string' && item['path'].trim() ? item['path'] : `${rawId}/${title}`;
    const safeRel = sanitizeSafePathSegments(rawUriPath) || encodeURIComponent(rawId);
    const assetUri = `gdrive://${safeRel}`;

    try {
      assertAssetAllowed(assetUri, 'personal', assetPolicy);
    } catch {
      continue;
    }
    const located = palace.locateAsset(assetUri, 'ring0', false);
    if (located.status === 'blocked') continue;

    const summary =
      sanitizeText(item['description'] ?? item['summary'] ?? item['snippet'] ?? title, 120) || title;
    const snippet = sanitizeText(item['snippet'] ?? item['excerpt'] ?? item['description'] ?? '', 180);
    const mimeType = sanitizeText(item['mimeType'] ?? item['mime_type'] ?? '', 100);
    const modifiedTime = sanitizeText(item['modifiedTime'] ?? item['modified_time'] ?? '', 40);
    const rawScore = typeof item['score'] === 'number' && Number.isFinite(item['score']) ? item['score'] : Math.max(0.1, 1 - i * 0.05);

    hits.push({
      doc_key: `federated:gdrive:${rawId}`,
      source: 'gdrive-fulltext',
      backend,
      visibility: 'personal',
      read_only: true,
      title,
      summary,
      ...(snippet ? { snippet } : {}),
      ...(mimeType ? { mime_type: mimeType } : {}),
      ...(modifiedTime ? { modified_time: modifiedTime } : {}),
      asset_uri: assetUri,
      status: located.status === 'resolved' ? 'resolved' : 'offline_uri',
      ...(located.status === 'resolved' && located.resolved_path ? { resolved_path: located.resolved_path } : {}),
      score: Number(rawScore.toFixed(4)),
    });
  }
  return hits;
}

/**
 * On-demand Level-2 federated search provider over personal non-confidential `gdrive://`
 * via bounded `gwscli` / `drivemcp` `fullText` subprocess calls.
 */
export class GdriveFederatedProvider implements FederatedSearchProvider {
  readonly backendId = 'gdrive-fulltext' as const;
  private readonly palace: PalaceFs;
  private readonly executor: FederatedProcessExecutor;
  private readonly backend: 'auto' | FederatedBackendTool;
  private readonly gwscliCmd: string;
  private readonly drivemcpCmd: string;
  private readonly timeoutMs: number;

  constructor(options: GdriveFederatedProviderOptions) {
    this.palace = options.palace;
    this.executor = options.executor;
    this.backend = options.backend ?? 'auto';
    this.gwscliCmd = options.gwscliCmd ?? 'gwscli';
    this.drivemcpCmd = options.drivemcpCmd ?? 'drivemcp';
    this.timeoutMs = options.timeoutMs ?? 5_000;
  }

  private async runSingleBackend(
    tool: FederatedBackendTool,
    req: FederatedSearchRequest
  ): Promise<FederatedSearchOutcome> {
    const cleanQuery = sanitizeText(req.query, MAX_FEDERATED_QUERY_CHARS);
    const limit = Math.max(1, Math.min(req.limit, 20));
    const cmd = tool === 'gwscli' ? this.gwscliCmd : this.drivemcpCmd;
    const args =
      tool === 'gwscli'
        ? [
            'drive',
            'files',
            'list',
            '--params',
            JSON.stringify({
              q: buildDriveFullTextQuery(cleanQuery),
              pageSize: limit,
              fields: 'files(id,name,mimeType,modifiedTime,description)',
            }),
          ]
        : ['search', `--fulltext=${cleanQuery}`, '--limit', String(limit), '--json'];

    try {
      const res = await this.executor({
        cmd,
        args,
        timeoutMs: req.timeoutMs ?? this.timeoutMs,
      });
      if (res.timedOut || res.exitCode !== 0) {
        return {
          status: 'offline_uri',
          backend: tool,
          hits: [],
          warning: res.timedOut ? `${tool} fullText search timed out` : `${tool} exited with code ${res.exitCode}`,
        };
      }
      const parsed = parseGdriveFullTextOutput(res.stdout, tool, this.palace, limit);
      if (!parsed) {
        return {
          status: 'offline_uri',
          backend: tool,
          hits: [],
          warning: `${tool} returned non-JSON or unrecognized payload`,
        };
      }
      return { status: 'ok', backend: tool, hits: parsed };
    } catch (err) {
      return {
        status: 'offline_uri',
        backend: tool,
        hits: [],
        warning: err instanceof Error ? err.message : String(err),
      };
    }
  }

  async search(request: FederatedSearchRequest): Promise<FederatedSearchOutcome> {
    const order: readonly FederatedBackendTool[] =
      this.backend === 'auto' ? ['gwscli', 'drivemcp'] : [this.backend];
    const warnings: string[] = [];
    for (const tool of order) {
      const out = await this.runSingleBackend(tool, request);
      if (out.status === 'ok') return out;
      if (out.warning) warnings.push(out.warning);
    }
    return { status: 'offline_uri', hits: [], warning: warnings.join('; ') || 'Federated gdrive:// backend unavailable' };
  }
}

export function makeOfflineFederatedNotice(warning?: string): FederatedL1Hit {
  return {
    doc_key: 'federated:gdrive:offline',
    source: 'gdrive-fulltext',
    backend: 'gwscli',
    visibility: 'personal',
    read_only: true,
    title: 'gdrive:// federated backend offline',
    summary: sanitizeText(warning ?? 'Federated gdrive:// search unavailable; local results unaffected.', 120),
    asset_uri: 'gdrive://offline',
    status: 'offline_uri',
    score: 0,
  };
}

/**
 * Enforce strict L0 (500) / L1 (2000) token budget across local `results` + `federated_results`.
 */
export function fitFederatedResultsToBudget(
  baseOut: SearchOutput,
  federatedItems: readonly Record<string, unknown>[],
  maxTokens?: number
): SearchOutput {
  const budget = maxTokens ?? (baseOut.level === 'L0' ? L0_TOKEN_BUDGET : L1_TOKEN_BUDGET);
  const keptResults = baseOut.results.map((r) => ({ ...r }));
  const keptFed = federatedItems.map((f) => ({ ...f }));
  const measure = (resArr: Record<string, unknown>[], fedArr: Record<string, unknown>[]) =>
    estimateTokens(JSON.stringify({ level: baseOut.level, token_estimate: 0, lazy_sync_ms: baseOut.lazy_sync_ms, results: resArr, federated_results: fedArr }));

  while (keptFed.length > 1 && measure(keptResults, keptFed) > budget) keptFed.pop();
  while (keptResults.length > 1 && measure(keptResults, keptFed) > budget) keptResults.pop();
  if (keptFed.length === 1 && measure(keptResults, keptFed) > budget) {
    const item = keptFed[0]!;
    if (typeof item['snippet'] === 'string') item['snippet'] = item['snippet'].slice(0, 60);
    if (typeof item['summary'] === 'string' && measure(keptResults, keptFed) > budget) item['summary'] = item['summary'].slice(0, 60);
    if (measure(keptResults, keptFed) > budget) keptFed.pop();
  }
  const tokenEstimate = Math.min(budget, measure(keptResults, keptFed));
  return { ...baseOut, results: keptResults, federated_results: keptFed, token_estimate: tokenEstimate };
}
