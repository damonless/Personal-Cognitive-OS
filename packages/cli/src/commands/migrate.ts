import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type DocType } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { GatePipeline } from '@pcos/gatekeeper';
import { splitFrontmatter } from '@pcos/palace-fs';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, type CliCommandOutcome } from '../output.js';

interface MigrationCandidate {
  readonly sourceFile: string;
  readonly bucket: 'memories' | 'rules' | 'skills' | 'preferences';
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly gatePassed: boolean;
  readonly blockedBy: readonly string[];
}

function collectLegacyFiles(sourceRoot: string): { bucket: MigrationCandidate['bucket']; file: string }[] {
  const buckets: MigrationCandidate['bucket'][] = ['memories', 'rules', 'skills', 'preferences'];
  const collected: { bucket: MigrationCandidate['bucket']; file: string }[] = [];
  for (const bucket of buckets) {
    const dir = path.join(sourceRoot, bucket);
    if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isFile() && /\.(md|txt)$/i.test(entry.name)) {
        collected.push({ bucket, file: path.join(dir, entry.name) });
      }
    }
  }
  return collected;
}

/**
 * `pcos migrate --source <evo_dir>` — read-only harvest of legacy `.evo/` assets through Gatekeeper into `05-Inbox/`.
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

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const files = collectLegacyFiles(sourceRoot);
    const gate = GatePipeline.createDefault({
      telemetryDb: curator.context.telemetry,
      mountRegistry: curator.context.index.palace.config.registry,
      assetPolicy: curator.context.index.palace.config.manifest.asset_policy,
    });
    const candidates: MigrationCandidate[] = [];
    const importedKeys: string[] = [];

    for (const item of files) {
      const raw = fs.readFileSync(item.file, 'utf8');
      const parsed = splitFrontmatter(raw);
      const id = path
        .basename(item.file, path.extname(item.file))
        .toLowerCase()
        .replace(/[^a-z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const title = String(parsed.frontmatter?.['title'] ?? id);
      const type: DocType = item.bucket === 'preferences' ? 'preference' : item.bucket === 'memories' ? 'memory' : 'rule';
      const relPath = `05-Inbox/${id}.md`;
      const fm = {
        id,
        type,
        title,
        status: 'inbox' as const,
        updated: new Date().toISOString().slice(0, 10),
        summary: String(parsed.frontmatter?.['summary'] ?? `Migrated ${item.bucket} entry: ${title}`).slice(0, 120),
        visibility: 'personal' as const,
        editable: 'agent-managed' as const,
      };
      const verdict = await gate.run({
        action: 'validate',
        doc_key: `ring0:${id}`,
        mount_id: 'ring0',
        ring: 'ring-0',
        target_zone: '05-Inbox',
        visibility: 'personal',
        mount: curator.context.index.palace.config.registry.get('ring0'),
        rel_path: relPath,
        frontmatter: fm,
        body: parsed.body,
        source_channel: 'ai_distilled',
      });
      candidates.push({
        sourceFile: item.file,
        bucket: item.bucket,
        id,
        title,
        body: parsed.body,
        gatePassed: verdict.verdict.passed,
        blockedBy: verdict.verdict.blocked_by,
      });

      if (!dryRun && verdict.verdict.passed) {
        const res = await curator.propose({
          op: 'create',
          source_channel: 'ai_distilled',
          frontmatter: fm,
          body: parsed.body,
        });
        if (res.doc_key) importedKeys.push(res.doc_key);
      }
    }

    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos migrate',
      code: 'OK',
      data: {
        dry_run: dryRun,
        source_root: sourceRoot,
        source_bytes_written: 0,
        scanned: candidates.length,
        passed_gate: candidates.filter((c) => c.gatePassed).length,
        blocked_gate: candidates.filter((c) => !c.gatePassed).length,
        imported_keys: importedKeys,
      },
      humanLines: [
        `[OK] Migrate (${dryRun ? 'dry-run' : 'applied'}): scanned=${candidates.length}, passed=${candidates.filter((c) => c.gatePassed).length}, imported=${importedKeys.length}`,
      ],
    };
  } finally {
    curator.close();
  }
}
