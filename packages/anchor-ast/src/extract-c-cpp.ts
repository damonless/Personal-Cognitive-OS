import {
  CONTROL_KEYWORDS,
  escapeRegExp,
  findBraceBlockEnd,
} from './brace-block.js';
import {
  isBodylessForwardDeclaration,
  isDeclarationAfterParens,
} from './declaration-probes.js';
import { extractCleanSignature } from './comment-stripper.js';
import { computeDeadPreprocessorLines } from './preprocessor-stack.js';
import {
  C_CPP_EXTENSIONS,
  type ContainerRange,
  type DeclarationMatch,
  type ExtractionContext,
  type LanguageExtractor,
  type SymbolKind,
} from './types.js';

const TYPED_VAR_KEYWORD_DENYLIST = new Set([
  'return',
  'using',
  'throw',
  'case',
  'delete',
  'new',
  'typedef',
  'typename',
  'import',
  'package',
  'namespace',
  'goto',
  'else',
  'do',
  'sizeof',
  'co_return',
  'co_yield',
  'co_await',
  'if',
  'for',
  'while',
  'switch',
]);

const AGGREGATE_TAG_KEYWORDS = new Set(['class', 'struct', 'interface', 'enum', 'union']);

const C_FUNC_QUALIFIER_RE =
  /\b(?:public|private|protected|static|inline|virtual|override|final|extern|__interrupt|interrupt|RAMFUNC|__RAMFUNC|__weak|__WEAK|__STATIC_INLINE|__STATIC_FORCEINLINE|__NO_RETURN|cregister|far|near|void|int|char|bool|float|double|uint\d+_t|int\d+_t|size_t|long|short|unsigned|signed|struct|enum|auto)\b/;

function stripBalancedCall(input: string, keywordRe: RegExp): string {
  let out = input;
  let match: RegExpExecArray | null;
  while ((match = keywordRe.exec(out)) !== null) {
    let i = match.index + match[0].length;
    let depth = 1;
    while (i < out.length && depth > 0) {
      if (out[i] === '(') depth++;
      else if (out[i] === ')') depth--;
      i++;
    }
    out = out.slice(0, match.index) + ' ' + out.slice(i);
  }
  return out;
}

export function stripCompilerAttributes(line: string): string {
  let out = stripBalancedCall(line, /__attribute__\s*\(/);
  out = stripBalancedCall(out, /__declspec\s*\(/);
  return out.replace(/\[\[[^\]]*\]\]/g, ' ');
}

function isValidTypedVarPrefix(prefix: string): boolean {
  let angleDepth = 0;
  for (let i = 0; i < prefix.length; i++) {
    const ch = prefix[i] ?? '';
    if (ch === '<') angleDepth++;
    else if (ch === '>') {
      angleDepth--;
      if (angleDepth < 0) return false;
    } else if (ch === ',' && angleDepth === 0) {
      return false;
    }
  }
  if (angleDepth !== 0) return false;
  const idents = prefix.match(/[A-Za-z_][A-Za-z0-9_]*/g);
  if (!idents || idents.length === 0) return false;
  const firstToken = idents[0] ?? '';
  const lastToken = idents[idents.length - 1] ?? '';
  if (TYPED_VAR_KEYWORD_DENYLIST.has(firstToken) || TYPED_VAR_KEYWORD_DENYLIST.has(lastToken)) {
    return false;
  }
  if (idents.length === 1 && AGGREGATE_TAG_KEYWORDS.has(firstToken)) return false;
  return true;
}

function computeDeclarationScopeByLine(
  lines: readonly string[],
  maskedLines: readonly string[]
): boolean[] {
  const result = new Array<boolean>(maskedLines.length).fill(true);
  const scopeStack: boolean[] = [];
  let pendingHeader = '';
  let pendingRawHeader = '';

  for (let i = 0; i < maskedLines.length; i++) {
    const line = maskedLines[i] ?? '';
    const rawLine = lines[i] ?? '';
    result[i] = scopeStack.every(Boolean);
    for (let c = 0; c < line.length; c++) {
      const ch = line[c] ?? '';
      if (ch === '{') {
        const header = pendingHeader.trim();
        const isExternBlock =
          /\bextern\b/.test(header) && /\bextern\s+"[^"]+"/.test(pendingRawHeader);
        const isContainer =
          /\b(?:namespace|class|struct|enum|union|interface)\b/.test(header) || isExternBlock;
        scopeStack.push(isContainer && !header.includes('='));
        pendingHeader = '';
        pendingRawHeader = '';
      } else if (ch === '}') {
        if (scopeStack.length > 0) scopeStack.pop();
        pendingHeader = '';
        pendingRawHeader = '';
      } else if (ch === ';') {
        pendingHeader = '';
        pendingRawHeader = '';
      } else {
        pendingHeader += ch;
        pendingRawHeader += rawLine[c] ?? '';
        if (pendingHeader.length > 400) {
          pendingHeader = pendingHeader.slice(-300);
          pendingRawHeader = pendingRawHeader.slice(-300);
        }
      }
    }
    pendingHeader += ' ';
    pendingRawHeader += ' ';
  }
  return result;
}

function collectCCppContainers(
  lines: readonly string[],
  maskedLines: readonly string[],
  ext: string
): ContainerRange[] {
  const containers: ContainerRange[] = [];
  const containerRe =
    /^\s*(?:template\s*<[^>]*>\s*)?(?:typedef\s+)?(?:(?:final|alignas\s*\([^)]*\))\s+)*(class|struct|union|namespace)\s+([A-Za-z_]\w*)\b/;

  for (let i = 0; i < maskedLines.length; i++) {
    const cleanLine = maskedLines[i] ?? '';
    const match = cleanLine.match(containerRe);
    if (!match) continue;
    const trimmed = cleanLine.trim();
    if (trimmed.endsWith(';') && !trimmed.includes('{')) continue;
    const kw = match[1] ?? 'class';
    const name = match[2] ?? '';
    const kind = kw === 'namespace' ? 'namespace' : kw === 'struct' || kw === 'union' ? 'struct' : 'class';
    const end = findBraceBlockEnd(lines, i, ext, maskedLines);
    containers.push({ name, start: i, end, kind });
  }
  return containers;
}

function findTypedefOpeningLine(
  maskedLines: readonly string[],
  closingLineIdx: number
): { lineIndex: number; kind: SymbolKind } | null {
  let depth = 0;
  const minLine = Math.max(0, closingLineIdx - 200);
  for (let i = closingLineIdx; i >= minLine; i--) {
    const line = maskedLines[i] ?? '';
    for (let c = line.length - 1; c >= 0; c--) {
      if (line[c] === '}') depth++;
      else if (line[c] === '{') depth--;
    }
    if (depth <= 0) {
      const m = line.match(/^\s*typedef\s+(struct|enum|union)\b/);
      if (m) {
        return { lineIndex: i, kind: m[1] === 'enum' ? 'enum' : 'struct' };
      }
      if (i < closingLineIdx && line.includes(';')) return null;
    }
  }
  return null;
}

interface CppPatterns {
  readonly esc: string;
  readonly defineRe: RegExp;
  readonly qualifiedRe: RegExp | null;
  readonly otherQualifiedRe: RegExp | null;
  readonly aggregateRe: RegExp;
  readonly typedefAliasEndRe: RegExp;
  readonly usingOrTypedefRe: RegExp;
  readonly methodRe: RegExp;
  readonly funcRe: RegExp;
  readonly typedVarRe: RegExp;
}

function buildCppPatterns(symbolName: string, classHint?: string): CppPatterns {
  const esc = escapeRegExp(symbolName);
  const clsEsc = classHint ? escapeRegExp(classHint) : '';
  return {
    esc,
    defineRe: new RegExp(`^\\s*#\\s*define\\s+${esc}\\b`),
    qualifiedRe: classHint
      ? new RegExp(`\\b${clsEsc}\\s*::\\s*${esc}\\s*\\([^;{]*(?:\\{.*)?$`)
      : null,
    otherQualifiedRe: classHint ? new RegExp(`\\b([A-Za-z_]\\w*)\\s*::\\s*${esc}\\b`) : null,
    aggregateRe: new RegExp(`^\\s*(?:typedef\\s+)?(class|struct|enum(?:\\s+class)?|union)\\s+${esc}\\b`),
    typedefAliasEndRe: new RegExp(`\\}\\s*${esc}\\s*;\\s*$`),
    usingOrTypedefRe: new RegExp(`^(?:\\s*using\\s+${esc}\\s*=|\\s*typedef\\s+.+\\b${esc}\\s*;)`),
    methodRe: new RegExp(
      `^\\s*(?:(?:public|private|protected|static|inline|virtual|override|final|constexpr|consteval|\\*)\\s+)*${esc}\\s*(?:<[^>]*>)?\\s*\\([^;{]*(?:\\{.*|;)?$`
    ),
    funcRe: new RegExp(
      `^\\s*(?:(?:static|inline|extern|const|constexpr|volatile|unsigned|signed|struct|enum|__interrupt|interrupt|RAMFUNC|__RAMFUNC|__weak|__WEAK|__STATIC_INLINE|__STATIC_FORCEINLINE|__NO_RETURN|cregister|far|near)\\s+)*[A-Za-z_][A-Za-z0-9_:*&<>\\s]*\\b${esc}\\s*\\([^;{]*(?:\\{.*|;)?$`
    ),
    typedVarRe: new RegExp(
      `^\\s*(?:extern\\s+)?([A-Za-z_][A-Za-z0-9_:<>*&\\[\\],\\s]*?(?:\\s+|[*&]\\s*))${esc}(?:\\s*\\[[^\\]]*\\])*\\s*(?:=|;|,\\s*[A-Za-z_*&]|\\{)`
    ),
  };
}

function matchCppLine(
  ctx: ExtractionContext,
  i: number,
  pats: CppPatterns
): DeclarationMatch | null {
  const rawLine = ctx.lines[i] ?? '';
  const maskedLine = ctx.maskedLines[i] ?? '';
  if (!maskedLine.trim()) return null;

  if (pats.defineRe.test(maskedLine)) {
    return { kind: 'macro', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) };
  }
  if (/^\s*#/.test(maskedLine)) return null;

  const cleanLine = stripCompilerAttributes(maskedLine);
  if (pats.qualifiedRe && pats.qualifiedRe.test(cleanLine)) {
    return { kind: 'method', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) };
  }
  if (pats.otherQualifiedRe && ctx.classHint) {
    const qm = cleanLine.match(pats.otherQualifiedRe);
    if (qm && qm[1] !== ctx.classHint) return null;
  }

  const agg = cleanLine.match(pats.aggregateRe);
  if (agg) {
    const kw = agg[1] ?? 'struct';
    const kind: SymbolKind = kw.startsWith('enum') ? 'enum' : kw === 'class' ? 'class' : 'struct';
    return { kind, lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) };
  }

  if (pats.typedefAliasEndRe.test(cleanLine)) {
    const opened = findTypedefOpeningLine(ctx.maskedLines, i);
    if (opened) {
      return {
        kind: opened.kind,
        lineIndex: opened.lineIndex,
        signature: extractCleanSignature(
          ctx.lines[opened.lineIndex] ?? '',
          ctx.maskedLines[opened.lineIndex] ?? '',
          ctx.ext
        ),
      };
    }
  }

  if (pats.usingOrTypedefRe.test(cleanLine)) {
    return { kind: 'type', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) };
  }

  if (!CONTROL_KEYWORDS.has(ctx.symbolName)) {
    const isMethod = pats.methodRe.test(cleanLine);
    const isFunc = !isMethod && pats.funcRe.test(cleanLine);
    if (isMethod || isFunc) {
      const hasQual = C_FUNC_QUALIFIER_RE.test(cleanLine);
      if (hasQual || isDeclarationAfterParens(ctx.maskedLines, i, false)) {
        return {
          kind: isMethod ? 'method' : 'function',
          lineIndex: i,
          signature: extractCleanSignature(rawLine, maskedLine, ctx.ext),
        };
      }
    }
  }

  const varMatch = cleanLine.match(pats.typedVarRe);
  if (varMatch && isValidTypedVarPrefix(varMatch[1] ?? '')) {
    return { kind: 'variable', lineIndex: i, signature: extractCleanSignature(rawLine, maskedLine, ctx.ext) };
  }
  return null;
}

function isInsideOtherRange(
  lineIdx: number,
  targetRanges: readonly ContainerRange[],
  otherRanges: readonly ContainerRange[]
): boolean {
  for (const oc of otherRanges) {
    if (lineIdx >= oc.start && lineIdx <= oc.end) {
      const insideTarget = targetRanges.some(
        (tc) => lineIdx >= tc.start && lineIdx <= tc.end && tc.start >= oc.start && tc.end <= oc.end
      );
      if (!insideTarget) return true;
    }
  }
  return false;
}

function findCCppDeclarations(ctx: ExtractionContext): DeclarationMatch[] {
  const deadLines = computeDeadPreprocessorLines(ctx.maskedLines);
  const pats = buildCppPatterns(ctx.symbolName, ctx.classHint);
  const containers = ctx.classHint
    ? collectCCppContainers(ctx.lines, ctx.maskedLines, ctx.ext)
    : [];
  const targetRanges = ctx.classHint ? containers.filter((c) => c.name === ctx.classHint) : [];
  const otherRanges = ctx.classHint ? containers.filter((c) => c.name !== ctx.classHint) : [];

  const matches: DeclarationMatch[] = [];
  const seenLines = new Set<number>();

  const scanRange = (start: number, end: number, checkOther: boolean) => {
    for (let i = start; i <= end && i < ctx.lines.length; i++) {
      if (deadLines[i] || seenLines.has(i)) continue;
      if (checkOther && isInsideOtherRange(i, targetRanges, otherRanges)) continue;
      const m = matchCppLine(ctx, i, pats);
      if (m && !seenLines.has(m.lineIndex)) {
        seenLines.add(m.lineIndex);
        matches.push(m);
      }
    }
  };

  if (ctx.classHint) {
    for (const tc of targetRanges) scanRange(tc.start + 1, tc.end, true);
    if (pats.qualifiedRe) {
      for (let i = 0; i < ctx.lines.length; i++) {
        if (deadLines[i] || seenLines.has(i)) continue;
        const clean = stripCompilerAttributes(ctx.maskedLines[i] ?? '');
        if (pats.qualifiedRe.test(clean)) {
          seenLines.add(i);
          matches.push({
            kind: 'method',
            lineIndex: i,
            signature: extractCleanSignature(ctx.lines[i] ?? '', ctx.maskedLines[i] ?? '', ctx.ext),
          });
        }
      }
    }
  } else {
    scanRange(0, ctx.lines.length - 1, false);
  }

  let filtered = matches;
  if (filtered.length > 1) {
    const scopeFlags = computeDeclarationScopeByLine(ctx.lines, ctx.maskedLines);
    const inDeclScope = filtered.filter((m) => m.kind !== 'variable' || scopeFlags[m.lineIndex] !== false);
    if (inDeclScope.length > 0) filtered = inDeclScope;
  }

  const bodyful = filtered.filter(
    (m) => !isBodylessForwardDeclaration(ctx.lines, ctx.maskedLines, m.lineIndex, ctx.ext, m.kind)
  );
  return bodyful.length > 0 ? bodyful : filtered;
}

export const cCppExtractor: LanguageExtractor = {
  id: 'c-cpp',
  extensions: C_CPP_EXTENSIONS,
  supportsSameFileOverloads: true,
  collectContainers: collectCCppContainers,
  findDeclarations: findCCppDeclarations,
  findBlockEnd(lines, maskedLines, declLineIndex, ext) {
    return findBraceBlockEnd(lines, declLineIndex, ext, maskedLines);
  },
};
