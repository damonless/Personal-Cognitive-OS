import fs from 'node:fs';
import path from 'node:path';
import type { RecommendedTool } from '@pcos/contracts';
import { expandCjkBigramTokens } from './cjk-tokenizer.js';

export const DEFAULT_TOOL_CACHE_TTL_MS = 2000;
const MAX_TOOL_CACHE_ENTRIES = 256;
const MAX_JSON_FILES = 6;
const MAX_JSON_PARSE_BYTES = 65536;
const MAX_FALLBACK_SNIPPET_CHARS = 16384;
const EMPTY_TOKENS: ReadonlySet<string> = new Set();

export interface ToolRecommendationSource {
  readonly tool_id: string;
  readonly mount_id?: string;
  readonly description?: string;
  readonly rootDir?: string;
  readonly keywords?: readonly string[];
}

export interface RecommendToolsOptions {
  readonly cacheTtlMs?: number;
  readonly nowMs?: number;
}

interface CachedToolCorpus {
  readonly rootMtimeMs: number;
  readonly dataDirMtimeMs: number;
  readonly dataFiles: readonly string[];
  readonly fileSignature: string;
  readonly tokens: ReadonlySet<string>;
  readonly checkedAtMs: number;
}

const datasetCache = new Map<string, CachedToolCorpus>();

export function clearToolRecommenderCache(rootDir?: string): void {
  if (rootDir === undefined) {
    datasetCache.clear();
    return;
  }
  datasetCache.delete(path.resolve(rootDir));
}

function setCachedCorpus(cacheKey: string, entry: CachedToolCorpus): void {
  if (!datasetCache.has(cacheKey) && datasetCache.size >= MAX_TOOL_CACHE_ENTRIES) {
    const oldest = datasetCache.keys().next().value;
    if (oldest !== undefined) datasetCache.delete(oldest);
  }
  datasetCache.set(cacheKey, entry);
}

function statDirMtimeMs(dirPath: string): number {
  try {
    const st = fs.statSync(dirPath);
    return st.isDirectory() ? st.mtimeMs : -1;
  } catch {
    return -1;
  }
}

function computeFilesSignature(files: readonly string[]): string | null {
  const sigParts: string[] = [];
  for (const fp of files) {
    try {
      const st = fs.statSync(fp);
      sigParts.push(`${path.basename(fp)}:${st.mtimeMs}:${st.size}`);
    } catch {
      return null;
    }
  }
  return sigParts.join('|');
}

function enumerateJsonFiles(rootDir: string): { dataFiles: string[]; dataDirMtimeMs: number } | null {
  const dataFiles: string[] = [];
  let dataDirMtimeMs = -1;
  try {
    const rootEntries = fs.readdirSync(rootDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
    for (const ent of rootEntries) {
      if (ent.isFile() && ent.name.endsWith('.json')) {
        dataFiles.push(path.join(rootDir, ent.name));
      } else if (ent.isDirectory() && ent.name === 'data') {
        const dataDir = path.join(rootDir, 'data');
        dataDirMtimeMs = statDirMtimeMs(dataDir);
        const subEntries = fs.readdirSync(dataDir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name));
        for (const sub of subEntries) {
          if (sub.isFile() && sub.name.endsWith('.json')) dataFiles.push(path.join(dataDir, sub.name));
        }
      }
    }
  } catch {
    return null;
  }
  return { dataFiles: dataFiles.slice(0, MAX_JSON_FILES), dataDirMtimeMs };
}

function collectKeysShallow(node: unknown, depth: number, tokens: Set<string>): void {
  if (depth > 2 || tokens.size > 400 || !node) return;
  if (Array.isArray(node)) {
    for (const item of node.slice(0, 3)) collectKeysShallow(item, depth + 1, tokens);
    return;
  }
  if (typeof node === 'object') {
    for (const [k, v] of Object.entries(node as Record<string, unknown>).slice(0, 40)) {
      for (const tok of expandCjkBigramTokens(k)) tokens.add(tok);
      if (typeof v === 'string' && v.length <= 80) {
        for (const tok of expandCjkBigramTokens(v)) tokens.add(tok);
      } else {
        collectKeysShallow(v, depth + 1, tokens);
      }
    }
  }
}

function readBoundedJsonText(filePath: string): string {
  const st = fs.statSync(filePath);
  if (st.size <= MAX_JSON_PARSE_BYTES) return fs.readFileSync(filePath, 'utf8');
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.allocUnsafe(MAX_JSON_PARSE_BYTES);
    const bytesRead = fs.readSync(fd, buf, 0, MAX_JSON_PARSE_BYTES, 0);
    return buf.subarray(0, bytesRead).toString('utf8');
  } finally {
    fs.closeSync(fd);
  }
}

function readJsonHeaderTokens(files: readonly string[]): ReadonlySet<string> {
  if (files.length === 0) return EMPTY_TOKENS;
  const tokens = new Set<string>();
  for (const fp of files) {
    let raw = '';
    try {
      raw = readBoundedJsonText(fp);
    } catch {
      continue;
    }
    try {
      collectKeysShallow(JSON.parse(raw) as unknown, 0, tokens);
    } catch {
      for (const tok of expandCjkBigramTokens(raw.slice(0, MAX_FALLBACK_SNIPPET_CHARS))) {
        if (tokens.size >= 400) break;
        tokens.add(tok);
      }
    }
  }
  return tokens;
}

function revalidateUnchangedDir(cacheKey: string, cached: CachedToolCorpus, nowMs: number): ReadonlySet<string> | null {
  if (cached.dataFiles.length === 0) {
    setCachedCorpus(cacheKey, { ...cached, checkedAtMs: nowMs });
    return cached.tokens;
  }
  const fileSignature = computeFilesSignature(cached.dataFiles);
  if (fileSignature === null) return null;
  if (fileSignature === cached.fileSignature) {
    setCachedCorpus(cacheKey, { ...cached, checkedAtMs: nowMs });
    return cached.tokens;
  }
  const tokens = readJsonHeaderTokens(cached.dataFiles);
  setCachedCorpus(cacheKey, { ...cached, fileSignature, tokens, checkedAtMs: nowMs });
  return tokens;
}

function collectJsonHeaderTokens(rootDir: string | undefined, ttlMs: number, nowMs: number): ReadonlySet<string> {
  if (!rootDir) return EMPTY_TOKENS;
  const cacheKey = path.resolve(rootDir);
  const cached = datasetCache.get(cacheKey);
  if (cached && ttlMs > 0 && nowMs >= cached.checkedAtMs && nowMs - cached.checkedAtMs < ttlMs) {
    return cached.tokens;
  }
  const rootMtimeMs = statDirMtimeMs(cacheKey);
  if (rootMtimeMs === -1) {
    setCachedCorpus(cacheKey, {
      rootMtimeMs: -1, dataDirMtimeMs: -1, dataFiles: [], fileSignature: '', tokens: EMPTY_TOKENS, checkedAtMs: nowMs,
    });
    return EMPTY_TOKENS;
  }
  if (cached && cached.rootMtimeMs === rootMtimeMs) {
    const curDataMtime = cached.dataDirMtimeMs >= 0 ? statDirMtimeMs(path.join(cacheKey, 'data')) : -1;
    if (curDataMtime === cached.dataDirMtimeMs) {
      const reused = revalidateUnchangedDir(cacheKey, cached, nowMs);
      if (reused !== null) return reused;
    }
  }
  const scanned = enumerateJsonFiles(cacheKey);
  if (!scanned) return EMPTY_TOKENS;
  const fileSignature = computeFilesSignature(scanned.dataFiles) ?? '';
  const sameFiles =
    cached !== undefined &&
    cached.fileSignature === fileSignature &&
    cached.dataFiles.length === scanned.dataFiles.length &&
    cached.dataFiles.every((f, idx) => f === scanned.dataFiles[idx]);
  const tokens = sameFiles ? cached.tokens : readJsonHeaderTokens(scanned.dataFiles);
  setCachedCorpus(cacheKey, {
    rootMtimeMs, dataDirMtimeMs: scanned.dataDirMtimeMs, dataFiles: scanned.dataFiles,
    fileSignature, tokens, checkedAtMs: nowMs,
  });
  return tokens;
}

function scoreSingleTool(
  tool: ToolRecommendationSource,
  qTokens: ReadonlySet<string>,
  hintTokens: ReadonlySet<string>,
  ttlMs: number,
  nowMs: number
): RecommendedTool | null {
  const metaText = [tool.tool_id, tool.description ?? '', ...(tool.keywords ?? [])].join(' ');
  const metaTokens = new Set(expandCjkBigramTokens(metaText));
  const dataTokens = collectJsonHeaderTokens(tool.rootDir, ttlMs, nowMs);

  let qHits = 0;
  for (const qt of qTokens) {
    if (metaTokens.has(qt)) qHits += 1.2;
    else if (dataTokens.has(qt)) qHits += 0.9;
  }
  let hintHits = 0;
  for (const ht of hintTokens) {
    if (metaTokens.has(ht) || dataTokens.has(ht)) hintHits += 1;
  }
  const qCov = Math.min(1, qHits / qTokens.size);
  const hintBoost = hintTokens.size > 0 ? Math.min(0.25, (hintHits / hintTokens.size) * 0.4) : 0;
  if (qCov < 0.3 && !(qCov >= 0.15 && hintBoost >= 0.12)) return null;
  return {
    tool_id: tool.tool_id,
    ...(tool.mount_id ? { mount_id: tool.mount_id } : {}),
    summary: (tool.description ?? `Run sandboxed micro-tool ${tool.tool_id}`).slice(0, 240),
    score: Number((qCov + hintBoost).toFixed(4)),
  };
}

function buildPhysicalToolKey(tool: ToolRecommendationSource): string {
  const slashIdx = tool.tool_id.indexOf('/');
  const bare = slashIdx >= 0 ? tool.tool_id.slice(slashIdx + 1) : tool.tool_id;
  if (tool.rootDir) return `${path.resolve(tool.rootDir)}::${bare}`;
  return tool.mount_id ? `${tool.mount_id}/${bare}` : tool.tool_id;
}

function isBetterToolHit(candidate: RecommendedTool, incumbent: RecommendedTool): boolean {
  if (candidate.score !== incumbent.score) return candidate.score > incumbent.score;
  const candQualified = candidate.tool_id.includes('/');
  const incQualified = incumbent.tool_id.includes('/');
  if (candQualified !== incQualified) return candQualified;
  if (Boolean(candidate.mount_id) !== Boolean(incumbent.mount_id)) return Boolean(candidate.mount_id);
  return candidate.tool_id.localeCompare(incumbent.tool_id) < 0;
}

/**
 * Score registered micro-tools against query terms and top search hit metadata (title/tags/id).
 */
export function recommendToolsForQuery(
  query: string,
  tools: readonly ToolRecommendationSource[],
  hitHints: readonly string[] = [],
  maxResults = 3,
  options: RecommendToolsOptions = {}
): RecommendedTool[] {
  const trimmed = query.trim();
  if (!trimmed || tools.length === 0) return [];
  const qTokens = new Set(expandCjkBigramTokens(trimmed));
  if (qTokens.size === 0) return [];
  const hintTokens = new Set(expandCjkBigramTokens(hitHints.join(' ')));
  const ttlMs = options.cacheTtlMs ?? DEFAULT_TOOL_CACHE_TTL_MS;
  const nowMs = options.nowMs ?? Date.now();
  const bestByKey = new Map<string, RecommendedTool>();

  for (const tool of tools) {
    const hit = scoreSingleTool(tool, qTokens, hintTokens, ttlMs, nowMs);
    if (!hit) continue;
    const dedupKey = buildPhysicalToolKey(tool);
    const prev = bestByKey.get(dedupKey);
    if (!prev || isBetterToolHit(hit, prev)) {
      bestByKey.set(dedupKey, hit);
    }
  }
  return [...bestByKey.values()]
    .sort((a, b) => b.score - a.score || a.tool_id.localeCompare(b.tool_id))
    .slice(0, maxResults);
}
