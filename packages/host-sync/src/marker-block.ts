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

/**
 * Deterministically render preference cards into a PCOS-managed Markdown block.
 */
export function renderPreferenceBlock(cards: readonly PreferenceCard[]): string {
  if (cards.length === 0) return '';
  const sorted = sortPreferenceCards(cards);
  const sections = sorted.map((card) => {
    const lines = [
      `### [${card.policy_level}] ${card.title} (\`${card.doc_key}\`)`,
      `- Summary: ${card.summary.trim()}`,
    ];
    const body = normalizeLf(card.body).trim();
    if (body) {
      lines.push(body);
    }
    return lines.join('\n');
  });
  return [
    PCOS_MARKER_BEGIN,
    '## PCOS Managed Preferences',
    '',
    sections.join('\n\n'),
    PCOS_MARKER_END,
  ].join('\n');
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
