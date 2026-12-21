import fs from 'node:fs';
import path from 'node:path';
import type { RecommendedTool } from '@pcos/contracts';
import { expandCjkBigramTokens } from './cjk-tokenizer.js';

export interface ToolRecommendationSource {
  readonly tool_id: string;
  readonly mount_id?: string;
  readonly description?: string;
  readonly rootDir?: string;
  readonly keywords?: readonly string[];
}

interface CachedToolCorpus {
  readonly signature: string;
  readonly tokens: Set<string>;
}

const datasetCache = new Map<string, CachedToolCorpus>();

function collectJsonHeaderTokens(rootDir: string | undefined): { tokens: Set<string>; signature: string } {
  const tokens = new Set<string>();
  if (!rootDir || !fs.existsSync(rootDir)) return { tokens, signature: '' };
  const sigParts: string[] = [];
  const dataFiles: string[] = [];
  try {
    for (const ent of fs.readdirSync(rootDir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith('.json')) {
        dataFiles.push(path.join(rootDir, ent.name));
      } else if (ent.isDirectory() && ent.name === 'data') {
        for (const sub of fs.readdirSync(path.join(rootDir, 'data'), { withFileTypes: true })) {
          if (sub.isFile() && sub.name.endsWith('.json')) dataFiles.push(path.join(rootDir, 'data', sub.name));
        }
      }
    }
  } catch {
    return { tokens, signature: '' };
  }
  for (const fp of dataFiles.slice(0, 6)) {
    try {
      const st = fs.statSync(fp);
      sigParts.push(`${path.basename(fp)}:${Math.trunc(st.mtimeMs)}:${st.size}`);
    } catch {
      continue;
    }
  }
  const signature = sigParts.join('|');
  const cached = datasetCache.get(rootDir);
  if (cached && cached.signature === signature) return cached;

  for (const fp of dataFiles.slice(0, 6)) {
    try {
      const raw = fs.readFileSync(fp, 'utf8').slice(0, 65536);
      const parsed: unknown = JSON.parse(raw);
      collectKeysShallow(parsed, 0, tokens);
    } catch {
      // Fallback: extract textual header tokens from first 16KB
      try {
        const snippet = fs.readFileSync(fp, 'utf8').slice(0, 16384);
        for (const tok of expandCjkBigramTokens(snippet)) tokens.add(tok);
      } catch {}
    }
  }
  datasetCache.set(rootDir, { signature, tokens });
  return { tokens, signature };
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

/**
 * Score registered micro-tools against query terms and top search hit metadata (title/tags/id).
 */
export function recommendToolsForQuery(
  query: string,
  tools: readonly ToolRecommendationSource[],
  hitHints: readonly string[] = [],
  maxResults = 3
): RecommendedTool[] {
  const trimmed = query.trim();
  if (!trimmed || tools.length === 0) return [];
  const qTokens = new Set(expandCjkBigramTokens(trimmed));
  if (qTokens.size === 0) return [];
  const hintTokens = new Set(expandCjkBigramTokens(hitHints.join(' ')));
  const seenBare = new Set<string>();
  const scored: RecommendedTool[] = [];

  for (const tool of tools) {
    const bare = tool.tool_id.includes('/') ? tool.tool_id.slice(tool.tool_id.indexOf('/') + 1) : tool.tool_id;
    const dedupKey = tool.mount_id ? `${tool.mount_id}/${bare}` : tool.tool_id;
    if (seenBare.has(dedupKey)) continue;
    seenBare.add(dedupKey);

    const metaText = [tool.tool_id, tool.description ?? '', ...(tool.keywords ?? [])].join(' ');
    const metaTokens = new Set(expandCjkBigramTokens(metaText));
    const dataTokens = collectJsonHeaderTokens(tool.rootDir).tokens;
    const allTokens = new Set<string>([...metaTokens, ...dataTokens]);

    let qHits = 0;
    for (const qt of qTokens) {
      if (metaTokens.has(qt)) qHits += 1.2;
      else if (dataTokens.has(qt)) qHits += 0.9;
    }
    let hintHits = 0;
    for (const ht of hintTokens) {
      if (allTokens.has(ht)) hintHits += 1;
    }
    const qCov = Math.min(1, qHits / qTokens.size);
    const hintBoost = hintTokens.size > 0 ? Math.min(0.25, (hintHits / hintTokens.size) * 0.4) : 0;
    const score = Number((qCov + hintBoost).toFixed(4));
    if (qCov >= 0.3 || (qCov >= 0.15 && hintBoost >= 0.12)) {
      scored.push({
        tool_id: tool.tool_id,
        ...(tool.mount_id ? { mount_id: tool.mount_id } : {}),
        summary: (tool.description ?? `Run sandboxed micro-tool ${tool.tool_id}`).slice(0, 240),
        score,
      });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.tool_id.localeCompare(b.tool_id));
  return scored.slice(0, maxResults);
}
