import type { PreferenceCard } from '@pcos/contracts';

export const PCOS_MARKER_BEGIN = '<!-- PCOS-MANAGED-BEGIN -->';
export const PCOS_MARKER_END = '<!-- PCOS-MANAGED-END -->';
export const WINDSURF_MAX_CHARS = 6000;

export type MarkerBlockLocation =
  | { readonly status: 'none' }
  | { readonly status: 'malformed'; readonly reason: string }
  | { readonly status: 'paired'; readonly startIdx: number; readonly endIdx: number };

export interface UpsertManagedResult {
  readonly content: string;
  readonly status: 'updated' | 'unchanged' | 'removed' | 'malformed';
}

export interface RemoveManagedResult {
  readonly content: string;
  readonly removed: boolean;
  readonly malformed: boolean;
}

export interface TruncateManagedResult {
  readonly block: string;
  readonly truncated: boolean;
}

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
}

export function estimatePreferenceTokens(text: string): number {
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

function normalizeLf(text: string): string {
  return text.replace(/\r\n/g, '\n');
}

/**
 * Locate paired `<!-- PCOS-MANAGED-BEGIN --> ... <!-- PCOS-MANAGED-END -->` markers.
 */
export function findManagedMarkerBlock(content: string): MarkerBlockLocation {
  const startIdx = content.indexOf(PCOS_MARKER_BEGIN);
  const firstEndIdx = content.indexOf(PCOS_MARKER_END);
  if (startIdx === -1 && firstEndIdx === -1) {
    return { status: 'none' };
  }
  if (startIdx === -1) {
    return { status: 'malformed', reason: 'orphan_end_marker' };
  }
  if (firstEndIdx !== -1 && firstEndIdx < startIdx) {
    return { status: 'malformed', reason: 'end_before_begin' };
  }
  const searchFrom = startIdx + PCOS_MARKER_BEGIN.length;
  const endIdx = content.indexOf(PCOS_MARKER_END, searchFrom);
  if (endIdx === -1) {
    return { status: 'malformed', reason: 'missing_end_marker' };
  }
  const nestedStart = content.indexOf(PCOS_MARKER_BEGIN, searchFrom);
  if (nestedStart !== -1 && nestedStart < endIdx) {
    return { status: 'malformed', reason: 'nested_begin_marker' };
  }
  const afterClose = endIdx + PCOS_MARKER_END.length;
  if (
    content.indexOf(PCOS_MARKER_BEGIN, afterClose) !== -1 ||
    content.indexOf(PCOS_MARKER_END, afterClose) !== -1
  ) {
    return { status: 'malformed', reason: 'duplicate_markers' };
  }
  return { status: 'paired', startIdx, endIdx };
}

function sortPreferenceCards(cards: readonly PreferenceCard[]): PreferenceCard[] {
  return [...cards].sort((a, b) => {
    if (a.policy_level !== b.policy_level) {
      return a.policy_level === 'hard-invariant' ? -1 : 1;
    }
    return a.doc_key.localeCompare(b.doc_key);
  });
}

function renderCardSection(card: PreferenceCard, compactBody = false): string {
  const lines = [
    `### [${card.policy_level}] ${card.title} (\`${card.doc_key}\`)`,
    `- Summary: ${card.summary.trim()}`,
  ];
  const body = compactBody ? '' : normalizeLf(card.body).trim();
  if (body) {
    lines.push(body);
  }
  return lines.join('\n');
}

function wrapManagedSections(sections: readonly string[], notice?: string): string {
  const parts = [PCOS_MARKER_BEGIN, '## PCOS Managed Preferences', '', sections.join('\n\n')];
  if (notice) {
    parts.push('', notice);
  }
  parts.push(PCOS_MARKER_END);
  return parts.join('\n');
}

/**
 * Deterministically render preference cards into a PCOS-managed Markdown block.
 */
export function renderPreferenceBlock(cards: readonly PreferenceCard[]): string {
  if (cards.length === 0) return '';
  const sorted = sortPreferenceCards(cards);
  const sections = sorted.map((card) => renderCardSection(card, false));
  return wrapManagedSections(sections);
}

/**
 * Remove the PCOS-managed marker block while preserving surrounding human content.
 */
export function removeManagedBlock(existingContent: string): RemoveManagedResult {
  const normalized = normalizeLf(existingContent);
  const markers = findManagedMarkerBlock(normalized);
  if (markers.status === 'malformed') {
    return { content: existingContent, removed: false, malformed: true };
  }
  if (markers.status === 'none') {
    return { content: existingContent, removed: false, malformed: false };
  }
  const before = normalized.slice(0, markers.startIdx).trimEnd();
  const after = normalized.slice(markers.endIdx + PCOS_MARKER_END.length).trimStart();
  const combined = [before, after].filter(Boolean).join('\n\n');
  const next = combined ? `${combined}\n` : '';
  return { content: next, removed: next !== existingContent, malformed: false };
}

/**
 * Idempotently upsert or clean a PCOS-managed block inside host instructions.
 */
export function upsertManagedBlock(existingContent: string, managedBlock: string): UpsertManagedResult {
  const normalized = normalizeLf(existingContent);
  const markers = findManagedMarkerBlock(normalized);
  if (markers.status === 'malformed') {
    return { content: existingContent, status: 'malformed' };
  }
  const trimmedBlock = normalizeLf(managedBlock).trim();
  if (!trimmedBlock) {
    const cleaned = removeManagedBlock(existingContent);
    return {
      content: cleaned.content,
      status: cleaned.removed ? 'removed' : 'unchanged',
    };
  }
  let next: string;
  if (markers.status === 'paired') {
    const before = normalized.slice(0, markers.startIdx).trimEnd();
    const after = normalized.slice(markers.endIdx + PCOS_MARKER_END.length).trimStart();
    next = `${[before, trimmedBlock, after].filter(Boolean).join('\n\n')}\n`;
  } else if (!normalized.trim()) {
    next = `${trimmedBlock}\n`;
  } else {
    next = `${normalized.trimEnd()}\n\n${trimmedBlock}\n`;
  }
  return {
    content: next,
    status: next === existingContent ? 'unchanged' : 'updated',
  };
}

/**
 * Truncate a managed block on a clean line boundary while keeping BEGIN/END markers intact.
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
  if (maxChars < minWrapper.length) {
    return { block: '', truncated: true };
  }
  const suffix = `\n...(truncated to fit ${maxChars}-char limit)\n${PCOS_MARKER_END}\n`;
  const available = maxChars - suffix.length;
  if (available <= PCOS_MARKER_BEGIN.length) {
    const compact = `${minWrapper}\n`;
    return { block: compact.length <= maxChars ? compact : minWrapper, truncated: true };
  }
  let head = trimmed.slice(0, available);
  const lastNewline = head.lastIndexOf('\n');
  if (lastNewline > PCOS_MARKER_BEGIN.length + 10) {
    head = head.slice(0, lastNewline);
  }
  return { block: `${head.trimEnd()}${suffix}`, truncated: true };
}

function fitsBudget(text: string, opts?: PreferenceBudgetOptions): boolean {
  const trimmedLen = text.trim().length;
  if (opts?.maxChars !== undefined && trimmedLen > opts.maxChars) {
    return false;
  }
  if (opts?.maxTokens !== undefined && estimatePreferenceTokens(text) > opts.maxTokens) {
    return false;
  }
  return true;
}

function truncateBlockToTokenBudget(managedBlock: string, maxTokens: number): string {
  const normalized = normalizeLf(managedBlock).trim();
  if (!normalized || estimatePreferenceTokens(normalized) <= maxTokens) {
    return normalized;
  }
  const minWrapper = `${PCOS_MARKER_BEGIN}\n${PCOS_MARKER_END}`;
  if (estimatePreferenceTokens(`${minWrapper}\n`) > maxTokens) {
    return '';
  }
  const suffix = `\n...(truncated to fit ${maxTokens}-token limit)\n${PCOS_MARKER_END}`;
  let low = PCOS_MARKER_BEGIN.length;
  let high = normalized.length;
  let best = minWrapper;
  while (low <= high) {
    const mid = (low + high) >> 1;
    let head = normalized.slice(0, mid);
    const lastNewline = head.lastIndexOf('\n');
    if (lastNewline > PCOS_MARKER_BEGIN.length + 10) {
      head = head.slice(0, lastNewline);
    }
    const candidate = `${head.trimEnd()}${suffix}`;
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
    if (card.policy_level === policyLevel && measure(card) > 0) {
      indices.push(i);
    }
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
  compacted: readonly boolean[]
): string[] {
  const out: string[] = [];
  for (let i = 0; i < sorted.length; i += 1) {
    if (kept[i]) out.push(renderCardSection(sorted[i]!, compacted[i]));
  }
  return out;
}

/**
 * Render preference cards with priority-preserving budget trimming:
 * 1) compact largest `default-preference` bodies first,
 * 2) drop largest `default-preference` cards while preserving order,
 * 3) compact largest `hard-invariant` bodies and truncate on clean line boundaries.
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
  if (fitsBudget(full, options)) {
    return {
      block: full,
      truncated: false,
      tokenEstimate: estimatePreferenceTokens(full),
      charCount: full.length,
      droppedCount: 0,
      compactedCount: 0,
    };
  }

  const compacted = new Array<boolean>(sorted.length).fill(false);
  const kept = new Array<boolean>(sorted.length).fill(true);
  let compactedCount = 0;

  // Cascade 1: compact largest default-preference bodies first (preserving short operational rules)
  const bodySize = (c: PreferenceCard): number => Buffer.byteLength(normalizeLf(c.body).trim(), 'utf8');
  for (const idx of orderCandidateIndices(sorted, 'default-preference', bodySize)) {
    compacted[idx] = true;
    compactedCount += 1;
    const candidate = wrapManagedSections(renderKeptSections(sorted, kept, compacted));
    if (fitsBudget(candidate, options)) {
      return {
        block: candidate,
        truncated: true,
        tokenEstimate: estimatePreferenceTokens(candidate),
        charCount: candidate.length,
        droppedCount: 0,
        compactedCount,
      };
    }
  }

  // Cascade 2: drop largest default-preference cards while keeping stable doc_key ordering
  let droppedCount = 0;
  const compactSize = (c: PreferenceCard): number => Buffer.byteLength(renderCardSection(c, true), 'utf8');
  for (const idx of orderCandidateIndices(sorted, 'default-preference', compactSize)) {
    kept[idx] = false;
    droppedCount += 1;
    const notice = `_... (trimmed ${droppedCount} lower-priority card(s) to fit host budget)_`;
    const keptSections = renderKeptSections(sorted, kept, compacted);
    const candidate =
      keptSections.length > 0
        ? wrapManagedSections(keptSections, notice)
        : [PCOS_MARKER_BEGIN, '## PCOS Managed Preferences', '', notice, PCOS_MARKER_END].join('\n');
    if (fitsBudget(candidate, options)) {
      return {
        block: candidate,
        truncated: true,
        tokenEstimate: estimatePreferenceTokens(candidate),
        charCount: candidate.length,
        droppedCount,
        compactedCount,
      };
    }
  }

  // Cascade 3: compact largest hard-invariant bodies, then line-truncate
  for (const idx of orderCandidateIndices(sorted, 'hard-invariant', bodySize)) {
    if (!kept[idx] || compacted[idx]) continue;
    compacted[idx] = true;
    compactedCount += 1;
    const notice =
      droppedCount > 0 ? `_... (trimmed ${droppedCount} lower-priority card(s) to fit host budget)_` : undefined;
    const candidate = wrapManagedSections(renderKeptSections(sorted, kept, compacted), notice);
    if (fitsBudget(candidate, options)) {
      return {
        block: candidate,
        truncated: true,
        tokenEstimate: estimatePreferenceTokens(candidate),
        charCount: candidate.length,
        droppedCount,
        compactedCount,
      };
    }
  }

  const notice =
    droppedCount > 0 ? `_... (trimmed ${droppedCount} lower-priority card(s) to fit host budget)_` : undefined;
  let block = wrapManagedSections(renderKeptSections(sorted, kept, compacted), notice);
  if (options?.maxChars !== undefined && block.length > options.maxChars) {
    block = truncateManagedBlockToChars(block, options.maxChars).block.trim();
  }
  if (options?.maxTokens !== undefined && block && estimatePreferenceTokens(block) > options.maxTokens) {
    block = truncateBlockToTokenBudget(block, options.maxTokens);
  }
  return {
    block,
    truncated: true,
    tokenEstimate: block ? estimatePreferenceTokens(block) : 0,
    charCount: block.length,
    droppedCount,
    compactedCount,
  };
}
