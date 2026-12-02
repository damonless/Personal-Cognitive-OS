import type { SymbolKind } from './types.js';

function scanTopLevelTerminator(
  maskedLines: readonly string[],
  startLine: number,
  maxSpan: number,
  abortChars: ReadonlySet<string>
): string | null {
  const maxLine = Math.min(maskedLines.length, startLine + maxSpan);
  let parenDepth = 0;
  let bracketDepth = 0;
  for (let i = startLine; i < maxLine; i++) {
    const line = maskedLines[i] ?? '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? '';
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (parenDepth === 0 && bracketDepth === 0) {
        if (abortChars.has(ch)) return ch;
        if (ch === ';') return ';';
      }
    }
  }
  return null;
}

function scanFunctionPrototypeTerminator(
  maskedLines: readonly string[],
  startLine: number,
  maxSpan: number
): boolean {
  const maxLine = Math.min(maskedLines.length, startLine + maxSpan);
  let parenDepth = 0;
  let angleDepth = 0;
  let hasSeenParen = false;
  for (let i = startLine; i < maxLine; i++) {
    const line = maskedLines[i] ?? '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? '';
      const next = line[c + 1] ?? '';
      if (ch === '(') {
        parenDepth++;
        hasSeenParen = true;
      } else if (ch === ')') {
        parenDepth = Math.max(0, parenDepth - 1);
      } else if (ch === '<' && !hasSeenParen) {
        angleDepth++;
      } else if (ch === '>' && !hasSeenParen && angleDepth > 0) {
        angleDepth--;
      } else if (hasSeenParen && parenDepth === 0) {
        if ((ch === '=' && next === '>') || ch === '{') return false;
        if (ch === ';') return true;
      }
    }
  }
  return false;
}

export function isBodylessForwardDeclaration(
  lines: readonly string[],
  maskedLines: readonly string[],
  declLineIdx: number,
  ext: string,
  kind?: SymbolKind
): boolean {
  if (/^\.(?:py|pyw|pyi)$/i.test(ext)) return false;
  const startRaw = lines[declLineIdx] ?? '';
  const startMasked = maskedLines[declLineIdx] ?? '';
  if (/^\s*#\s*define\b/.test(startMasked) || /^\s*(?:export\s+)?type\b/.test(startMasked)) {
    return false;
  }
  if (kind === 'variable') {
    if (!/\bextern\b/.test(startMasked) || /^\s*extern\s+"[^"]+"/.test(startRaw)) return false;
    return scanTopLevelTerminator(maskedLines, declLineIdx, 10, new Set(['=', '{'])) === ';';
  }
  if (
    (kind === 'struct' || kind === 'class' || kind === 'enum') &&
    /^\.(?:c|h|cpp|hpp|cc|cxx|hh|hxx|ino)$/i.test(ext)
  ) {
    return scanTopLevelTerminator(maskedLines, declLineIdx, 10, new Set(['{', '='])) === ';';
  }
  if (kind && kind !== 'function' && kind !== 'method') return false;
  if (/^\s*(?:export\s+)?(?:interface|class|struct|enum|union|const|let|var)\b/.test(startMasked)) {
    return false;
  }
  return scanFunctionPrototypeTerminator(maskedLines, declLineIdx, 25);
}

function checkPostParenRest(
  maskedLines: readonly string[],
  lineIdx: number,
  rest: string,
  insideInterface: boolean
): boolean {
  const declTailRe = /^(?:\{|:|->|=>|(?:where|throws|noexcept|const|volatile|override|final)\b)/;
  if (rest) {
    return declTailRe.test(rest) || (insideInterface && rest.startsWith(';'));
  }
  for (let nextL = lineIdx + 1; nextL < Math.min(maskedLines.length, lineIdx + 5); nextL++) {
    const trimmedNext = (maskedLines[nextL] ?? '').trim();
    if (!trimmedNext) continue;
    if (declTailRe.test(trimmedNext)) return true;
    if (trimmedNext.startsWith('.') || trimmedNext.startsWith('=')) return false;
    return insideInterface;
  }
  return insideInterface;
}

export function isDeclarationAfterParens(
  maskedLines: readonly string[],
  startLineIdx: number,
  insideInterface: boolean
): boolean {
  let pDepth = 0;
  let foundParen = false;
  const maxL = Math.min(maskedLines.length, startLineIdx + 30);
  for (let lineIdx = startLineIdx; lineIdx < maxL; lineIdx++) {
    const line = maskedLines[lineIdx] ?? '';
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci] ?? '';
      if (ch === '(') {
        pDepth++;
        foundParen = true;
      } else if (ch === ')') {
        pDepth = Math.max(0, pDepth - 1);
        if (foundParen && pDepth === 0) {
          return checkPostParenRest(
            maskedLines,
            lineIdx,
            line.slice(ci + 1).trim(),
            insideInterface
          );
        }
      } else if (ch === ';' && !foundParen) {
        return false;
      }
    }
  }
  return false;
}
