import fs from 'node:fs';
import path from 'node:path';
import {
  HOST_IDS,
  PcosError,
  assertValid,
  isDocStatus,
  isDocType,
  validateCoreFrontmatter,
  type CoreFrontmatter,
  type DocStatus,
  type DocType, type EditableMode, type FactLedgerCheck, type HostId, type HostTarget,
  type HydratedDocument, type PolicyLevel, type QualifiedId, type Ring, type SourceChannel, type Visibility,
} from '@pcos/contracts';
import {
  GatePipeline,
  type ExistingDocumentState,
  type GateAction,
  type GateExecutionContext,
} from '@pcos/gatekeeper';
import { HostAdapterRegistry, registerDefaultHostAdapters } from '@pcos/host-sync';
import { IndexEngine } from '@pcos/index-engine';
import { deriveEffectiveRing, deriveZone, resolveContainedPath, type ResolvedMount } from '@pcos/palace-fs';
import { TelemetryDb } from '@pcos/telemetry';
import { findMarkdownFileById } from './context-helpers.js';
import type { CuratorContext, CuratorEngineOptions, ResolvedDocumentTarget } from './types.js';

export {
  assertRing0DirSafe,
  defaultZoneForType,
  extractBareId,
  isValidRing0ZoneTarget,
  makeFallbackSummary,
  makeFallbackTitle,
  normalizePosixRelPath,
  resolveSafeZone,
  sanitizeSlugId,
  todayIsoDate,
} from './context-helpers.js';

export function createCuratorContext(palaceRoot: string, options: CuratorEngineOptions = {}): CuratorContext {
  const absRoot = path.resolve(palaceRoot);
  const index = IndexEngine.open(absRoot, {
    ...(options.customPalaceDbPath !== undefined ? { customDbPath: options.customPalaceDbPath } : {}),
    ...(options.localOverrideJson !== undefined ? { localOverrideJson: options.localOverrideJson } : {}),
    ...(options.enableWatcher !== undefined ? { enableWatcher: options.enableWatcher } : {}),
  });
  let telemetry: TelemetryDb;
  try {
    telemetry = TelemetryDb.open(absRoot, options.customTelemetryDbPath);
  } catch (err) {
    index.close();
    throw err;
  }

  const hostRegistry = options.hostRegistry ?? new HostAdapterRegistry();
  registerDefaultHostAdapters(hostRegistry, { telemetryDb: telemetry });

  const gatePipeline =
    options.gatePipeline ??
    GatePipeline.createDefault({
      telemetryDb: telemetry,
      mountRegistry: index.palace.config.registry,
      assetPolicy: index.palace.config.manifest.asset_policy,
      ...(options.writeValidators !== undefined ? { writeValidators: options.writeValidators } : {}),
      ...(options.allowNetworkTools !== undefined ? { allowNetworkTools: options.allowNetworkTools } : {}),
      ...(options.strictClausePreservation !== undefined
        ? { strictClausePreservation: options.strictClausePreservation }
        : {}),
    });

  const configuredTargets = options.hostTargets ?? buildDefaultHostTargets(index);
  const configuredRepoRoots = buildConfiguredRepoRoots(index, options.repoRoots);

  return {
    palaceRoot: absRoot,
    index,
    telemetry,
    gatePipeline,
    hostRegistry,
    hostTargets: configuredTargets,
    ...(configuredRepoRoots !== undefined ? { repoRoots: configuredRepoRoots } : {}),
    ...(options.defaultRepoRoot !== undefined ? { defaultRepoRoot: options.defaultRepoRoot } : {}),
    now: options.nowProvider ?? (() => new Date()),
  };
}

function buildConfiguredRepoRoots(
  index: IndexEngine,
  explicit?: ReadonlyMap<string, string> | Readonly<Record<string, string>>
): Readonly<Record<string, string>> | undefined {
  const merged: Record<string, string> = {};
  const fromLocal = index.palace.config.localBinding?.repo_roots;
  if (fromLocal) {
    for (const [repoId, rawPath] of Object.entries(fromLocal)) {
      if (typeof rawPath === 'string' && rawPath.trim().length > 0) {
        merged[repoId] = path.resolve(rawPath);
      }
    }
  }
  if (explicit) {
    const entries = explicit instanceof Map ? [...explicit.entries()] : Object.entries(explicit);
    for (const [repoId, rawPath] of entries) {
      if (typeof rawPath === 'string' && rawPath.trim().length > 0) {
        merged[repoId] = path.resolve(rawPath);
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function buildDefaultHostTargets(index: IndexEngine): readonly HostTarget[] {
  const configured = index.palace.config.localBinding?.host_targets;
  if (!configured) return [];
  const targets: HostTarget[] = [];
  for (const hostId of HOST_IDS) {
    const raw = configured[hostId as HostId];
    if (typeof raw === 'string' && raw.trim().length > 0) {
      targets.push({ host_id: hostId, target_path: path.resolve(raw) });
    }
  }
  return targets;
}

export async function resolveTargetDocument(
  ctx: CuratorContext,
  targetId: QualifiedId,
  defaultMountId = 'ring0'
): Promise<ResolvedDocumentTarget> {
  const { mount_id, doc_id, doc_key } = ctx.index.palace.config.registry.qualifyDocId(targetId, defaultMountId);
  const mount = ctx.index.palace.config.registry.get(mount_id);

  let row = ctx.index.getDocument(doc_key) ?? (mount_id === defaultMountId ? ctx.index.getDocument(doc_id) : null);
  if (!row || row.mount_id !== mount.id) {
    await ctx.index.sync();
    row = ctx.index.getDocument(doc_key) ?? (mount_id === defaultMountId ? ctx.index.getDocument(doc_id) : null);
  }
  if (!row || row.mount_id !== mount.id) {
    const skipPrefixes = [...(mount.exclude_paths ?? []), ...(mount.child_exclusions ?? [])]
      .map((p) => p.replace(/\\/g, '/').replace(/^\/+|\/+$/g, ''))
      .filter(Boolean)
      .map((p) => (process.platform === 'win32' ? p.toLowerCase() : p));
    const diskHit = findMarkdownFileById(mount.root_path, doc_id, skipPrefixes);
    if (!diskHit) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Document not found: "${targetId}"`);
    }
    const doc = ctx.index.palace.readDocument(mount.id, diskHit);
    const { absPath } = resolveContainedPath(mount.root_path, diskHit);
    return { doc, absPath, mount };
  }

  const doc = ctx.index.palace.readDocument(mount.id, row.rel_path);
  const { absPath } = resolveContainedPath(mount.root_path, row.rel_path);
  return { doc, absPath, mount };
}

export function loadRing0InvariantIds(ctx: CuratorContext): ReadonlySet<string> {
  const ids = new Set<string>();
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT doc_id FROM documents WHERE mount_id = 'ring0' AND effective_ring = 'ring-0' AND policy_level = 'hard-invariant' AND status IN ('active', 'draft', 'inbox')"
    )
    .all() as { doc_id: string }[];
  for (const r of rows) ids.add(r.doc_id);
  const selfDir = path.join(ctx.index.palace.config.registry.get('ring0').root_path, '10-Self');
  if (fs.existsSync(selfDir)) {
    for (const entry of fs.readdirSync(selfDir, { withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith('.md')) continue;
      try {
        const doc = ctx.index.palace.readDocument('ring0', `10-Self/${entry.name}`);
        if (doc.frontmatter.policy_level === 'hard-invariant' && doc.frontmatter.status !== 'archived' && doc.frontmatter.status !== 'superseded') {
          ids.add(doc.frontmatter.id);
        }
      } catch {
        // ignore invalid disk cards during scan
      }
    }
  }
  return ids;
}

export function buildCoreFrontmatter(
  raw: Record<string, unknown> | undefined,
  defaults: {
    readonly id: string;
    readonly type: DocType;
    readonly title: string;
    readonly status: DocStatus;
    readonly updated: string;
    readonly summary: string;
    readonly visibility?: Visibility;
    readonly editable?: EditableMode;
    readonly policy_level?: PolicyLevel;
  }
): { readonly frontmatter: CoreFrontmatter; readonly rawMap: Record<string, unknown> } {
  const merged: Record<string, unknown> = { ...(raw ?? {}) };
  merged['id'] = typeof merged['id'] === 'string' && merged['id'].trim() ? merged['id'].trim() : defaults.id;
  merged['type'] = isDocType(merged['type']) ? merged['type'] : defaults.type;
  merged['title'] = typeof merged['title'] === 'string' && merged['title'].trim() ? merged['title'].trim() : defaults.title;
  merged['status'] = isDocStatus(merged['status']) ? merged['status'] : defaults.status;
  merged['updated'] = typeof merged['updated'] === 'string' && merged['updated'].trim() ? merged['updated'].trim() : defaults.updated;
  const rawSummary = typeof merged['summary'] === 'string' ? merged['summary'].trim() : '';
  merged['summary'] = (rawSummary || defaults.summary).slice(0, 120);
  if (defaults.visibility !== undefined && merged['visibility'] === undefined) {
    merged['visibility'] = defaults.visibility;
  }
  if (defaults.editable !== undefined && merged['editable'] === undefined) {
    merged['editable'] = defaults.editable;
  }
  if (defaults.policy_level !== undefined && merged['policy_level'] === undefined) {
    merged['policy_level'] = defaults.policy_level;
  }
  const validated = assertValid(validateCoreFrontmatter(merged), 'Invalid CoreFrontmatter');
  return { frontmatter: validated, rawMap: merged };
}

export function toExistingState(doc: HydratedDocument): ExistingDocumentState {
  return {
    sha256: doc.sha256,
    ring: doc.ring,
    editable: doc.frontmatter.editable ?? 'human-owned',
    policy_level: doc.frontmatter.policy_level ?? 'default-preference',
    body: doc.body,
  };
}

export interface GateContextBuildParams {
  readonly action: GateAction;
  readonly mount: ResolvedMount;
  readonly relPath: string;
  readonly frontmatter: CoreFrontmatter;
  readonly rawFrontmatter?: unknown;
  readonly body: string;
  readonly sourceChannel?: SourceChannel;
  readonly expectedSha256?: string;
  readonly existingDoc?: ExistingDocumentState;
  readonly supersededDoc?: ExistingDocumentState;
  readonly humanConfirmed?: boolean;
  readonly ownerOverride?: boolean;
  readonly contrastiveEvidence?: string;
  readonly skipSnapshot?: boolean;
  readonly factLedger?: FactLedgerCheck;
  readonly batchCombinedBody?: string;
  readonly existingDomainCardCount?: number;
  readonly peerResolver?: (rawRef: string) => string | null;
}

export function countActiveDomainCards(ctx: CuratorContext, mountId: string): number {
  const rows = ctx.index.db.sqlite
    .prepare(
      "SELECT rel_path, zone FROM documents WHERE mount_id = ? AND effective_ring = 'ring-2' AND type = 'domain' AND status = 'active'"
    )
    .all(mountId) as Array<{ rel_path: string; zone: string }>;
  let count = 0;
  for (const row of rows) {
    const posix = row.rel_path.replace(/\\/g, '/').replace(/^\/+/, '');
    if (!posix.includes('/')) continue;
    const base = path.posix.basename(posix);
    if (/^(?:readme|home|index)\.md$/i.test(base)) continue;
    const zoneLower = (row.zone || posix.split('/')[0] || '').toLowerCase();
    if (zoneLower === '00-atlas' || zoneLower === 'atlas' || zoneLower === '05-inbox' || zoneLower === 'inbox') {
      continue;
    }
    count += 1;
  }
  return count;
}

export function buildGateContext(ctx: CuratorContext, params: GateContextBuildParams): GateExecutionContext {
  const { absPath, posixRelPath } = resolveContainedPath(params.mount.root_path, params.relPath);
  const ring0Invariants = loadRing0InvariantIds(ctx);
  return {
    action: params.action,
    doc_key: `${params.mount.id}:${params.frontmatter.id}`,
    mount_id: params.mount.id,
    ring: params.mount.ring,
    effective_ring: deriveEffectiveRing({
      mountId: params.mount.id, mountRing: params.mount.ring, mountVisibility: params.mount.visibility,
      relPath: posixRelPath, docType: params.frontmatter.type,
      ...(params.mount.ring_routes ? { ringRoutes: params.mount.ring_routes } : {}),
      ...(params.mount.projects_dir ? { projectsDir: params.mount.projects_dir } : {}),
    }),
    rel_path: posixRelPath,
    target_zone: deriveZone(posixRelPath),
    visibility: params.frontmatter.visibility ?? params.mount.visibility,
    frontmatter: params.frontmatter,
    raw_frontmatter: params.rawFrontmatter ?? params.frontmatter,
    body: params.body,
    abs_path: absPath,
    mount: params.mount,
    ring0_invariant_ids: ring0Invariants,
    ...(params.expectedSha256 !== undefined ? { expected_sha256: params.expectedSha256 } : {}),
    ...(params.sourceChannel !== undefined ? { source_channel: params.sourceChannel } : {}),
    ...(params.existingDoc !== undefined ? { existing_doc: params.existingDoc } : {}),
    ...(params.supersededDoc !== undefined ? { superseded_doc: params.supersededDoc } : {}),
    ...(params.humanConfirmed !== undefined ? { human_confirmed: params.humanConfirmed } : {}),
    ...(params.ownerOverride !== undefined ? { owner_override: params.ownerOverride } : {}),
    ...(params.contrastiveEvidence !== undefined ? { contrastive_evidence: params.contrastiveEvidence } : {}),
    ...(ctx.defaultRepoRoot !== undefined ? { workspace_root: ctx.defaultRepoRoot } : {}),
    ...(params.skipSnapshot !== undefined ? { skip_snapshot: params.skipSnapshot } : {}),
    ...(params.factLedger !== undefined ? { fact_ledger: params.factLedger } : {}),
    ...(params.batchCombinedBody !== undefined ? { batch_combined_body: params.batchCombinedBody } : {}),
    ...(params.existingDomainCardCount !== undefined ? { existing_domain_card_count: params.existingDomainCardCount } : {}),
    ...(params.peerResolver !== undefined ? { peer_resolver: params.peerResolver } : {}),
  };
}

export function isRing0HardInvariant(doc: HydratedDocument): boolean {
  return (
    doc.mount_id === 'ring0' &&
    /^10-self\//i.test(doc.rel_path.replace(/\\/g, '/')) &&
    doc.frontmatter.policy_level === 'hard-invariant'
  );
}
