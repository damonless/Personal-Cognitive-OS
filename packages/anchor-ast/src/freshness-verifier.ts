import * as fs from 'node:fs';
import * as path from 'node:path';
import type { AnchorFreshness, AnchorFreshnessStatus, CodeAnchor } from '@pcos/contracts';
import { defaultFreshnessCache, type FreshnessCache } from './freshness-cache.js';
import {
  extractSymbolFingerprintAtCommit,
  extractSymbolFingerprintAtCommitAsync,
} from './git-diff-utils.js';
import { probeGitProvenance, probeGitProvenanceAsync } from './git-provenance.js';
import {
  classifySymbolDrift,
  findSymbolCallers,
  findSymbolCallersAsync,
} from './signature-diff.js';
import {
  isRealSubpathOf,
  parseSymbolTarget,
  resolveBarrelReexportTargets,
  resolveCanonicalRelativePath,
} from './target-locator.js';
import type {
  AnchorDriftCheck,
  CardFreshnessInput,
  CardFreshnessReport,
  GitProvenanceMatch,
  ReanchorCandidate,
  RepoRootMap,
  SymbolFingerprint,
  VerifyAnchorsOptions,
} from './types.js';

type ResolvedTarget =
  | { readonly ok: true; readonly repoRoot: string; readonly absFile: string; readonly canonicalRelFile: string }
  | { readonly ok: false; readonly repoRoot?: string; readonly canonicalRelFile: string; readonly pathEscaped: boolean; readonly detail: string };

function lookupRepoRoot(repoRoots: RepoRootMap | undefined, repoId: string): string | undefined {
  if (!repoRoots) return undefined;
  return repoRoots instanceof Map ? repoRoots.get(repoId) : (repoRoots as Readonly<Record<string, string>>)[repoId];
}

function resolveAnchorTarget(anchor: CodeAnchor, options?: VerifyAnchorsOptions): ResolvedTarget {
  const cleanFile = anchor.file.trim().replace(/\\/g, '/').replace(/^\.\/+/, '');
  const mapped = lookupRepoRoot(options?.repoRoots, anchor.repo_id);
  const canFallback = !options?.repoRoots || anchor.repo_id === 'default' || anchor.repo_id === '.' || options.fallbackToDefaultRepo === true;
  const rawRoot = mapped ?? (canFallback ? options?.defaultRepoRoot : undefined);
  if (!rawRoot) {
    return { ok: false, canonicalRelFile: cleanFile, pathEscaped: false, detail: `Unmapped repo_id '${anchor.repo_id}' for '${anchor.file}'.` };
  }
  const repoRoot = path.resolve(options?.baseDir ?? process.cwd(), rawRoot);
  if (!fs.existsSync(repoRoot)) {
    return { ok: false, canonicalRelFile: cleanFile, pathEscaped: false, detail: `Repository root missing for '${anchor.repo_id}': ${repoRoot}` };
  }
  if (!cleanFile || cleanFile.startsWith('..') || path.isAbsolute(anchor.file)) {
    return { ok: false, repoRoot, canonicalRelFile: cleanFile || anchor.file, pathEscaped: true, detail: `Anchor path '${anchor.file}' escapes repo '${anchor.repo_id}'.` };
  }
  const absFile = path.resolve(repoRoot, cleanFile);
  if (!isRealSubpathOf(repoRoot, absFile)) {
    return { ok: false, repoRoot, canonicalRelFile: cleanFile, pathEscaped: true, detail: `Anchor path '${anchor.file}' escapes repo '${anchor.repo_id}'.` };
  }
  try {
    if (!fs.existsSync(absFile) || !fs.statSync(absFile).isFile()) {
      return { ok: false, repoRoot, canonicalRelFile: cleanFile, pathEscaped: false, detail: `Anchored file '${cleanFile}' not found in repo '${anchor.repo_id}'.` };
    }
  } catch {
    return { ok: false, repoRoot, canonicalRelFile: cleanFile, pathEscaped: false, detail: `Anchored file '${cleanFile}' unreadable in repo '${anchor.repo_id}'.` };
  }
  return { ok: true, repoRoot, absFile, canonicalRelFile: resolveCanonicalRelativePath(repoRoot, absFile) };
}

function buildSymbolSpec(canonicalRelFile: string, symbol: string): string {
  const parsed = parseSymbolTarget(symbol);
  if (symbol.trim() === '*' || parsed.isWholeFile) return canonicalRelFile;
  const qualified = parsed.classHint ? `${parsed.classHint}::${parsed.symbolName}` : parsed.symbolName;
  return `${canonicalRelFile}#${qualified}`;
}

function extractWithBarrels(
  target: Extract<ResolvedTarget, { ok: true }>,
  symbol: string,
  cache: FreshnessCache
): SymbolFingerprint | null {
  const spec = buildSymbolSpec(target.canonicalRelFile, symbol);
  const direct = cache.getOrExtractSymbol(target.repoRoot, target.canonicalRelFile, target.absFile, spec);
  if (direct) return direct;
  for (const barrelTarget of resolveBarrelReexportTargets(target.repoRoot, target.absFile, 2)) {
    const barrelRel = resolveCanonicalRelativePath(target.repoRoot, barrelTarget);
    const hit = cache.getOrExtractSymbol(target.repoRoot, barrelRel, barrelTarget, buildSymbolSpec(barrelRel, symbol));
    if (hit) return hit;
  }
  return null;
}

async function extractWithBarrelsAsync(
  target: Extract<ResolvedTarget, { ok: true }>,
  symbol: string,
  cache: FreshnessCache
): Promise<SymbolFingerprint | null> {
  const spec = buildSymbolSpec(target.canonicalRelFile, symbol);
  const direct = await cache.getOrExtractSymbolAsync(target.repoRoot, target.canonicalRelFile, target.absFile, spec);
  if (direct) return direct;
  for (const barrelTarget of resolveBarrelReexportTargets(target.repoRoot, target.absFile, 2)) {
    const barrelRel = resolveCanonicalRelativePath(target.repoRoot, barrelTarget);
    const hit = await cache.getOrExtractSymbolAsync(target.repoRoot, barrelRel, barrelTarget, buildSymbolSpec(barrelRel, symbol));
    if (hit) return hit;
  }
  return null;
}

export function toAnchorFreshness(check: AnchorDriftCheck): AnchorFreshness {
  return {
    file: check.freshness.file,
    symbol: check.freshness.symbol,
    status: check.freshness.status,
    ...(check.freshness.line_start !== undefined ? { line_start: check.freshness.line_start } : {}),
    ...(check.freshness.line_end !== undefined ? { line_end: check.freshness.line_end } : {}),
  };
}

function buildFreshnessEntry(file: string, symbol: string, status: AnchorFreshnessStatus, lineStart?: number, lineEnd?: number): AnchorFreshness {
  return {
    file,
    symbol,
    status,
    ...(lineStart !== undefined && lineStart >= 1 ? { line_start: lineStart } : {}),
    ...(lineEnd !== undefined && lineEnd >= 1 ? { line_end: lineEnd } : {}),
  };
}

function buildMissingCheck(
  anchor: CodeAnchor,
  status: 'missing_file' | 'missing_symbol',
  file: string,
  detail: string,
  pathEscaped: boolean,
  gitProvenance?: GitProvenanceMatch
): AnchorDriftCheck {
  return {
    anchor,
    freshness: buildFreshnessEntry(file, anchor.symbol, status, anchor.line_start, anchor.line_end),
    drift_kind: status,
    detail,
    ...(pathEscaped ? { path_escaped: true } : {}),
    ...(anchor.signature_hash !== undefined ? { recorded_hash: anchor.signature_hash } : {}),
    ...(gitProvenance !== undefined ? { git_provenance: gitProvenance } : {}),
  };
}

function finalizeAnchorCheck(
  anchor: CodeAnchor,
  target: Extract<ResolvedTarget, { ok: true }>,
  live: SymbolFingerprint,
  baselineFp: SymbolFingerprint | null,
  callers: readonly string[] | undefined,
  gitProvenance: GitProvenanceMatch | undefined,
  options?: VerifyAnchorsOptions
): AnchorDriftCheck {
  const cls = classifySymbolDrift({
    anchor,
    canonicalAnchorFile: target.canonicalRelFile,
    live,
    ext: path.extname(live.file).toLowerCase(),
    baselineFp,
    ...(options?.allowSkeletonEquivalence !== undefined ? { allowSkeletonEquivalence: options.allowSkeletonEquivalence } : {}),
  });
  return {
    anchor,
    freshness: buildFreshnessEntry(live.file, anchor.symbol, cls.status, live.start_line, live.end_line),
    drift_kind: cls.driftKind,
    detail: cls.detail,
    ...(cls.unanchored ? { unanchored: true } : {}),
    ...(cls.skeletonMatched ? { skeleton_matched: true } : {}),
    ...(anchor.signature_hash !== undefined ? { recorded_hash: anchor.signature_hash } : {}),
    live_hash: live.ast_hash,
    live_signature: live.signature,
    ...(cls.signatureDiff !== undefined ? { signature_diff: cls.signatureDiff } : {}),
    ...(callers !== undefined ? { callers } : {}),
    ...(gitProvenance !== undefined ? { git_provenance: gitProvenance } : {}),
  };
}

function verifySingleAnchor(anchor: CodeAnchor, options: VerifyAnchorsOptions | undefined, cache: FreshnessCache): AnchorDriftCheck {
  const target = resolveAnchorTarget(anchor, options);
  if (!target.ok) {
    const prov = target.repoRoot && !target.pathEscaped ? probeGitProvenance(target.repoRoot, anchor, buildSymbolSpec(target.canonicalRelFile, anchor.symbol), target.canonicalRelFile, options) : undefined;
    return buildMissingCheck(anchor, 'missing_file', target.canonicalRelFile, target.detail, target.pathEscaped, prov);
  }
  const spec = buildSymbolSpec(target.canonicalRelFile, anchor.symbol);
  const live = extractWithBarrels(target, anchor.symbol, cache);
  if (!live) {
    const prov = probeGitProvenance(target.repoRoot, anchor, spec, target.canonicalRelFile, options);
    return buildMissingCheck(anchor, 'missing_symbol', target.canonicalRelFile, `Symbol '${anchor.symbol}' not found in '${target.canonicalRelFile}'.`, false, prov);
  }
  const needsBaseline = Boolean(options?.baselineCommit && (anchor.signature_hash === undefined || live.ast_hash !== anchor.signature_hash));
  const baselineFp = needsBaseline && options?.baselineCommit ? extractSymbolFingerprintAtCommit(target.repoRoot, options.baselineCommit, spec, target.canonicalRelFile) : null;
  const callers = options?.includeCallers ? findSymbolCallers(target.repoRoot, spec, live.file, live.start_line, live.end_line, options.maxCallers ?? 5) : undefined;
  const prov = anchor.signature_hash !== undefined && live.ast_hash !== anchor.signature_hash ? probeGitProvenance(target.repoRoot, anchor, spec, target.canonicalRelFile, options) : undefined;
  return finalizeAnchorCheck(anchor, target, live, baselineFp, callers, prov, options);
}

async function verifySingleAnchorAsync(anchor: CodeAnchor, options: VerifyAnchorsOptions | undefined, cache: FreshnessCache): Promise<AnchorDriftCheck> {
  const target = resolveAnchorTarget(anchor, options);
  if (!target.ok) {
    const prov = target.repoRoot && !target.pathEscaped ? await probeGitProvenanceAsync(target.repoRoot, anchor, buildSymbolSpec(target.canonicalRelFile, anchor.symbol), target.canonicalRelFile, options) : undefined;
    return buildMissingCheck(anchor, 'missing_file', target.canonicalRelFile, target.detail, target.pathEscaped, prov);
  }
  const spec = buildSymbolSpec(target.canonicalRelFile, anchor.symbol);
  const live = await extractWithBarrelsAsync(target, anchor.symbol, cache);
  if (!live) {
    const prov = await probeGitProvenanceAsync(target.repoRoot, anchor, spec, target.canonicalRelFile, options);
    return buildMissingCheck(anchor, 'missing_symbol', target.canonicalRelFile, `Symbol '${anchor.symbol}' not found in '${target.canonicalRelFile}'.`, false, prov);
  }
  const needsBaseline = Boolean(options?.baselineCommit && (anchor.signature_hash === undefined || live.ast_hash !== anchor.signature_hash));
  const baselineFp = needsBaseline && options?.baselineCommit ? await extractSymbolFingerprintAtCommitAsync(target.repoRoot, options.baselineCommit, spec, target.canonicalRelFile) : null;
  const callers = options?.includeCallers ? await findSymbolCallersAsync(target.repoRoot, spec, live.file, live.start_line, live.end_line, options.maxCallers ?? 5) : undefined;
  const prov = anchor.signature_hash !== undefined && live.ast_hash !== anchor.signature_hash ? await probeGitProvenanceAsync(target.repoRoot, anchor, spec, target.canonicalRelFile, options) : undefined;
  return finalizeAnchorCheck(anchor, target, live, baselineFp, callers, prov, options);
}

function summarizeReport(checks: readonly AnchorDriftCheck[], docKey?: string): CardFreshnessReport {
  const statuses = new Set(checks.map((c) => c.freshness.status));
  const overall: AnchorFreshnessStatus = statuses.has('stale')
    ? 'stale'
    : statuses.has('missing_symbol')
      ? 'missing_symbol'
      : statuses.has('missing_file')
        ? 'missing_file'
        : statuses.has('moved')
          ? 'moved'
          : 'fresh';
  const hasDrift = overall === 'stale' || overall === 'missing_file' || overall === 'missing_symbol';
  const staleWarnings = checks
    .filter((c) => c.freshness.status === 'stale' || c.freshness.status === 'missing_file' || c.freshness.status === 'missing_symbol')
    .map((c) => `[${c.freshness.status}] ${c.detail}`);
  const reanchorCandidates: ReanchorCandidate[] = checks
    .filter((c) => c.freshness.status === 'moved')
    .map((c) => ({
      previous: c.anchor,
      updated: {
        ...c.anchor,
        file: c.freshness.file,
        ...(c.freshness.line_start !== undefined ? { line_start: c.freshness.line_start } : {}),
        ...(c.freshness.line_end !== undefined ? { line_end: c.freshness.line_end } : {}),
      },
    }));
  return {
    ...(docKey !== undefined ? { doc_key: docKey } : {}),
    skipped_non_code: false,
    overall_status: overall,
    has_drift: hasDrift,
    anchor_freshness: checks.map(toAnchorFreshness),
    checks,
    stale_warnings: staleWarnings,
    reanchor_candidates: reanchorCandidates,
  };
}

export function hasVerifiableCodeAnchors(
  input: CardFreshnessInput | { readonly code_anchors?: readonly CodeAnchor[] } | null | undefined
): boolean {
  const anchors = input?.code_anchors ?? (input && 'frontmatter' in input ? input.frontmatter?.code_anchors : undefined);
  return Array.isArray(anchors) && anchors.length > 0;
}

export function verifyCodeAnchors(
  anchors: readonly CodeAnchor[],
  options?: VerifyAnchorsOptions,
  cache: FreshnessCache = defaultFreshnessCache
): CardFreshnessReport {
  if (anchors.length === 0) {
    return { skipped_non_code: true, overall_status: 'fresh', has_drift: false, anchor_freshness: [], checks: [], stale_warnings: [], reanchor_candidates: [] };
  }
  return summarizeReport(anchors.map((a) => verifySingleAnchor(a, options, cache)));
}

export async function verifyCodeAnchorsAsync(
  anchors: readonly CodeAnchor[],
  options?: VerifyAnchorsOptions,
  cache: FreshnessCache = defaultFreshnessCache
): Promise<CardFreshnessReport> {
  if (anchors.length === 0) {
    return { skipped_non_code: true, overall_status: 'fresh', has_drift: false, anchor_freshness: [], checks: [], stale_warnings: [], reanchor_candidates: [] };
  }
  const checks: AnchorDriftCheck[] = [];
  for (const a of anchors) checks.push(await verifySingleAnchorAsync(a, options, cache));
  return summarizeReport(checks);
}

export function verifyCardFreshness(
  card: CardFreshnessInput,
  options?: VerifyAnchorsOptions,
  cache: FreshnessCache = defaultFreshnessCache
): CardFreshnessReport {
  const docKey = card.doc_key ?? card.frontmatter?.id;
  const anchors = card.code_anchors ?? card.frontmatter?.code_anchors;
  if (!anchors || anchors.length === 0) {
    return { ...(docKey !== undefined ? { doc_key: docKey } : {}), skipped_non_code: true, overall_status: 'fresh', has_drift: false, anchor_freshness: [], checks: [], stale_warnings: [], reanchor_candidates: [] };
  }
  return summarizeReport(anchors.map((a) => verifySingleAnchor(a, options, cache)), docKey);
}

export async function verifyCardFreshnessAsync(
  card: CardFreshnessInput,
  options?: VerifyAnchorsOptions,
  cache: FreshnessCache = defaultFreshnessCache
): Promise<CardFreshnessReport> {
  const docKey = card.doc_key ?? card.frontmatter?.id;
  const anchors = card.code_anchors ?? card.frontmatter?.code_anchors;
  if (!anchors || anchors.length === 0) {
    return { ...(docKey !== undefined ? { doc_key: docKey } : {}), skipped_non_code: true, overall_status: 'fresh', has_drift: false, anchor_freshness: [], checks: [], stale_warnings: [], reanchor_candidates: [] };
  }
  const checks: AnchorDriftCheck[] = [];
  for (const a of anchors) checks.push(await verifySingleAnchorAsync(a, options, cache));
  return summarizeReport(checks, docKey);
}

export function formatFreshnessWarningBanner(report: CardFreshnessReport): string | null {
  if (report.stale_warnings.length === 0) return null;
  const header = `[AST Freshness Warning] overall_status=${report.overall_status}${report.doc_key ? ` (${report.doc_key})` : ''}:`;
  return [header, ...report.stale_warnings.map((w) => `- ${w}`)].join('\n');
}
