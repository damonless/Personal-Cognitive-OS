export {
  C_CPP_EXTENSIONS,
  PYTHON_EXTENSIONS,
  RUST_EXTENSIONS,
  SUPPORTED_SOURCE_EXTENSIONS,
  TS_JS_EXTENSIONS,
  toCodeAnchor,
} from './types.js';
export type {
  ContainerKind,
  ContainerRange,
  DeclarationMatch,
  ExtractedSymbolBlock,
  ExtractionContext,
  LanguageExtractor,
  LanguageId,
  LexicalMaskOptions,
  ParsedSymbolTarget,
  SymbolFingerprint,
  SymbolKind,
} from './types.js';

export {
  canPrecedeRegexLiteral,
  isNumericDigitSeparator,
  isRustCharLiteral,
  isRustLifetimeToken,
  maskSpanPreserveNewlines,
  matchCppRawString,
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
