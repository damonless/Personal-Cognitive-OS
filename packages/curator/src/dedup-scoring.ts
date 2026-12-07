const HTML_TAG_RE = /<[^>]+>/g;
const TABLE_SEP_RE = /\|(?:\s*:?-+:?\s*\|)+/g;
const TRIM_EDGE_SEP_RE = /^[\s\-_·—:：()（）【】[\].,/|]+|[\s\-_·—:：()（）【】[\].,/|]+$/gu;
const GENERIC_TITLE_PREFIX_RE = /^(?:【[^】]+】|\[[^\]]+\])\s*/u;
const VERSION_OR_MODEL_TOKEN_RE = /^(?:v\d+(?:[._-]\d+)*|\d+(?:[._-]\d+)+|\d+[a-z]{1,4}|[a-z]\d+(?:[._-]\d+)*|\d{2,4})$/i;

export interface DedupCandidateInput {
  readonly title: string;
  readonly summary: string;
  readonly body: string;
}

/**
 * Strip HTML tags and Markdown table delimiters that otherwise inflate template overlap scores.
 */
export function stripBoilerplateMarkup(text: string): string {
  return text.replace(HTML_TAG_RE, ' ').replace(TABLE_SEP_RE, ' ').replace(/\|/g, ' ');
}

/**
 * Word-boundary tokenization without CJK bigram splitting (avoids high false-positive rates on Chinese titles).
 */
export function tokenizeSemantic(text: string): Set<string> {
  return new Set(
    stripBoilerplateMarkup(text)
      .toLowerCase()
      .split(/[^a-z0-9\u4e00-\u9fff]+/u)
      .filter((t) => t.length >= 2)
  );
}

export function jaccardSet(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter += 1;
  return inter / (a.size + b.size - inter);
}

function extractTitleTokens(title: string): Set<string> {
  const cleaned = title.trim().replace(GENERIC_TITLE_PREFIX_RE, '').toLowerCase();
  const matches = cleaned.match(/v\d+(?:[._-]\d+)*|\d+(?:[._-]\d+)+|[a-z0-9]+|[\u4e00-\u9fff]+/gu) ?? [];
  return new Set(matches);
}

function longestCommonPrefixLen(a: string, b: string): number {
  const max = Math.min(a.length, b.length);
  let i = 0;
  while (i < max && a[i] === b[i]) i += 1;
  return i;
}

function longestCommonSuffixLen(a: string, b: string, prefixLen: number): number {
  const max = Math.min(a.length - prefixLen, b.length - prefixLen);
  let i = 0;
  while (i < max && a[a.length - 1 - i] === b[b.length - 1 - i]) i += 1;
  return i;
}

/**
 * Detect whether two titles differ by explicit version/revision/model tokens (e.g. V1.23 vs V1.32, MODEL-3A vs V1-28).
 */
export function hasDistinctVersionOrModelQualifier(titleA: string, titleB: string): boolean {
  const toksA = extractTitleTokens(titleA);
  const toksB = extractTitleTokens(titleB);
  const onlyA = [...toksA].filter((t) => !toksB.has(t));
  const onlyB = [...toksB].filter((t) => !toksA.has(t));
  if (onlyA.length === 0 && onlyB.length === 0) return false;
  const hasVmA = onlyA.some((t) => VERSION_OR_MODEL_TOKEN_RE.test(t));
  const hasVmB = onlyB.some((t) => VERSION_OR_MODEL_TOKEN_RE.test(t));
  return hasVmA && hasVmB;
}

/**
 * Detect whether two titles share a template prefix/suffix while carrying distinct distinguishing qualifiers
 * (such as different customer names, sub-model codes, or document subjects).
 */
export function hasDisjointTitleQualifier(titleA: string, titleB: string): boolean {
  const a = titleA.trim().replace(GENERIC_TITLE_PREFIX_RE, '').toLowerCase();
  const b = titleB.trim().replace(GENERIC_TITLE_PREFIX_RE, '').toLowerCase();
  if (!a || !b || a === b) return false;

  const pLen = longestCommonPrefixLen(a, b);
  const sLen = longestCommonSuffixLen(a, b, pLen);
  const remA = a.slice(pLen, a.length - sLen).replace(TRIM_EDGE_SEP_RE, '');
  const remB = b.slice(pLen, b.length - sLen).replace(TRIM_EDGE_SEP_RE, '');

  if ((!remA && remB.length >= 2) || (!remB && remA.length >= 2)) {
    return true;
  }
  const toksA = extractTitleTokens(titleA);
  const toksB = extractTitleTokens(titleB);
  const onlyA = [...toksA].filter((t) => !toksB.has(t));
  const onlyB = [...toksB].filter((t) => !toksA.has(t));
  return onlyA.length > 0 && onlyB.length > 0;
}

/**
 * Evaluate semantic overlap between two non-identical cards while suppressing template-sibling false positives.
 */
export function evaluateSemanticOverlap(
  a: DedupCandidateInput,
  b: DedupCandidateInput,
  metaTokensA: ReadonlySet<string>,
  metaTokensB: ReadonlySet<string>
): { readonly matched: boolean; readonly similarity: number } {
  const metaSim = jaccardSet(metaTokensA, metaTokensB);
  if (metaSim < 0.72) return { matched: false, similarity: metaSim };

  // Distinct versioned or model-specific specs (bodies already differ; exact_sha256 ran earlier)
  if (hasDistinctVersionOrModelQualifier(a.title, b.title)) {
    return { matched: false, similarity: Number(metaSim.toFixed(3)) };
  }

  if (!hasDisjointTitleQualifier(a.title, b.title)) {
    return { matched: true, similarity: Number(metaSim.toFixed(3)) };
  }

  // Distinct title qualifiers (e.g., different customer/doc name): confirm with actual body overlap.
  const bodyTokensA = tokenizeSemantic(a.body.slice(0, 4000));
  const bodyTokensB = tokenizeSemantic(b.body.slice(0, 4000));
  const bodySim = jaccardSet(bodyTokensA, bodyTokensB);
  if (bodySim >= 0.75) {
    return { matched: true, similarity: Number(Math.min(metaSim, bodySim).toFixed(3)) };
  }
  return { matched: false, similarity: Number(bodySim.toFixed(3)) };
}
