import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PcosError, type Ring } from '@pcos/contracts';
import {
  IndexEngine,
  projectEnabledKitsIntoDb,
  readVirtualKitDocument,
  resolveAllEdges,
  sliceMarkdownSection,
} from '@pcos/index-engine';
import { getBoolFlag, getListFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';

function resolveBuiltInKitsDir(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT'];
  if (envRoot && envRoot.trim()) {
    const envDir = path.resolve(envRoot.trim(), 'kits');
    if (fs.existsSync(path.join(envDir, 'software-engineering', 'kit.yaml'))) return envDir;
  }
  let dir = path.dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth <= 6; depth += 1) {
    const candidate = path.join(dir, 'kits');
    if (fs.existsSync(path.join(candidate, 'software-engineering', 'kit.yaml'))) return candidate;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return fileURLToPath(new URL('../../../../kits', import.meta.url));
}

export interface DocOriginCounts {
  readonly total_docs: number;
  readonly palace_docs: number;
  readonly kit_docs: number;
}

/** Count indexed documents split into palace (non-`kit-*`) and virtual kit (`kit-*`) rows. */
export function countDocsByOrigin(engine: IndexEngine): DocOriginCounts {
  const row = engine.db.sqlite
    .prepare(
      `SELECT COUNT(*) AS total_docs,
              COALESCE(SUM(CASE WHEN mount_id LIKE 'kit-%' THEN 1 ELSE 0 END), 0) AS kit_docs
       FROM documents`
    )
    .get() as { total_docs: number; kit_docs: number };
  const total = Number(row.total_docs ?? 0);
  const kitDocs = Number(row.kit_docs ?? 0);
  return { total_docs: total, palace_docs: total - kitDocs, kit_docs: kitDocs };
}

export function syncCliVirtualKits(engine: IndexEngine, forceResolveEdges = false): void {
  const builtInKits = resolveBuiltInKitsDir();
  const palaceRoot = engine.palace.config.palaceRoot;
  const candidateDirs = [
    builtInKits,
    path.join(palaceRoot, '10-Kits'),
    path.join(palaceRoot, '00-Personal', '10-Kits'),
  ];
  const existingDirs = candidateDirs.filter((d) => fs.existsSync(d));
  const dirsToRun = existingDirs.length > 0 ? existingDirs : [builtInKits];
  const enabledKits = engine.palace.config.manifest.kits ?? [];
  const listKitMounts = (): string =>
    (engine.db.sqlite.prepare("SELECT mount_id FROM mounts WHERE mount_id LIKE 'kit-%' ORDER BY mount_id ASC").all() as { mount_id: string }[])
      .map((r) => r.mount_id)
      .join('\0');
  const beforeKits = listKitMounts();
  let projected = 0;
  for (const kitsRootDir of dirsToRun) {
    projected += projectEnabledKitsIntoDb(engine.db, { kitsRootDir, enabledKits });
  }
  if (forceResolveEdges || projected > 0 || listKitMounts() !== beforeKits) {
    resolveAllEdges(engine.db);
  }
}

/**
 * `pcos index` — run `<5ms` lazy incremental sync or `--rebuild` full reindex.
 */
export async function runIndexCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const rebuild = getBoolFlag(args.flags, 'rebuild');
  const fullScan = getBoolFlag(args.flags, 'full');
  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  try {
    const res = rebuild ? await engine.rebuild() : await engine.sync({ fullScan });
    syncCliVirtualKits(engine, rebuild);
    const stats = engine.stats();
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos index',
      code: 'OK',
      data: {
        rebuild,
        upserted: res.upserted,
        deleted: res.deleted,
        mounts_synced: res.mounts_synced,
        lazy_sync_ms: res.lazy_sync_ms,
        total_docs: stats.documents,
      },
      humanLines: [
        `[OK] Index ${rebuild ? 'rebuilt' : 'synced'} in ${res.lazy_sync_ms}ms (upserted=${res.upserted}, deleted=${res.deleted}, total=${stats.documents})`,
      ],
    };
  } finally {
    engine.close();
  }
}

function buildSearchTableRows(results: readonly Record<string, unknown>[]): string[][] {
  return results.map((r) => [
    String(r['doc_key'] ?? ''),
    String(r['ring'] ?? ''),
    String(r['type'] ?? ''),
    String(r['status'] ?? ''),
    String(r['title'] ?? '').slice(0, 48),
  ]);
}

/**
 * `pcos search` — local L0/L1 search with optional `--rebuild`.
 */
export async function runSearchCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const query = getStringFlag(args.flags, 'query', 'q') ?? args.positionals.join(' ').trim();
  const levelRaw = getStringFlag(args.flags, 'level') ?? (query ? 'L1' : 'L0');
  const level = levelRaw === 'L0' ? 'L0' : 'L1';
  const rings = getListFlag(args.flags, 'ring', 'rings') as Ring[];
  const types = getListFlag(args.flags, 'type', 'types');
  const mounts = getListFlag(args.flags, 'mount', 'mounts');
  const repoId = getStringFlag(args.flags, 'repo-id', 'repo');
  const includeFederated = getBoolFlag(args.flags, 'federated', 'include-federated');
  const limitRaw = Number.parseInt(getStringFlag(args.flags, 'limit') ?? '10', 10);
  const limit = Number.isFinite(limitRaw) && limitRaw >= 1 && limitRaw <= 50 ? limitRaw : 10;
  const rebuild = getBoolFlag(args.flags, 'rebuild');

  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  try {
    if (rebuild) {
      await engine.rebuild();
      syncCliVirtualKits(engine, true);
    } else {
      await engine.sync();
      syncCliVirtualKits(engine, false);
    }
    const out = await engine.search({
      level,
      ...(query ? { query } : {}),
      ...(rings.length > 0 ? { rings } : {}),
      ...(types.length > 0 ? { types } : {}),
      ...(mounts.length > 0 ? { mounts } : {}),
      ...(repoId ? { repo_id: repoId } : {}),
      ...(includeFederated ? { include_federated: true } : {}),
      limit,
    });
    const rows = buildSearchTableRows(out.results);
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos search',
      code: 'OK',
      data: out as unknown as Record<string, unknown>,
      humanLines: [
        `[OK] ${out.results.length} result(s) (${out.level}, ${out.token_estimate} tokens, ${out.lazy_sync_ms}ms)`,
        ...formatAsciiTable(['doc_key', 'ring', 'type', 'status', 'title'], rows),
      ],
    };
  } finally {
    engine.close();
  }
}

/**
 * `pcos inspect <id>` — L2 local document slice.
 */
export async function runInspectCommand(args: ParsedCliArgs, cwd: string): Promise<CliCommandOutcome> {
  const palaceRoot = resolvePalaceRoot(args.flags, cwd);
  const id = getStringFlag(args.flags, 'id') ?? args.positionals[0];
  if (!id) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'pcos inspect requires <id>');
  }
  const section = getStringFlag(args.flags, 'section');
  const engine = IndexEngine.open(palaceRoot, { enableWatcher: false });
  try {
    await engine.sync();
    syncCliVirtualKits(engine, false);
    const row = engine.getDocument(id);
    if (!row) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Document not found: ${id}`);
    }
    const doc = row.mount_id.startsWith('kit-')
      ? readVirtualKitDocument(engine.db, row.mount_id, row.rel_path)
      : engine.palace.readDocument(row.mount_id, row.rel_path);
    if (!doc) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Document not found: ${id}`);
    }
    const sliced = sliceMarkdownSection(doc.body, section);
    return {
      ok: true,
      exitCode: CLI_EXIT_CODES.OK,
      command: 'pcos inspect',
      code: 'OK',
      data: {
        doc_key: doc.doc_key,
        rel_path: doc.rel_path,
        sha256: doc.sha256,
        content: sliced.content,
      },
      humanLines: [`[OK] ${doc.doc_key} (${doc.rel_path}) sha256=${doc.sha256}`, sliced.content],
    };
  } finally {
    engine.close();
  }
}
