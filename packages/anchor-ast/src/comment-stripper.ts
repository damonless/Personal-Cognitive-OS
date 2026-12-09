import {
  canPrecedeRegexLiteral,
  isNumericDigitSeparator,
  isRustCharLiteral,
  isRustLifetimeToken,
  matchCppRawString,
  matchCSharpString,
  matchRustRawString,
  shouldContinueCppLineComment,
} from './lexical-primitives.js';

const CPP_EXT_RE = /^\.(?:cpp|hpp|cc|cxx|c|h|hh|hxx|ino)$/i;

function stepStringLiteral(
  input: string,
  i: number,
  inSingle: boolean,
  inDouble: boolean,
  inTemplate: boolean,
  isRustExt: boolean
): { out: string; nextIdx: number; inSingle: boolean; inDouble: boolean; inTemplate: boolean } {
  const ch = input[i] ?? '';
  const next = input[i + 1] ?? '';
  if (ch === '\\' && i + 1 < input.length) {
    if (next === '\r' && input[i + 2] === '\n') {
      return { out: `${ch}\r\n`, nextIdx: i + 3, inSingle, inDouble, inTemplate };
    }
    return { out: ch + next, nextIdx: i + 2, inSingle, inDouble, inTemplate };
  }
  let s = inSingle;
  let d = inDouble;
  let t = inTemplate;
  if (s && (ch === "'" || ch === '\r' || ch === '\n')) s = false;
  else if (d && (ch === '"' || (!isRustExt && (ch === '\r' || ch === '\n')))) d = false;
  else if (t && ch === '`') t = false;
  return { out: ch, nextIdx: i + 1, inSingle: s, inDouble: d, inTemplate: t };
}

function skipLineComment(input: string, start: number, allowContinuation: boolean): number {
  let i = start + 2;
  while (i < input.length) {
    if (input[i] === '\n') {
      const breakStart = i > 0 && input[i - 1] === '\r' ? i - 1 : i;
      if (allowContinuation && shouldContinueCppLineComment(input, breakStart)) {
        i++;
        continue;
      }
      break;
    }
    i++;
  }
  return i;
}

function skipBlockComment(input: string, start: number, isRustExt: boolean): number {
  let depth = 1;
  let i = start + 2;
  while (i < input.length && depth > 0) {
    if (isRustExt && input[i] === '/' && input[i + 1] === '*') {
      depth++;
      i += 2;
    } else if (input[i] === '*' && input[i + 1] === '/') {
      depth--;
      i += 2;
    } else {
      i++;
    }
  }
  return i;
}

function consumeRegexLiteral(input: string, start: number): { chunk: string; nextIdx: number } {
  let chunk = input[start] ?? '/';
  let i = start + 1;
  let inCharClass = false;
  while (i < input.length) {
    const rCh = input[i] ?? '';
    if (rCh === '\\' && i + 1 < input.length) {
      chunk += rCh + (input[i + 1] ?? '');
      i += 2;
      continue;
    }
    if (rCh === '[') inCharClass = true;
    else if (rCh === ']' && inCharClass) inCharClass = false;
    else if (rCh === '/' && !inCharClass) {
      chunk += rCh;
      i++;
      while (i < input.length && /[a-z]/i.test(input[i] ?? '')) {
        chunk += input[i] ?? '';
        i++;
      }
      break;
    } else if (rCh === '\n') {
      break;
    }
    chunk += rCh;
    i++;
  }
  return { chunk, nextIdx: i };
}

export function stripCStyleComments(input: string, ext?: string): string {
  if (!input) return '';
  let out = '';
  let i = 0;
  const len = input.length;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  const isRustExt = ext ? ext.toLowerCase() === '.rs' : false;
  const isCSharpExt = ext ? ext.toLowerCase() === '.cs' : false;
  const allowContinuation = ext
    ? CPP_EXT_RE.test(ext)
    : !/\b(?:export|import|function|let|var|interface|async|await|fn|pub|impl|func|package)\b/.test(
        input
      );

  while (i < len) {
    const ch = input[i] ?? '';
    const next = input[i + 1] ?? '';
    if (inSingle || inDouble || inTemplate) {
      const res = stepStringLiteral(input, i, inSingle, inDouble, inTemplate, isRustExt);
      out += res.out;
      i = res.nextIdx;
      inSingle = res.inSingle;
      inDouble = res.inDouble;
      inTemplate = res.inTemplate;
      continue;
    }
    if (ch === '/' && next === '/') {
      i = skipLineComment(input, i, allowContinuation);
      out += ' ';
      continue;
    }
    if (ch === '/' && next === '*') {
      i = skipBlockComment(input, i, isRustExt);
      out += ' ';
      continue;
    }
    if (ch === '/' && canPrecedeRegexLiteral(out)) {
      const reg = consumeRegexLiteral(input, i);
      out += reg.chunk;
      i = reg.nextIdx;
      continue;
    }
    if (ch === 'r') {
      const rustRaw = matchRustRawString(input, i);
      if (rustRaw) {
        out += input.slice(i, rustRaw.endIdx);
        i = rustRaw.endIdx;
        continue;
      }
    }
    if (ch === 'R' && next === '"') {
      const cppRaw = matchCppRawString(input, i);
      if (cppRaw) {
        out += input.slice(i, cppRaw.endIdx);
        i = cppRaw.endIdx;
        continue;
      }
    }
    if (isCSharpExt && (ch === '@' || ch === '"')) {
      const csStr = matchCSharpString(input, i);
      if (csStr) {
        out += input.slice(i, csStr.endIdx);
        i = csStr.endIdx;
        continue;
      }
    }
    if (ch === "'") {
      if (
        isNumericDigitSeparator(input, i) ||
        (isRustExt && !isRustCharLiteral(input, i)) ||
        (!ext && isRustLifetimeToken(input, i, out))
      ) {
        out += ch;
        i++;
        continue;
      }
      inSingle = true;
    } else if (ch === '"') {
      inDouble = true;
    } else if (ch === '`') {
      inTemplate = true;
    }
    out += ch;
    i++;
  }
  return out;
}

export function extractCleanSignature(rawLine: string, maskedLine: string, ext: string): string {
  const leadMatch = /\S/.exec(maskedLine);
  const startCol = leadMatch ? leadMatch.index : 0;
  const sliced = rawLine.slice(startCol);
  if (/^\.(?:py|pyw|pyi)$/i.test(ext)) {
    const maskedSlice = maskedLine.slice(startCol);
    for (let idx = 0; idx < sliced.length; idx++) {
      if (sliced[idx] === '#' && maskedSlice[idx] === ' ') {
        return sliced.slice(0, idx).trim();
      }
    }
    return sliced.trim();
  }
  return stripCStyleComments(sliced, ext).replace(/\s*\{$/, '').trim();
}
