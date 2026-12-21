const CJK_RUN_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const BOUNDARY_SPLIT_RE = /([a-zA-Z0-9]+)|([\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+)/g;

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
    if (ascii) {
      const lower = ascii.toLowerCase();
      if (lower.length >= 2) tokens.add(lower);
    } else if (cjk) {
      pushCjkBigrams(cjk, tokens);
    }
  }
  return [...tokens];
}

/**
 * Build query coverage units (ASCII tokens >= 2 chars + CJK overlapping bigrams).
 * Each contiguous CJK run emits bigrams; short single-char runs remain atomic.
 */
export function extractQueryCoverageUnits(query: string): string[] {
  const units = new Set<string>();
  const raw = query.trim();
  if (!raw) return [];
  BOUNDARY_SPLIT_RE.lastIndex = 0;
  for (const match of raw.matchAll(BOUNDARY_SPLIT_RE)) {
    const ascii = match[1];
    const cjk = match[2];
    if (ascii) {
      const lower = ascii.toLowerCase();
      if (lower.length >= 2) units.add(lower);
    } else if (cjk) {
      if (cjk.length <= 2) {
        units.add(cjk);
      } else {
        for (let i = 0; i <= cjk.length - 2; i += 1) {
          units.add(cjk.slice(i, i + 2));
        }
      }
    }
  }
  return [...units];
}

/**
 * Return space-delimited CJK bigram + boundary-split tokens for FTS5 `unicode61` indexing.
 */
export function buildCjkIndexAugmentation(text: string, maxTokens = 4000): string {
  const out = new Set<string>();
  CJK_RUN_RE.lastIndex = 0;
  if (!CJK_RUN_RE.test(text) && !/[a-zA-Z0-9][\u3400-\u9fff]|[\u3400-\u9fff][a-zA-Z0-9]/.test(text)) {
    return '';
  }
  BOUNDARY_SPLIT_RE.lastIndex = 0;
  for (const match of text.matchAll(BOUNDARY_SPLIT_RE)) {
    if (out.size >= maxTokens) break;
    const ascii = match[1];
    const cjk = match[2];
    if (ascii) {
      const lower = ascii.toLowerCase();
      if (lower.length >= 2) out.add(lower);
    } else if (cjk) {
      pushCjkBigrams(cjk, out);
    }
  }
  return [...out].join(' ');
}
