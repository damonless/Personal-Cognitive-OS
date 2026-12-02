import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AnchorFreshnessStatus, CodeAnchor } from '@pcos/contracts';
import { escapeRegExp } from './brace-block.js';
import { stripCStyleComments } from './comment-stripper.js';
import { maskSourceLexical } from './lexical-mask.js';
import { collectWorkspaceSourceFiles, parseSymbolTarget } from './target-locator.js';
import type { DriftKind, SignatureDiffResult, SymbolFingerprint } from './types.js';

const PY_EXT_RE = /^\.(?:py|pyw|pyi)$/i;

export function normalizeSignatureText(signature: string, ext = '.ts'): string {
  if (!signature) return '';
  let stripped = PY_EXT_RE.test(ext)
    ? signature.replace(/(^|\s)#[^\r\n]*/g, ' ')
    : stripCStyleComments(signature, ext);
  stripped = stripped.replace(/[{:]\s*$/, '');
  return stripped
    .replace(/\s+/g, ' ')
    .replace(/\s*([()[\],:;<>+\-*&|=!?])\s*/g, '$1')
    .trim();
}

export function computeSignatureOnlyHash(signature: string, ext = '.ts'): string {
  const norm = normalizeSignatureText(signature, ext);
  return crypto.createHash('sha256').update(norm, 'utf8').digest('hex').slice(0, 16);
}

export function diffSymbolSignatures(beforeSig: string, afterSig: string, ext = '.ts'): SignatureDiffResult {
  const beforeNormalized = normalizeSignatureText(beforeSig, ext);
  const afterNormalized = normalizeSignatureText(afterSig, ext);
  const beforeHash = crypto.createHash('sha256').update(beforeNormalized, 'utf8').digest('hex').slice(0, 16);
  const afterHash = crypto.createHash('sha256').update(afterNormalized, 'utf8').digest('hex').slice(0, 16);
  const equal = beforeHash === afterHash;
  const summary = equal
    ? 'Signature unchanged'
    : `Signature changed: "${beforeNormalized}" -> "${afterNormalized}"`;
  return { equal, beforeNormalized, afterNormalized, beforeHash, afterHash, summary };
}

export interface DriftClassification {
  readonly status: AnchorFreshnessStatus;
  readonly driftKind: DriftKind;
  readonly detail: string;
  readonly unanchored?: boolean;
  readonly skeletonMatched?: boolean;
  readonly signatureDiff?: SignatureDiffResult;
}

function hasMovedLocation(anchor: CodeAnchor, canonicalAnchorFile: string, live: SymbolFingerprint): boolean {
  if (live.file !== canonicalAnchorFile) return true;
  if (anchor.line_start !== undefined && live.start_line !== anchor.line_start) return true;
  if (anchor.line_end !== undefined && live.end_line !== anchor.line_end) return true;
  return false;
}

function formatLineMoveNote(anchor: CodeAnchor, live: SymbolFingerprint, moved: boolean): string {
  if (!moved) return '';
  const fromRange =
    anchor.line_start !== undefined && anchor.line_end !== undefined
      ? `${anchor.file}:L${anchor.line_start}-L${anchor.line_end}`
      : anchor.file;
  return ` (moved from ${fromRange} to ${live.file}:L${live.start_line}-L${live.end_line})`;
}

export function classifySymbolDrift(params: {
  readonly anchor: CodeAnchor;
  readonly canonicalAnchorFile: string;
  readonly live: SymbolFingerprint;
  readonly ext: string;
  readonly baselineFp?: SymbolFingerprint | null;
  readonly allowSkeletonEquivalence?: boolean;
}): DriftClassification {
  const { anchor, canonicalAnchorFile, live, ext, baselineFp, allowSkeletonEquivalence } = params;
  const moved = hasMovedLocation(anchor, canonicalAnchorFile, live);
  const moveNote = formatLineMoveNote(anchor, live, moved);

  if (anchor.signature_hash !== undefined) {
    const sigOnlyHash = computeSignatureOnlyHash(live.signature, ext);
    if (live.ast_hash === anchor.signature_hash || sigOnlyHash === anchor.signature_hash) {
      return {
        status: moved ? 'moved' : 'fresh',
        driftKind: moved ? 'line_shift' : 'none',
        detail: `Anchor verified (${anchor.signature_hash}) at ${live.file}:L${live.start_line}-L${live.end_line}${moveNote}.`,
      };
    }

    const skeletonMatches = Boolean(
      allowSkeletonEquivalence &&
        baselineFp &&
        baselineFp.ast_hash === anchor.signature_hash &&
        baselineFp.skeleton_hash &&
        baselineFp.skeleton_hash === live.skeleton_hash
    );
    if (skeletonMatches) {
      return {
        status: moved ? 'moved' : 'fresh',
        driftKind: moved ? 'line_shift' : 'none',
        skeletonMatched: true,
        detail: `Anchor verified via structural skeleton (${live.ast_hash}) at ${live.file}:L${live.start_line}-L${live.end_line}${moveNote}.`,
      };
    }

    const sigDiff = baselineFp ? diffSymbolSignatures(baselineFp.signature, live.signature, ext) : undefined;
    const driftKind: DriftKind = sigDiff ? (sigDiff.equal ? 'ast_changed' : 'signature_changed') : 'ast_changed';
    const sigNote = sigDiff && !sigDiff.equal ? ` ${sigDiff.summary}.` : '';
    return {
      status: 'stale',
      driftKind,
      ...(sigDiff !== undefined ? { signatureDiff: sigDiff } : {}),
      detail: `Anchor drift for '${anchor.symbol}': recorded ${anchor.signature_hash} != live ${live.ast_hash} at ${live.file}:L${live.start_line}-L${live.end_line}.${sigNote}`,
    };
  }

  if (baselineFp) {
    const hashMatch = live.ast_hash === baselineFp.ast_hash;
    const skelMatch = Boolean(
      allowSkeletonEquivalence && baselineFp.skeleton_hash && baselineFp.skeleton_hash === live.skeleton_hash
    );
    if (hashMatch || skelMatch) {
      return {
        status: moved ? 'moved' : 'fresh',
        driftKind: moved ? 'line_shift' : 'none',
        ...(skelMatch && !hashMatch ? { skeletonMatched: true } : {}),
        detail: `Anchor verified against baseline (${live.ast_hash}) at ${live.file}:L${live.start_line}-L${live.end_line}${moveNote}.`,
      };
    }
    const sigDiff = diffSymbolSignatures(baselineFp.signature, live.signature, ext);
    return {
      status: 'stale',
      driftKind: sigDiff.equal ? 'ast_changed' : 'signature_changed',
      signatureDiff: sigDiff,
      detail: `Anchor drift against baseline for '${anchor.symbol}': ${baselineFp.ast_hash} != ${live.ast_hash} at ${live.file}:L${live.start_line}-L${live.end_line}.`,
    };
  }

  return {
    status: moved ? 'moved' : 'fresh',
    driftKind: moved ? 'line_shift' : 'none',
    unanchored: true,
    detail: `Symbol presence verified at ${live.file}:L${live.start_line}-L${live.end_line}${moveNote} (unanchored: no signature_hash).`,
  };
}

function collectCallersFromContent(
  raw: string,
  rel: string,
  ext: string,
  symbolName: string,
  refRegex: RegExp,
  defRelFile: string,
  defStartLine: number,
  defEndLine: number,
  callers: string[],
  maxCallers: number
): void {
  if (!raw.includes(symbolName)) return;
  const maskedLines = maskSourceLexical(raw, ext).split(/\r?\n/);
  for (let i = 0; i < maskedLines.length; i++) {
    if (callers.length >= maxCallers) break;
    const lineNo = i + 1;
    if (rel === defRelFile && lineNo >= defStartLine && lineNo <= defEndLine) continue;
    const trimmed = (maskedLines[i] ?? '').trim();
    if (!trimmed || /^import\s+/.test(trimmed) || /^export\s+.*from\s+/.test(trimmed) || /^extern\s+.*;$/.test(trimmed)) {
      continue;
    }
    if (refRegex.test(trimmed)) {
      const entry = `${rel}:${lineNo}`;
      if (!callers.includes(entry)) callers.push(entry);
    }
  }
}

export function findSymbolCallers(
  workspaceRoot: string,
  rawSpec: string,
  defRelFile: string,
  defStartLine: number,
  defEndLine: number,
  maxCallers = 5
): string[] {
  const root = path.resolve(workspaceRoot);
  const parsed = parseSymbolTarget(rawSpec);
  if (parsed.isWholeFile || !parsed.symbolName || parsed.symbolName.length < 2) return [];
  const refRegex = new RegExp(`\\b${escapeRegExp(parsed.symbolName)}\\b`);
  const callers: string[] = [];
  for (const filePath of collectWorkspaceSourceFiles(root, 2500)) {
    if (callers.length >= maxCallers) break;
    try {
      const raw = fs.readFileSync(filePath, 'utf8');
      const rel = path.relative(root, filePath).replace(/\\/g, '/');
      const ext = path.extname(filePath).toLowerCase();
      collectCallersFromContent(raw, rel, ext, parsed.symbolName, refRegex, defRelFile, defStartLine, defEndLine, callers, maxCallers);
    } catch {
      continue;
    }
  }
  return callers;
}

export async function findSymbolCallersAsync(
  workspaceRoot: string,
  rawSpec: string,
  defRelFile: string,
  defStartLine: number,
  defEndLine: number,
  maxCallers = 5
): Promise<string[]> {
  const root = path.resolve(workspaceRoot);
  const parsed = parseSymbolTarget(rawSpec);
  if (parsed.isWholeFile || !parsed.symbolName || parsed.symbolName.length < 2) return [];
  const refRegex = new RegExp(`\\b${escapeRegExp(parsed.symbolName)}\\b`);
  const callers: string[] = [];
  for (const filePath of collectWorkspaceSourceFiles(root, 2500)) {
    if (callers.length >= maxCallers) break;
    try {
      const raw = await fs.promises.readFile(filePath, 'utf8');
      const rel = path.relative(root, filePath).replace(/\\/g, '/');
      const ext = path.extname(filePath).toLowerCase();
      collectCallersFromContent(raw, rel, ext, parsed.symbolName, refRegex, defRelFile, defStartLine, defEndLine, callers, maxCallers);
    } catch {
      continue;
    }
  }
  return callers;
}
