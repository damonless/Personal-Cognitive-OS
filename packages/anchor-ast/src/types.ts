import type { AnchorFreshness, AnchorFreshnessStatus, CodeAnchor } from '@pcos/contracts';

export type LanguageId = 'c-cpp' | 'ts-js' | 'python' | 'rust' | 'csharp';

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
  | 'namespace'
  | 'property'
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

export const CSHARP_EXTENSIONS = ['.cs'] as const;

export const SUPPORTED_SOURCE_EXTENSIONS: ReadonlySet<string> = new Set([
  ...C_CPP_EXTENSIONS,
  ...TS_JS_EXTENSIONS,
  ...PYTHON_EXTENSIONS,
  ...RUST_EXTENSIONS,
  ...CSHARP_EXTENSIONS,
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

export function toCodeAnchor(repoId: string, fp: SymbolFingerprint, branch?: string): CodeAnchor {
  const cleanBranch = branch?.trim();
  return {
    repo_id: repoId,
    file: fp.file,
    symbol: fp.symbol,
    signature_hash: fp.ast_hash,
    line_start: fp.start_line,
    line_end: fp.end_line,
    ...(cleanBranch ? { branch: cleanBranch } : {}),
  };
}

export type RepoRootMap = Readonly<Record<string, string>> | ReadonlyMap<string, string>;

export interface GitPaths {
  readonly gitDir: string;
  readonly commonDir: string;
  readonly repoRoot?: string;
}

export interface GitHeadSnapshot {
  readonly commit: string;
  readonly fullCommit: string;
  readonly branch?: string;
}

export interface SignatureDiffResult {
  readonly equal: boolean;
  readonly beforeNormalized: string;
  readonly afterNormalized: string;
  readonly beforeHash: string;
  readonly afterHash: string;
  readonly summary: string;
}

export type DriftKind =
  | 'none'
  | 'line_shift'
  | 'signature_changed'
  | 'ast_changed'
  | 'missing_file'
  | 'missing_symbol'
  | 'branch_mismatch';

export type ExpectedBranchStatus = 'verified' | 'drifted' | 'ref_not_found' | 'not_checked';

export interface BranchMismatchInfo {
  readonly expected_branch: string;
  readonly current_branch: string;
  readonly expected_branch_status: ExpectedBranchStatus;
  readonly verified_commit?: string;
  readonly hint: string;
}

export interface GitProvenanceMatch {
  readonly verified_on_commit: string;
  readonly verified_on_branch: string;
  readonly file: string;
  readonly line_start: number;
  readonly line_end: number;
}

export interface ReanchorCandidate {
  readonly previous: CodeAnchor;
  readonly updated: CodeAnchor;
}

export interface AnchorDriftCheck {
  readonly anchor: CodeAnchor;
  readonly freshness: AnchorFreshness;
  readonly drift_kind: DriftKind;
  readonly detail: string;
  readonly path_escaped?: boolean;
  readonly unanchored?: boolean;
  readonly skeleton_matched?: boolean;
  readonly recorded_hash?: string;
  readonly live_hash?: string;
  readonly live_signature?: string;
  readonly signature_diff?: SignatureDiffResult;
  readonly callers?: readonly string[];
  readonly git_provenance?: GitProvenanceMatch;
  readonly branch_mismatch?: BranchMismatchInfo;
}

export interface VerifyAnchorsOptions {
  readonly repoRoots?: RepoRootMap;
  readonly defaultRepoRoot?: string;
  readonly baseDir?: string;
  readonly fallbackToDefaultRepo?: boolean;
  readonly baselineCommit?: string;
  readonly recordedBranch?: string;
  readonly checkGitProvenance?: boolean;
  readonly allowSkeletonEquivalence?: boolean;
  readonly includeCallers?: boolean;
  readonly maxCallers?: number;
}

export interface CardFreshnessInput {
  readonly doc_key?: string;
  readonly code_anchors?: readonly CodeAnchor[];
  readonly frontmatter?: {
    readonly id?: string;
    readonly code_anchors?: readonly CodeAnchor[];
  };
}

export interface CardFreshnessReport {
  readonly doc_key?: string;
  readonly skipped_non_code: boolean;
  readonly overall_status: AnchorFreshnessStatus;
  readonly has_drift: boolean;
  readonly anchor_freshness: readonly AnchorFreshness[];
  readonly checks: readonly AnchorDriftCheck[];
  readonly stale_warnings: readonly string[];
  readonly branch_warnings: readonly string[];
  readonly reanchor_candidates: readonly ReanchorCandidate[];
}

export interface FreshnessCacheStats {
  readonly fileHits: number;
  readonly fileMisses: number;
  readonly symbolHits: number;
  readonly symbolMisses: number;
  readonly fileEntries: number;
  readonly symbolEntries: number;
}
