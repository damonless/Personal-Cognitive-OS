import {
  CONTROL_KEYWORDS,
  escapeRegExp,
  findBraceBlockEnd,
} from './brace-block.js';
import { extractCleanSignature, stripCStyleComments } from './comment-stripper.js';
import {
  isBodylessForwardDeclaration,
  isDeclarationAfterParens,
} from './declaration-probes.js';
import {
  TS_JS_EXTENSIONS,
  type ContainerRange,
  type DeclarationMatch,
  type ExtractionContext,
  type LanguageExtractor,
  type SymbolKind,
} from './types.js';

const TS_MODIFIER_RE = /\b(?:public|private|protected|static|async|function|get|set)\b/;

function collectTsJsContainers(
  lines: readonly string[],
  maskedLines: readonly string[],
  ext: string
): ContainerRange[] {
  const containers: ContainerRange[] = [];
  const containerRe =
    /^\s*(?:export\s+)?(?:default\s+)?(?:declare\s+)?(?:abstract\s+)?(class|interface)\s+([A-Za-z_$][\w$]*)\b/;

  for (let i = 0; i < maskedLines.length; i++) {
    const clean = maskedLines[i] ?? '';
    const match = clean.match(containerRe);
    if (!match) continue;
    const kw = match[1] ?? 'class';
    const name = match[2] ?? '';
    const end = findBraceBlockEnd(lines, i, ext, maskedLines);
    containers.push({
      name,
      start: i,
      end,
      kind: kw === 'interface' ? 'interface' : 'class',
    });
  }
  return containers;
}

interface TsJsPatterns {
  readonly declPatterns: ReadonlyArray<{ readonly kind: SymbolKind; readonly regex: RegExp }>;
  readonly methodRe: RegExp;
  readonly interfaceMethodRe: RegExp;
}

function buildTsJsPatterns(symbolName: string): TsJsPatterns {
  const esc = escapeRegExp(symbolName);
  return {
    declPatterns: [
      {
        kind: 'class',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:abstract\\s+)?class\\s+${esc}\\b`),
      },
      {
        kind: 'interface',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?interface\\s+${esc}\\b`),
      },
      {
        kind: 'type',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?type\\s+${esc}\\b`),
      },
      {
        kind: 'enum',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:const\\s+)?enum\\s+${esc}\\b`),
      },
      {
        kind: 'function',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:default\\s+)?(?:declare\\s+)?(?:async\\s+)?function\\s*\\*?\\s+${esc}\\b`),
      },
      {
        kind: 'variable',
        regex: new RegExp(`^\\s*(?:export\\s+)?(?:declare\\s+)?(?:const|let|var)\\s+${esc}\\b`),
      },
    ],
    methodRe: new RegExp(
      `^\\s*(?:(?:public|private|protected|static|readonly|async|override|abstract|get|set|\\*)\\s+)*${esc}\\s*(?:<[^>]*>)?\\s*\\([^;{]*(?:\\{.*)?$`
    ),
    interfaceMethodRe: new RegExp(
      `^\\s*(?:(?:public|private|protected|static|readonly|async|override|get|set)\\s+)*${esc}\\s*(?:\\?)?\\s*(?:<[^>]*>)?\\s*\\([^;{]*;?\\s*$`
    ),
  };
}

function matchTsJsLine(
  ctx: ExtractionContext,
  i: number,
  pats: TsJsPatterns,
  insideInterface: boolean
): DeclarationMatch | null {
  const rawLine = ctx.lines[i] ?? '';
  const maskedLine = ctx.maskedLines[i] ?? '';
  if (!maskedLine.trim()) return null;

  for (const pat of pats.declPatterns) {
    if (pat.regex.test(maskedLine)) {
      return {
        kind: pat.kind,
        lineIndex: i,
        signature: extractCleanSignature(rawLine, maskedLine, ctx.ext),
      };
    }
  }

  if (CONTROL_KEYWORDS.has(ctx.symbolName)) return null;
  const matchedMethod =
    pats.methodRe.test(maskedLine) || (insideInterface && pats.interfaceMethodRe.test(maskedLine));
  if (!matchedMethod) return null;

  if (!TS_MODIFIER_RE.test(maskedLine) && !isDeclarationAfterParens(ctx.maskedLines, i, insideInterface)) {
    return null;
  }
  return {
    kind: 'method',
    lineIndex: i,
    signature: extractCleanSignature(rawLine, maskedLine, ctx.ext),
  };
}

function isInsideOtherContainer(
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

function findTsJsDeclarations(ctx: ExtractionContext): DeclarationMatch[] {
  const pats = buildTsJsPatterns(ctx.symbolName);
  const allContainers = collectTsJsContainers(ctx.lines, ctx.maskedLines, ctx.ext);
  const interfaceRanges = allContainers.filter((c) => c.kind === 'interface');
  const targetRanges = ctx.classHint ? allContainers.filter((c) => c.name === ctx.classHint) : [];
  const otherRanges = ctx.classHint ? allContainers.filter((c) => c.name !== ctx.classHint) : [];

  const matches: DeclarationMatch[] = [];
  const seen = new Set<number>();

  const scan = (start: number, end: number, checkOther: boolean) => {
    for (let i = start; i <= end && i < ctx.lines.length; i++) {
      if (seen.has(i)) continue;
      if (checkOther && isInsideOtherContainer(i, targetRanges, otherRanges)) continue;
      const insideIface = interfaceRanges.some((ir) => i > ir.start && i < ir.end);
      const m = matchTsJsLine(ctx, i, pats, insideIface);
      if (m) {
        seen.add(i);
        matches.push(m);
      }
    }
  };

  if (ctx.classHint) {
    for (const tc of targetRanges) scan(tc.start, tc.end, true);
  } else {
    scan(0, ctx.lines.length - 1, false);
  }

  const bodyful = matches.filter(
    (m) => !isBodylessForwardDeclaration(ctx.lines, ctx.maskedLines, m.lineIndex, ctx.ext, m.kind)
  );
  return bodyful.length > 0 ? bodyful : matches;
}

export function extractRelativeBarrelSpecifiers(rawContent: string, ext = '.ts'): string[] {
  if (!rawContent || !rawContent.includes('from')) return [];
  const stripped = stripCStyleComments(rawContent, ext);
  const re =
    /(?:^|[\n\r;])\s*export\s+(?:\*(?:\s+as\s+[A-Za-z_$][\w$]*)?|\{[^}]*\})\s+from\s+['"](\.[^'"]+)['"]/g;
  const specifiers: string[] = [];
  const seen = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = re.exec(stripped)) !== null) {
    const spec = m[1]?.trim();
    if (spec && !seen.has(spec)) {
      seen.add(spec);
      specifiers.push(spec);
    }
  }
  return specifiers;
}

export const tsJsExtractor: LanguageExtractor = {
  id: 'ts-js',
  extensions: TS_JS_EXTENSIONS,
  supportsSameFileOverloads: true,
  collectContainers: collectTsJsContainers,
  findDeclarations: findTsJsDeclarations,
  findBlockEnd(lines, maskedLines, declLineIndex, ext) {
    return findBraceBlockEnd(lines, declLineIndex, ext, maskedLines);
  },
};
