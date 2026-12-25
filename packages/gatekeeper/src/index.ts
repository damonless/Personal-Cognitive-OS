export { GatePipeline, assertGatePassed } from './pipeline.js';
export {
  DEFAULT_GATE_NAMES,
  type DefaultGateName,
  type ExistingDocumentState,
  type GateAction,
  type GateExecutionContext,
  type GateMiddlewareOutput,
  type GateMiddlewarePlugin,
  type GatePipelineOptions,
  type GatePipelineResult,
  type WriteSchemaValidator,
} from './types.js';

export { createSchemaGate } from './gates/schema-gate.js';
export { createMountAuthorityGate } from './gates/mount-authority-gate.js';
export { createConfidentialityGate } from './gates/confidentiality-gate.js';
export { createSecuritySecretsGate } from './gates/security-secrets-gate.js';
export { createRedosGate } from './gates/redos-gate.js';
export { createAbstractionGate } from './gates/abstraction-gate.js';
export { createEvidenceLockGate } from './gates/evidence-lock-gate.js';
export { createFidelityGate } from './gates/fidelity-gate.js';
export { createSnapshotGuard } from './gates/snapshot-guard.js';

export {
  PLACEHOLDER_EMAIL_DOMAIN_RE,
  PUBLIC_PII_RULES,
  STRONG_PREFIX_SECRET_RULES,
  findPublicPiiMatch,
  isReservedPublicEmail,
  isValidCnResidentId,
  scanPublicPiiViolations,
  type PublicPiiMatch,
  type PublicPiiRule,
  type PublicPiiViolation,
  type StrongPrefixSecretRule,
} from './secret-pii-rules.js';

export {
  DESTRUCTIVE_SHELL_PATTERNS,
  DYNAMIC_CODE_EXEC_PATTERNS,
  GOVERNANCE_BYPASS_PATTERNS,
  PORTABILITY_PATH_PATTERNS,
  PROGRAMMATIC_DESTRUCTIVE_PATTERNS,
  REMOTE_EXEC_AND_EXFIL_PATTERNS,
  SECRET_LEAK_PATTERNS,
  TOOL_NETWORK_PATTERNS,
  extractAndStripFencedCodeBlocks,
  findUnnegatedProsePattern,
  isClauseSingleNegated,
  scanSecurityViolations,
  scrubLocalUserPaths,
  type SecurityRule,
  type SecurityViolation,
  type SecurityViolationCategory,
} from './security-patterns.js';

export {
  extractCandidateRegexes,
  hasUnsafeHookRegex,
  hasUnsafeRegex,
  type ExtractedRegexCandidate,
} from './redos-guard.js';

export {
  auditGate1_5,
  detectConcreteProductModels,
  detectCoupledIdentifiersInRule,
  detectDomainNumbersInRule,
  stripCaseAnchorLines,
  type Gate1_5Violation,
  type Gate1_5ViolationCode,
} from './abstraction-scanner.js';

export {
  CLAUSE_STOP_WORDS,
  calculateClauseSimilarity,
  compareRuleClauses,
  extractActionableClauses,
  normalizeClauseText,
  tokenizeClauseText,
} from './clause-preservation.js';

export {
  CONTRASTIVE_STOPWORDS,
  isValidContrastiveEvidence,
} from './evidence-verifier.js';

export {
  captureWorkspaceMutationSignature,
  captureWorkspaceSnapshot,
  prepareEphemeralStageWorkspace,
  restoreWorkspaceSnapshot,
  rollbackDocumentSnapshot,
  type WorkspaceRollbackSnapshot,
} from './workspace-snapshot.js';
