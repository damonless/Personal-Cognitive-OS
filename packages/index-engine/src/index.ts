import type { SearchOutput } from '@pcos/contracts';
import { PalaceFs } from '@pcos/palace-fs';
import { PalaceDb, resolvePalaceDbPath } from './db.js';
import {
  getDocument,
  getInboundEdges,
  getIndexStats,
  getOutboundEdges,
  getSections,
  type IndexStats,
  type IndexedDocumentRow,
  type IndexedEdgeRow,
  type IndexedSectionRow,
} from './graph.js';
import {
  runLazySync,
  type LazySyncOptions,
  type LazySyncResult,
  type MountWatchState,
  type SyncSkippedError,
} from './lazy-sync.js';
import { compileLexiconConfig, DEFAULT_LEXICON, type CompiledLexicon } from './lexicon.js';
import {
  assertFederatedSearchAllowed,
  fitFederatedResultsToBudget,
  makeOfflineFederatedNotice,
  type FederatedSearchProvider,
} from './federated.js';
import { executeSearch, type SearchOptions } from './search.js';

export interface IndexEngineOptions {
  readonly customDbPath?: string;
  readonly localOverrideJson?: string;
  readonly enableWatcher?: boolean;
  readonly lexicon?: CompiledLexicon;
  readonly excludedPrefixes?: readonly string[];
  readonly strictConfidentiality?: boolean;
  readonly federatedProvider?: FederatedSearchProvider;
}

/**
 * Layer 2A incremental dual-FTS5 search & graph engine over `.pcos/palace.db`.
 */
export class IndexEngine {
  readonly palace: PalaceFs;
  readonly db: PalaceDb;
  private readonly watchers = new Map<string, MountWatchState>();
  private readonly coldVerifiedMounts = new Set<string>();
  private readonly enableWatcher: boolean;
  private readonly lexicon: CompiledLexicon;
  private readonly excludedPrefixes: readonly string[];
  private readonly strictConfidentiality: boolean;
  private readonly federatedProvider: FederatedSearchProvider | undefined;

  private constructor(palace: PalaceFs, db: PalaceDb, opts: IndexEngineOptions) {
    this.palace = palace;
    this.db = db;
    this.enableWatcher = opts.enableWatcher !== false;
    this.lexicon = opts.lexicon ?? DEFAULT_LEXICON;
    this.excludedPrefixes = opts.excludedPrefixes ?? [];
    this.strictConfidentiality = opts.strictConfidentiality !== false;
    this.federatedProvider = opts.federatedProvider;
  }

  static open(palaceRoot: string, opts: IndexEngineOptions = {}): IndexEngine {
    const palace = PalaceFs.open(
      palaceRoot,
      opts.localOverrideJson !== undefined ? { localOverrideJson: opts.localOverrideJson } : undefined
    );
    const db = PalaceDb.open(palaceRoot, opts.customDbPath);
    return new IndexEngine(palace, db, opts);
  }

  sync(options: LazySyncOptions = {}): Promise<LazySyncResult> {
    return runLazySync(this.db, this.palace, this.watchers, this.enableWatcher, {
      strictConfidentiality: this.strictConfidentiality,
      excludedPrefixes: this.excludedPrefixes,
      coldVerifiedMounts: this.coldVerifiedMounts,
      ...options,
    });
  }

  async rebuild(options: Omit<LazySyncOptions, 'fullScan'> = {}): Promise<LazySyncResult> {
    this.db.clearAllIndexedData();
    this.coldVerifiedMounts.clear();
    for (const st of this.watchers.values()) {
      st.dirtyFiles.clear();
      st.dirtyDirs.clear();
      st.overflow = false;
    }
    return this.sync({ ...options, fullScan: true });
  }

  async search(opts: SearchOptions): Promise<SearchOutput> {
    let federatedPolicy: 'allowed' | 'disabled' | null = null;
    if (opts.include_federated) {
      federatedPolicy = assertFederatedSearchAllowed(this.palace, {
        ...(opts.visibility !== undefined ? { visibility: opts.visibility } : {}),
        ...(opts.mounts !== undefined ? { mounts: opts.mounts } : {}),
        ...(opts.rings !== undefined ? { rings: opts.rings } : {}),
      });
    }

    const syncRes = await this.sync();
    const localOut = executeSearch(this.db, {
      ...opts,
      activeMountIds: opts.activeMountIds ?? this.palace.config.registry.getActiveMountIds(),
      lexicon: opts.lexicon ?? this.lexicon,
      lazySyncMs: syncRes.lazy_sync_ms,
    });

    if (!opts.include_federated) {
      return localOut;
    }
    if (federatedPolicy !== 'allowed' || opts.level !== 'L1' || !opts.query?.trim()) {
      return fitFederatedResultsToBudget(localOut, []);
    }

    const provider = opts.federatedProvider ?? this.federatedProvider;
    if (!provider) {
      return fitFederatedResultsToBudget(localOut, [
        makeOfflineFederatedNotice('No federated gdrive:// provider configured (offline_uri)'),
      ] as unknown as Record<string, unknown>[]);
    }

    const outcome = await provider.search({
      query: opts.query.trim(),
      limit: Math.max(1, Math.min(opts.limit ?? 10, 20)),
    });
    const fedItems =
      outcome.status === 'offline_uri'
        ? ([makeOfflineFederatedNotice(outcome.warning)] as unknown as Record<string, unknown>[])
        : (outcome.hits as unknown as Record<string, unknown>[]);
    return fitFederatedResultsToBudget(localOut, fedItems);
  }

  getDocument(docKeyOrId: string): IndexedDocumentRow | null {
    return getDocument(this.db, docKeyOrId);
  }

  getSections(docKey: string): IndexedSectionRow[] {
    return getSections(this.db, docKey);
  }

  getOutboundEdges(docKey: string): IndexedEdgeRow[] {
    return getOutboundEdges(this.db, docKey);
  }

  getInboundEdges(docKeyOrId: string): IndexedEdgeRow[] {
    return getInboundEdges(this.db, docKeyOrId);
  }

  stats(): IndexStats {
    return getIndexStats(this.db);
  }

  close(): void {
    for (const st of this.watchers.values()) st.watcher?.close();
    this.watchers.clear();
    this.coldVerifiedMounts.clear();
    this.db.close();
  }

  [Symbol.dispose](): void {
    this.close();
  }
}

export { PalaceDb, resolvePalaceDbPath } from './db.js';
export {
  compileLexiconConfig,
  DEFAULT_LEXICON,
  getDirectTermSynonyms,
  getTermExpansions,
  normalizeQuery,
  splitCompoundIdentifier,
  stemEnglishToken,
  type CompiledLexicon,
  type DomainLexiconConfig,
  type NormalizedQuery,
} from './lexicon.js';
export {
  buildSearchableTagsText,
  extractDocumentEdges,
  extractMarkdownSections,
  sliceMarkdownSection,
  type EdgeRecord,
  type SectionRecord,
} from './markdown-extract.js';
export { estimateTokens, executeSearch, type SearchOptions } from './search.js';
export {
  GdriveFederatedProvider,
  assertFederatedSearchAllowed,
  buildDriveFullTextQuery,
  fitFederatedResultsToBudget,
  makeOfflineFederatedNotice,
  parseGdriveFullTextOutput,
  type FederatedBackendTool,
  type FederatedL1Hit,
  type FederatedProcessExecutor,
  type FederatedProcessRequest,
  type FederatedProcessResult,
  type FederatedSearchOutcome,
  type FederatedSearchProvider,
  type FederatedSearchRequest,
  type GdriveFederatedProviderOptions,
} from './federated.js';
export {
  getDocument,
  getInboundEdges,
  getIndexStats,
  getOutboundEdges,
  getSections,
  type IndexStats,
  type IndexedDocumentRow,
  type IndexedEdgeRow,
  type IndexedSectionRow,
} from './graph.js';
export {
  computeDocAliases,
  computePeerGraph,
  ensureAliasIndexReady,
  normalizeTargetRef,
  resolveAllEdges,
  resolveIncrementalEdges,
} from './edge-resolver.js';
export {
  projectEnabledKitsIntoDb,
  readVirtualKitDocument,
  type KitProjectionSpec,
} from './kit-projector.js';
export {
  buildCjkIndexAugmentation,
  computeCjkRunCharCoverage,
  expandCjkBigramTokens,
  expandQueryCjkTokens,
  extractCjkAndTokens,
  extractQueryCoverageUnits,
  extractQuerySegments,
  splitQueryCjkSubruns,
  type QuerySegment,
} from './cjk-tokenizer.js';
export {
  clearToolRecommenderCache,
  recommendToolsForQuery,
  type RecommendToolsOptions,
  type ToolRecommendationSource,
} from './tool-recommender.js';
export { probeDarwinCoalescedMarkdownFiles } from './lazy-sync.js';
export type { DirtyPathHint, LazySyncOptions, LazySyncResult, SyncSkippedError } from './lazy-sync.js';
export { listDocKeysForMount, purgeMount } from './sync-store.js';
