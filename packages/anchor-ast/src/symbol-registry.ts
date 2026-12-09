import * as fs from 'node:fs';
import * as path from 'node:path';
import { computeAstHash, computeStructuralSkeletonHash } from './ast-hash.js';
import { cCppExtractor } from './extract-c-cpp.js';
import { csharpExtractor } from './extract-csharp.js';
import { pythonExtractor } from './extract-python.js';
import { rustExtractor } from './extract-rust.js';
import { tsJsExtractor } from './extract-ts-js.js';
import { maskSourceLexical } from './lexical-mask.js';
import {
  collectWorkspaceSourceFiles,
  isRealSubpathOf,
  parseSymbolTarget,
  resolveBarrelReexportTargets,
  resolveCandidateFilesForSymbol,
  resolveCanonicalRelativePath,
} from './target-locator.js';
import type {
  ContainerRange,
  DeclarationMatch,
  ExtractedSymbolBlock,
  LanguageExtractor,
  LanguageId,
  ParsedSymbolTarget,
  SymbolFingerprint,
} from './types.js';

export class SymbolExtractorRegistry {
  private readonly byExt = new Map<string, LanguageExtractor>();
  private readonly byId = new Map<LanguageId, LanguageExtractor>();

  register(extractor: LanguageExtractor): void {
    this.byId.set(extractor.id, extractor);
    for (const ext of extractor.extensions) {
      this.byExt.set(ext.toLowerCase(), extractor);
    }
  }

  getByExtension(ext: string): LanguageExtractor | undefined {
    return this.byExt.get(ext.toLowerCase());
  }

  getByLanguage(id: LanguageId): LanguageExtractor | undefined {
    return this.byId.get(id);
  }

  supportsExtension(ext: string): boolean {
    return this.byExt.has(ext.toLowerCase());
  }

  listLanguages(): LanguageId[] {
    return [...this.byId.keys()];
  }
}

export const defaultExtractorRegistry = new SymbolExtractorRegistry();
defaultExtractorRegistry.register(cCppExtractor);
defaultExtractorRegistry.register(tsJsExtractor);
defaultExtractorRegistry.register(pythonExtractor);
defaultExtractorRegistry.register(rustExtractor);
defaultExtractorRegistry.register(csharpExtractor);

interface ResolvedBlockItem {
  readonly decl: DeclarationMatch;
  readonly startIdx: number;
  readonly endIdx: number;
  readonly code: string;
}

function buildSingleExtractedBlock(
  symbolName: string,
  item: ResolvedBlockItem,
  ext: string
): ExtractedSymbolBlock {
  return {
    kind: item.decl.kind,
    symbol: symbolName,
    start_line: item.startIdx + 1,
    end_line: item.endIdx + 1,
    signature: item.decl.signature,
    block_code: item.code,
    ast_hash: computeAstHash(item.code, ext),
    skeleton_hash: computeStructuralSkeletonHash(item.code, ext),
  };
}

function filterSameScopeOverloads(
  blocks: readonly ResolvedBlockItem[],
  extractor: LanguageExtractor,
  lines: readonly string[],
  maskedLines: readonly string[],
  ext: string,
  classHint?: string
): readonly ResolvedBlockItem[] {
  if (classHint) return blocks;
  const containers = extractor.collectContainers(lines, maskedLines, ext);
  const getContainerKey = (lineIdx: number): string => {
    let best: ContainerRange | null = null;
    for (const c of containers) {
      if (lineIdx > c.start && lineIdx <= c.end) {
        if (!best || c.end - c.start < best.end - best.start) best = c;
      }
    }
    return best ? `${best.name}@${best.start}` : 'top-level';
  };
  const firstKey = getContainerKey(blocks[0]?.decl.lineIndex ?? 0);
  return blocks.filter((b) => getContainerKey(b.decl.lineIndex) === firstKey);
}

export function extractSymbolBlockFromLines(
  lines: readonly string[],
  symbolName: string,
  classHint?: string,
  ext = '.ts',
  registry: SymbolExtractorRegistry = defaultExtractorRegistry
): ExtractedSymbolBlock | null {
  const extractor = registry.getByExtension(ext);
  if (!extractor || !symbolName) return null;

  const maskedLines = maskSourceLexical(lines.join('\n'), ext).split(/\r?\n/);
  const decls = extractor.findDeclarations({
    lines,
    maskedLines,
    ext,
    symbolName,
    ...(classHint !== undefined ? { classHint } : {}),
  });
  if (decls.length === 0) return null;

  const blocks: ResolvedBlockItem[] = decls.map((decl) => {
    const startIdx = extractor.expandStartLine
      ? extractor.expandStartLine(lines, decl.lineIndex)
      : decl.lineIndex;
    const endIdx = extractor.findBlockEnd(lines, maskedLines, decl.lineIndex, ext);
    return {
      decl,
      startIdx,
      endIdx,
      code: lines.slice(startIdx, endIdx + 1).join('\n'),
    };
  });
  blocks.sort((a, b) => a.startIdx - b.startIdx);

  const first = blocks[0];
  if (!first) return null;
  if (blocks.length === 1) return buildSingleExtractedBlock(symbolName, first, ext);

  const primaryKind = first.decl.kind;
  const canAggregate =
    extractor.supportsSameFileOverloads && (primaryKind === 'function' || primaryKind === 'method');
  if (!canAggregate) return buildSingleExtractedBlock(symbolName, first, ext);

  const sameScope = filterSameScopeOverloads(blocks, extractor, lines, maskedLines, ext, classHint);
  if (sameScope.length <= 1) {
    return buildSingleExtractedBlock(symbolName, sameScope[0] ?? first, ext);
  }
  const combinedCode = sameScope.map((b) => b.code).join('\n');
  const firstScope = sameScope[0] ?? first;
  const lastScope = sameScope[sameScope.length - 1] ?? first;
  return {
    kind: firstScope.decl.kind,
    symbol: symbolName,
    start_line: firstScope.startIdx + 1,
    end_line: lastScope.endIdx + 1,
    signature: firstScope.decl.signature,
    block_code: combinedCode,
    ast_hash: computeAstHash(combinedCode, ext),
    skeleton_hash: sameScope.map((b) => computeStructuralSkeletonHash(b.code, ext)).join('|'),
  };
}

export function extractSymbolFromSource(
  source: string,
  symbolName: string,
  ext = '.ts',
  classHint?: string
): ExtractedSymbolBlock | null {
  const lines = source.split(/\r?\n/);
  return extractSymbolBlockFromLines(lines, symbolName, classHint, ext);
}

function buildWholeFileFingerprint(
  root: string,
  targetFile: string,
  rawContent: string,
  parsed: ParsedSymbolTarget
): SymbolFingerprint {
  const lines = rawContent.split(/\r?\n/);
  const relPath = resolveCanonicalRelativePath(root, targetFile);
  const ext = path.extname(targetFile).toLowerCase();
  return {
    symbol: parsed.raw,
    file: relPath,
    kind: 'file',
    start_line: 1,
    end_line: lines.length,
    signature: `file ${relPath} (${lines.length} lines)`,
    ast_hash: computeAstHash(rawContent, ext),
    skeleton_hash: computeStructuralSkeletonHash(rawContent, ext),
  };
}

function extractFingerprintFromContent(
  root: string,
  filePath: string,
  rawContent: string,
  parsed: ParsedSymbolTarget
): SymbolFingerprint | null {
  if (!rawContent.includes(parsed.symbolName)) return null;
  const lines = rawContent.split(/\r?\n/);
  const ext = path.extname(filePath).toLowerCase();
  const extracted = extractSymbolBlockFromLines(lines, parsed.symbolName, parsed.classHint, ext);
  if (!extracted) return null;
  return {
    symbol: parsed.raw,
    file: resolveCanonicalRelativePath(root, filePath),
    kind: extracted.kind,
    start_line: extracted.start_line,
    end_line: extracted.end_line,
    signature: extracted.signature,
    ast_hash: extracted.ast_hash,
    skeleton_hash: extracted.skeleton_hash,
  };
}

function collectBarrelTargets(root: string, candidateFiles: readonly string[]): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const hintFile of candidateFiles) {
    for (const t of resolveBarrelReexportTargets(root, hintFile, 2)) {
      if (!seen.has(t)) {
        seen.add(t);
        targets.push(t);
      }
    }
  }
  return targets;
}

export function extractSymbolFingerprint(
  workspaceRoot: string,
  rawSpec: string
): SymbolFingerprint | null {
  const root = path.resolve(workspaceRoot);
  const parsed = parseSymbolTarget(rawSpec);
  const candidateFiles = resolveCandidateFilesForSymbol(root, parsed);

  if (parsed.isWholeFile) {
    const targetFile = candidateFiles[0];
    if (!targetFile || !isRealSubpathOf(root, targetFile)) return null;
    return buildWholeFileFingerprint(root, targetFile, fs.readFileSync(targetFile, 'utf8'), parsed);
  }

  const tryPool = (pool: readonly string[]): SymbolFingerprint | null => {
    for (const filePath of pool) {
      try {
        const rawContent = fs.readFileSync(filePath, 'utf8');
        const fp = extractFingerprintFromContent(root, filePath, rawContent, parsed);
        if (fp) return fp;
      } catch {
        continue;
      }
    }
    return null;
  };

  const primaryPool = candidateFiles.length > 0 ? candidateFiles : collectWorkspaceSourceFiles(root);
  const primaryHit = tryPool(primaryPool);
  if (primaryHit) return primaryHit;

  if (candidateFiles.length > 0) {
    const barrelTargets = collectBarrelTargets(root, candidateFiles);
    if (barrelTargets.length > 0) {
      const barrelHit = tryPool(barrelTargets);
      if (barrelHit) return barrelHit;
    }
    return tryPool(collectWorkspaceSourceFiles(root));
  }
  return null;
}

export async function extractSymbolFingerprintAsync(
  workspaceRoot: string,
  rawSpec: string
): Promise<SymbolFingerprint | null> {
  const root = path.resolve(workspaceRoot);
  const parsed = parseSymbolTarget(rawSpec);
  const candidateFiles = resolveCandidateFilesForSymbol(root, parsed);

  if (parsed.isWholeFile) {
    const targetFile = candidateFiles[0];
    if (!targetFile || !isRealSubpathOf(root, targetFile)) return null;
    const rawContent = await fs.promises.readFile(targetFile, 'utf8');
    return buildWholeFileFingerprint(root, targetFile, rawContent, parsed);
  }

  const tryPoolAsync = async (pool: readonly string[]): Promise<SymbolFingerprint | null> => {
    for (const filePath of pool) {
      try {
        const rawContent = await fs.promises.readFile(filePath, 'utf8');
        const fp = extractFingerprintFromContent(root, filePath, rawContent, parsed);
        if (fp) return fp;
      } catch {
        continue;
      }
    }
    return null;
  };

  const primaryPool = candidateFiles.length > 0 ? candidateFiles : collectWorkspaceSourceFiles(root);
  const primaryHit = await tryPoolAsync(primaryPool);
  if (primaryHit) return primaryHit;

  if (candidateFiles.length > 0) {
    const barrelTargets = collectBarrelTargets(root, candidateFiles);
    if (barrelTargets.length > 0) {
      const barrelHit = await tryPoolAsync(barrelTargets);
      if (barrelHit) return barrelHit;
    }
    return tryPoolAsync(collectWorkspaceSourceFiles(root));
  }
  return null;
}

export function buildFingerprintsForTargets(
  workspaceRoot: string,
  targetSymbols: readonly string[]
): {
  readonly fingerprints: Record<string, SymbolFingerprint>;
  readonly resolvedSymbols: string[];
  readonly missingSymbols: string[];
} {
  const fingerprints: Record<string, SymbolFingerprint> = {};
  const resolvedSymbols: string[] = [];
  const missingSymbols: string[] = [];

  for (const rawSym of targetSymbols) {
    const clean = rawSym.trim();
    if (!clean) continue;
    const fp = extractSymbolFingerprint(workspaceRoot, clean);
    if (fp) {
      fingerprints[clean] = fp;
      resolvedSymbols.push(clean);
    } else {
      missingSymbols.push(clean);
    }
  }
  return { fingerprints, resolvedSymbols, missingSymbols };
}
