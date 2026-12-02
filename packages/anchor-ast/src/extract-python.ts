import { escapeRegExp } from './brace-block.js';
import { extractCleanSignature } from './comment-stripper.js';
import { maskSourceLexical } from './lexical-mask.js';
import {
  PYTHON_EXTENSIONS,
  type ContainerRange,
  type DeclarationMatch,
  type ExtractionContext,
  type LanguageExtractor,
} from './types.js';

class PythonBodyScanner {
  inTripleQuote: '"""' | "'''" | null = null;
  inSingleLineQuote: '"' | "'" | null = null;
  lineContinued = false;
  bodyParenDepth = 0;

  isInContinuation(): boolean {
    return (
      this.inTripleQuote !== null ||
      this.inSingleLineQuote !== null ||
      this.lineContinued ||
      this.bodyParenDepth > 0
    );
  }

  advanceLine(rawLine: string): void {
    this.lineContinued = false;
    let c = 0;
    const len = rawLine.length;
    while (c < len) {
      if (this.inTripleQuote) {
        c = this.stepTripleQuote(rawLine, c, this.inTripleQuote);
        continue;
      }
      if (this.inSingleLineQuote) {
        c = this.stepSingleLineQuote(rawLine, c, this.inSingleLineQuote);
        continue;
      }
      const ch = rawLine[c] ?? '';
      if (ch === '#') break;
      if (ch === '\\' && rawLine.slice(c + 1).trim() === '') {
        this.lineContinued = true;
        break;
      }
      if (rawLine.startsWith('"""', c) || rawLine.startsWith("'''", c)) {
        this.inTripleQuote = rawLine.slice(c, c + 3) as '"""' | "'''";
        c += 3;
        continue;
      }
      if (ch === '"' || ch === "'") {
        c = this.consumeInlineString(rawLine, c, ch);
        continue;
      }
      if (ch === '(' || ch === '[' || ch === '{') this.bodyParenDepth++;
      else if (ch === ')' || ch === ']' || ch === '}') {
        this.bodyParenDepth = Math.max(0, this.bodyParenDepth - 1);
      }
      c++;
    }
  }

  private stepTripleQuote(rawLine: string, c: number, delim: '"""' | "'''"): number {
    if (rawLine[c] === '\\' && c + 1 < rawLine.length) return c + 2;
    if (rawLine.startsWith(delim, c)) {
      this.inTripleQuote = null;
      return c + 3;
    }
    return c + 1;
  }

  private stepSingleLineQuote(rawLine: string, c: number, quote: '"' | "'"): number {
    if (rawLine[c] === '\\') {
      if (c + 1 === rawLine.length) {
        this.lineContinued = true;
        return rawLine.length;
      }
      return c + 2;
    }
    if (rawLine[c] === quote) this.inSingleLineQuote = null;
    return c + 1;
  }

  private consumeInlineString(rawLine: string, start: number, quote: '"' | "'"): number {
    let c = start + 1;
    let closed = false;
    while (c < rawLine.length) {
      if (rawLine[c] === '\\') {
        if (c + 1 === rawLine.length) {
          this.inSingleLineQuote = quote;
          this.lineContinued = true;
          return c + 1;
        }
        c += 2;
        continue;
      }
      if (rawLine[c] === quote) {
        c++;
        closed = true;
        break;
      }
      c++;
    }
    if (!closed && !this.lineContinued) this.inSingleLineQuote = null;
    return c;
  }
}

function findHeaderColon(
  maskedLines: readonly string[],
  declLineIndex: number
): { colonLine: number; colonCol: number; foundColon: boolean } {
  let parenDepth = 0;
  for (let i = declLineIndex; i < maskedLines.length; i++) {
    const line = maskedLines[i] ?? '';
    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? '';
      if (ch === '(' || ch === '[' || ch === '{') parenDepth++;
      else if (ch === ')' || ch === ']' || ch === '}') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === ':' && parenDepth === 0) {
        return { colonLine: i, colonCol: c, foundColon: true };
      }
    }
  }
  return { colonLine: declLineIndex, colonCol: -1, foundColon: false };
}

export function findPythonBlockEnd(
  lines: readonly string[],
  declLineIndex: number,
  maskedLines?: readonly string[]
): number {
  if (declLineIndex < 0 || declLineIndex >= lines.length) return declLineIndex;
  const mLines =
    maskedLines && maskedLines.length === lines.length
      ? maskedLines
      : maskSourceLexical(lines.join('\n'), '.py').split(/\r?\n/);

  const { colonLine, colonCol, foundColon } = findHeaderColon(mLines, declLineIndex);
  const baseIndent = (lines[declLineIndex] ?? '').match(/^\s*/)?.[0].length ?? 0;
  let lastContentLine = colonLine;
  const scanner = new PythonBodyScanner();

  if (foundColon && colonCol >= 0) {
    const trailing = (lines[colonLine] ?? '').slice(colonCol + 1);
    if (trailing.trim()) scanner.advanceLine(trailing);
  }

  for (let i = colonLine + 1; i < lines.length; i++) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (scanner.isInContinuation()) {
      if (trimmed) lastContentLine = i;
      scanner.advanceLine(line);
      continue;
    }
    if (!trimmed || trimmed.startsWith('#')) continue;
    const indent = line.match(/^\s*/)?.[0].length ?? 0;
    if (indent <= baseIndent) break;
    lastContentLine = i;
    scanner.advanceLine(line);
  }
  return lastContentLine;
}

function expandPythonDecoratorStart(lines: readonly string[], declLineIndex: number): number {
  let start = declLineIndex;
  let s = declLineIndex - 1;
  let parenBalance = 0;
  while (s >= 0) {
    const line = lines[s] ?? '';
    const trimmed = line.trim();
    if (parenBalance === 0 && !trimmed.startsWith('@')) {
      if (!trimmed.endsWith(')')) break;
    }
    for (let c = line.length - 1; c >= 0; c--) {
      const ch = line[c];
      if (ch === ')' || ch === ']' || ch === '}') parenBalance++;
      else if (ch === '(' || ch === '[' || ch === '{') parenBalance--;
    }
    if (trimmed.startsWith('@') && parenBalance <= 0) {
      start = s;
      parenBalance = 0;
      s--;
      continue;
    }
    if (parenBalance > 0) {
      s--;
      continue;
    }
    break;
  }
  return start;
}

function collectPythonContainers(
  lines: readonly string[],
  maskedLines: readonly string[],
  _ext: string
): ContainerRange[] {
  const containers: ContainerRange[] = [];
  for (let i = 0; i < maskedLines.length; i++) {
    const cleanLine = maskedLines[i] ?? '';
    const pyMatch = cleanLine.match(/^\s*class\s+([A-Za-z_]\w*)\b/);
    if (!pyMatch) continue;
    const end = findPythonBlockEnd(lines, i, maskedLines);
    containers.push({ name: pyMatch[1] ?? '', start: i, end, kind: 'class' });
  }
  return containers;
}

function collectDefRanges(
  lines: readonly string[],
  maskedLines: readonly string[]
): Array<{ start: number; end: number }> {
  const ranges: Array<{ start: number; end: number }> = [];
  for (let i = 0; i < maskedLines.length; i++) {
    if (/^\s*(?:async\s+)?def\s+[A-Za-z_]\w*\s*\(/.test(maskedLines[i] ?? '')) {
      ranges.push({ start: i, end: findPythonBlockEnd(lines, i, maskedLines) });
    }
  }
  return ranges;
}

function findPythonDeclarations(ctx: ExtractionContext): DeclarationMatch[] {
  const esc = escapeRegExp(ctx.symbolName);
  const classRe = new RegExp(`^\\s*class\\s+${esc}\\b`);
  const defRe = new RegExp(`^\\s*(?:async\\s+)?def\\s+${esc}\\s*\\(`);
  const varRe = new RegExp(`^\\s*${esc}\\s*(?::[^=]+)?=\\s*(?!=)`);

  const classes = collectPythonContainers(ctx.lines, ctx.maskedLines, ctx.ext);
  const targetClasses = ctx.classHint ? classes.filter((c) => c.name === ctx.classHint) : [];
  const defRanges = collectDefRanges(ctx.lines, ctx.maskedLines);
  const matches: DeclarationMatch[] = [];

  const scanLine = (i: number, inTargetClass: boolean) => {
    const rawLine = ctx.lines[i] ?? '';
    const maskedLine = ctx.maskedLines[i] ?? '';
    if (!maskedLine.trim()) return;
    if (!ctx.classHint && classRe.test(maskedLine)) {
      matches.push({ kind: 'class', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) });
      return;
    }
    if (defRe.test(maskedLine)) {
      const inAnyClass = inTargetClass || classes.some((c) => i > c.start && i <= c.end);
      matches.push({
        kind: inAnyClass ? 'method' : 'function',
        lineIndex: i,
        signature: extractCleanSignature(rawLine, maskedLine, ctx.ext),
      });
      return;
    }
    if (varRe.test(maskedLine)) {
      const insideDef = defRanges.some((d) => i >= d.start && i <= d.end);
      if (insideDef) return;
      const indent = rawLine.match(/^\s*/)?.[0].length ?? 0;
      if (inTargetClass || (!ctx.classHint && indent === 0)) {
        matches.push({ kind: 'variable', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) });
      }
    }
  };

  if (ctx.classHint) {
    for (const tc of targetClasses) {
      for (let i = tc.start + 1; i <= tc.end && i < ctx.lines.length; i++) scanLine(i, true);
    }
  } else {
    for (let i = 0; i < ctx.lines.length; i++) scanLine(i, false);
  }
  return matches;
}

export const pythonExtractor: LanguageExtractor = {
  id: 'python',
  extensions: PYTHON_EXTENSIONS,
  supportsSameFileOverloads: false,
  collectContainers: collectPythonContainers,
  findDeclarations: findPythonDeclarations,
  findBlockEnd(lines, maskedLines, declLineIndex) {
    return findPythonBlockEnd(lines, declLineIndex, maskedLines);
  },
  expandStartLine: expandPythonDecoratorStart,
};
