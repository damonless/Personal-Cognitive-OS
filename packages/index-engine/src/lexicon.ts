import {
  BASE_CANONICAL_ENTRIES,
  CORE_BILINGUAL_SYNONYMS,
  PROTECTED_STEM_WORDS,
} from './lexicon-data.js';

export interface PatternExpansionConfig {
  readonly pattern: string;
  readonly flags?: string;
  readonly tokens: readonly string[];
}

export interface DomainLexiconConfig {
  readonly synonyms?: Readonly<Record<string, readonly string[]>>;
  readonly pattern_expansions?: readonly PatternExpansionConfig[];
}

export interface CompiledPatternExpansion {
  readonly regex: RegExp;
  readonly tokens: readonly string[];
}

export interface CompiledLexicon {
  readonly synonyms: Readonly<Record<string, readonly string[]>>;
  readonly patternExpansions: readonly CompiledPatternExpansion[];
  readonly canonicalMap: ReadonlyMap<string, string>;
}

export interface NormalizedQuery {
  readonly raw: string;
  readonly rawTerms: readonly string[];
  readonly u61Tokens: readonly string[];
  readonly trigramTokens: readonly string[];
  readonly shortCjkTerms: readonly string[];
  readonly lexiconExpansions: readonly string[];
  readonly needsShortCjkFallback: boolean;
}

const CJK_SEQ_RE = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]+/g;
const HYPHENATED_DIGIT_TOKEN_RE = /^(?=.*\d)[a-z0-9]+(?:-[a-z0-9]+)+$/i;
const NESTED_QUANTIFIER_RE =
  /\([^()]*(?:[+*]|\{\d+,\d*\})[^()]*\)(?:[+*]|\{[2-9]\d*,?\d*\}|\{\d{2,},?\d*\})/;

function restoreSilentTrailingE(stem: string): string {
  if (/(?:ch|dg|lv|rv|iz|at|ut|et|ot|gl|pl|bl|tl|dl|kl|zl|ns|rs|rc|nc|rg|gur)$/.test(stem)) {
    return `${stem}e`;
  }
  return stem;
}

function stemSuffixIngOrEd(stemInput: string): string {
  let stem = stemInput;
  let collapsed = false;
  if (/([bdgmnprt])\1$/.test(stem) && !(stem.endsWith('dd') && stem.length <= 3)) {
    stem = stem.slice(0, -1);
    collapsed = true;
  }
  if (!collapsed && stem.length === 3 && /^[bcdfghjklmnpqrstvwxz][aeiouy][bcdfglmnprstvz]$/.test(stem)) {
    return `${stem}e`;
  }
  return collapsed ? stem : restoreSilentTrailingE(stem);
}

/**
 * Lightweight deterministic English stemmer for canonical lexicon lookup.
 */
export function stemEnglishToken(token: string): string {
  let w = String(token || '').trim().toLowerCase();
  if (!w || w.length < 4 || !/^[a-z]+$/.test(w) || PROTECTED_STEM_WORDS.has(w)) return w;
  if (/(?:ss|us|is|as|os)$/.test(w)) return w;
  if (w.endsWith('izations') && w.length > 10) w = w.slice(0, -1);
  else if (w.endsWith('ications') && w.length > 10) w = w.slice(0, -1);
  else if (w.endsWith('ations') && w.length > 8) w = w.slice(0, -1);
  if (w.endsWith('ization') && w.length > 9) return restoreSilentTrailingE(w.slice(0, -5));
  if (w.endsWith('ication') && w.length > 9) return `${w.slice(0, -7)}y`;
  if (/(?:at|ut|et)ion$/.test(w) && w.length > 7) return restoreSilentTrailingE(w.slice(0, -3));
  if (w.endsWith('ation') && w.length > 7) return restoreSilentTrailingE(w.slice(0, -5));
  if ((w.endsWith('ies') || w.endsWith('ied')) && w.length > 4) return `${w.slice(0, -3)}y`;
  if (w.endsWith('ing') && w.length >= 6) return stemSuffixIngOrEd(w.slice(0, -3));
  if (w.endsWith('ed') && w.length >= 5 && !w.endsWith('eed')) return stemSuffixIngOrEd(w.slice(0, -2));
  if (w.endsWith('es') && w.length >= 5) {
    const base = w.slice(0, -2);
    if (PROTECTED_STEM_WORDS.has(base) || /(?:ches|shes|xes|zes|sses)$/.test(w)) return base;
    return w.slice(0, -1);
  }
  return w.endsWith('s') && !w.endsWith('ss') && w.length >= 4 ? w.slice(0, -1) : w;
}

/**
 * Split camelCase, PascalCase, snake_case, and path delimiters into lowercase tokens.
 */
export function splitCompoundIdentifier(token: string): string[] {
  if (!token) return [];
  const rawSegments = token.split(/[_\-./\\#:@,;()[\]{}<>+=*&|!?'"`\s]+/);
  const result: string[] = [];
  const seen = new Set<string>();
  for (const seg of rawSegments) {
    if (!seg) continue;
    if (/^0x[0-9a-f]+$/i.test(seg)) {
      const hex = seg.toLowerCase();
      if (hex.length >= 2 && !seen.has(hex)) {
        seen.add(hex);
        result.push(hex);
      }
      continue;
    }
    const spaced = seg
      .replace(/([a-z])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .replace(/([0-9])([A-Z][a-z])/g, '$1 $2');
    for (const part of spaced.split(' ')) {
      const lower = part.toLowerCase();
      if (lower.length >= 2 && !seen.has(lower)) {
        seen.add(lower);
        result.push(lower);
      }
    }
  }
  return result;
}

function compilePatternExpansions(configs: readonly PatternExpansionConfig[] | undefined): CompiledPatternExpansion[] {
  const out: CompiledPatternExpansion[] = [];
  for (const item of configs ?? []) {
    if (!item || typeof item.pattern !== 'string' || !Array.isArray(item.tokens)) continue;
    if (item.pattern.length > 160 || NESTED_QUANTIFIER_RE.test(item.pattern)) continue;
    try {
      const flags = typeof item.flags === 'string' ? item.flags.replace(/[gy]/g, '') : undefined;
      out.push({ regex: new RegExp(item.pattern, flags), tokens: [...item.tokens] });
    } catch {
      // skip invalid regex pattern
    }
  }
  return out;
}

/**
 * Compile built-in bilingual software/domain synonyms with optional custom overrides.
 */
export function compileLexiconConfig(config?: DomainLexiconConfig): CompiledLexicon {
  const synonyms: Record<string, string[]> = {};
  for (const [k, list] of Object.entries(CORE_BILINGUAL_SYNONYMS)) {
    synonyms[k.toLowerCase()] = list.map((s) => s.toLowerCase());
  }
  const canonicalMap = new Map<string, string>(BASE_CANONICAL_ENTRIES);
  for (const [k, list] of Object.entries(config?.synonyms ?? {})) {
    if (!Array.isArray(list)) continue;
    const lk = k.toLowerCase();
    const cleaned = list.map((v) => String(v).toLowerCase()).filter(Boolean);
    synonyms[lk] = [...new Set([...(synonyms[lk] ?? []), ...cleaned])];
    if (!canonicalMap.has(lk)) canonicalMap.set(lk, lk);
  }
  return {
    synonyms,
    patternExpansions: compilePatternExpansions(config?.pattern_expansions),
    canonicalMap,
  };
}

export const DEFAULT_LEXICON: CompiledLexicon = compileLexiconConfig();

function addSynonymsFor(term: string, lexicon: CompiledLexicon, out: Set<string>): void {
  const lower = term.toLowerCase();
  const direct = lexicon.synonyms[lower];
  if (direct) {
    for (const s of direct) out.add(s);
  }
  const root = lexicon.canonicalMap.get(lower) ?? lexicon.canonicalMap.get(stemEnglishToken(lower));
  if (root) {
    out.add(root);
    for (const s of lexicon.synonyms[root] ?? []) out.add(s);
  }
}

/**
 * Return direct whole-term synonyms (plus canonical root expansion) without splitting compounds.
 */
export function getDirectTermSynonyms(term: string, lexicon: CompiledLexicon = DEFAULT_LEXICON): string[] {
  const lower = term.trim().toLowerCase();
  if (!lower) return [];
  const out = new Set<string>();
  addSynonymsFor(lower, lexicon, out);
  out.delete(lower);
  return [...out];
}

/**
 * Return lexicon expansions for a single query term without splitting hyphenated-digit IDs (e.g. `ring-0`).
 */
export function getTermExpansions(term: string, lexicon: CompiledLexicon = DEFAULT_LEXICON): string[] {
  const lower = term.trim().toLowerCase();
  if (!lower) return [];
  const out = new Set<string>();
  if (!HYPHENATED_DIGIT_TOKEN_RE.test(term)) {
    for (const part of splitCompoundIdentifier(term)) {
      out.add(part);
      addSynonymsFor(part, lexicon, out);
    }
  }
  addSynonymsFor(lower, lexicon, out);
  out.delete(lower);
  return [...out];
}

/**
 * Normalize a user query into FTS5 `unicode61`, `trigram`, `<3` CJK, and bilingual terms.
 */
export function normalizeQuery(rawQuery: string, lexicon: CompiledLexicon = DEFAULT_LEXICON): NormalizedQuery {
  const raw = rawQuery.trim();
  const rawTerms = raw ? raw.split(/\s+/).filter(Boolean) : [];
  const u61Set = new Set<string>();
  const triSet = new Set<string>();
  const shortCjkSet = new Set<string>();
  const expansionSet = new Set<string>();

  for (const term of rawTerms) {
    const lower = term.toLowerCase();
    u61Set.add(lower);
    if (lower.length >= 3) triSet.add(lower);
    for (const seq of lower.match(CJK_SEQ_RE) ?? []) {
      if (seq.length < 3) shortCjkSet.add(seq);
      else triSet.add(seq);
    }
    if (!HYPHENATED_DIGIT_TOKEN_RE.test(term)) {
      for (const part of splitCompoundIdentifier(term)) {
        expansionSet.add(part);
        addSynonymsFor(part, lexicon, expansionSet);
      }
    }
    addSynonymsFor(lower, lexicon, expansionSet);
  }
  for (const pe of lexicon.patternExpansions) {
    if (pe.regex.test(raw)) {
      for (const tok of pe.tokens) expansionSet.add(tok.toLowerCase());
    }
  }
  for (const base of u61Set) expansionSet.delete(base);

  return {
    raw,
    rawTerms,
    u61Tokens: [...u61Set],
    trigramTokens: [...triSet],
    shortCjkTerms: [...shortCjkSet],
    lexiconExpansions: [...expansionSet],
    needsShortCjkFallback: shortCjkSet.size > 0 || (raw.length > 0 && raw.length < 3),
  };
}
