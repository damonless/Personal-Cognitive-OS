import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { computeAstHash, computeStructuralSkeletonHash } from './ast-hash.js';
import { clearGitPathsCache } from './git-diff-utils.js';
import { extractSymbolBlockFromLines } from './symbol-registry.js';
import { parseSymbolTarget } from './target-locator.js';
import type { FreshnessCacheStats, SymbolFingerprint } from './types.js';

export const ANCHOR_AST_CACHE_VERSION = 1;

interface FileCacheEntry {
  readonly fileKey: string;
  readonly repoPrefix: string;
  readonly mtimeNs: bigint;
  readonly sizeBytes: number;
  readonly contentSha256: string;
  readonly cachedAtMs: number;
  readonly rawContent: string;
  readonly lines: readonly string[];
  readonly ext: string;
}

interface SymbolCacheEntry {
  readonly key: string;
  readonly fileKey: string;
  readonly mtimeNs: bigint;
  readonly sizeBytes: number;
  readonly fingerprint: SymbolFingerprint | null;
}

function normalizeRepoKey(repoRoot: string): string {
  const resolved = path.resolve(repoRoot);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function normalizeRelFile(file: string): string {
  return file.replace(/\\/g, '/').replace(/^\.\/+/, '');
}

export function buildSymbolCacheKey(params: {
  repoRoot: string;
  file: string;
  mtimeMs: number;
  sizeBytes: number;
  symbol: string;
}): string {
  const normRoot = normalizeRepoKey(params.repoRoot);
  const normFile = normalizeRelFile(params.file);
  return `${ANCHOR_AST_CACHE_VERSION}|${normRoot}|${normFile}|${Math.trunc(params.mtimeMs)}|${params.sizeBytes}|${params.symbol}`;
}

function buildFileKey(repoRoot: string, file: string): string {
  return `${normalizeRepoKey(repoRoot)}|${normalizeRelFile(file)}`;
}

function extractFromFileEntry(
  entry: FileCacheEntry,
  canonicalRelFile: string,
  symbolSpec: string
): SymbolFingerprint | null {
  const parsed = parseSymbolTarget(symbolSpec);
  if (symbolSpec.trim() === '*' || parsed.isWholeFile) {
    return {
      symbol: symbolSpec,
      file: canonicalRelFile,
      kind: 'file',
      start_line: 1,
      end_line: entry.lines.length,
      signature: `file ${canonicalRelFile} (${entry.lines.length} lines)`,
      ast_hash: computeAstHash(entry.rawContent, entry.ext),
      skeleton_hash: computeStructuralSkeletonHash(entry.rawContent, entry.ext),
    };
  }
  if (!entry.rawContent.includes(parsed.symbolName)) return null;
  const block = extractSymbolBlockFromLines(entry.lines, parsed.symbolName, parsed.classHint, entry.ext);
  if (!block) return null;
  return {
    symbol: symbolSpec,
    file: canonicalRelFile,
    kind: block.kind,
    start_line: block.start_line,
    end_line: block.end_line,
    signature: block.signature,
    ast_hash: block.ast_hash,
    skeleton_hash: block.skeleton_hash,
  };
}

function touchMapLru<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) map.delete(key);
  map.set(key, value);
  while (map.size > maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) break;
    map.delete(oldest);
  }
}

export class FreshnessCache {
  private readonly maxSymbolEntries: number;
  private readonly maxFileEntries: number;
  private readonly fileCache = new Map<string, FileCacheEntry>();
  private readonly symbolCache = new Map<string, SymbolCacheEntry>();
  private fileHits = 0;
  private fileMisses = 0;
  private symbolHits = 0;
  private symbolMisses = 0;

  constructor(options?: { maxSymbolEntries?: number; maxFileEntries?: number }) {
    this.maxSymbolEntries = Math.max(1, options?.maxSymbolEntries ?? 1024);
    this.maxFileEntries = Math.max(1, options?.maxFileEntries ?? 128);
  }

  private evictFile(fileKey: string): void {
    this.fileCache.delete(fileKey);
    for (const [k, entry] of this.symbolCache) {
      if (entry.fileKey === fileKey) this.symbolCache.delete(k);
    }
  }

  private storeFileEntry(
    repoRoot: string,
    fileKey: string,
    absFile: string,
    mtimeNs: bigint,
    sizeBytes: number,
    buf: Buffer
  ): FileCacheEntry {
    const rawContent = buf.toString('utf8');
    const contentSha256 = crypto.createHash('sha256').update(buf).digest('hex');
    const entry: FileCacheEntry = {
      fileKey,
      repoPrefix: `${normalizeRepoKey(repoRoot)}|`,
      mtimeNs,
      sizeBytes,
      contentSha256,
      cachedAtMs: Date.now(),
      rawContent,
      lines: rawContent.split(/\r?\n/),
      ext: path.extname(absFile).toLowerCase(),
    };
    touchMapLru(this.fileCache, fileKey, entry, this.maxFileEntries);
    return entry;
  }

  private lookupValidSymbol(
    symKey: string,
    fileEntry: FileCacheEntry,
    mtimeNs: bigint,
    sizeBytes: number
  ): SymbolCacheEntry | undefined {
    const symEntry = this.symbolCache.get(symKey);
    if (!symEntry || symEntry.mtimeNs !== mtimeNs || symEntry.sizeBytes !== sizeBytes) {
      return undefined;
    }
    touchMapLru(this.fileCache, fileEntry.fileKey, fileEntry, this.maxFileEntries);
    touchMapLru(this.symbolCache, symKey, symEntry, this.maxSymbolEntries);
    return symEntry;
  }

  private resolveFromEntry(
    fileEntry: FileCacheEntry,
    canonicalRelFile: string,
    symKey: string,
    symbolSpec: string,
    mtimeNs: bigint,
    sizeBytes: number
  ): SymbolFingerprint | null {
    const fp = extractFromFileEntry(fileEntry, canonicalRelFile, symbolSpec);
    const symEntry: SymbolCacheEntry = { key: symKey, fileKey: fileEntry.fileKey, mtimeNs, sizeBytes, fingerprint: fp };
    touchMapLru(this.symbolCache, symKey, symEntry, this.maxSymbolEntries);
    return fp;
  }

  getOrExtractSymbol(
    repoRoot: string,
    canonicalRelFile: string,
    absFile: string,
    symbolSpec: string
  ): SymbolFingerprint | null {
    let stat: fs.BigIntStats;
    try {
      stat = fs.statSync(absFile, { bigint: true });
    } catch {
      return null;
    }
    const mtimeMs = Number(stat.mtimeMs);
    const sizeBytes = Number(stat.size);
    const fileKey = buildFileKey(repoRoot, canonicalRelFile);
    const symKey = buildSymbolCacheKey({ repoRoot, file: canonicalRelFile, mtimeMs, sizeBytes, symbol: symbolSpec });
    let fileEntry = this.fileCache.get(fileKey);
    let preReadBuf: Buffer | null = null;

    if (fileEntry && fileEntry.mtimeNs === stat.mtimeNs && fileEntry.sizeBytes === sizeBytes) {
      if (Date.now() - fileEntry.cachedAtMs <= 50) {
        try {
          preReadBuf = fs.readFileSync(absFile);
          const sha = crypto.createHash('sha256').update(preReadBuf).digest('hex');
          if (sha !== fileEntry.contentSha256) {
            this.evictFile(fileKey);
            fileEntry = undefined;
          }
        } catch {
          return null;
        }
      }
    } else {
      fileEntry = undefined;
    }

    if (fileEntry) {
      const hit = this.lookupValidSymbol(symKey, fileEntry, stat.mtimeNs, sizeBytes);
      if (hit) {
        this.fileHits++;
        this.symbolHits++;
        return hit.fingerprint;
      }
      this.fileHits++;
      this.symbolMisses++;
      return this.resolveFromEntry(fileEntry, canonicalRelFile, symKey, symbolSpec, stat.mtimeNs, sizeBytes);
    }

    this.fileMisses++;
    this.symbolMisses++;
    try {
      const buf = preReadBuf ?? fs.readFileSync(absFile);
      const fresh = this.storeFileEntry(repoRoot, fileKey, absFile, stat.mtimeNs, sizeBytes, buf);
      return this.resolveFromEntry(fresh, canonicalRelFile, symKey, symbolSpec, stat.mtimeNs, sizeBytes);
    } catch {
      return null;
    }
  }

  async getOrExtractSymbolAsync(
    repoRoot: string,
    canonicalRelFile: string,
    absFile: string,
    symbolSpec: string
  ): Promise<SymbolFingerprint | null> {
    let stat: fs.BigIntStats;
    try {
      stat = await fs.promises.stat(absFile, { bigint: true });
    } catch {
      return null;
    }
    const mtimeMs = Number(stat.mtimeMs);
    const sizeBytes = Number(stat.size);
    const fileKey = buildFileKey(repoRoot, canonicalRelFile);
    const symKey = buildSymbolCacheKey({ repoRoot, file: canonicalRelFile, mtimeMs, sizeBytes, symbol: symbolSpec });
    let fileEntry = this.fileCache.get(fileKey);
    let preReadBuf: Buffer | null = null;

    if (fileEntry && fileEntry.mtimeNs === stat.mtimeNs && fileEntry.sizeBytes === sizeBytes) {
      if (Date.now() - fileEntry.cachedAtMs <= 50) {
        try {
          preReadBuf = await fs.promises.readFile(absFile);
          const sha = crypto.createHash('sha256').update(preReadBuf).digest('hex');
          if (sha !== fileEntry.contentSha256) {
            this.evictFile(fileKey);
            fileEntry = undefined;
          }
        } catch {
          return null;
        }
      }
    } else {
      fileEntry = undefined;
    }

    if (fileEntry) {
      const hit = this.lookupValidSymbol(symKey, fileEntry, stat.mtimeNs, sizeBytes);
      if (hit) {
        this.fileHits++;
        this.symbolHits++;
        return hit.fingerprint;
      }
      this.fileHits++;
      this.symbolMisses++;
      return this.resolveFromEntry(fileEntry, canonicalRelFile, symKey, symbolSpec, stat.mtimeNs, sizeBytes);
    }

    this.fileMisses++;
    this.symbolMisses++;
    try {
      const buf = preReadBuf ?? (await fs.promises.readFile(absFile));
      const fresh = this.storeFileEntry(repoRoot, fileKey, absFile, stat.mtimeNs, sizeBytes, buf);
      return this.resolveFromEntry(fresh, canonicalRelFile, symKey, symbolSpec, stat.mtimeNs, sizeBytes);
    } catch {
      return null;
    }
  }

  invalidateRepo(repoRoot: string): void {
    const prefix = `${normalizeRepoKey(repoRoot)}|`;
    for (const [k, entry] of this.fileCache) {
      if (entry.repoPrefix === prefix) this.fileCache.delete(k);
    }
    for (const [k, entry] of this.symbolCache) {
      if (entry.fileKey.startsWith(prefix)) this.symbolCache.delete(k);
    }
  }

  clear(): void {
    this.fileCache.clear();
    this.symbolCache.clear();
    this.fileHits = 0;
    this.fileMisses = 0;
    this.symbolHits = 0;
    this.symbolMisses = 0;
  }

  stats(): FreshnessCacheStats {
    return {
      fileHits: this.fileHits,
      fileMisses: this.fileMisses,
      symbolHits: this.symbolHits,
      symbolMisses: this.symbolMisses,
      fileEntries: this.fileCache.size,
      symbolEntries: this.symbolCache.size,
    };
  }
}

export const defaultFreshnessCache = new FreshnessCache();

export function clearFreshnessCache(): void {
  defaultFreshnessCache.clear();
  clearGitPathsCache();
}
