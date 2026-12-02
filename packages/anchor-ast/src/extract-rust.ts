import {
  CONTROL_KEYWORDS,
  escapeRegExp,
  findBraceBlockEnd,
} from './brace-block.js';
import { isBodylessForwardDeclaration } from './declaration-probes.js';
import { trySkipGenericAngles } from './lexical-primitives.js';
import { extractCleanSignature } from './comment-stripper.js';
import {
  RUST_EXTENSIONS,
  type ContainerRange,
  type DeclarationMatch,
  type ExtractionContext,
  type LanguageExtractor,
  type SymbolKind,
} from './types.js';

export function parseImplTargetName(maskedLine: string): string | null {
  const lead = maskedLine.match(/^\s*(?:unsafe\s+)?impl\b/);
  if (!lead) return null;
  let pos = lead[0].length;
  while (pos < maskedLine.length && /\s/.test(maskedLine[pos] ?? '')) pos++;
  if (maskedLine[pos] === '<') {
    const after = trySkipGenericAngles(maskedLine, pos);
    if (after > pos) pos = after;
  }
  const rest = maskedLine.slice(pos).replace(/\{[\s\S]*$/, '').trim();
  if (!rest) return null;

  let angleDepth = 0;
  let parenDepth = 0;
  let targetPart = rest;
  for (let i = 0; i < rest.length; i++) {
    const ch = rest[i] ?? '';
    if (ch === '<') angleDepth++;
    else if (ch === '>') angleDepth = Math.max(0, angleDepth - 1);
    else if (ch === '(') parenDepth++;
    else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
    else if (angleDepth === 0 && parenDepth === 0 && rest.slice(i).match(/^for\b/)) {
      const prev = i > 0 ? (rest[i - 1] ?? '') : ' ';
      if (/\s/.test(prev)) {
        targetPart = rest.slice(i + 3).trim();
        break;
      }
    }
  }
  const cleanTarget = targetPart.replace(/<[\s\S]*$/, '').trim();
  const identMatch = cleanTarget.match(/([A-Za-z_]\w*)\s*$/);
  return identMatch ? (identMatch[1] ?? null) : null;
}

function collectRustContainers(
  lines: readonly string[],
  maskedLines: readonly string[],
  ext: string
): ContainerRange[] {
  const containers: ContainerRange[] = [];
  const typeRe = /^\s*(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|union)\s+([A-Za-z_]\w*)\b/;

  for (let i = 0; i < maskedLines.length; i++) {
    const cleanLine = maskedLines[i] ?? '';
    if (!cleanLine.trim()) continue;
    const implTarget = parseImplTargetName(cleanLine);
    if (implTarget) {
      const end = findBraceBlockEnd(lines, i, ext, maskedLines);
      containers.push({ name: implTarget, start: i, end, kind: 'impl' });
      continue;
    }
    const typeMatch = cleanLine.match(typeRe);
    if (typeMatch && !/;\s*$/.test(cleanLine.trim())) {
      const kw = typeMatch[1] ?? 'struct';
      const name = typeMatch[2] ?? '';
      const end = findBraceBlockEnd(lines, i, ext, maskedLines);
      containers.push({
        name,
        start: i,
        end,
        kind: kw === 'trait' ? 'interface' : 'struct',
      });
    }
  }
  return containers;
}

interface RustPatterns {
  readonly fnRe: RegExp;
  readonly structRe: RegExp;
  readonly enumRe: RegExp;
  readonly traitRe: RegExp;
  readonly typeRe: RegExp;
  readonly varRe: RegExp;
  readonly macroRe: RegExp;
}

function buildRustPatterns(symbolName: string): RustPatterns {
  const esc = escapeRegExp(symbolName);
  const pub = `(?:pub(?:\\([^)]*\\))?\\s+)?`;
  return {
    fnRe: new RegExp(
      `^\\s*${pub}(?:default\\s+)?(?:async\\s+)?(?:unsafe\\s+)?(?:const\\s+)?(?:extern\\s+(?:"[^"]*"\\s+)?)?fn\\s+${esc}\\b`
    ),
    structRe: new RegExp(`^\\s*${pub}(?:struct|union)\\s+${esc}\\b`),
    enumRe: new RegExp(`^\\s*${pub}enum\\s+${esc}\\b`),
    traitRe: new RegExp(`^\\s*${pub}(?:unsafe\\s+)?trait\\s+${esc}\\b`),
    typeRe: new RegExp(`^\\s*${pub}type\\s+${esc}\\b`),
    varRe: new RegExp(`^\\s*${pub}(?:const|static(?:\\s+mut)?)\\s+${esc}\\b`),
    macroRe: new RegExp(`^\\s*macro_rules!\\s+${esc}\\b`),
  };
}

function matchRustLine(
  ctx: ExtractionContext,
  i: number,
  pats: RustPatterns,
  inMethodContainer: boolean
): DeclarationMatch | null {
  const rawLine = ctx.lines[i] ?? '';
  const maskedLine = ctx.maskedLines[i] ?? '';
  if (!maskedLine.trim()) return null;

  const sig = () => extractCleanSignature(rawLine, maskedLine, ctx.ext);
  let kind: SymbolKind | null = null;
  if (!CONTROL_KEYWORDS.has(ctx.symbolName) && pats.fnRe.test(maskedLine)) {
    kind = inMethodContainer ? 'method' : 'function';
  } else if (pats.structRe.test(maskedLine)) kind = 'struct';
  else if (pats.enumRe.test(maskedLine)) kind = 'enum';
  else if (pats.traitRe.test(maskedLine)) kind = 'interface';
  else if (pats.typeRe.test(maskedLine)) kind = 'type';
  else if (pats.varRe.test(maskedLine)) kind = 'variable';
  else if (pats.macroRe.test(maskedLine)) kind = 'macro';

  return kind ? { kind, lineIndex: i, signature: sig() } : null;
}

function findRustDeclarations(ctx: ExtractionContext): DeclarationMatch[] {
  const pats = buildRustPatterns(ctx.symbolName);
  const allContainers = collectRustContainers(ctx.lines, ctx.maskedLines, ctx.ext);
  const methodContainers = allContainers.filter((c) => c.kind === 'impl' || c.kind === 'interface');
  const targetRanges = ctx.classHint ? allContainers.filter((c) => c.name === ctx.classHint) : [];
  const otherRanges = ctx.classHint ? allContainers.filter((c) => c.name !== ctx.classHint) : [];

  const matches: DeclarationMatch[] = [];
  const seen = new Set<number>();

  const scan = (start: number, end: number, checkOther: boolean) => {
    for (let i = start; i <= end && i < ctx.lines.length; i++) {
      if (seen.has(i)) continue;
      if (checkOther && otherRanges.some((oc) => i >= oc.start && i <= oc.end && !targetRanges.some((tc) => i >= tc.start && i <= tc.end))) {
        continue;
      }
      const inMethod = methodContainers.some((mc) => i > mc.start && i < mc.end);
      const m = matchRustLine(ctx, i, pats, inMethod);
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

export const rustExtractor: LanguageExtractor = {
  id: 'rust',
  extensions: RUST_EXTENSIONS,
  supportsSameFileOverloads: false,
  collectContainers: collectRustContainers,
  findDeclarations: findRustDeclarations,
  findBlockEnd(lines, maskedLines, declLineIndex, ext) {
    return findBraceBlockEnd(lines, declLineIndex, ext, maskedLines);
  },
};
