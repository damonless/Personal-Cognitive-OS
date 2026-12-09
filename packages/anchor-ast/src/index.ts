export {
  C_CPP_EXTENSIONS,
  CSHARP_EXTENSIONS,
  PYTHON_EXTENSIONS,
  RUST_EXTENSIONS,
  SUPPORTED_SOURCE_EXTENSIONS,
  TS_JS_EXTENSIONS,
  toCodeAnchor,
} from './types.js';
export type {
  AnchorDriftCheck,
  BranchMismatchInfo,
  CardFreshnessInput,
  CardFreshnessReport,
  ContainerKind,
  ContainerRange,
  DeclarationMatch,
  DriftKind,
  ExpectedBranchStatus,
  ExtractedSymbolBlock,
  ExtractionContext,
  FreshnessCacheStats,
  GitHeadSnapshot,
  GitPaths,
  GitProvenanceMatch,
  LanguageExtractor,
  LanguageId,
  LexicalMaskOptions,
  ParsedSymbolTarget,
  ReanchorCandidate,
  RepoRootMap,
  SignatureDiffResult,
  SymbolFingerprint,
  SymbolKind,
  VerifyAnchorsOptions,
} from './types.js';

export {
  canPrecedeRegexLiteral,
  isNumericDigitSeparator,
  isRustCharLiteral,
  isRustLifetimeToken,
  maskSpanPreserveNewlines,
  matchCppRawString,
  matchCSharpRawString,
  matchCSharpString,
  matchCSharpVerbatimString,
  matchRustRawString,
  shouldContinueCppLineComment,
  trySkipGenericAngles,
} from './lexical-primitives.js';
export type { RawStringMatch } from './lexical-primitives.js';

export { extractCleanSignature, stripCStyleComments } from './comment-stripper.js';

export { maskSourceLexical } from './lexical-mask.js';

export {
  computeAstHash,
  computeStructuralSkeletonHash,
  normalizeCodeStructure,
} from './ast-hash.js';

export {
  CONTROL_KEYWORDS,
  escapeRegExp,
  findBraceBlockEnd,
  getPrecedingToken,
} from './brace-block.js';

export {
  isBodylessForwardDeclaration,
  isDeclarationAfterParens,
} from './declaration-probes.js';

export { cCppExtractor, stripCompilerAttributes } from './extract-c-cpp.js';
export { csharpExtractor, stripLeadingCSharpAttributes } from './extract-csharp.js';
export { extractRelativeBarrelSpecifiers, tsJsExtractor } from './extract-ts-js.js';
export { findPythonBlockEnd, pythonExtractor } from './extract-python.js';
export { parseImplTargetName, rustExtractor } from './extract-rust.js';

export {
  collectWorkspaceSourceFiles,
  isRealSubpathOf,
  parseSymbolTarget,
  resolveBarrelReexportTargets,
  resolveCandidateFilesForSymbol,
  resolveCanonicalRelativePath,
  safeRealpathNative,
} from './target-locator.js';

export {
  SymbolExtractorRegistry,
  buildFingerprintsForTargets,
  defaultExtractorRegistry,
  extractSymbolBlockFromLines,
  extractSymbolFingerprint,
  extractSymbolFingerprintAsync,
  extractSymbolFromSource,
} from './symbol-registry.js';

export {
  clearGitPathsCache,
  extractChangedAnchorsFromGitDiff,
  extractSymbolFingerprintAtCommit,
  extractSymbolFingerprintAtCommitAsync,
  extractSymbolsFromGitCommit,
  readGitHeadSnapshot,
  readGitHeadSnapshotAsync,
  resolveCurrentGitBranch,
  resolveCurrentGitCommit,
  resolveGitPaths,
  spawnGitAsync,
  spawnGitSync,
} from './git-diff-utils.js';
export type { GitCommandResult } from './git-diff-utils.js';

export {
  discoverDescendantBranchRefs,
  discoverDescendantBranchRefsAsync,
  evaluateAnchorBranch,
  evaluateAnchorBranchAsync,
  isGitAncestorOfHead,
  isGitAncestorOfHeadAsync,
  isGitCommitPresent,
  isGitCommitPresentAsync,
  probeGitProvenance,
  probeGitProvenanceAsync,
  resolveCommitBranchLabel,
  resolveCommitBranchLabelAsync,
  resolveGitBranchCommit,
  resolveGitBranchCommitAsync,
} from './git-provenance.js';
export type { BranchEvaluationResult } from './git-provenance.js';

export {
  ANCHOR_AST_CACHE_VERSION,
  FreshnessCache,
  buildSymbolCacheKey,
  clearFreshnessCache,
  defaultFreshnessCache,
} from './freshness-cache.js';

export {
  classifySymbolDrift,
  computeSignatureOnlyHash,
  diffSymbolSignatures,
  findSymbolCallers,
  findSymbolCallersAsync,
  normalizeSignatureText,
} from './signature-diff.js';
export type { DriftClassification } from './signature-diff.js';

export {
  formatFreshnessWarningBanner,
  hasVerifiableCodeAnchors,
  toAnchorFreshness,
  verifyCardFreshness,
  verifyCardFreshnessAsync,
  verifyCodeAnchors,
  verifyCodeAnchorsAsync,
} from './freshness-verifier.js';
