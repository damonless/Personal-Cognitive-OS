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
import { computeSha256, deriveEffectiveRing, deriveZone, resolveContainedPath, splitFrontmatter, type ResolvedMount } from '@pcos/palace-fs';
import { TelemetryDb } from '@pcos/telemetry';
import type { CuratorContext, CuratorEngineOptions, ResolvedDocumentTarget } from './types.js';

const SAFE_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;

export function todayIsoDate(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export function sanitizeSlugId(raw: string, fallbackSeed: string): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-_.]+$/g, '')
    .slice(0, 128);
  if (cleaned.length >= 2 && SAFE_ID_RE.test(cleaned)) {
    return cleaned;
  }
  return `doc-${computeSha256(fallbackSeed).slice(0, 12)}`;
}

export function extractBareId(idOrKey: string): string {
  const noSection = idOrKey.split('#')[0] ?? idOrKey;
  const colonIdx = noSection.indexOf(':');
  return colonIdx === -1 ? noSection : noSection.slice(colonIdx + 1);
}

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

function findMarkdownFileById(rootDir: string, docId: string, skipPrefixes: readonly string[] = []): string | null {
  const queue: string[] = [rootDir];
  while (queue.length > 0) {
    const dir = queue.shift()!;
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.')) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const relDir = path.relative(rootDir, full).replace(/\\/g, '/');
        const cmpDir = process.platform === 'win32' ? relDir.toLowerCase() : relDir;
        if (skipPrefixes.some((p) => cmpDir === p || cmpDir.startsWith(`${p}/`))) continue;
        queue.push(full);
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        const rel = path.relative(rootDir, full).replace(/\\/g, '/');
        const stem = path.posix.basename(rel, path.posix.extname(rel));
        if (stem === docId) return rel;
        try {
          const { frontmatter } = splitFrontmatter(fs.readFileSync(full, 'utf8'));
          if (frontmatter && String(frontmatter['id'] ?? '') === docId) return rel;
        } catch {
          // skip unreadable candidate
        }
      }
    }
  }
  return null;
}

export function loadRing0InvariantIds(ctx: CuratorContext): ReadonlySet<string> {
  const ids = new Set<string>();
  const rows = ctx.index.db.sqlite
    .prepare("SELECT doc_id FROM documents WHERE mount_id = 'ring0' AND policy_level = 'hard-invariant' AND status IN ('active', 'draft', 'inbox')")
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
  const row = ctx.index.db.sqlite
    .prepare("SELECT COUNT(*) AS c FROM documents WHERE mount_id = ? AND effective_ring = 'ring-2' AND type = 'domain' AND status = 'active'")
    .get(mountId) as { c: number } | undefined;
  return Number(row?.c ?? 0);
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
  return doc.ring === 'ring-0' && doc.frontmatter.policy_level === 'hard-invariant';
}

export function normalizePosixRelPath(relPath: string): string {
  const clean = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.split('/').includes('..')) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid relative path: "${relPath}"`);
  }
  return clean;
}

export function defaultZoneForType(docType: DocType): string {
  const mapping: Readonly<Partial<Record<DocType, string>>> = {
    atlas: '00-Atlas', inbox: '05-Inbox', preference: '10-Self', principle: '10-Self',
    exploration: '20-Exploration', prd: '30-Product', 'delta-spec': '30-Product',
    architecture: '40-Architecture', adr: '40-Architecture', research: '50-Research',
    learning: '60-Learning', 'project-state': '70-Projects', memory: '70-Projects',
    domain: '80-Domains', reference: '80-Domains', moc: '80-Domains',
    rule: '90-Capabilities', skill: '90-Capabilities', tool: '90-Capabilities',
    template: '95-Templates', plan: '30-Product', note: '80-Domains',
  };
  return mapping[docType] ?? '80-Domains';
}

export function resolveSafeZone(zone: string): string {
  const clean = zone.replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  if (!clean || clean.split('/').includes('..')) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid destination_zone: "${zone}"`);
  }
  return clean;
}

export function assertRing0DirSafe(relPath: string): string {
  const norm = normalizePosixRelPath(relPath);
  const top = norm.split('/')[0] ?? '';
  if (!top) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Target path must belong to a palace zone: "${relPath}"`);
  }
  return norm;
}

export function makeFallbackTitle(rawBody: string, fallback: string): string {
  for (const line of rawBody.replace(/\r\n/g, '\n').split('\n')) {
    const m = line.match(/^#\s+(.+)$/);
    if (m?.[1]) return m[1].trim().slice(0, 160);
  }
  return fallback.slice(0, 160);
}

export function makeFallbackSummary(rawBody: string, title: string): string {
  const cleaned = rawBody.replace(/^#.*$/gm, '').replace(/\s+/g, ' ').trim();
  return (cleaned || title).slice(0, 120);
}

export function isValidRing0ZoneTarget(relPath: string): Ring | undefined {
  return relPath.startsWith('05-Inbox/') ? 'ring-0' : undefined;
}
