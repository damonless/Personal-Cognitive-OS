import fs from 'node:fs';
import path from 'node:path';
import type { HydratedDocument, KitEntry } from '@pcos/contracts';
import { computeSha256, hydrateCoreFrontmatter, parsePcosYaml, resolveContainedPath, splitFrontmatter } from '@pcos/palace-fs';
import type { PalaceDb } from './db.js';
import { buildCjkIndexAugmentation } from './cjk-tokenizer.js';
import { computeDocAliases, normalizeTargetRef } from './edge-resolver.js';
import { buildSearchableTagsText, extractDocumentEdges, extractMarkdownSections } from './markdown-extract.js';

export interface KitProjectionSpec {
  readonly kitsRootDir: string;
  readonly enabledKits?: readonly KitEntry[];
}

function collectKitMarkdownFiles(kitDir: string): string[] {
  const out: string[] = [];
  for (const sub of ['rules', 'workflows', 'templates']) {
    const dir = path.join(kitDir, sub);
    if (!fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ent.isFile() && ent.name.endsWith('.md')) {
        out.push(`${sub}/${ent.name}`);
      }
    }
  }
  return out;
}

function buildKitDocument(mountId: string, kitDir: string, relPath: string): HydratedDocument | null {
  const absPath = path.join(kitDir, relPath);
  try {
    const rawBuf = fs.readFileSync(absPath);
    const stat = fs.statSync(absPath);
    const { frontmatter: parsedFm, body } = splitFrontmatter(rawBuf.toString('utf8'));
    const { frontmatter, hydrated } = hydrateCoreFrontmatter(parsedFm, {
      mountId,
      relPath,
      body,
      mtimeMs: stat.mtimeMs,
      mountVisibility: 'public',
    });
    return {
      doc_key: `${mountId}:${frontmatter.id}`,
      mount_id: mountId,
      ring: 'ring-1',
      rel_path: relPath,
      zone: relPath.split('/')[0] ?? 'rules',
      frontmatter,
      body,
      sha256: computeSha256(rawBuf),
      mtime_ms: stat.mtimeMs,
      size_bytes: stat.size,
      hydrated,
    };
  } catch {
    return null;
  }
}

function purgeVirtualKitMount(db: PalaceDb, mountId: string): void {
  const prevRows = db.sqlite
    .prepare('SELECT rowid FROM documents WHERE mount_id = ?')
    .all(mountId) as { rowid: number }[];
  const delU61 = db.sqlite.prepare('DELETE FROM docs_fts_u61 WHERE rowid = ?');
  const delTri = db.sqlite.prepare('DELETE FROM docs_fts_tri WHERE rowid = ?');
  for (const r of prevRows) {
    delU61.run(r.rowid);
    delTri.run(r.rowid);
  }
  db.sqlite.prepare('DELETE FROM mounts WHERE mount_id = ?').run(mountId);
}

function purgeDisabledVirtualKits(db: PalaceDb, flagMap: ReadonlyMap<string, boolean> | null): void {
  if (!flagMap) return;
  const rows = db.sqlite
    .prepare("SELECT mount_id FROM mounts WHERE mount_id LIKE 'kit-%'")
    .all() as { mount_id: string }[];
  for (const row of rows) {
    const kitId = row.mount_id.slice(4);
    if (flagMap.get(kitId) !== true) {
      purgeVirtualKitMount(db, row.mount_id);
    }
  }
}

function prepareKitStatements(db: PalaceDb) {
  return {
    upsertDoc: db.sqlite.prepare(
      `INSERT INTO documents (
        doc_key, mount_id, doc_id, rel_path, zone, type, title, status,
        visibility, editable, policy_level, summary, tags_json, asset_refs_json,
        ext_json, has_code_anchors, code_anchors_json, mtime_ms, size_bytes,
        sha256, updated_at, hydrated, effective_ring
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '[]', '{}', 0, '[]', ?, ?, ?, ?, ?, 'ring-1')
      RETURNING rowid`
    ),
    insSec: db.sqlite.prepare(
      'INSERT INTO sections (doc_key, heading, level, line_start, line_end) VALUES (?, ?, ?, ?, ?)'
    ),
    insEdge: db.sqlite.prepare(
      'INSERT OR IGNORE INTO edges (src_doc_key, edge_type, target_ref, target_key) VALUES (?, ?, ?, ?)'
    ),
    insAlias: db.sqlite.prepare(
      'INSERT OR IGNORE INTO doc_aliases (alias_key, doc_key) VALUES (?, ?)'
    ),
    insU61: db.sqlite.prepare(
      'INSERT INTO docs_fts_u61 (rowid, doc_key, title, summary, tags_text, body) VALUES (?, ?, ?, ?, ?, ?)'
    ),
    insTri: db.sqlite.prepare(
      'INSERT INTO docs_fts_tri (rowid, doc_key, title, summary, body) VALUES (?, ?, ?, ?, ?)'
    ),
  };
}

function insertKitDocuments(db: PalaceDb, mountId: string, kitDir: string, relFiles: readonly string[]): number {
  const stmts = prepareKitStatements(db);
  let count = 0;
  for (const rel of relFiles) {
    const doc = buildKitDocument(mountId, kitDir, rel);
    if (!doc) continue;
    const row = stmts.upsertDoc.get(
      doc.doc_key, doc.mount_id, doc.frontmatter.id, doc.rel_path, doc.zone, doc.frontmatter.type,
      doc.frontmatter.title, doc.frontmatter.status, 'public', doc.frontmatter.editable ?? 'human-owned',
      doc.frontmatter.policy_level ?? 'default-preference', doc.frontmatter.summary,
      JSON.stringify(doc.frontmatter.tags ?? []), Math.trunc(doc.mtime_ms), doc.size_bytes,
      doc.sha256, doc.frontmatter.updated, doc.hydrated ? 1 : 0
    ) as { rowid: number };
    for (const s of extractMarkdownSections(doc.body)) {
      stmts.insSec.run(doc.doc_key, s.heading, s.level, s.line_start, s.line_end);
    }
    for (const aliasKey of computeDocAliases({
      doc_key: doc.doc_key, mount_id: doc.mount_id, doc_id: doc.frontmatter.id,
      rel_path: doc.rel_path, title: doc.frontmatter.title,
    })) {
      stmts.insAlias.run(aliasKey, doc.doc_key);
    }
    for (const e of extractDocumentEdges(doc)) {
      stmts.insEdge.run(doc.doc_key, e.edge_type, e.target_ref, normalizeTargetRef(e.target_ref));
    }
    const tagsText = buildSearchableTagsText(doc);
    const titleAug = buildCjkIndexAugmentation(doc.frontmatter.title);
    const sumAug = buildCjkIndexAugmentation(doc.frontmatter.summary);
    const bodyAug = buildCjkIndexAugmentation(doc.body);
    stmts.insU61.run(
      row.rowid, doc.doc_key,
      titleAug ? `${doc.frontmatter.title} ${titleAug}` : doc.frontmatter.title,
      sumAug ? `${doc.frontmatter.summary} ${sumAug}` : doc.frontmatter.summary,
      tagsText,
      bodyAug ? `${doc.body}\0${bodyAug}` : doc.body
    );
    stmts.insTri.run(row.rowid, doc.doc_key, doc.frontmatter.title, doc.frontmatter.summary, `${tagsText}\n${doc.body}`);
    count += 1;
  }
  return count;
}

/**
 * Read a virtual Ring 1 kit document from its mounted `kits/*` directory with path-traversal protection.
 */
export function readVirtualKitDocument(db: PalaceDb, mountId: string, relPath: string): HydratedDocument | null {
  const row = db.sqlite
    .prepare('SELECT root_path FROM mounts WHERE mount_id = ?')
    .get(mountId) as { root_path: string } | undefined;
  if (!row?.root_path) return null;
  try {
    const { absPath, posixRelPath } = resolveContainedPath(row.root_path, relPath);
    if (!fs.existsSync(absPath)) return null;
    return buildKitDocument(mountId, row.root_path, posixRelPath);
  } catch {
    return null;
  }
}

/**
 * Virtually project enabled Ring 1 kit rules/workflows/templates into `palace.db`
 * without copying any kit files into the user palace (DEF-012 / DEF-022).
 */
export function projectEnabledKitsIntoDb(db: PalaceDb, spec: KitProjectionSpec): number {
  const rootDir = path.resolve(spec.kitsRootDir);
  const flagMap = spec.enabledKits ? new Map(spec.enabledKits.map((k) => [k.id, k.enabled])) : null;
  if (!fs.existsSync(rootDir)) {
    if (flagMap) db.inTransaction(() => purgeDisabledVirtualKits(db, flagMap));
    return 0;
  }
  const kitDirs = fs
    .readdirSync(rootDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && fs.existsSync(path.join(rootDir, d.name, 'kit.yaml')))
    .map((d) => path.join(rootDir, d.name));

  let projectedCount = 0;
  const nowMs = Date.now();
  db.inTransaction(() => {
    purgeDisabledVirtualKits(db, flagMap);
    for (const kitDir of kitDirs) {
      let kitId = path.basename(kitDir);
      try {
        const parsed = parsePcosYaml(fs.readFileSync(path.join(kitDir, 'kit.yaml'), 'utf8'));
        if (typeof parsed['id'] === 'string' && parsed['id'].trim()) kitId = parsed['id'].trim();
      } catch {
        continue;
      }
      const mountId = `kit-${kitId}`;
      if (flagMap && flagMap.get(kitId) !== true) {
        purgeVirtualKitMount(db, mountId);
        continue;
      }
      purgeVirtualKitMount(db, mountId);
      db.sqlite
        .prepare('INSERT INTO mounts (mount_id, ring, mode, visibility, root_path, last_scan_ms) VALUES (?, ?, ?, ?, ?, ?)')
        .run(mountId, 'ring-1', 'ro', 'public', kitDir, nowMs);
      projectedCount += insertKitDocuments(db, mountId, kitDir, collectKitMarkdownFiles(kitDir));
    }
  });
  return projectedCount;
}
