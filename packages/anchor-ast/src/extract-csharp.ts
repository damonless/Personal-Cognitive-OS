import { CONTROL_KEYWORDS, escapeRegExp, findBraceBlockEnd } from './brace-block.js';
import { extractCleanSignature } from './comment-stripper.js';
import { isBodylessForwardDeclaration, isDeclarationAfterParens } from './declaration-probes.js';
import { computeDeadPreprocessorLines } from './preprocessor-stack.js';
import {
  CSHARP_EXTENSIONS,
  type ContainerRange,
  type DeclarationMatch,
  type ExtractionContext,
  type LanguageExtractor,
  type SymbolKind,
} from './types.js';

const CS_MOD =
  '(?:(?:public|private|protected|internal|static|readonly|volatile|const|virtual|override|abstract|sealed|extern|unsafe|async|partial|new|required|ref|scoped|file|event)\\s+)*';
const CS_CTOR_MOD = '(?:(?:public|private|protected|internal|static|extern|unsafe)\\s+)*';
const CSHARP_STMT_DENYLIST = new Set([
  'return', 'throw', 'await', 'yield', 'else', 'case', 'goto', 'using', 'namespace',
  'if', 'for', 'foreach', 'while', 'switch', 'catch', 'lock', 'fixed', 'new', 'delete',
  'typeof', 'sizeof', 'nameof', 'default', 'checked', 'unchecked', 'do', 'try', 'finally',
]);

export function stripLeadingCSharpAttributes(line: string): string {
  let i = 0;
  while (i < line.length) {
    while (i < line.length && (line[i] === ' ' || line[i] === '\t')) i++;
    if (line[i] !== '[') break;
    let depth = 1;
    i++;
    while (i < line.length && depth > 0) {
      if (line[i] === '[') depth++;
      else if (line[i] === ']') depth--;
      i++;
    }
    if (depth > 0) return line;
  }
  return line.slice(i);
}

function expandCSharpAttributeStart(lines: readonly string[], declLineIndex: number): number {
  let start = declLineIndex;
  let s = declLineIndex - 1;
  let bal = 0;
  while (s >= 0) {
    const line = lines[s] ?? '';
    const trimmed = line.trim();
    if (bal === 0 && !trimmed.startsWith('[') && !trimmed.endsWith(']')) break;
    for (let c = line.length - 1; c >= 0; c--) {
      if (line[c] === ']') bal++;
      else if (line[c] === '[') bal--;
    }
    if (trimmed.startsWith('[') && bal <= 0) {
      start = s--;
      bal = 0;
      continue;
    }
    if (bal > 0) { s--; continue; }
    break;
  }
  return start;
}

function computeCSharpFieldScopeByLine(maskedLines: readonly string[]): boolean[] {
  const result = new Array<boolean>(maskedLines.length).fill(true);
  const stack: boolean[] = [];
  let pending = '';
  for (let i = 0; i < maskedLines.length; i++) {
    const clean = stripLeadingCSharpAttributes(maskedLines[i] ?? '');
    result[i] = stack.every(Boolean);
    for (let c = 0; c < clean.length; c++) {
      const ch = clean[c] ?? '';
      if (ch === '{') {
        const header = pending.trim();
        stack.push(/\b(?:namespace|class|struct|record|interface|enum)\b/.test(header) && !header.includes('='));
        pending = '';
      } else if (ch === '}') {
        stack.pop();
        pending = '';
      } else if (ch === ';') {
        pending = '';
      } else {
        pending = pending.length > 400 ? pending.slice(-300) + ch : pending + ch;
      }
    }
    pending += ' ';
  }
  return result;
}

function collectCSharpContainers(lines: readonly string[], maskedLines: readonly string[], ext: string): ContainerRange[] {
  const containers: ContainerRange[] = [];
  const re = new RegExp(`^\\s*${CS_MOD}(namespace|class|interface|record\\s+class|record\\s+struct|record|struct)\\s+([A-Za-z_][\\w.]*)\\b`);
  for (let i = 0; i < maskedLines.length; i++) {
    const clean = stripLeadingCSharpAttributes(maskedLines[i] ?? '');
    const m = clean.match(re);
    if (!m) continue;
    const kw = m[1] ?? 'class';
    const name = m[2] ?? '';
    const trimmed = clean.trim();
    if (trimmed.endsWith(';') && !trimmed.includes('{')) {
      if (kw === 'namespace') containers.push({ name, start: i, end: lines.length - 1, kind: 'namespace' });
      continue;
    }
    const end = findBraceBlockEnd(lines, i, ext, maskedLines);
    if (!maskedLines.slice(i, end + 1).some((l) => l.includes('{'))) continue;
    const kind = kw === 'namespace' ? 'namespace' : kw === 'interface' ? 'interface' : kw.includes('struct') ? 'struct' : 'class';
    containers.push({ name, start: i, end, kind });
  }
  return containers;
}

function isValidCSharpTypePrefix(prefix: string): boolean {
  if (!prefix.trim() || /[=;{}]/.test(prefix) || prefix.includes('=>')) return false;
  let angle = 0;
  let paren = 0;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i] ?? '';
    if (ch === '<') angle++;
    else if (ch === '>') { if (--angle < 0) return false; }
    else if (ch === '(') paren++;
    else if (ch === ')') { if (--paren < 0) return false; }
    else if (ch === ',' && angle === 0 && paren === 0) return false;
  }
  if (angle !== 0 || paren !== 0) return false;
  const idents = prefix.match(/[A-Za-z_][A-Za-z0-9_]*/g);
  if (!idents || idents.length === 0) return false;
  return !CSHARP_STMT_DENYLIST.has(idents[0] ?? '') && !CSHARP_STMT_DENYLIST.has(idents[idents.length - 1] ?? '');
}

function hasCSharpPropertyBody(maskedLines: readonly string[], lineIdx: number, afterName: string): boolean {
  const rest = afterName.trim();
  if (rest) return rest.startsWith('{') || rest.startsWith('=>');
  for (let n = lineIdx + 1; n < Math.min(maskedLines.length, lineIdx + 5); n++) {
    const nextTrim = (maskedLines[n] ?? '').trim();
    if (nextTrim) return nextTrim.startsWith('{') || nextTrim.startsWith('=>');
  }
  return false;
}

interface CSharpPatterns {
  readonly typePatterns: ReadonlyArray<{ readonly kind: SymbolKind; readonly regex: RegExp }>;
  readonly finalizerRe: RegExp | null;
  readonly ctorRe: RegExp;
  readonly methodRe: RegExp;
  readonly propOrFieldRe: RegExp;
}

function buildCSharpPatterns(symbolName: string): CSharpPatterns {
  const esc = escapeRegExp(symbolName);
  const isFin = symbolName.startsWith('~');
  const sym = isFin ? esc : `\\b${esc}`;
  return {
    typePatterns: isFin ? [] : [
      { kind: 'namespace', regex: new RegExp(`^\\s*namespace\\s+(?:[A-Za-z_]\\w*\\.)*${esc}\\b`) },
      { kind: 'class', regex: new RegExp(`^\\s*${CS_MOD}(?:class|record(?:\\s+class)?)\\s+${esc}\\b`) },
      { kind: 'struct', regex: new RegExp(`^\\s*${CS_MOD}(?:record\\s+)?struct\\s+${esc}\\b`) },
      { kind: 'interface', regex: new RegExp(`^\\s*${CS_MOD}interface\\s+${esc}\\b`) },
      { kind: 'enum', regex: new RegExp(`^\\s*${CS_MOD}enum\\s+${esc}\\b`) },
      { kind: 'type', regex: new RegExp(`^\\s*${CS_MOD}delegate\\s+.+?\\b${esc}\\s*(?:<[^>]*>)?\\s*\\(`) },
    ],
    finalizerRe: isFin ? new RegExp(`^\\s*(?:(?:extern|unsafe)\\s+)*${esc}\\s*\\(`) : null,
    ctorRe: new RegExp(`^\\s*${CS_CTOR_MOD}${sym}\\s*\\(`),
    methodRe: new RegExp(`^\\s*(.+?)(?:[A-Za-z_]\\w*(?:<[^;{}()]*>)?\\.)?${sym}\\s*(?:<[^;{}()]*>)?\\s*\\(`),
    propOrFieldRe: new RegExp(`^\\s*(.+?)${sym}(?:\\s*\\[[^\\]]*\\])*\\s*(.*)$`),
  };
}

function matchCSharpLine(
  ctx: ExtractionContext,
  i: number,
  pats: CSharpPatterns,
  containers: readonly ContainerRange[],
  inFieldScope: boolean
): DeclarationMatch | null {
  const rawLine = ctx.lines[i] ?? '';
  const maskedLine = ctx.maskedLines[i] ?? '';
  if (!maskedLine.trim() || /^\s*#/.test(maskedLine)) return null;
  const cleanLine = stripLeadingCSharpAttributes(maskedLine);
  if (!cleanLine.trim()) return null;
  const sig = () => extractCleanSignature(rawLine, maskedLine, ctx.ext);

  for (const tp of pats.typePatterns) {
    if (tp.regex.test(cleanLine)) return { kind: tp.kind, lineIndex: i, signature: sig() };
  }
  const enclosing = findEnclosingTypeContainer(containers, i);
  if (pats.finalizerRe?.test(cleanLine)) return { kind: 'method', lineIndex: i, signature: sig() };
  if (enclosing && ctx.symbolName === enclosing.name && pats.ctorRe.test(cleanLine)) {
    if (isDeclarationAfterParens(ctx.maskedLines, i, false)) return { kind: 'method', lineIndex: i, signature: sig() };
  }
  if (!CONTROL_KEYWORDS.has(ctx.symbolName) && !CSHARP_STMT_DENYLIST.has(ctx.symbolName)) {
    const mm = cleanLine.match(pats.methodRe);
    if (mm && isValidCSharpTypePrefix(mm[1] ?? '')) {
      const hasDeclMod = /\b(?:abstract|extern|partial)\b/.test(cleanLine);
      const probeLines = [cleanLine.slice((mm.index ?? 0) + mm[0].length - 1), ...ctx.maskedLines.slice(i + 1)];
      if (isDeclarationAfterParens(probeLines, 0, enclosing?.kind === 'interface' || hasDeclMod)) {
        return { kind: 'method', lineIndex: i, signature: sig() };
      }
    }
    const pm = cleanLine.match(pats.propOrFieldRe);
    if (pm && isValidCSharpTypePrefix(pm[1] ?? '')) {
      if (hasCSharpPropertyBody(ctx.maskedLines, i, pm[2] ?? '')) return { kind: 'property', lineIndex: i, signature: sig() };
      if (inFieldScope && /^(?:=|;|,\s*[A-Za-z_])/.test((pm[2] ?? '').trim())) return { kind: 'variable', lineIndex: i, signature: sig() };
    }
  }
  return null;
}

function findEnclosingTypeContainer(containers: readonly ContainerRange[], lineIdx: number): ContainerRange | null {
  let best: ContainerRange | null = null;
  for (const c of containers) {
    if (c.kind !== 'namespace' && lineIdx > c.start && lineIdx <= c.end && (!best || c.end - c.start < best.end - best.start)) best = c;
  }
  return best;
}

function findCSharpDeclarations(ctx: ExtractionContext): DeclarationMatch[] {
  const deadLines = computeDeadPreprocessorLines(ctx.maskedLines);
  const pats = buildCSharpPatterns(ctx.symbolName);
  const containers = collectCSharpContainers(ctx.lines, ctx.maskedLines, ctx.ext);
  const fieldScope = computeCSharpFieldScopeByLine(ctx.maskedLines);
  const targetRanges = ctx.classHint ? containers.filter((c) => c.name === ctx.classHint) : [];
  const otherRanges = ctx.classHint ? containers.filter((c) => c.name !== ctx.classHint) : [];
  const matches: DeclarationMatch[] = [];
  const seen = new Set<number>();

  const scan = (start: number, end: number, checkOther: boolean) => {
    for (let i = start; i <= end && i < ctx.lines.length; i++) {
      if (deadLines[i] || seen.has(i)) continue;
      if (checkOther && otherRanges.some((oc) => i >= oc.start && i <= oc.end && !targetRanges.some((tc) => i >= tc.start && i <= tc.end && tc.start >= oc.start && tc.end <= oc.end))) continue;
      const m = matchCSharpLine(ctx, i, pats, containers, fieldScope[i] ?? true);
      if (m) { seen.add(i); matches.push(m); }
    }
  };
  if (ctx.classHint) for (const tc of targetRanges) scan(tc.start + 1, tc.end, true);
  else scan(0, ctx.lines.length - 1, false);

  const bodyful = matches.filter((m) => !isBodylessForwardDeclaration(ctx.lines, ctx.maskedLines, m.lineIndex, ctx.ext, m.kind));
  return bodyful.length > 0 ? bodyful : matches;
}

export const csharpExtractor: LanguageExtractor = {
  id: 'csharp',
  extensions: CSHARP_EXTENSIONS,
  supportsSameFileOverloads: true,
  collectContainers: collectCSharpContainers,
  findDeclarations: findCSharpDeclarations,
  findBlockEnd(lines, maskedLines, declLineIndex, ext) {
    return findBraceBlockEnd(lines, declLineIndex, ext, maskedLines);
  },
  expandStartLine: expandCSharpAttributeStart,
};
