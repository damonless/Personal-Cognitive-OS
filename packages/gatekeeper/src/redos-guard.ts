import { extractFencedBlocksWithLang, extractInlineCodeSpans } from './security-patterns.js';
import type { GateExecutionContext } from './types.js';

const NON_ASCII_SENTINEL = 128;

interface RegexAtom {
  readonly chars: Set<number>;
  readonly optional: boolean;
}

export interface ExtractedRegexCandidate {
  readonly pattern: string;
  readonly flags?: string;
  readonly source: string;
}

function addCharWithCase(set: Set<number>, code: number): void {
  set.add(code);
  if (code >= 65 && code <= 90) set.add(code + 32);
  else if (code >= 97 && code <= 122) set.add(code - 32);
}

function addEscapedClassChars(esc: string, target: Set<number>): boolean {
  if (esc === 'd') {
    for (let c = 48; c <= 57; c++) target.add(c);
    return false;
  }
  if (esc === 'D') {
    for (let c = 0; c < 128; c++) if (c < 48 || c > 57) target.add(c);
    return true;
  }
  if (esc === 'w') {
    for (let c = 48; c <= 57; c++) target.add(c);
    for (let c = 65; c <= 90; c++) target.add(c);
    for (let c = 97; c <= 122; c++) target.add(c);
    target.add(95);
    return false;
  }
  if (esc === 'W') {
    for (let c = 0; c < 128; c++) {
      if (!((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95)) {
        target.add(c);
      }
    }
    return true;
  }
  if (esc === 's') {
    [32, 9, 10, 13, 12, 11].forEach((c) => target.add(c));
    return false;
  }
  if (esc === 'S') {
    for (let c = 0; c < 128; c++) if (![32, 9, 10, 13, 12, 11].includes(c)) target.add(c);
    return true;
  }
  if (esc === 'n') target.add(10);
  else if (esc === 'r') target.add(13);
  else if (esc === 't') target.add(9);
  else addCharWithCase(target, esc.charCodeAt(0));
  return false;
}

function parseCharClass(raw: string): Set<number> {
  const isNegated = raw.startsWith('^');
  const inner = isNegated ? raw.slice(1) : raw;
  const positive = new Set<number>();
  let hasSentinel = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i] ?? '';
    if (ch === '\\' && i + 1 < inner.length) {
      i++;
      if (addEscapedClassChars(inner[i] ?? '', positive)) hasSentinel = true;
    } else if (i + 2 < inner.length && inner[i + 1] === '-' && inner[i + 2] !== ']') {
      const a = ch.charCodeAt(0);
      const b = (inner[i + 2] ?? ch).charCodeAt(0);
      for (let c = Math.min(a, b); c <= Math.max(a, b); c++) addCharWithCase(positive, c);
      i += 2;
    } else {
      addCharWithCase(positive, ch.charCodeAt(0));
    }
  }
  const result = new Set<number>();
  if (isNegated) {
    result.add(NON_ASCII_SENTINEL);
    for (let c = 0; c < 128; c++) if (!positive.has(c)) result.add(c);
  } else {
    for (const c of positive) result.add(c);
    if (hasSentinel) result.add(NON_ASCII_SENTINEL);
  }
  return result;
}

function splitBranches(pattern: string): string[] {
  let inClass = false;
  let parenDepth = 0;
  const branches: string[] = [];
  let current = '';
  for (let j = 0; j < pattern.length; j++) {
    const c = pattern[j] ?? '';
    if (c === '\\') {
      current += c + (pattern[++j] ?? '');
    } else if (c === '[' && !inClass) {
      inClass = true;
      current += c;
    } else if (c === ']' && inClass) {
      inClass = false;
      current += c;
    } else if (inClass) {
      current += c;
    } else if (c === '(') {
      parenDepth++;
      current += c;
    } else if (c === ')') {
      if (parenDepth > 0) parenDepth--;
      current += c;
    } else if (c === '|' && parenDepth === 0) {
      branches.push(current);
      current = '';
    } else {
      current += c;
    }
  }
  branches.push(current);
  return branches;
}

function findClosingBracket(branch: string, start: number): number {
  let escaped = false;
  for (let end = start; end < branch.length; end++) {
    if (escaped) {
      escaped = false;
      continue;
    }
    if (branch[end] === '\\') escaped = true;
    else if (branch[end] === ']' && end > start) return end;
  }
  return branch.length;
}

function findClosingParen(branch: string, start: number): number {
  let depth = 1;
  let inClass = false;
  for (let end = start; end < branch.length && depth > 0; end++) {
    const sc = branch[end] ?? '';
    if (sc === '\\' && end + 1 < branch.length) {
      end++;
      continue;
    }
    if (sc === '[' && !inClass) inClass = true;
    else if (sc === ']' && inClass) inClass = false;
    else if (!inClass) {
      if (sc === '(') depth++;
      else if (sc === ')') depth--;
    }
    if (depth === 0) return end;
  }
  return branch.length;
}

function parseBranchAtoms(branch: string): { atoms: RegexAtom[]; nullable: boolean } {
  const atoms: RegexAtom[] = [];
  let i = 0;
  while (i < branch.length) {
    const ch = branch[i] ?? '';
    if (ch === '^' || ch === '$') {
      i++;
      continue;
    }
    if (ch === '\\' && (branch[i + 1] === 'b' || branch[i + 1] === 'B')) {
      i += 2;
      continue;
    }
    let chars = new Set<number>();
    let subNullable = false;
    if (ch === '\\' && i + 1 < branch.length) {
      addEscapedClassChars(branch[i + 1] ?? '', chars);
      i += 2;
    } else if (ch === '.') {
      chars.add(NON_ASCII_SENTINEL);
      for (let c = 0; c < 128; c++) chars.add(c);
      i++;
    } else if (ch === '[') {
      const end = findClosingBracket(branch, i + 1);
      chars = parseCharClass(branch.slice(i + 1, end));
      i = end + 1;
    } else if (ch === '(') {
      const end = findClosingParen(branch, i + 1);
      const inner = branch.slice(i + 1, end).replace(/^\?(?::|<[^>]+>)/, '');
      for (const sb of splitBranches(inner)) {
        const parsed = parseBranchAtoms(sb);
        if (parsed.nullable) subNullable = true;
        for (const a of parsed.atoms) {
          for (const c of a.chars) chars.add(c);
          if (!a.optional) break;
        }
      }
      i = end + 1;
    } else {
      addCharWithCase(chars, ch.charCodeAt(0));
      i++;
    }
    let optional = subNullable;
    if (branch[i] === '?') {
      optional = true;
      i += branch[i + 1] === '?' ? 2 : 1;
    } else if (branch[i] === '{') {
      const qm = branch.slice(i).match(/^\{(\d+)(?:,(\d*))?\}\??/);
      if (qm) {
        if (qm[1] === '0' && (qm[2] === undefined || qm[2] === '0' || qm[2] === '1')) optional = true;
        i += qm[0].length;
      }
    }
    atoms.push({ chars, optional });
  }
  return { atoms, nullable: atoms.length === 0 || atoms.every((a) => a.optional) };
}

function hasInnerRepetitionQuantifier(inner: string): boolean {
  let inClass = false;
  for (let j = 0; j < inner.length; j++) {
    const c = inner[j] ?? '';
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '[' && !inClass) inClass = true;
    else if (c === ']' && inClass) inClass = false;
    else if (!inClass) {
      if (c === '+' || c === '*') return true;
      if (c === '{') {
        const qm = inner.slice(j).match(/^\{(\d+)(?:,(\d*))?\}/);
        if (qm && (qm[2] === '' || Number.parseInt(qm[2] ?? qm[1] ?? '0', 10) > 1)) return true;
      }
    }
  }
  return false;
}

function setsOverlap(a: Set<number>, b: Set<number>): boolean {
  for (const code of a) if (b.has(code)) return true;
  return false;
}

function hasAmbiguousOrOverlappingGroup(inner: string): boolean {
  if (/^\?(?:=|!|<=|<!)/.test(inner)) return true;
  const cleanInner = inner.replace(/^\?(?::|<[^>]+>)/, '');
  if (hasInnerRepetitionQuantifier(cleanInner)) return true;

  const branches = splitBranches(cleanInner);
  const parsedBranches: RegexAtom[][] = [];
  const startSets: Set<number>[] = [];
  for (const branch of branches) {
    if (branch.trim() === '') return true;
    const { atoms, nullable } = parseBranchAtoms(branch);
    if (nullable) return true;
    parsedBranches.push(atoms);
    const startSet = new Set<number>();
    for (const a of atoms) {
      for (const c of a.chars) startSet.add(c);
      if (!a.optional) break;
    }
    startSets.push(startSet);
  }
  for (let a = 0; a < startSets.length; a++) {
    for (let b = a + 1; b < startSets.length; b++) {
      if (setsOverlap(startSets[a]!, startSets[b]!)) return true;
    }
  }
  const groupStart = new Set<number>();
  for (const s of startSets) for (const c of s) groupStart.add(c);
  for (const atoms of parsedBranches) {
    for (let idx = 0; idx < atoms.length; idx++) {
      if (!atoms[idx]!.optional) continue;
      const follow = new Set<number>();
      let reachesEnd = true;
      for (let m = idx + 1; m < atoms.length; m++) {
        for (const c of atoms[m]!.chars) follow.add(c);
        if (!atoms[m]!.optional) {
          reachesEnd = false;
          break;
        }
      }
      if (reachesEnd) for (const c of groupStart) follow.add(c);
      if (setsOverlap(atoms[idx]!.chars, follow)) return true;
    }
  }
  return false;
}

function isRepeatedQuantifier(rest: string): boolean {
  const m = rest.match(/^(\+|\*|\{(\d+)(?:,(\d*))?\})\??/);
  if (!m) return false;
  if (m[1] === '+' || m[1] === '*') return true;
  if (m[3] === '') return true;
  return Number.parseInt(m[3] ?? m[2] ?? '0', 10) > 1;
}

/**
 * Detect catastrophic backtracking (ReDoS) in repeated regex groups statically.
 */
export function hasUnsafeRegex(pattern: string): boolean {
  let inClass = false;
  const stack: number[] = [];
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i] ?? '';
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === '[' && !inClass) inClass = true;
    else if (ch === ']' && inClass) inClass = false;
    else if (!inClass) {
      if (ch === '(') stack.push(i);
      else if (ch === ')' && stack.length > 0) {
        const openIdx = stack.pop()!;
        if (isRepeatedQuantifier(pattern.slice(i + 1))) {
          if (hasAmbiguousOrOverlappingGroup(pattern.slice(openIdx + 1, i))) return true;
        }
      }
    }
  }
  return false;
}

export const hasUnsafeHookRegex = hasUnsafeRegex;

const REGEX_LITERAL_LANGS = new Set([
  '', 'js', 'javascript', 'ts', 'typescript', 'jsx', 'tsx', 'mjs', 'cjs', 'mts', 'cts', 'regex', 'regexp',
]);

function collectRegexFromCode(code: string, out: ExtractedRegexCandidate[], includeLiterals = true): void {
  const ctorRe = /\bnew\s+RegExp\(\s*(['"`])((?:\\.|(?!\1)[^\\\r\n])+)\1(?:\s*,\s*['"]([dgimsuvy]*)['"])?\s*\)/g;
  for (const m of code.matchAll(ctorRe)) {
    if (m[2]) out.push({ pattern: m[2], ...(m[3] ? { flags: m[3] } : {}), source: 'new RegExp' });
  }
  const pyRe = /\bre\.compile\(\s*r?(['"])((?:\\.|(?!\1)[^\\\r\n])+)\1\s*\)/g;
  for (const m of code.matchAll(pyRe)) {
    if (m[2]) out.push({ pattern: m[2], source: 're.compile' });
  }
  if (!includeLiterals) return;
  const litRe =
    /(?:^|[=(:,[!&|?;{}]|=>|\b(?:return|case|throw|typeof|yield|await))[ \t]*\/((?:\\.|\[(?:\\.|[^\]\\\r\n])*\]|[^/\\[\r\n])+)\/([dgimsuvy]*)(?=$|[\s.,;)}\]])/gm;
  for (const m of code.matchAll(litRe)) {
    const body = m[1];
    if (!body || body.startsWith('/') || body.startsWith('*') || body.includes('://')) continue;
    if (/^\s*[A-Za-z0-9_.]+\s*$/.test(body)) continue;
    out.push({ pattern: body, ...(m[2] ? { flags: m[2] } : {}), source: 'literal' });
  }
}

export function extractCandidateRegexes(ctx: GateExecutionContext): ExtractedRegexCandidate[] {
  const out: ExtractedRegexCandidate[] = [];
  for (const pat of ctx.regex_patterns ?? []) {
    out.push({ pattern: pat, source: 'ctx.regex_patterns' });
  }
  for (const [ns, fields] of Object.entries(ctx.frontmatter.ext ?? {})) {
    for (const [k, v] of Object.entries(fields)) {
      if (!/(?:regex|pattern|trigger)/i.test(k)) continue;
      if (typeof v === 'string') out.push({ pattern: v, source: `ext.${ns}.${k}` });
      else if (Array.isArray(v)) {
        for (const item of v) {
          if (typeof item === 'string') out.push({ pattern: item, source: `ext.${ns}.${k}` });
        }
      }
    }
  }
  const { blocks, proseWithoutFences } = extractFencedBlocksWithLang(ctx.body);
  for (const block of blocks) {
    collectRegexFromCode(block.code, out, REGEX_LITERAL_LANGS.has(block.lang));
  }
  for (const line of proseWithoutFences.split(/\r?\n/)) {
    for (const span of extractInlineCodeSpans(line)) {
      collectRegexFromCode(span, out, true);
    }
  }
  return out;
}
