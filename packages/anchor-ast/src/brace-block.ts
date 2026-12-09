import { trySkipGenericAngles } from './lexical-primitives.js';
import { maskSourceLexical } from './lexical-mask.js';
import { PreprocessorBraceTracker, type BraceDepthState } from './preprocessor-stack.js';

export const CONTROL_KEYWORDS: ReadonlySet<string> = new Set([
  'if',
  'for',
  'while',
  'switch',
  'catch',
  'return',
  'else',
  'do',
  'case',
  'sizeof',
  'typeof',
  'delete',
  'throw',
  'new',
]);

const TYPE_OPERATORS: ReadonlySet<string> = new Set([
  ':',
  '|',
  '&',
  '?',
  '<',
  ',',
  '=>',
  'extends',
  'infer',
  'keyof',
  'is',
  'readonly',
  'typeof',
  'in',
  'struct',
  'interface',
]);

export function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function getPrecedingToken(
  mLines: readonly string[],
  lineIdx: number,
  charIdx: number,
  startLineIdx: number
): string {
  let l = lineIdx;
  let c = charIdx - 1;
  while (l >= startLineIdx) {
    const line = mLines[l] ?? '';
    while (c >= 0) {
      const ch = line[c] ?? '';
      if (ch !== ' ' && ch !== '\t' && ch !== '\r' && ch !== '\n') {
        if (ch === '>' && c > 0 && line[c - 1] === '=') return '=>';
        if (/^[:|&?=\],;()<>{}]/.test(ch)) return ch;
        let idStart = c;
        while (idStart >= 0 && /[A-Za-z0-9_$]/.test(line[idStart] ?? '')) idStart--;
        return line.slice(idStart + 1, c + 1);
      }
      c--;
    }
    l--;
    if (l >= startLineIdx) c = (mLines[l] ?? '').length - 1;
  }
  return '';
}

interface BraceScanCtx {
  readonly mLines: readonly string[];
  readonly startIndex: number;
  readonly isTypeDecl: boolean;
  readonly isVarDecl: boolean;
  readonly isCpp: boolean;
  readonly isRust: boolean;
  readonly isCSharp: boolean;
  readonly pp: PreprocessorBraceTracker;
  readonly depth: BraceDepthState;
  parenDepth: number;
  bracketDepth: number;
  seenTopLevelEquals: boolean;
  seenArrow: boolean;
  inCppInitList: boolean;
}

function tryAdvanceGenericAngles(
  mLines: readonly string[],
  lineIdx: number,
  colIdx: number,
  startIndex: number
): { lineOffset: number; colIdx: number } | null {
  const prevToken = getPrecedingToken(mLines, lineIdx, colIdx, startIndex);
  if (
    !prevToken ||
    !(
      /^[A-Za-z_$]/.test(prevToken) ||
      prevToken === ':' ||
      prevToken === '->' ||
      prevToken === '=' ||
      prevToken === ','
    )
  ) {
    return null;
  }
  const line = mLines[lineIdx] ?? '';
  const nextPos = trySkipGenericAngles(line, colIdx);
  if (nextPos > colIdx) return { lineOffset: 0, colIdx: nextPos - 1 };

  const lookaheadMax = Math.min(mLines.length, lineIdx + 80);
  if (lookaheadMax <= lineIdx + 1) return null;
  const joined = mLines.slice(lineIdx, lookaheadMax).join('\n');
  const multiNextPos = trySkipGenericAngles(joined, colIdx);
  if (multiNextPos <= colIdx) return null;
  const parts = joined.slice(0, multiNextPos).split('\n');
  return {
    lineOffset: parts.length - 1,
    colIdx: (parts[parts.length - 1] ?? '').length - 1,
  };
}

function handleOpenBrace(ctx: BraceScanCtx, lineIdx: number, colIdx: number): void {
  if (ctx.depth.foundBodyOpen) {
    ctx.depth.braceDepth++;
    return;
  }
  if (ctx.depth.typeBraceDepth > 0) {
    ctx.depth.typeBraceDepth++;
    return;
  }
  if (ctx.isTypeDecl) {
    ctx.depth.foundBodyOpen = true;
    ctx.depth.braceDepth = 1;
    return;
  }
  if (ctx.isVarDecl) {
    if (!ctx.seenTopLevelEquals) {
      ctx.depth.typeBraceDepth = 1;
      return;
    }
    if (ctx.seenArrow) {
      ctx.depth.foundBodyOpen = true;
      ctx.depth.braceDepth = 1;
      return;
    }
    const prevToken = getPrecedingToken(ctx.mLines, lineIdx, colIdx, ctx.startIndex);
    if (prevToken && TYPE_OPERATORS.has(prevToken)) {
      ctx.depth.typeBraceDepth = 1;
      return;
    }
    ctx.depth.foundBodyOpen = true;
    ctx.depth.braceDepth = 1;
    return;
  }
  if (ctx.isCpp && ctx.inCppInitList) {
    const prevToken = getPrecedingToken(ctx.mLines, lineIdx, colIdx, ctx.startIndex);
    if (prevToken && /^[A-Za-z_][A-Za-z0-9_]*$/.test(prevToken) && prevToken !== 'try') {
      ctx.depth.typeBraceDepth = 1;
      return;
    }
    ctx.inCppInitList = false;
  }
  if (!ctx.isRust && !ctx.isCSharp) {
    const prevToken = getPrecedingToken(ctx.mLines, lineIdx, colIdx, ctx.startIndex);
    if (prevToken && TYPE_OPERATORS.has(prevToken)) {
      ctx.depth.typeBraceDepth = 1;
      return;
    }
  }
  ctx.depth.foundBodyOpen = true;
  ctx.depth.braceDepth = 1;
}

export function findBraceBlockEnd(
  lines: readonly string[],
  startIndex: number,
  ext = '.ts',
  maskedLines?: readonly string[]
): number {
  if (startIndex < 0 || startIndex >= lines.length) return startIndex;
  if (/^\s*#\s*define\b/.test(lines[startIndex] ?? '')) {
    let m = startIndex;
    while (m < lines.length - 1 && (lines[m] ?? '').trimEnd().endsWith('\\')) m++;
    return Math.min(m, lines.length - 1);
  }
  const mLines =
    maskedLines && maskedLines.length === lines.length
      ? maskedLines
      : maskSourceLexical(lines.join('\n'), ext).split(/\r?\n/);

  const startLine = lines[startIndex] ?? '';
  const isJsTs = /^\.(?:ts|tsx|js|jsx|mjs|cjs)$/i.test(ext);
  const isCpp = /^\.(?:cpp|hpp|cc|cxx|c|h|hh|hxx|ino)$/i.test(ext);
  const hasCppPp = /^\.(?:c|h|cpp|hpp|cc|cxx|hh|hxx|ino|cs|m|mm)$/i.test(ext);
  const ctx: BraceScanCtx = {
    mLines,
    startIndex,
    isTypeDecl: /^\s*(?:export\s+)?type\b/.test(startLine),
    isVarDecl: isJsTs && /^\s*(?:export\s+)?(?:const|let|var)\b/.test(startLine),
    isCpp,
    isRust: ext.toLowerCase() === '.rs',
    isCSharp: ext.toLowerCase() === '.cs',
    pp: new PreprocessorBraceTracker(),
    depth: { braceDepth: 0, typeBraceDepth: 0, foundBodyOpen: false },
    parenDepth: 0,
    bracketDepth: 0,
    seenTopLevelEquals: false,
    seenArrow: false,
    inCppInitList: false,
  };

  for (let i = startIndex; i < lines.length; i++) {
    const cleanLine = mLines[i] ?? '';
    if (hasCppPp && ctx.pp.processDirective(cleanLine, ctx.depth)) {
      if (ctx.pp.isEmpty() && ctx.depth.foundBodyOpen && ctx.depth.braceDepth <= 0) return i;
      continue;
    }
    if (ctx.pp.isDead()) continue;

    let line = cleanLine;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? '';
      const next = line[c + 1] ?? '';
      if (ch === ' ' || ch === '\t') continue;
      if (ch === '(') {
        ctx.parenDepth++;
        continue;
      }
      if (ch === ')') {
        ctx.parenDepth = Math.max(0, ctx.parenDepth - 1);
        continue;
      }
      if (ch === '[') {
        ctx.bracketDepth++;
        continue;
      }
      if (ch === ']') {
        ctx.bracketDepth = Math.max(0, ctx.bracketDepth - 1);
        continue;
      }
      if (ch === '<' && !ctx.seenArrow && (ctx.parenDepth === 0 || ctx.bracketDepth === 0)) {
        const adv = tryAdvanceGenericAngles(mLines, i, c, startIndex);
        if (adv) {
          i += adv.lineOffset;
          line = mLines[i] ?? '';
          c = adv.colIdx;
          continue;
        }
      }
      const atTop = ctx.parenDepth === 0 && ctx.bracketDepth === 0 && ctx.depth.typeBraceDepth === 0;
      if (ctx.isCpp && ch === ':' && atTop && ctx.depth.braceDepth === 0) {
        ctx.inCppInitList = true;
      }
      if (ctx.isVarDecl && !ctx.seenTopLevelEquals && atTop && ctx.depth.braceDepth === 0) {
        if (ch === '=') {
          ctx.seenTopLevelEquals = true;
          continue;
        }
        if (ch === ';') return i;
      }
      if (ch === '=' && next === '>') {
        if (ctx.isVarDecl && ctx.seenTopLevelEquals && atTop) ctx.seenArrow = true;
        c++;
        continue;
      }
      if (ch === ';' && atTop && !ctx.depth.foundBodyOpen) return i;
      if (ch === '{' && ctx.parenDepth === 0 && ctx.bracketDepth === 0) {
        handleOpenBrace(ctx, i, c);
        continue;
      }
      if (ch === '}' && ctx.parenDepth === 0 && ctx.bracketDepth === 0) {
        if (ctx.depth.typeBraceDepth > 0) {
          ctx.depth.typeBraceDepth--;
        } else if (ctx.depth.foundBodyOpen) {
          ctx.depth.braceDepth--;
          if (ctx.depth.braceDepth <= 0) {
            if (ctx.pp.isEmpty()) return i;
            ctx.depth.braceDepth = 0;
          }
        } else if (ctx.pp.isEmpty()) {
          return line.slice(0, c).trim() ? i : Math.max(startIndex, i - 1);
        }
      }
    }
    if (ctx.seenArrow && !ctx.depth.foundBodyOpen && ctx.parenDepth === 0 && ctx.bracketDepth === 0 && ctx.depth.typeBraceDepth === 0) {
      const rest = line.trim();
      if (rest && !rest.startsWith('{') && rest.includes(';')) return i;
    }
    if (!ctx.depth.foundBodyOpen && i - startIndex >= 120) return i;
  }
  return Math.min(lines.length - 1, startIndex + 500);
}
