import fs from 'node:fs';
import path from 'node:path';
import { PcosError } from '@pcos/contracts';
import { CuratorEngine } from '@pcos/curator';
import { computeSha256, splitFrontmatter } from '@pcos/palace-fs';
import { getBoolFlag, getStringFlag, resolvePalaceRoot, type FlagValue, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, mapErrorCodeToExitCode, type CliCommandOutcome } from '../output.js';

const CORE_ID_RE = /^[a-z0-9][a-z0-9._-]{1,127}$/;

/** Derive schema-valid ID from filename stem or `doc-<yyyyMMdd>-<short-sha>` fallback. */
export function deriveIngestDocId(
  basenameNoExt: string,
  rawText: string,
  options?: { readonly updated?: unknown; readonly now?: Date }
): string {
  const cleaned = basenameNoExt.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/^[^a-z0-9]+|[-_.]+$/g, '').slice(0, 128).replace(/[-_.]+$/g, '');
  if (CORE_ID_RE.test(cleaned)) return cleaned;
  const m = typeof options?.updated === 'string' ? options.updated.match(/^(\d{4})-(\d{2})-(\d{2})/) : null;
  const yyyyMMdd = m ? `${m[1]}${m[2]}${m[3]}` : (options?.now ?? new Date()).toISOString().slice(0, 10).replace(/-/g, '');
  const shortSha = computeSha256(`${basenameNoExt}\0${rawText.replace(/\r\n/g, '\n')}`).slice(0, 8);
  return `doc-${yyyyMMdd}-${shortSha}`;
}

function resolveExplicitIdFlag(flags: Readonly<Record<string, FlagValue>>): string | undefined {
  if (!('id' in flags)) return undefined;
  const trimmed = typeof flags['id'] === 'string' ? flags['id'].trim() : '';
  if (!CORE_ID_RE.test(trimmed)) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', '--id must match ^[a-z0-9][a-z0-9._-]{1,127}$');
  return trimmed;
}

function collectAssetRefFlags(flags: Readonly<Record<string, FlagValue>>): string[] {
  const refs: string[] = [];
  for (const key of ['asset-ref', 'asset-refs']) {
    if (!(key in flags)) continue;
    const raw = flags[key];
    const items = typeof raw === 'string' ? [raw] : Array.isArray(raw) ? raw : null;
    if (!items) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', '--asset-ref requires a non-empty asset URI');
    for (const item of items) {
      const trimmed = typeof item === 'string' ? item.trim() : '';
      if (!trimmed) throw new PcosError('PCOS_ERR_SCHEMA_INVALID', '--asset-ref requires a non-empty asset URI');
      refs.push(trimmed);
    }
  }
  return refs;
}

function mergeAssetRefs(existing: unknown, cliRefs: readonly string[]): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const entry of [...(Array.isArray(existing) ? existing : []), ...cliRefs]) {
    const trimmed = typeof entry === 'string' ? entry.trim() : '';
    if (trimmed && !seen.has(trimmed)) { seen.add(trimmed); merged.push(trimmed); }
  }
  return merged;
}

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
  const explicitMount = getStringFlag(args.flags, 'mount');
  const targetZone = getStringFlag(args.flags, 'zone');
  const targetRelPath = getStringFlag(args.flags, 'rel-path');
  const projectSlug = getStringFlag(args.flags, 'project-slug');
  const repoId = getStringFlag(args.flags, 'repo-id');
  const targetMount = explicitMount ?? (repoId ? undefined : 'ring0');
  const autoConfirm = getBoolFlag(args.flags, 'auto');
  if (visibility) fm['visibility'] = visibility;
  if (docType) fm['type'] = docType;
  const explicitId = resolveExplicitIdFlag(args.flags);
  const cliAssetRefs = collectAssetRefFlags(args.flags);
  if (explicitId) fm['id'] = explicitId;
  else if (typeof fm['id'] !== 'string' || fm['id'].trim().length === 0) {
    fm['id'] = deriveIngestDocId(path.basename(absTarget, path.extname(absTarget)), rawText, { updated: fm['updated'] });
  }
  if (cliAssetRefs.length > 0) fm['asset_refs'] = mergeAssetRefs(fm['asset_refs'], cliAssetRefs);

  const curator = CuratorEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const out = await curator.propose({
      op: 'create',
      source_channel: 'human_fed',
      ...(targetMount !== undefined ? { target_mount: targetMount } : {}),
      ...(targetZone !== undefined ? { target_zone: targetZone } : {}),
      ...(targetRelPath !== undefined ? { target_rel_path: targetRelPath } : {}),
      ...(projectSlug !== undefined ? { project_slug: projectSlug } : {}),
      ...(repoId !== undefined ? { repo_id: repoId } : {}),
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
