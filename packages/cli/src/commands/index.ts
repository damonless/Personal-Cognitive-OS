import { fileURLToPath } from 'node:url';
import { PcosError, type Ring } from '@pcos/contracts';
import { IndexEngine, projectEnabledKitsIntoDb, resolveAllEdges, sliceMarkdownSection } from '@pcos/index-engine';
import { getBoolFlag, getListFlag, getStringFlag, resolvePalaceRoot, type ParsedCliArgs } from '../args.js';
import { CLI_EXIT_CODES, formatAsciiTable, type CliCommandOutcome } from '../output.js';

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
    if (rebuild) {
      const builtInKits = fileURLToPath(new URL('../../../../kits', import.meta.url));
      projectEnabledKitsIntoDb(engine.db, {
        kitsRootDir: builtInKits,
        enabledKits: engine.palace.config.manifest.kits ?? [],
      });
      resolveAllEdges(engine.db);
    }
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
    if (rebuild) await engine.rebuild();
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
    const rows = out.results.map((r) => [
      String(r['doc_key'] ?? ''),
      String(r['ring'] ?? ''),
      String(r['type'] ?? ''),
      String(r['status'] ?? ''),
      String(r['title'] ?? '').slice(0, 48),
    ]);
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
    const row = engine.getDocument(id);
    if (!row) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Document not found: ${id}`);
    }
    const doc = engine.palace.readDocument(row.mount_id, row.rel_path);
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
