import fs from 'node:fs';
import path from 'node:path';
import { PcosError } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { splitFrontmatter } from '@pcos/palace-fs';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, mapErrorCodeToExitCode, type CliCommandOutcome } from '../output.js';

/**
 * `pcos ingest <path>` — Librarian CLI ingestion supporting 4-line catalog or `--auto`.
 */
export async function runIngestCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const targetRaw = getStringFlag(args.flags, 'file', 'source') ?? args.positionals[0];
  if (!targetRaw) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos ingest requires <path>');
  }
  const absTarget = path.resolve(cwd, targetRaw);
  if (!fs.existsSync(absTarget) || !fs.statSync(absTarget).isFile()) {
    throw new PcosError('PCOS_ERR_NOT_FOUND', `Ingest file not found: ${absTarget}`);
  }

  const rawText = fs.readFileSync(absTarget, 'utf8');
  const parsed = splitFrontmatter(rawText);
  const fm: Record<string, unknown> = { ...(parsed.frontmatter ?? {}) };
  const visibility = getStringFlag(args.flags, 'visibility');
  const docType = getStringFlag(args.flags, 'type');
  const targetMount = getStringFlag(args.flags, 'mount') ?? 'ring0';
  const autoConfirm = getBoolFlag(args.flags, 'auto');
  if (visibility) fm['visibility'] = visibility;
  if (docType) fm['type'] = docType;
  if (!fm['id']) {
    fm['id'] = path
      .basename(absTarget, path.extname(absTarget))
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, '-')
      .replace(/^-+|-+$/g, '');
  }

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const out = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      target_mount: targetMount,
      frontmatter: fm,
      body: parsed.body,
      auto_confirm: autoConfirm,
    });
    if (out.status === 'rejected' && out.error) {
      return {
        ok: false,
        exitCode: mapErrorCodeToExitCode(out.error.code),
        command: 'pcos ingest',
        code: out.error.code,
        data: out as unknown as Record<string, unknown>,
        error: out.error,
        humanLines: [`[BLOCK] ${out.error.code}: ${out.error.message}`],
      };
    }
    const card = out.catalog_card;
    const humanLines = card
      ? [
          `[OK] Ingest status=${out.status}${out.doc_key ? ` (${out.doc_key})` : ''}`,
          `  path: ${card.target_rel_path}`,
          `  meta: ${card.type_and_tags}`,
          `  summary: ${card.summary}`,
          `  links: ${card.links_and_dedup}`,
        ]
      : [`[OK] Ingest status=${out.status}${out.doc_key ? ` (${out.doc_key})` : ''}`];
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos ingest',
      code: 'OK',
      data: out as unknown as Record<string, unknown>,
      warnings: out.gate_verdict.warnings,
      humanLines,
    };
  } finally {
    curator.close();
  }
}
