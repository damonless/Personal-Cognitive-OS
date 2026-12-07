import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type Visibility } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { GatePipeline } from '@pcos/gatekeeper';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';
import { sanitizeLegacyId } from './legacy-evo-parser.js';
import { collectLegacyAssets, parseAndRouteLegacyAsset } from './migrate-route.js';

interface MigrationEntryReport {
  readonly source_file: string;
  readonly bucket: string;
  readonly id: string;
  readonly title: string;
  readonly output_type: string;
  readonly channel: string;
  readonly target_rel_path: string;
  readonly freshness_status: string;
  readonly enabled: boolean;
  readonly anchor_count: number;
  readonly gate_passed: boolean;
  readonly blocked_by: readonly string[];
  readonly warnings: readonly string[];
}

function parseVisibilityFlag(raw: string | undefined, fallback: Visibility): Visibility {
  if (!raw) return fallback;
  if (raw === 'personal' || raw === 'employer' || raw === 'public') return raw;
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid --visibility value: "${raw}" (expected personal|employer|public)`);
}

/**
 * `pcos migrate --source <evo_dir>` — read-only recursive harvest of legacy `.evo/` assets with AST freshness routing.
 */
export async function runMigrateCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const sourceRaw = getStringFlag(args.flags, 'source') ?? args.positionals[0];
  if (!sourceRaw) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos migrate requires --source <legacy_dir>');
  }
  const sourceRoot = path.resolve(cwd, sourceRaw);
  if (!fs.existsSync(sourceRoot) || !fs.statSync(sourceRoot).isDirectory()) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Legacy source directory not found: ${sourceRoot}`);
  }
  const apply = getBoolFlag(args.flags, 'apply');
  const dryRun = getBoolFlag(args.flags, 'dry-run') ? true : !apply;
  const rawSlug = getStringFlag(args.flags, 'slug');
  const slug = rawSlug ? sanitizeLegacyId(rawSlug, 'legacy') : undefined;
  const repoRaw = getStringFlag(args.flags, 'repo');
  const repoRoot = repoRaw ? path.resolve(cwd, repoRaw) : undefined;
  const targetMountId = getStringFlag(args.flags, 'target-mount') ?? 'ring0';

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    await curator.context.index.sync();
    const targetMount = curator.context.index.palace.config.registry.get(targetMountId);
    const visibility = parseVisibilityFlag(getStringFlag(args.flags, 'visibility'), targetMount.visibility);
    const discovered = collectLegacyAssets(sourceRoot);
    const gate = GatePipeline.createDefault({
      telemetryDb: curator.context.telemetry,
      mountRegistry: curator.context.index.palace.config.registry,
      assetPolicy: curator.context.index.palace.config.manifest.asset_policy,
    });

    const usedIds = new Set<string>();
    const entries: MigrationEntryReport[] = [];
    const importedKeys: string[] = [];
    const byBucket: Record<string, number> = { memories: 0, rules: 0, skills: 0, tools: 0, preferences: 0 };
    const byFreshness: Record<string, number> = {};

    for (const item of discovered) {
      const plan = await parseAndRouteLegacyAsset(item, curator, usedIds, {
        ...(slug ? { slug } : {}),
        ...(repoRoot ? { repoRoot } : {}),
        targetMountId,
        visibility,
      });
      byBucket[plan.asset.bucket] = (byBucket[plan.asset.bucket] ?? 0) + 1;
      byFreshness[plan.freshnessStatus] = (byFreshness[plan.freshnessStatus] ?? 0) + 1;

      const verdict = await gate.run({
        action: 'validate',
        doc_key: `${targetMountId}:${plan.docId}`,
        mount_id: targetMountId,
        ring: targetMount.ring,
        target_zone: plan.targetZone,
        visibility,
        mount: targetMount,
        rel_path: plan.targetRelPath,
        frontmatter: plan.frontmatter,
        raw_frontmatter: plan.frontmatter,
        body: plan.asset.body,
        source_channel: plan.channel,
      });

      let gatePassed = verdict.verdict.passed;
      let blockedBy = [...verdict.verdict.blocked_by];
      let warnings = [...verdict.verdict.warnings];

      if (!dryRun && gatePassed) {
        const res = await curator.propose({
          op: 'create',
          source_channel: plan.channel,
          target_mount: targetMountId,
          frontmatter: plan.frontmatter as unknown as Record<string, unknown>,
          body: plan.asset.body,
        });
        if (res.status === 'rejected') {
          gatePassed = false;
          blockedBy = [...new Set([...blockedBy, ...(res.gate_verdict.blocked_by ?? [])])];
          warnings = [...new Set([...warnings, ...(res.gate_verdict.warnings ?? [])])];
        } else if (res.doc_key) {
          importedKeys.push(res.doc_key);
        }
      }

      entries.push({
        source_file: plan.asset.sourceFile,
        bucket: plan.asset.bucket,
        id: plan.docId,
        title: plan.asset.title,
        output_type: plan.outputType,
        channel: plan.channel,
        target_rel_path: plan.targetRelPath,
        freshness_status: plan.freshnessStatus,
        enabled: plan.asset.enabled,
        anchor_count: plan.asset.codeAnchors.length,
        gate_passed: gatePassed,
        blocked_by: blockedBy,
        warnings,
      });
    }

    const passedCount = entries.filter((e) => e.gate_passed).length;
    const blockedCount = entries.length - passedCount;
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos migrate',
      code: 'OK',
      data: {
        dry_run: dryRun,
        source_root: sourceRoot,
        target_mount: targetMountId,
        visibility,
        ...(slug ? { slug } : {}),
        source_bytes_written: 0,
        scanned: entries.length,
        passed_gate: passedCount,
        blocked_gate: blockedCount,
        by_bucket: byBucket,
        by_freshness: byFreshness,
        imported_keys: importedKeys,
        entries,
      },
      humanLines: [
        `[OK] Migrate (${dryRun ? 'dry-run' : 'applied'}): scanned=${entries.length}, passed=${passedCount}, blocked=${blockedCount}, imported=${importedKeys.length}`,
      ],
    };
  } finally {
    curator.close();
  }
}
