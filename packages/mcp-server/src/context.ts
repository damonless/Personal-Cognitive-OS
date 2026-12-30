import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  isPcosError,
  validateKitManifest,
  type ErrorEnvelope,
  type HostTarget,
  type KitEntry,
  type QualifiedId,
} from '@pcos/contracts';
import { CuratorEngine, toPreferenceCards, type CuratorEngineOptions } from '@pcos/curator';
import { type HostSyncUndoResult, type SyncResult } from '@pcos/host-sync';
import {
  GdriveFederatedProvider,
  estimateTokens,
  projectEnabledKitsIntoDb,
  resolveAllEdges,
  type FederatedSearchProvider,
} from '@pcos/index-engine';
import { getMountSubdirs, parsePcosYaml } from '@pcos/palace-fs';
import {
  ToolSandbox,
  createFederatedCommandExecutor,
  type FederatedExecutorOptions,
  type RegisteredToolSpec,
} from '@pcos/runtime-exec';

const QUALIFIED_ID_RE = /^([a-z0-9][a-z0-9-]*:)?[a-z0-9][a-z0-9._-]{1,127}$/;

export interface McpServerOptions {
  readonly palaceRoot: string;
  readonly curatorOptions?: CuratorEngineOptions;
  readonly sandbox?: ToolSandbox;
  readonly kitRoots?: readonly string[];
  readonly registeredTools?: readonly RegisteredToolSpec[];
  readonly loadPalaceTools?: boolean;
  readonly federatedProvider?: FederatedSearchProvider;
  readonly federatedExecutorOptions?: FederatedExecutorOptions;
  readonly serverName?: string;
  readonly serverVersion?: string;
  readonly autoReload?: boolean;
}

export interface McpRuntimeContext {
  readonly palaceRoot: string;
  readonly curator: CuratorEngine;
  readonly sandbox: ToolSandbox;
  readonly federatedProvider: FederatedSearchProvider;
  readonly serverName: string;
  readonly serverVersion: string;
  syncHostPreferences(targets?: readonly HostTarget[]): Promise<readonly SyncResult[]>;
  rollbackHostPreferences(undoId: string): Promise<HostSyncUndoResult>;
  close(): void;
}

function hasBuiltInKitManifest(dir: string): boolean {
  return fs.existsSync(path.join(dir, 'software-engineering', 'kit.yaml'));
}

function resolveBuiltInKitsRoot(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    const envDir = path.resolve(envRoot.trim(), 'kits');
    if (hasBuiltInKitManifest(envDir)) return envDir;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    const candidate = path.join(dir, 'kits');
    if (hasBuiltInKitManifest(candidate)) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return fileURLToPath(new URL('../../../kits', import.meta.url));
}

function registerKitsFromRoots(
  sandbox: ToolSandbox,
  kitRoots: readonly string[],
  manifestKits: readonly KitEntry[] = [],
  onlyEnabled = false
): void {
  const kitFlagMap = new Map(manifestKits.map((k) => [k.id, k.enabled]));
  for (const rawRoot of kitRoots) {
    const rootDir = path.resolve(rawRoot);
    if (!fs.existsSync(rootDir)) continue;
    const directManifest = path.join(rootDir, 'kit.yaml');
    const candidates = fs.existsSync(directManifest)
      ? [rootDir]
      : fs
          .readdirSync(rootDir, { withFileTypes: true })
          .filter((d) => d.isDirectory())
          .map((d) => path.join(rootDir, d.name))
          .filter((dir) => fs.existsSync(path.join(dir, 'kit.yaml')));
    for (const kitDir of candidates) {
      const parsed = parsePcosYaml(fs.readFileSync(path.join(kitDir, 'kit.yaml'), 'utf8'));
      const validated = validateKitManifest(parsed);
      if (!validated.ok) continue;
      const flag = kitFlagMap.get(validated.value.id);
      if (onlyEnabled && flag !== true) continue;
      if (!onlyEnabled && flag === false) continue;
      sandbox.registerKitManifest(kitDir, validated.value, { registerBareIds: true });
    }
  }
}

export function createMcpRuntimeContext(options: McpServerOptions): McpRuntimeContext {
  const curator = CuratorEngine.open(options.palaceRoot, options.curatorOptions);
  try {
    const sandbox =
      options.sandbox ??
      new ToolSandbox({
        telemetryDb: curator.context.telemetry,
        defaultCwd: curator.context.palaceRoot,
      });

  if (options.registeredTools) {
    for (const spec of options.registeredTools) {
      sandbox.registerTool(spec);
    }
  }
  const manifestKits = curator.context.index.palace.config.manifest.kits ?? [];
  if (options.kitRoots !== undefined) {
    if (options.kitRoots.length > 0) {
      registerKitsFromRoots(sandbox, options.kitRoots, manifestKits, false);
      for (const root of options.kitRoots) {
        projectEnabledKitsIntoDb(curator.context.index.db, { kitsRootDir: root, enabledKits: manifestKits });
      }
      resolveAllEdges(curator.context.index.db);
    }
  } else if (manifestKits.some((k) => k.enabled)) {
    const builtInRoot = resolveBuiltInKitsRoot();
    registerKitsFromRoots(sandbox, [builtInRoot], manifestKits, true);
    projectEnabledKitsIntoDb(curator.context.index.db, { kitsRootDir: builtInRoot, enabledKits: manifestKits });
    resolveAllEdges(curator.context.index.db);
  }
  if (options.loadPalaceTools !== false) {
    for (const mount of curator.context.index.palace.config.registry.list()) {
      const toolsDir = path.join(mount.root_path, getMountSubdirs(mount).toolsDir);
      sandbox.registerMountToolsDir(mount.id, toolsDir);
    }
  }

  const federatedProvider =
    options.federatedProvider ??
    new GdriveFederatedProvider({
      palace: curator.context.index.palace,
      executor: createFederatedCommandExecutor(options.federatedExecutorOptions),
    });

  return {
    palaceRoot: curator.context.palaceRoot,
    curator,
    sandbox,
    federatedProvider,
    serverName: options.serverName ?? 'pcos-mcp-server',
    serverVersion: options.serverVersion ?? '1.6.0',
    async syncHostPreferences(targets?: readonly HostTarget[]): Promise<readonly SyncResult[]> {
      const activeTargets = targets ?? curator.context.hostTargets;
      if (activeTargets.length === 0) return [];
      const cards = toPreferenceCards(curator.listActivePreferences());
      const results: SyncResult[] = [];
      for (const target of activeTargets) {
        const adapter = curator.context.hostRegistry.get(target.host_id);
        if (!adapter) continue;
        results.push(await adapter.syncPreferences(cards, target));
      }
      return results;
    },
    async rollbackHostPreferences(undoId: string): Promise<HostSyncUndoResult> {
      const res = await curator.undoPreference(undoId);
      return {
        host_id: 'antigravity',
        target_path: curator.context.hostTargets[0]?.target_path ?? curator.context.palaceRoot,
        changed: res.host_sync_count > 0,
        sha256: res.restored_sha256 ?? '0'.repeat(64),
        undo_id: res.undo_id,
      };
    },
    close(): void {
      curator.close();
    },
  };
  } catch (err) {
    curator.close();
    throw err;
  }
}

function statSignature(filePath: string): string {
  try {
    const st = fs.statSync(filePath);
    return `${Math.trunc(st.mtimeMs)}:${st.size}`;
  } catch (err) {
    if ((err as NodeJS.ErrnoException | undefined)?.code === 'ENOENT') {
      return 'missing';
    }
    throw err;
  }
}

export function computeConfigStatSignature(palaceRoot: string): string {
  const palaceStat = statSignature(path.join(palaceRoot, 'palace.yaml'));
  const localStat = statSignature(path.join(palaceRoot, '.pcos', 'local.yaml'));
  return `${palaceStat}|${localStat}`;
}

export function toErrorEnvelope(err: unknown): ErrorEnvelope {
  if (isPcosError(err)) {
    return err.toErrorEnvelope();
  }
  const message = err instanceof Error ? err.message : String(err);
  return {
    code: 'PCOS_ERR_SCHEMA_INVALID',
    message: message || 'Unexpected MCP error',
  };
}

export function safeQualifiedFallbackId(raw: unknown): QualifiedId {
  if (typeof raw === 'string' && QUALIFIED_ID_RE.test(raw)) {
    return raw as QualifiedId;
  }
  return 'ring0:invalid-id' as QualifiedId;
}

export function truncateToTokenBudget(
  text: string,
  maxTokens: number
): { content: string; tokenEstimate: number; truncated: boolean } {
  const initialTokens = estimateTokens(text);
  if (initialTokens <= maxTokens) {
    return { content: text, tokenEstimate: initialTokens, truncated: false };
  }
  const suffix = '\n...[truncated to token budget]';
  let low = 0;
  let high = text.length;
  let best = '';
  while (low <= high) {
    const mid = (low + high) >> 1;
    const candidate = `${text.slice(0, mid)}${suffix}`;
    if (estimateTokens(candidate) <= maxTokens) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  const finalContent = best || suffix.slice(0, Math.max(0, maxTokens * 3));
  return {
    content: finalContent,
    tokenEstimate: Math.min(maxTokens, estimateTokens(finalContent)),
    truncated: true,
  };
}
