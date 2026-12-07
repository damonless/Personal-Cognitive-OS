import fs from 'node:fs';
import path from 'node:path';
import type { CoreFrontmatter, DocType, FlatYamlValue, SourceChannel, Visibility } from '@pcos/contracts';
import type { CuratorEngine } from '@pcos/curator';
import { isValidContrastiveEvidence } from '@pcos/gatekeeper';
import {
  parseLegacyMarkdownAsset,
  parseLegacyToolAsset,
  sanitizeLegacyId,
  type LegacyBucket,
  type ParsedLegacyAsset,
} from './legacy-evo-parser.js';

export interface DiscoveredLegacyFile {
  readonly bucket: LegacyBucket;
  readonly filePath: string;
  readonly isToolDir?: boolean;
}

export interface RoutedMigrationPlan {
  readonly asset: ParsedLegacyAsset;
  readonly docId: string;
  readonly outputType: DocType;
  readonly channel: SourceChannel;
  readonly targetRelPath: string;
  readonly targetZone: string;
  readonly freshnessStatus: string;
  readonly frontmatter: CoreFrontmatter;
}

function walkMarkdownRecursive(dir: string, out: string[]): void {
  if (!fs.existsSync(dir)) return;
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ent.name.startsWith('.') || ent.name === '__pycache__' || ent.name === 'node_modules') continue;
    const full = path.join(dir, ent.name);
    if (ent.isDirectory()) {
      walkMarkdownRecursive(full, out);
    } else if (ent.isFile() && /\.(md|txt)$/i.test(ent.name)) {
      out.push(full);
    }
  }
}

/**
 * Recursively harvest legacy `.evo/` assets across memories, rules (incl. scoped/), skills (SKILL.md), tools, and preferences.
 */
export function collectLegacyAssets(sourceRoot: string): DiscoveredLegacyFile[] {
  const discovered: DiscoveredLegacyFile[] = [];

  for (const bucket of ['memories', 'rules', 'preferences'] as const) {
    const dir = path.join(sourceRoot, bucket);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    const files: string[] = [];
    walkMarkdownRecursive(dir, files);
    files.sort();
    for (const filePath of files) discovered.push({ bucket, filePath });
  }

  const skillsDir = path.join(sourceRoot, 'skills');
  if (fs.existsSync(skillsDir) && fs.statSync(skillsDir).isDirectory()) {
    const files: string[] = [];
    walkMarkdownRecursive(skillsDir, files);
    files.sort();
    for (const filePath of files) {
      const base = path.basename(filePath).toLowerCase();
      const parent = path.dirname(filePath);
      if (base === 'skill.md' || path.resolve(parent) === path.resolve(skillsDir)) {
        discovered.push({ bucket: 'skills', filePath });
      }
    }
  }

  const toolsDir = path.join(sourceRoot, 'tools');
  if (fs.existsSync(toolsDir) && fs.statSync(toolsDir).isDirectory()) {
    const dirs = fs
      .readdirSync(toolsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith('.') && d.name !== '__pycache__')
      .map((d) => path.join(toolsDir, d.name))
      .sort();
    for (const dir of dirs) {
      const hasManifest = fs.existsSync(path.join(dir, 'manifest.json'));
      const hasScript = fs
        .readdirSync(dir, { withFileTypes: true })
        .some((f) => f.isFile() && /\.(mjs|js|ts|py|sh|ps1)$/i.test(f.name));
      if (hasManifest || hasScript) {
        discovered.push({ bucket: 'tools', filePath: dir, isToolDir: true });
      }
    }
  }

  return discovered;
}

function allocateCollisionFreeId(
  rawId: string,
  slug: string | undefined,
  forceSlugPrefix: boolean,
  targetMountId: string,
  curator: CuratorEngine,
  usedIds: Set<string>
): string {
  const prefixed = slug ? sanitizeLegacyId(`${slug}--${rawId}`, rawId) : rawId;
  const existsInIndex = (id: string): boolean =>
    usedIds.has(id) || curator.context.index.getDocument(`${targetMountId}:${id}`) !== null;

  let candidate = forceSlugPrefix && slug ? prefixed : rawId;
  if (existsInIndex(candidate)) {
    candidate = slug && candidate !== prefixed && !existsInIndex(prefixed) ? prefixed : candidate;
    let suffix = 2;
    while (existsInIndex(candidate)) {
      candidate = sanitizeLegacyId(`${prefixed}-${suffix}`, `legacy-${suffix}`);
      suffix += 1;
    }
  }
  usedIds.add(candidate);
  return candidate;
}

export interface RouteOptions {
  readonly slug?: string;
  readonly repoRoot?: string;
  readonly targetMountId: string;
  readonly visibility: Visibility;
}

export async function parseAndRouteLegacyAsset(
  item: DiscoveredLegacyFile,
  curator: CuratorEngine,
  usedIds: Set<string>,
  opts: RouteOptions
): Promise<RoutedMigrationPlan> {
  const repoId = opts.slug ?? 'legacy';
  const asset = item.isToolDir
    ? parseLegacyToolAsset(item.filePath)
    : parseLegacyMarkdownAsset(item.filePath, item.bucket as Exclude<LegacyBucket, 'tools'>, repoId);

  let outputType: DocType = 'inbox';
  let channel: SourceChannel = 'ai_distilled';
  let status: CoreFrontmatter['status'] = 'inbox';
  let freshnessStatus = 'n/a';
  let toMemoriesDir = false;

  if (asset.bucket === 'memories') {
    const groundedEvidence = isValidContrastiveEvidence(asset.body);
    if (!asset.enabled) {
      freshnessStatus = 'disabled';
      outputType = groundedEvidence ? 'inbox' : 'memory';
    } else if (asset.codeAnchors.length === 0) {
      freshnessStatus = 'no_anchors';
      outputType = groundedEvidence ? 'inbox' : 'memory';
    } else if (!groundedEvidence) {
      freshnessStatus = 'ungrounded';
      outputType = 'memory';
    } else {
      const verify = await curator.verifyAnchors(`${opts.targetMountId}:${asset.rawId}`, asset.codeAnchors, {
        ...(opts.repoRoot ? { repoRoots: { [repoId]: opts.repoRoot }, defaultRepoRoot: opts.repoRoot } : {}),
        fallbackToDefaultRepo: Boolean(opts.repoRoot),
      });
      freshnessStatus = verify.overall_status;
      if (verify.overall_status === 'fresh' || verify.overall_status === 'moved') {
        outputType = 'memory';
        channel = 'verified_code_memory';
        status = 'active';
        toMemoriesDir = true;
      } else {
        outputType = 'inbox';
      }
    }
  } else {
    outputType = 'inbox';
    channel = 'ai_distilled';
    status = 'inbox';
  }

  const docId = allocateCollisionFreeId(
    asset.rawId,
    opts.slug,
    Boolean(opts.slug && !toMemoriesDir),
    opts.targetMountId,
    curator,
    usedIds
  );

  const projectSlug = opts.slug ?? 'legacy';
  const targetRelPath = toMemoriesDir
    ? opts.targetMountId === 'ring0'
      ? `70-Projects/${projectSlug}/memories/${docId}.md`
      : `memories/${docId}.md`
    : `05-Inbox/${docId}.md`;
  const targetZone = targetRelPath.split('/')[0] ?? '05-Inbox';

  const legacyAnchorRefs =
    !toMemoriesDir && asset.codeAnchors.length > 0
      ? asset.codeAnchors.map((a) => `${a.repo_id}:${a.file}#${a.symbol}`)
      : [];
  const extLegacy: Record<string, FlatYamlValue> = {
    ...asset.legacyMeta,
    freshness: freshnessStatus,
    ...(opts.slug ? { source_slug: opts.slug } : {}),
    ...(legacyAnchorRefs.length > 0 ? { legacy_anchors: legacyAnchorRefs } : {}),
  };
  const ext: Record<string, Record<string, FlatYamlValue>> = {
    legacy_evo: extLegacy,
    ...(toMemoriesDir ? { routing: { project_slug: projectSlug, rel_path: targetRelPath } } : {}),
  };

  const frontmatter: CoreFrontmatter = {
    id: docId,
    type: outputType,
    title: asset.title,
    status,
    updated: asset.updated,
    summary: asset.summary,
    visibility: opts.visibility,
    editable: channel === 'verified_code_memory' ? 'human-owned' : 'agent-managed',
    ...(asset.tags.length > 0 ? { tags: asset.tags } : {}),
    ...(asset.supersedes.length > 0 ? { supersedes: asset.supersedes } : {}),
    ...(toMemoriesDir && asset.codeAnchors.length > 0 ? { code_anchors: asset.codeAnchors } : {}),
    ext,
  };

  return {
    asset,
    docId,
    outputType,
    channel,
    targetRelPath,
    targetZone,
    freshnessStatus,
    frontmatter,
  };
}
