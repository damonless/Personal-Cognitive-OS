const MAX_SUGGESTIONS = 3;
const MIN_SUBSTRING_LEN = 3;
const REVERSE_CONTAIN_MIN_RATIO = 0.35;

interface ParsedToolId {
  readonly full: string;
  readonly prefix: string;
  readonly bare: string;
}

function splitToolId(raw: string): ParsedToolId {
  const full = raw.toLowerCase();
  const slashIdx = full.lastIndexOf('/');
  if (slashIdx === -1) {
    return { full, prefix: '', bare: full };
  }
  return {
    full,
    prefix: full.slice(0, slashIdx),
    bare: full.slice(slashIdx + 1),
  };
}

function damerauLevenshtein(a: string, b: string): number {
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i += 1) {
    const curr = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let dist = Math.min(
        (prev[j] ?? 0) + 1,
        (curr[j - 1] ?? 0) + 1,
        (prev[j - 1] ?? 0) + cost
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        dist = Math.min(dist, (prev2[j - 2] ?? 0) + 1);
      }
      curr.push(dist);
    }
    prev2 = prev;
    prev = curr;
  }
  return prev[b.length] ?? a.length;
}

function maxAllowedDistance(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen < MIN_SUBSTRING_LEN) return 0;
  return Math.min(3, Math.floor(maxLen * 0.4));
}

function scoreToolCandidate(query: ParsedToolId, candidateId: string): number {
  const candidate = splitToolId(candidateId);
  if (!candidate.bare) return -1;
  if (candidate.full === query.full) return 0;

  // Score by bare tool name so shared mount prefixes (e.g. ring0/ab vs ring0/cd)
  // never inflate similarity between unrelated tools; wide tier bands guarantee strict tier ordering.
  const prefixPenalty = query.prefix === candidate.prefix ? 0 : 1;
  if (candidate.bare === query.bare) {
    return 100 + prefixPenalty;
  }

  const bareDist = damerauLevenshtein(query.bare, candidate.bare);
  if (bareDist <= maxAllowedDistance(query.bare, candidate.bare)) {
    return 200 + bareDist * 2 + prefixPenalty;
  }

  if (query.bare.length >= MIN_SUBSTRING_LEN && candidate.bare.startsWith(query.bare)) {
    return 400 + Math.min(180, candidate.bare.length - query.bare.length) + prefixPenalty;
  }

  if (query.bare.length >= MIN_SUBSTRING_LEN && candidate.bare.includes(query.bare)) {
    return 600 + Math.min(180, candidate.bare.length - query.bare.length) + prefixPenalty;
  }

  if (
    candidate.bare.length >= MIN_SUBSTRING_LEN &&
    candidate.bare.length >= query.bare.length * REVERSE_CONTAIN_MIN_RATIO &&
    query.bare.includes(candidate.bare)
  ) {
    return 800 + Math.min(180, query.bare.length - candidate.bare.length) + prefixPenalty;
  }

  return -1;
}

/**
 * Return up to `limit` registered tool IDs closest to `toolId`, ordered by
 * match tier, distance, and lexicographic tool ID.
 */
export function suggestClosestToolIds(
  toolId: string,
  candidates: Iterable<string>,
  limit = MAX_SUGGESTIONS
): string[] {
  const query = splitToolId(toolId);
  if (!query.bare || limit <= 0) return [];

  const scored: Array<{ id: string; score: number }> = [];
  for (const id of candidates) {
    const score = scoreToolCandidate(query, id);
    if (score >= 0) scored.push({ id, score });
  }
  scored.sort((a, b) => a.score - b.score || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return scored.slice(0, limit).map((item) => item.id);
}

/**
 * Format a concise `Did you mean` suffix for `PCOS_ERR_NOT_FOUND` messages.
 */
export function formatToolSuggestionHint(
  toolId: string,
  candidates: Iterable<string>,
  limit = MAX_SUGGESTIONS
): string {
  const suggestions = suggestClosestToolIds(toolId, candidates, limit);
  return suggestions.length > 0 ? `. Did you mean: ${suggestions.join(', ')}?` : '';
}
