import { stripCaseAnchorLines } from './abstraction-scanner.js';

export const CLAUSE_STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'when', 'from', 'that', 'this',
  'must', 'always', 'never', 'use', 'rule', 'code', 'should',
  'into', 'than', 'then', 'each', 'have', 'been', 'which', 'their',
  'clause', 'step', 'item', 'check', 'ensure', 'verify',
  'before', 'after', 'only', 'first', 'second', 'third',
  'inputs', 'outputs',
]);

function isClauseStart(line: string): boolean {
  return /^\s*(?:(?:\(\d+\)|\d+[.)])|[-*+]|#{1,4})\s+/.test(line);
}

export function extractActionableClauses(text: string): string[] {
  if (!text) return [];
  const lines = stripCaseAnchorLines(text).split(/\r?\n/);
  const hasMarkers = lines.some((l) => isClauseStart(l));
  const clauses: string[] = [];
  let current: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      if (current.length > 0) {
        clauses.push(current.join(' ').trim());
        current = [];
      }
      continue;
    }
    if (hasMarkers && isClauseStart(rawLine)) {
      if (current.length > 0) clauses.push(current.join(' ').trim());
      current = [line];
    } else if (!hasMarkers || current.length > 0) {
      current.push(line);
    }
  }
  if (current.length > 0) clauses.push(current.join(' ').trim());

  if (!hasMarkers && clauses.length === 1 && clauses[0]) {
    const split = clauses[0]
      .split(/(?<=[.!?。；;])\s+|(?<=[。；])/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 6);
    if (split.length > 1) return split;
  }
  return clauses;
}

export function normalizeClauseText(clause: string): string {
  return clause
    .replace(/^\s*(?:#{1,6}\s+)?(?:[-*+]\s+)?(?:\(?\d+(?:\.\d+)*[.:)]?|(?:step|clause|item)\s+\d+[.:]?)\s*/i, '')
    .replace(/^\s*[-*+]\s+/, '')
    .replace(/[.,:;!?]+$/, '')
    .trim()
    .toLowerCase();
}

export function tokenizeClauseText(clause: string): Set<string> {
  const stripped = normalizeClauseText(clause);
  const tokens = new Set<string>();
  for (const w of stripped.match(/[a-z0-9_]+/g) ?? []) {
    if (!CLAUSE_STOP_WORDS.has(w) && !/^\d+$/.test(w)) tokens.add(w);
  }
  for (const run of stripped.match(/[\u4e00-\u9fff]+/g) ?? []) {
    if (run.length === 1) tokens.add(run);
    else for (let i = 0; i <= run.length - 2; i++) tokens.add(run.slice(i, i + 2));
  }
  return tokens;
}

export function calculateClauseSimilarity(
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>,
  textA: string,
  textB: string
): number {
  const normA = normalizeClauseText(textA);
  const normB = normalizeClauseText(textB);
  if (normA.length > 0 && normA === normB) return 1.0;
  if (tokensA.size === 0 || tokensB.size === 0) return 0.0;
  let shared = 0;
  for (const tok of tokensA) if (tokensB.has(tok)) shared += 1;
  return shared === 0 ? 0.0 : shared / (tokensA.size + tokensB.size - shared);
}

/**
 * Compare old and new rule clauses using greedy bipartite matching (threshold >= 0.40).
 */
export function compareRuleClauses(
  oldClauses: readonly string[],
  newClauses: readonly string[]
): { readonly removed: string[]; readonly preserved: string[]; readonly added: string[] } {
  const oldSet = oldClauses.map((text) => ({ text, tokens: tokenizeClauseText(text) }));
  const newSet = newClauses.map((text) => ({ text, tokens: tokenizeClauseText(text) }));
  const pairs: Array<{ oldIdx: number; newIdx: number; sim: number }> = [];

  for (let i = 0; i < oldSet.length; i++) {
    for (let j = 0; j < newSet.length; j++) {
      const sim = calculateClauseSimilarity(oldSet[i]!.tokens, newSet[j]!.tokens, oldSet[i]!.text, newSet[j]!.text);
      if (sim >= 0.4) pairs.push({ oldIdx: i, newIdx: j, sim });
    }
  }
  pairs.sort(
    (a, b) =>
      b.sim - a.sim ||
      Math.abs(a.oldIdx - a.newIdx) - Math.abs(b.oldIdx - b.newIdx) ||
      a.oldIdx - b.oldIdx ||
      a.newIdx - b.newIdx
  );

  const matchedOld = new Set<number>();
  const matchedNew = new Set<number>();
  for (const p of pairs) {
    if (!matchedOld.has(p.oldIdx) && !matchedNew.has(p.newIdx)) {
      matchedOld.add(p.oldIdx);
      matchedNew.add(p.newIdx);
    }
  }

  return {
    preserved: oldClauses.filter((_, i) => matchedOld.has(i)),
    removed: oldClauses.filter((_, i) => !matchedOld.has(i)),
    added: newClauses.filter((_, j) => !matchedNew.has(j)),
  };
}
