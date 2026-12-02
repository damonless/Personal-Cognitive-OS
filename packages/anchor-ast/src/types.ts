import type { CodeAnchor } from '@pcos/contracts';

export type LanguageId = 'c-cpp' | 'ts-js' | 'python' | 'rust';

export type SymbolKind =
  | 'function'
  | 'method'
  | 'class'
  | 'struct'
  | 'interface'
  | 'enum'
  | 'type'
  | 'macro'
  | 'variable'
  | 'file';

export type ContainerKind = 'class' | 'struct' | 'interface' | 'impl' | 'namespace';

export const C_CPP_EXTENSIONS = [
  '.c',
  '.h',
  '.cpp',
  '.hpp',
  '.cc',
  '.cxx',
  '.hh',
  '.hxx',
  '.ino',
] as const;

export const TS_JS_EXTENSIONS = [
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
] as const;

export const PYTHON_EXTENSIONS = ['.py', '.pyw', '.pyi'] as const;

export const RUST_EXTENSIONS = ['.rs'] as const;

export const SUPPORTED_SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...C_CPP_EXTENSIONS,
  ...TS_JS_EXTENSIONS,
  ...PYTHON_EXTENSIONS,
  ...RUST_EXTENSIONS,
]);

export interface LexicalMaskOptions {
  readonly keepStringPlaceholder?: boolean;
}

export interface ParsedSymbolTarget {
  readonly raw: string;
  readonly fileHint?: string;
  readonly classHint?: string;
  readonly symbolName: string;
  readonly isWholeFile: boolean;
}

export interface DeclarationMatch {
  readonly kind: SymbolKind;
  readonly lineIndex: number;
  readonly signature: string;
  readonly containerName?: string;
}

export interface ContainerRange {
  readonly name: string;
  readonly start: number;
  readonly end: number;
  readonly kind: ContainerKind;
}

export interface ExtractedSymbolBlock {
  readonly kind: SymbolKind;
  readonly symbol: string;
  readonly start_line: number;
  readonly end_line: number;
  readonly signature: string;
  readonly block_code: string;
  readonly ast_hash: string;
  readonly skeleton_hash: string;
}

export interface SymbolFingerprint {
  readonly symbol: string;
  readonly file: string;
  readonly kind: SymbolKind;
  readonly start_line: number;
  readonly end_line: number;
  readonly signature: string;
  readonly ast_hash: string;
  readonly skeleton_hash: string;
}

export interface ExtractionContext {
  readonly lines: readonly string[];
  readonly maskedLines: readonly string[];
  readonly ext: string;
  readonly symbolName: string;
  readonly classHint?: string;
}

export interface LanguageExtractor {
  readonly id: LanguageId;
  readonly extensions: readonly string[];
  readonly supportsSameFileOverloads: boolean;
  collectContainers(
    lines: readonly string[],
    maskedLines: readonly string[],
    ext: string
  ): ContainerRange[];
  findDeclarations(ctx: ExtractionContext): DeclarationMatch[];
  findBlockEnd(
    lines: readonly string[],
    maskedLines: readonly string[],
    declLineIndex: number,
    ext: string
  ): number;
  expandStartLine?(lines: readonly string[], declLineIndex: number): number;
}

export function toCodeAnchor(repoId: string, fp: SymbolFingerprint): CodeAnchor {
  return {
    repo_id: repoId,
    file: fp.file,
    symbol: fp.symbol,
    signature_hash: fp.ast_hash,
    line_start: fp.start_line,
    line_end: fp.end_line,
  };
}
