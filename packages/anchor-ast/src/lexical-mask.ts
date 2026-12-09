import {
  canPrecedeRegexLiteral,
  isNumericDigitSeparator,
  isRustCharLiteral,
  isRustLifetimeToken,
  maskSpanPreserveNewlines,
  matchCppRawString,
  matchCSharpString,
  matchRustRawString,
  shouldContinueCppLineComment,
} from './lexical-primitives.js';
import type { LexicalMaskOptions } from './types.js';

const PY_EXT_RE = /^\.(?:py|pyw|pyi)$/i;
const JS_TS_EXT_RE = /^\.(?:ts|tsx|js|jsx|mjs|cjs)$/i;
const CPP_EXT_RE = /^\.(?:cpp|hpp|cc|cxx|c|h|hh|hxx|ino)$/i;

interface MaskState {
  out: string;
  i: number;
  inSingleQuote: boolean;
  inDoubleQuote: boolean;
  inPyTripleSingle: boolean;
  inPyTripleDouble: boolean;
  inLineComment: boolean;
  blockCommentDepth: number;
  inRegex: boolean;
  inRegexCharClass: boolean;
  tplBraceStack: number[];
  templateDepth: number;
  braceDepth: number;
}

function createMaskState(): MaskState {
  return {
    out: '',
    i: 0,
    inSingleQuote: false,
    inDoubleQuote: false,
    inPyTripleSingle: false,
    inPyTripleDouble: false,
    inLineComment: false,
    blockCommentDepth: 0,
    inRegex: false,
    inRegexCharClass: false,
    tplBraceStack: [],
    templateDepth: 0,
    braceDepth: 0,
  };
}

function handleNewline(rawSrc: string, state: MaskState, isCpp: boolean, isRust: boolean): void {
  const ch = rawSrc[state.i] ?? '';
  const isCrLf = ch === '\r' && (rawSrc[state.i + 1] ?? '') === '\n';
  const brk = isCrLf ? '\r\n' : ch;
  state.out += brk;
  if (state.inLineComment) {
    if (!isCpp || !shouldContinueCppLineComment(rawSrc, state.i)) {
      state.inLineComment = false;
    }
  }
  if (state.inRegex) {
    state.inRegex = false;
    state.inRegexCharClass = false;
  }
  if (state.inSingleQuote) state.inSingleQuote = false;
  if (state.inDoubleQuote && !isRust) state.inDoubleQuote = false;
  state.i += brk.length;
}

function stepTripleQuote(
  rawSrc: string,
  state: MaskState,
  quoteChar: '"' | "'",
  keepStr: boolean
): void {
  const ch = rawSrc[state.i] ?? '';
  const next = rawSrc[state.i + 1] ?? '';
  const next2 = rawSrc[state.i + 2] ?? '';
  if (ch === '\\' && state.i + 1 < rawSrc.length && next !== '\r' && next !== '\n') {
    state.out += '  ';
    state.i += 2;
    return;
  }
  if (ch === quoteChar && next === quoteChar && next2 === quoteChar) {
    state.out += keepStr ? '"" ' : '   ';
    state.i += 3;
    if (quoteChar === '"') state.inPyTripleDouble = false;
    else state.inPyTripleSingle = false;
    return;
  }
  state.out += ' ';
  state.i++;
}

function stepQuotedString(
  rawSrc: string,
  state: MaskState,
  quoteChar: '"' | "'",
  keepStr: boolean
): void {
  const ch = rawSrc[state.i] ?? '';
  const next = rawSrc[state.i + 1] ?? '';
  const next2 = rawSrc[state.i + 2] ?? '';
  if (ch === '\\' && state.i + 1 < rawSrc.length) {
    if (next === '\r' && next2 === '\n') {
      state.out += ' \r\n';
      state.i += 3;
      return;
    }
    if (next === '\n' || next === '\r') {
      state.out += ' ' + next;
      state.i += 2;
      return;
    }
    state.out += '  ';
    state.i += 2;
    return;
  }
  if (ch === quoteChar) {
    state.out += keepStr ? '""' : ' ';
    if (quoteChar === "'") state.inSingleQuote = false;
    else state.inDoubleQuote = false;
  } else {
    state.out += ' ';
  }
  state.i++;
}

function stepRegex(rawSrc: string, state: MaskState): void {
  const ch = rawSrc[state.i] ?? '';
  const next = rawSrc[state.i + 1] ?? '';
  if (ch === '\\' && state.i + 1 < rawSrc.length && next !== '\r' && next !== '\n') {
    state.out += '  ';
    state.i += 2;
    return;
  }
  if (ch === '[') {
    state.inRegexCharClass = true;
    state.out += ' ';
    state.i++;
    return;
  }
  if (ch === ']' && state.inRegexCharClass) {
    state.inRegexCharClass = false;
    state.out += ' ';
    state.i++;
    return;
  }
  if (ch === '/' && !state.inRegexCharClass) {
    state.out += ' ';
    state.i++;
    while (state.i < rawSrc.length && /[a-z]/i.test(rawSrc[state.i] ?? '')) {
      state.out += ' ';
      state.i++;
    }
    state.inRegex = false;
    return;
  }
  state.out += ' ';
  state.i++;
}

function stepTemplateStatic(rawSrc: string, state: MaskState): void {
  const ch = rawSrc[state.i] ?? '';
  const next = rawSrc[state.i + 1] ?? '';
  const next2 = rawSrc[state.i + 2] ?? '';
  if (ch === '\\' && state.i + 1 < rawSrc.length) {
    if (next === '\r' && next2 === '\n') {
      state.out += ' \r\n';
      state.i += 3;
      return;
    }
    if (next === '\n' || next === '\r') {
      state.out += ' ' + next;
      state.i += 2;
      return;
    }
    state.out += '  ';
    state.i += 2;
    return;
  }
  if (ch === '`') {
    state.out += ' ';
    state.templateDepth--;
    state.i++;
    return;
  }
  if (ch === '$' && next === '{') {
    state.out += ' {';
    state.braceDepth++;
    state.tplBraceStack.push(state.braceDepth);
    state.i += 2;
    return;
  }
  state.out += ' ';
  state.i++;
}

function stepBlockComment(rawSrc: string, state: MaskState, isRust: boolean): void {
  const ch = rawSrc[state.i] ?? '';
  const next = rawSrc[state.i + 1] ?? '';
  if (isRust && ch === '/' && next === '*') {
    state.blockCommentDepth++;
    state.out += '  ';
    state.i += 2;
    return;
  }
  if (ch === '*' && next === '/') {
    state.blockCommentDepth--;
    state.out += '  ';
    state.i += 2;
    return;
  }
  state.out += ' ';
  state.i++;
}

function applyRawStringPrefix(state: MaskState, prefixLen: number): void {
  if (prefixLen > 0) {
    state.out = state.out.slice(0, state.out.length - prefixLen) + ' '.repeat(prefixLen);
  }
}

export function maskSourceLexical(
  rawSrc: string,
  ext = '.ts',
  options?: LexicalMaskOptions
): string {
  if (!rawSrc) return '';
  const len = rawSrc.length;
  const isPy = PY_EXT_RE.test(ext);
  const isJsTs = JS_TS_EXT_RE.test(ext);
  const isRust = ext.toLowerCase() === '.rs';
  const isCSharp = ext.toLowerCase() === '.cs';
  const isCpp = CPP_EXT_RE.test(ext);
  const keepStr = Boolean(options?.keepStringPlaceholder);
  const state = createMaskState();

  while (state.i < len) {
    const ch = rawSrc[state.i] ?? '';
    const next = rawSrc[state.i + 1] ?? '';
    const next2 = rawSrc[state.i + 2] ?? '';

    if (ch === '\r' || ch === '\n') {
      handleNewline(rawSrc, state, isCpp, isRust);
      continue;
    }
    if (state.inLineComment) {
      state.out += ' ';
      state.i++;
      continue;
    }
    if (state.blockCommentDepth > 0) {
      stepBlockComment(rawSrc, state, isRust);
      continue;
    }
    if (state.inPyTripleDouble) {
      stepTripleQuote(rawSrc, state, '"', keepStr);
      continue;
    }
    if (state.inPyTripleSingle) {
      stepTripleQuote(rawSrc, state, "'", keepStr);
      continue;
    }
    if (state.inSingleQuote) {
      stepQuotedString(rawSrc, state, "'", keepStr);
      continue;
    }
    if (state.inDoubleQuote) {
      stepQuotedString(rawSrc, state, '"', keepStr);
      continue;
    }
    if (state.inRegex) {
      stepRegex(rawSrc, state);
      continue;
    }
    if (isJsTs && state.templateDepth > 0 && state.tplBraceStack.length < state.templateDepth) {
      stepTemplateStatic(rawSrc, state);
      continue;
    }
    if (ch === '{') {
      state.braceDepth++;
      state.out += ch;
      state.i++;
      continue;
    }
    if (ch === '}') {
      const topBrace = state.tplBraceStack[state.tplBraceStack.length - 1];
      if (topBrace !== undefined && state.braceDepth === topBrace) {
        state.braceDepth--;
        state.tplBraceStack.pop();
      } else {
        state.braceDepth = Math.max(0, state.braceDepth - 1);
      }
      state.out += ch;
      state.i++;
      continue;
    }
    if (isPy) {
      if (ch === '#') {
        state.inLineComment = true;
        state.out += ' ';
        state.i++;
        continue;
      }
      if (ch === '"' && next === '"' && next2 === '"') {
        state.inPyTripleDouble = true;
        state.out += '   ';
        state.i += 3;
        continue;
      }
      if (ch === "'" && next === "'" && next2 === "'") {
        state.inPyTripleSingle = true;
        state.out += '   ';
        state.i += 3;
        continue;
      }
    } else {
      if (ch === '/' && next === '/') {
        state.inLineComment = true;
        state.out += '  ';
        state.i += 2;
        continue;
      }
      if (ch === '/' && next === '*') {
        state.blockCommentDepth = 1;
        state.out += '  ';
        state.i += 2;
        continue;
      }
      if (isJsTs && ch === '/' && canPrecedeRegexLiteral(state.out)) {
        state.inRegex = true;
        state.inRegexCharClass = false;
        state.out += ' ';
        state.i++;
        continue;
      }
      if (isJsTs && ch === '`') {
        state.templateDepth++;
        state.out += ' ';
        state.i++;
        continue;
      }
      if (isRust && ch === 'r') {
        const rustRaw = matchRustRawString(rawSrc, state.i);
        if (rustRaw) {
          applyRawStringPrefix(state, rustRaw.prefixLen);
          state.out += maskSpanPreserveNewlines(rawSrc, state.i, rustRaw.endIdx);
          state.i = rustRaw.endIdx;
          continue;
        }
      }
      if (isCpp && ch === 'R' && next === '"') {
        const cppRaw = matchCppRawString(rawSrc, state.i);
        if (cppRaw) {
          applyRawStringPrefix(state, cppRaw.prefixLen);
          state.out += maskSpanPreserveNewlines(rawSrc, state.i, cppRaw.endIdx);
          state.i = cppRaw.endIdx;
          continue;
        }
      }
      if (isCSharp && (ch === '@' || ch === '"')) {
        const csStr = matchCSharpString(rawSrc, state.i);
        if (csStr) {
          applyRawStringPrefix(state, csStr.prefixLen);
          state.out += maskSpanPreserveNewlines(rawSrc, state.i, csStr.endIdx);
          state.i = csStr.endIdx;
          continue;
        }
      }
    }
    if (ch === '"') {
      state.inDoubleQuote = true;
      state.out += ' ';
      state.i++;
      continue;
    }
    if (ch === "'") {
      if (isNumericDigitSeparator(rawSrc, state.i)) {
        state.out += ' ';
        state.i++;
        continue;
      }
      if (isRust && !isRustCharLiteral(rawSrc, state.i)) {
        state.out += ch;
        state.i++;
        continue;
      }
      state.inSingleQuote = true;
      state.out += ' ';
      state.i++;
      continue;
    }
    state.out += ch;
    state.i++;
  }
  return state.out;
}
