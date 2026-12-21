const CJK_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const BOUNDARY_SPLIT_RE = /([a-zA-Z0-9]+(?:-[a-zA-Z0-9]+)*)|([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)/g;
const CJK_CONNECTOR_SPLIT_RE = /[的了与和及]+/;

export type QuerySegment =
  | { readonly kind: 'ascii'; readonly value: string }
  | { readonly kind: 'cjk'; readonly value: string };

function pushAsciiToken(ascii: string, out: Set<string>): void {
  const lower = ascii.toLowerCase();
  if (!lower.includes('-')) {
    if (lower.length >= 2) out.add(lower);
    return;
  }
  const parts = lower.split('-').filter(Boolean);
  if (parts.some((p) => /\d/.test(p) || p.length === 1)) {
    if (lower.length >= 2) out.add(lower);
    return;
  }
  for (const p of parts) {
    if (p.length >= 2) out.add(p);
  }
}

function pushCjkBigrams(run: string, out: Set<string>): void {
  if (run.length <= 2) {
    if (run.length >= 1) out.add(run);
    return;
  }
  for (let i = 0; i <= run.length - 2; i += 1) {
    out.add(run.slice(i, i + 2));
  }
}

/**
 * Split multi-word CJK query runs on grammatical connectors when all resulting parts have >= 2 chars.
 */
export function splitQueryCjkSubruns(cjk: string): string[] {
  if (cjk.length <= 2 || !CJK_CONNECTOR_SPLIT_RE.test(cjk)) return cjk ? [cjk] : [];
  const parts = cjk.split(CJK_CONNECTOR_SPLIT_RE).filter(Boolean);
  return parts.length >= 2 && parts.every((p) => p.length >= 2) ? parts : [cjk];
}

/**
 * Extract structured ASCII and connector-split CJK segments from a query string.
 */
export function extractQuerySegments(query: string): QuerySegment[] {
  const raw = query.trim();
  if (!raw) return [];
  const segments: QuerySegment[] = [];
  const seen = new Set<string>();
  const addSeg = (kind: 'ascii' | 'cjk', value: string): void => {
    const key = `${kind}:${value}`;
    if (seen.has(key)) return;
    seen.add(key);
    segments.push({ kind, value });
  };
  BOUNDARY_SPLIT_RE.lastIndex = 0;
  for (const match of raw.matchAll(BOUNDARY_SPLIT_RE)) {
    const ascii = match[1];
    const cjk = match[2];
    if (ascii) {
      const asciiOut = new Set<string>();
      pushAsciiToken(ascii, asciiOut);
      for (const tok of asciiOut) addSeg('ascii', tok);
    } else if (cjk) {
      for (const sub of splitQueryCjkSubruns(cjk)) addSeg('cjk', sub);
    }
  }
  return segments;
}

/**
 * Compute character coverage ratio of a CJK query run against `haystack` using 2-char bigrams.
 */
export function computeCjkRunCharCoverage(haystack: string, run: string): number {
  if (!run) return 1;
  if (run.length <= 2) return haystack.includes(run) ? 1 : 0;
  const covered = new Array<boolean>(run.length).fill(false);
  for (let i = 0; i <= run.length - 2; i += 1) {
    if (haystack.includes(run.slice(i, i + 2))) {
      covered[i] = true;
      covered[i + 1] = true;
    }
  }
  let count = 0;
  for (const flag of covered) {
    if (flag) count += 1;
  }
  return count / run.length;
}

/**
 * Emit non-overlapping stride-2 CJK pairs (plus tail pair when odd) for strict FTS5 `AND` matching.
 */
export function extractCjkAndTokens(query: string): string[] {
  const out = new Set<string>();
  for (const seg of extractQuerySegments(query)) {
    if (seg.kind === 'ascii') {
      out.add(seg.value);
      continue;
    }
    const run = seg.value;
    if (run.length <= 2) {
      out.add(run);
    } else if (run.length === 3) {
      out.add(run.slice(0, 2));
      out.add(run.slice(1, 3));
    } else {
      for (let i = 0; i + 2 <= run.length; i += 2) out.add(run.slice(i, i + 2));
      if (run.length % 2 === 1) out.add(run.slice(run.length - 2));
    }
  }
  return [...out];
}

/**
 * Split ASCII<->CJK boundaries and emit overlapping 2-char CJK bigrams so FTS5 unicode61
 * matches short Chinese terms and mixed tokens like `"fooMSbar"` or compound phrases.
 */
export function expandCjkBigramTokens(text: string): string[] {
  if (!text) return [];
  const tokens = new Set<string>();
  BOUNDARY_SPLIT_RE.lastIndex = 0;
  for (const match of text.matchAll(BOUNDARY_SPLIT_RE)) {
    const ascii = match[1];
    const cjk = match[2];
    if (ascii) pushAsciiToken(ascii, tokens);
    else if (cjk) pushCjkBigrams(cjk, tokens);
  }
  return [...tokens];
}

/**
 * Expand query segments into FTS5 `OR` fallback tokens without cross-connector bogus bigrams.
 */
export function expandQueryCjkTokens(query: string): string[] {
  const tokens = new Set<string>();
  for (const seg of extractQuerySegments(query)) {
    if (seg.kind === 'ascii') tokens.add(seg.value);
    else pushCjkBigrams(seg.value, tokens);
  }
  return [...tokens];
}

/**
 * Build query coverage units (ASCII tokens >= 2 chars + CJK overlapping bigrams per subrun).
 */
export function extractQueryCoverageUnits(query: string): string[] {
  return expandQueryCjkTokens(query);
}

/**
 * Return space-delimited CJK bigram + boundary-split tokens for FTS5 `unicode61` indexing.
 */
export function buildCjkIndexAugmentation(text: string, maxTokens = 4000): string {
  const out = new Set<string>();
  CJK_RUN_RE.lastIndex = 0;
  if (
    !CJK_RUN_RE.test(text) &&
    !/[a-zA-Z0-9][\u3400-\u9fff]|[\u3400-\u9fff][a-zA-Z0-9]/.test(text) &&
    !/[a-zA-Z]+-\d+/.test(text)
  ) {
    return '';
  }
  BOUNDARY_SPLIT_RE.lastIndex = 0;
  for (const match of text.matchAll(BOUNDARY_SPLIT_RE)) {
    if (out.size >= maxTokens) break;
    const ascii = match[1];
    const cjk = match[2];
    if (ascii) pushAsciiToken(ascii, out);
    else if (cjk) pushCjkBigrams(cjk, out);
  }
  return [...out].join(' ');
}
