export interface RawStringMatch {
  readonly endIdx: number;
  readonly prefixLen: number;
}

const REGEX_PRECEDING_KEYWORDS =
  /(?:^|[^\w$])(return|case|throw|yield|await|typeof|delete|void|default|do|else|in|instanceof|of)$/;

export function canPrecedeRegexLiteral(out: string): boolean {
  const trimmed = out.trimEnd();
  if (!trimmed) return true;
  if (trimmed.endsWith('++') || trimmed.endsWith('--')) return false;
  const lastChar = trimmed[trimmed.length - 1] ?? '';
  if ('=(:[{,;!&|?^~<>+-*%'.includes(lastChar)) return true;
  return REGEX_PRECEDING_KEYWORDS.test(trimmed);
}

export function trySkipGenericAngles(masked: string, pos: number): number {
  if (pos >= masked.length || masked[pos] !== '<') return pos;
  const next = masked[pos + 1] ?? '';
  if (next === '=' || next === '<') return pos;
  let angleDepth = 0;
  let parenDepth = 0;
  let bracketDepth = 0;
  let braceDepth = 0;
  const maxScan = Math.min(masked.length, pos + 2000);

  for (let i = pos; i < maxScan; i++) {
    const ch = masked[i] ?? '';
    if (
      (ch === ';' && braceDepth === 0) ||
      (angleDepth === 0 && (ch === '{' || ch === '}' || ch === ')' || ch === ']'))
    ) {
      return pos;
    }
    if (ch === '(') parenDepth++;
    else if (ch === ')') {
      if (parenDepth === 0) return pos;
      parenDepth--;
    } else if (ch === '[') bracketDepth++;
    else if (ch === ']') {
      if (bracketDepth === 0) return pos;
      bracketDepth--;
    } else if (ch === '{') braceDepth++;
    else if (ch === '}') {
      if (braceDepth === 0) return pos;
      braceDepth--;
    } else if (parenDepth === 0 && bracketDepth === 0 && braceDepth === 0) {
      if (ch === '<') {
        angleDepth++;
      } else if (ch === '>' && (i === 0 || ((masked[i - 1] ?? '') !== '=' && (masked[i - 1] ?? '') !== '-'))) {
        angleDepth--;
        if (angleDepth === 0) return i + 1;
      }
    }
  }
  return pos;
}

export function isNumericDigitSeparator(src: string, idx: number): boolean {
  if (idx <= 0 || idx + 1 >= src.length) return false;
  if (!/[0-9a-fA-F]/.test(src[idx - 1] ?? '') || !/[0-9a-fA-F]/.test(src[idx + 1] ?? '')) {
    return false;
  }
  let p = idx - 1;
  while (p >= 0 && /[0-9a-fA-F'xXbB.]/.test(src[p] ?? '')) {
    p--;
  }
  const tokenStart = src[p + 1] ?? '';
  if (!/[0-9]/.test(tokenStart)) return false;
  if (p >= 0 && /[A-Za-z_$]/.test(src[p] ?? '')) return false;
  return true;
}

export function isRustCharLiteral(src: string, idx: number): boolean {
  const len = src.length;
  const next = src[idx + 1] ?? '';
  if (next === '\\') {
    const end = src.indexOf("'", idx + 2);
    return end !== -1 && end - idx <= 10 && !src.slice(idx, end).includes('\n');
  }
  if (idx + 1 < len && next !== "'" && next !== '\r' && next !== '\n') {
    const cp = src.codePointAt(idx + 1);
    const charLen = cp !== undefined && cp > 0xffff ? 2 : 1;
    return idx + 1 + charLen < len && src[idx + 1 + charLen] === "'";
  }
  return false;
}

export function isRustLifetimeToken(src: string, idx: number, precedingOut: string): boolean {
  const len = src.length;
  if (idx + 1 >= len || !/[a-zA-Z_]/.test(src[idx + 1] ?? '')) return false;
  let identEnd = idx + 2;
  while (identEnd < len && /[a-zA-Z0-9_]/.test(src[identEnd] ?? '')) {
    identEnd++;
  }
  const isClosedAfterIdent = identEnd < len && src[identEnd] === "'";
  const isUrlScheme = src.slice(identEnd, identEnd + 3) === '://';
  if (isClosedAfterIdent || isUrlScheme) return false;
  const prevNonSpace = precedingOut.trimEnd().slice(-1);
  if (prevNonSpace === '&' || prevNonSpace === '<') return true;
  if (prevNonSpace === '+' || prevNonSpace === ':' || prevNonSpace === ',') {
    return (
      /\b(?:fn|impl|pub|trait)\b/.test(src) &&
      /^(?:\s*[,+>)\]:;{]|$)/.test(src.slice(identEnd))
    );
  }
  return false;
}

export function matchRustRawString(src: string, idx: number): RawStringMatch | null {
  if (src[idx] !== 'r') return null;
  let prefixLen = 0;
  if (idx > 0 && /[A-Za-z0-9_]/.test(src[idx - 1] ?? '')) {
    const prev = src[idx - 1] ?? '';
    if ((prev !== 'b' && prev !== 'c') || (idx >= 2 && /[A-Za-z0-9_]/.test(src[idx - 2] ?? ''))) {
      return null;
    }
    prefixLen = 1;
  }
  let k = idx + 1;
  while (k < src.length && src[k] === '#') {
    k++;
  }
  if (k >= src.length || src[k] !== '"') return null;
  const hashCount = k - (idx + 1);
  const closeSeq = '"' + '#'.repeat(hashCount);
  const closePos = src.indexOf(closeSeq, k + 1);
  return {
    endIdx: closePos === -1 ? src.length : closePos + closeSeq.length,
    prefixLen,
  };
}

export function matchCppRawString(src: string, idx: number): RawStringMatch | null {
  if (src[idx] !== 'R' || idx + 1 >= src.length || src[idx + 1] !== '"') return null;
  let prefixLen = 0;
  if (idx > 0 && /[A-Za-z0-9_]/.test(src[idx - 1] ?? '')) {
    const prefix1 = src[idx - 1] ?? '';
    const prefix2 = idx >= 2 ? src.slice(idx - 2, idx) : '';
    if (prefix2 === 'u8') {
      if (idx >= 3 && /[A-Za-z0-9_]/.test(src[idx - 3] ?? '')) return null;
      prefixLen = 2;
    } else if (prefix1 === 'u' || prefix1 === 'U' || prefix1 === 'L') {
      if (idx >= 2 && /[A-Za-z0-9_]/.test(src[idx - 2] ?? '')) return null;
      prefixLen = 1;
    } else {
      return null;
    }
  }
  let openParen = idx + 2;
  while (
    openParen < src.length &&
    openParen - (idx + 2) <= 16 &&
    src[openParen] !== '(' &&
    !/[)\\ \t\r\n"]/.test(src[openParen] ?? '')
  ) {
    openParen++;
  }
  if (openParen >= src.length || src[openParen] !== '(') return null;
  const delim = src.slice(idx + 2, openParen);
  const closeSeq = ')' + delim + '"';
  const closePos = src.indexOf(closeSeq, openParen + 1);
  return {
    endIdx: closePos === -1 ? src.length : closePos + closeSeq.length,
    prefixLen,
  };
}

export function maskSpanPreserveNewlines(src: string, startIdx: number, endIdx: number): string {
  let chunk = '';
  for (let j = startIdx; j < endIdx; j++) {
    const c = src[j] ?? '';
    chunk += c === '\r' || c === '\n' ? c : ' ';
  }
  return chunk;
}

export function shouldContinueCppLineComment(rawSrc: string, breakStart: number): boolean {
  if (breakStart <= 0 || rawSrc[breakStart - 1] !== '\\') return false;
  const lineTail = rawSrc.slice(Math.max(0, breakStart - 120), breakStart);
  return !/[A-Za-z]:\\[^\r\n]*\\$/.test(lineTail);
}

function skipCSharpInterpExpr(src: string, openIdx: number): number {
  let depth = 1;
  let k = openIdx + 1;
  while (k < src.length && depth > 0) {
    const ch = src[k] ?? '';
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (ch === '@' && (src[k + 1] === '"' || (src[k + 1] === '$' && src[k + 2] === '"'))) {
      const nested = matchCSharpVerbatimString(src, k);
      if (nested) { k = nested.endIdx; continue; }
    } else if (ch === '"' || ch === "'") {
      const q = ch;
      k++;
      while (k < src.length) {
        if (src[k] === '\\' && k + 1 < src.length) { k += 2; continue; }
        if (src[k] === q) break;
        k++;
      }
    }
    k++;
  }
  return k;
}

export function matchCSharpVerbatimString(src: string, idx: number): RawStringMatch | null {
  if (src[idx] !== '@') return null;
  let quoteStart = -1;
  let prefixLen = 0;
  let isInterp = false;
  if (src[idx + 1] === '"') {
    quoteStart = idx + 1;
    if (idx > 0 && src[idx - 1] === '$') { prefixLen = 1; isInterp = true; }
  } else if (src[idx + 1] === '$' && src[idx + 2] === '"') {
    quoteStart = idx + 2;
    isInterp = true;
  } else {
    return null;
  }
  let j = quoteStart + 1;
  while (j < src.length) {
    const ch = src[j] ?? '';
    const next = src[j + 1] ?? '';
    if (ch === '"' && next === '"') { j += 2; continue; }
    if (ch === '"') return { endIdx: j + 1, prefixLen };
    if (isInterp && ((ch === '{' && next === '{') || (ch === '}' && next === '}'))) { j += 2; continue; }
    if (isInterp && ch === '{') { j = skipCSharpInterpExpr(src, j); continue; }
    j++;
  }
  return { endIdx: src.length, prefixLen };
}

export function matchCSharpRawString(src: string, idx: number): RawStringMatch | null {
  if (src[idx] !== '"' || src[idx + 1] !== '"' || src[idx + 2] !== '"') return null;
  if (idx > 0 && src[idx - 1] === '"') return null;
  let prefixLen = 0;
  while (idx - prefixLen > 0 && src[idx - prefixLen - 1] === '$') prefixLen++;
  let qCount = 0;
  while (idx + qCount < src.length && src[idx + qCount] === '"') qCount++;
  let j = idx + qCount;
  while (j < src.length) {
    if (src[j] === '"') {
      let run = 0;
      while (j + run < src.length && src[j + run] === '"') run++;
      if (run >= qCount) return { endIdx: j + qCount, prefixLen };
      j += run;
      continue;
    }
    j++;
  }
  return { endIdx: src.length, prefixLen };
}

export function matchCSharpString(src: string, idx: number): RawStringMatch | null {
  return matchCSharpVerbatimString(src, idx) ?? matchCSharpRawString(src, idx);
}
