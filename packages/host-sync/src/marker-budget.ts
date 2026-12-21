import type { PreferenceCard } from '@pcos/contracts';
import {
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  normalizeLf,
  renderCardSection,
  sortPreferenceCards,
  wrapManagedSections,
} from './marker-block.js';

export interface PreferenceBudgetOptions {
  readonly maxChars?: number;
  readonly maxTokens?: number;
}

export interface RenderedBudgetBlock {
  readonly block: string;
  readonly truncated: boolean;
  readonly tokenEstimate: number;
  readonly charCount: number;
  readonly droppedCount: number;
  readonly compactedCount: number;
  readonly warning?: string;
  readonly hardInvariantTruncated?: boolean;
}

export interface TruncateManagedResult {
  readonly block: string;
  readonly truncated: boolean;
}

export function estimatePreferenceTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

function fitsBudget(text: string, opts?: PreferenceBudgetOptions): boolean {
  const trimmedLen = text.trim().length;
  if (opts?.maxChars !== undefined && trimmedLen > opts.maxChars) return false;
  if (opts?.maxTokens !== undefined && estimatePreferenceTokens(text) > opts.maxTokens) return false;
  return true;
}

/**
 * Truncate a managed block strictly on a clean line boundary while keeping BEGIN/END markers intact.
 */
export function truncateManagedBlockToChars(
  managedBlock: string,
  maxChars: number = WINDSURF_MAX_CHARS
): TruncateManagedResult {
  const trimmed = normalizeLf(managedBlock).trim();
  if (!trimmed || trimmed.length <= maxChars) {
    return { block: trimmed ? `${trimmed}\n` : '', truncated: false };
  }
  const minWrapper = `${PCOS_MARKER_BEGIN}\n${PCOS_MARKER_END}`;
  if (maxChars < minWrapper.length) return { block: '', truncated: true };
  const suffix = `\n...(truncated to fit ${maxChars}-char limit)\n${PCOS_MARKER_END}\n`;
  const available = maxChars - suffix.length;
  if (available >= PCOS_MARKER_BEGIN.length) {
    const slice = trimmed.slice(0, available);
    const lineCut = trimmed[available] === '\n' ? available : slice.lastIndexOf('\n');
    if (lineCut >= PCOS_MARKER_BEGIN.length) {
      const head = trimmed.slice(0, lineCut).trimEnd();
      return { block: `${head}${suffix}`, truncated: true };
    }
  }
  const warnOnly = `${PCOS_MARKER_BEGIN}\n...(truncated to fit ${maxChars}-char limit)\n${PCOS_MARKER_END}\n`;
  if (warnOnly.length <= maxChars) return { block: warnOnly, truncated: true };
  const warnTrimmed = warnOnly.trimEnd();
  if (warnTrimmed.length <= maxChars) return { block: warnTrimmed, truncated: true };
  const compact = `${minWrapper}\n`;
  return { block: compact.length <= maxChars ? compact : minWrapper, truncated: true };
}

function truncateBlockToTokenBudget(managedBlock: string, maxTokens: number): string {
  const normalized = normalizeLf(managedBlock).trim();
  if (!normalized || estimatePreferenceTokens(normalized) <= maxTokens) return normalized;
  const minWrapper = `${PCOS_MARKER_BEGIN}\n${PCOS_MARKER_END}`;
  if (estimatePreferenceTokens(`${minWrapper}\n`) > maxTokens) return '';
  const suffix = `\n...(truncated to fit ${maxTokens}-token limit)\n${PCOS_MARKER_END}`;
  const warnOnly = `${PCOS_MARKER_BEGIN}\n...(truncated to fit ${maxTokens}-token limit)\n${PCOS_MARKER_END}`;
  let best = estimatePreferenceTokens(warnOnly) <= maxTokens ? warnOnly : minWrapper;
  const lines = normalized.split('\n');
  let low = 1;
  let high = lines.length;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const head = lines.slice(0, mid).join('\n').trimEnd();
    const candidate = `${head}${suffix}`;
    if (estimatePreferenceTokens(candidate) <= maxTokens) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return best;
}

function orderCandidateIndices(
  cards: readonly PreferenceCard[],
  policyLevel: PreferenceCard['policy_level'],
  measure: (card: PreferenceCard) => number
): number[] {
  const indices: number[] = [];
  for (let i = 0; i < cards.length; i += 1) {
    const card = cards[i]!;
    if (card.policy_level === policyLevel && measure(card) > 0) indices.push(i);
  }
  indices.sort((a, b) => {
    const diff = measure(cards[b]!) - measure(cards[a]!);
    return diff !== 0 ? diff : cards[b]!.doc_key.localeCompare(cards[a]!.doc_key);
  });
  return indices;
}

function renderKeptSections(
  sorted: readonly PreferenceCard[],
  kept: readonly boolean[],
  compacted: readonly boolean[],
  bodyOverrides: ReadonlyMap<number, string>
): string[] {
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (!kept[i]) continue;
    out.push(renderCardSection(sorted[i]!, compacted[i], bodyOverrides.get(i)));
  }
  return out;
}

function buildNotice(compactedCount: number, droppedCount: number, hardTruncated: boolean): string | undefined {
  if (compactedCount === 0 && droppedCount === 0 && !hardTruncated) return undefined;
  const parts: string[] = [];
  if (compactedCount > 0) parts.push(`compacted ${compactedCount} card body(ies)`);
  if (droppedCount > 0) parts.push(`trimmed ${droppedCount} lower-priority card(s)`);
  if (hardTruncated) parts.push('hard-invariant clauses truncated');
  return `_... (${parts.join('; ')} to fit host budget)_`;
}

function buildWarning(
  compactedCount: number,
  droppedCount: number,
  hardTruncated: boolean,
  hardKeys: readonly string[]
): string | undefined {
  if (compactedCount === 0 && droppedCount === 0 && !hardTruncated) return undefined;
  const parts: string[] = [];
  if (compactedCount > 0) parts.push(`compacted ${compactedCount} card(s)`);
  if (droppedCount > 0) parts.push(`dropped ${droppedCount} default-preference card(s)`);
  if (hardTruncated) {
    const suffix = hardKeys.length > 0 ? ` (${hardKeys.join(', ')})` : '';
    parts.push(`WARNING: hard-invariant clauses truncated${suffix}`);
  }
  return `Host preference budget exceeded: ${parts.join(', ')}.`;
}

function makeBudgetResult(
  block: string,
  truncated: boolean,
  droppedCount: number,
  compactedCount: number,
  hardInvariantTruncated: boolean,
  hardKeys: readonly string[]
): RenderedBudgetBlock {
  const warning = buildWarning(compactedCount, droppedCount, hardInvariantTruncated, hardKeys);
  return {
    block,
    truncated,
    tokenEstimate: block ? estimatePreferenceTokens(block) : 0,
    charCount: block.length,
    droppedCount,
    compactedCount,
    ...(warning !== undefined ? { warning } : {}),
    ...(hardInvariantTruncated ? { hardInvariantTruncated: true } : {}),
  };
}

function wrapWithNotice(sections: readonly string[], notice?: string): string {
  if (sections.length > 0) return wrapManagedSections(sections, notice);
  if (notice) return [PCOS_MARKER_BEGIN, '## PCOS Managed Preferences', '', notice, PCOS_MARKER_END].join('\n');
  return `${PCOS_MARKER_BEGIN}\n${PCOS_MARKER_END}`;
}

function tryHardInvariantLineTrim(
  sorted: readonly PreferenceCard[],
  idx: number,
  kept: readonly boolean[],
  compacted: boolean[],
  bodyOverrides: Map<number, string>,
  compactedCount: number,
  droppedCount: number,
  hardKeys: string[],
  options?: PreferenceBudgetOptions
): string | null {
  const card = sorted[idx]!;
  const lines = normalizeLf(card.body).trim().split('\n');
  const notice = buildNotice(compactedCount, droppedCount, true);
  let low = 1;
  let high = lines.length - 1;
  let bestCandidate: string | null = null;
  while (low <= high) {
    const mid = (low + high) >> 1;
    const partial = [
      ...lines.slice(0, mid),
      `- _[WARNING: hard-invariant clauses truncated on line boundary to fit host budget — run pcos_inspect("${card.doc_key}")]_`,
    ].join('\n');
    bodyOverrides.set(idx, partial);
    const candidate = wrapWithNotice(renderKeptSections(sorted, kept, compacted, bodyOverrides), notice);
    if (fitsBudget(candidate, options)) {
      bestCandidate = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  if (bestCandidate !== null) {
    hardKeys.push(card.doc_key);
    return bestCandidate;
  }
  compacted[idx] = true;
  bodyOverrides.set(
    idx,
    `- _[WARNING: hard-invariant body compacted to summary-only to fit host budget — run pcos_inspect("${card.doc_key}")]_`
  );
  hardKeys.push(card.doc_key);
  const compactCand = wrapWithNotice(renderKeptSections(sorted, kept, compacted, bodyOverrides), notice);
  return fitsBudget(compactCand, options) ? compactCand : null;
}

/**
 * Render preference cards with priority-preserving budget trimming:
 * 1) compact largest `default-preference` bodies first,
 * 2) drop largest `default-preference` cards while preserving order,
 * 3) line-truncate/compact largest `hard-invariant` bodies with explicit warnings.
 */
export function renderPreferenceBlockWithBudget(
  cards: readonly PreferenceCard[],
  options?: PreferenceBudgetOptions
): RenderedBudgetBlock {
  if (cards.length === 0) {
    return { block: '', truncated: false, tokenEstimate: 0, charCount: 0, droppedCount: 0, compactedCount: 0 };
  }
  const sorted = sortPreferenceCards(cards);
  const full = wrapManagedSections(sorted.map((c) => renderCardSection(c, false)));
  if (fitsBudget(full, options)) return makeBudgetResult(full, false, 0, 0, false, []);

  const compacted = new Array<boolean>(sorted.length).fill(false);
  const kept = new Array<boolean>(sorted.length).fill(true);
  const bodyOverrides = new Map<number, string>();
  const bodySize = (c: PreferenceCard): number => Buffer.byteLength(normalizeLf(c.body).trim(), 'utf8');
  let compactedCount = 0;

  for (const idx of orderCandidateIndices(sorted, 'default-preference', bodySize)) {
    compacted[idx] = true;
    compactedCount += 1;
    const notice = buildNotice(compactedCount, 0, false);
    const candidate = wrapWithNotice(renderKeptSections(sorted, kept, compacted, bodyOverrides), notice);
    if (fitsBudget(candidate, options)) return makeBudgetResult(candidate, true, 0, compactedCount, false, []);
  }

  let droppedCount = 0;
  const compactSize = (c: PreferenceCard): number => Buffer.byteLength(renderCardSection(c, true), 'utf8');
  for (const idx of orderCandidateIndices(sorted, 'default-preference', compactSize)) {
    kept[idx] = false;
    droppedCount += 1;
    const notice = buildNotice(compactedCount, droppedCount, false);
    const candidate = wrapWithNotice(renderKeptSections(sorted, kept, compacted, bodyOverrides), notice);
    if (fitsBudget(candidate, options)) return makeBudgetResult(candidate, true, droppedCount, compactedCount, false, []);
  }

  let hardInvariantTruncated = false;
  const hardKeys: string[] = [];
  for (const idx of orderCandidateIndices(sorted, 'hard-invariant', bodySize)) {
    if (!kept[idx] || compacted[idx]) continue;
    compactedCount += 1;
    hardInvariantTruncated = true;
    const fitted = tryHardInvariantLineTrim(
      sorted, idx, kept, compacted, bodyOverrides, compactedCount, droppedCount, hardKeys, options
    );
    if (fitted !== null) {
      return makeBudgetResult(fitted, true, droppedCount, compactedCount, true, hardKeys);
    }
  }

  if (sorted.some((c) => c.policy_level === 'hard-invariant')) hardInvariantTruncated = true;
  const notice = buildNotice(compactedCount, droppedCount, hardInvariantTruncated);
  let block = wrapWithNotice(renderKeptSections(sorted, kept, compacted, bodyOverrides), notice);
  if (options?.maxChars !== undefined && block.length > options.maxChars) {
    block = truncateManagedBlockToChars(block, options.maxChars).block.trim();
  }
  if (options?.maxTokens !== undefined && block && estimatePreferenceTokens(block) > options.maxTokens) {
    block = truncateBlockToTokenBudget(block, options.maxTokens);
  }
  return makeBudgetResult(block, true, droppedCount, compactedCount, hardInvariantTruncated, hardKeys);
}
