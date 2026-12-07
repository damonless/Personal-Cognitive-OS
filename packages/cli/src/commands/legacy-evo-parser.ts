import fs from 'node:fs';
import path from 'node:path';
import type { CodeAnchor, FlatYamlValue } from '@pcos/contracts';

export type LegacyBucket = 'memories' | 'rules' | 'skills' | 'tools' | 'preferences';

export interface ParsedLegacyAsset {
  readonly sourceFile: string;
  readonly bucket: LegacyBucket;
  readonly rawId: string;
  readonly title: string;
  readonly summary: string;
  readonly updated: string;
  readonly tags: readonly string[];
  readonly supersedes: readonly string[];
  readonly enabled: boolean;
  readonly codeAnchors: readonly CodeAnchor[];
  readonly body: string;
  readonly legacyMeta: Readonly<Record<string, FlatYamlValue>>;
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
const QUALIFIED_REF_RE = /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*(#[a-z0-9._-]+)?$/;
const SIG_HASH_RE = /^[a-f0-9]{8,64}$/;

export function sanitizeLegacyId(raw: string, fallback = 'legacy-item'): string {
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-_.]+$/g, '')
    .slice(0, 128);
  return cleaned.length >= 2 ? cleaned : fallback;
}

function parseLegacyScalar(raw: string): unknown {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null' || trimmed === '~') return null;
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed)) return Number(trimmed);
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  if (trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed;
}

function findClosingFenceLine(lines: readonly string[]): number {
  for (let i = 1; i < lines.length; i += 1) {
    if (/^---[ \t]*$/.test(lines[i] ?? '')) return i;
  }
  return -1;
}

function finalizeBlockScalar(mode: '|' | '>', chomp: '' | '-' | '+', rawLines: readonly string[]): string {
  const nonEmptyIndents = rawLines
    .filter((l) => l.trim().length > 0)
    .map((l) => (/^([ \t]*)/.exec(l)?.[1]?.length ?? 0));
  const minIndent = nonEmptyIndents.length > 0 ? Math.min(...nonEmptyIndents) : 0;
  const dedented = rawLines.map((l) => (l.length >= minIndent ? l.slice(minIndent) : l.trimStart()));
  while (chomp === '-' && dedented.length > 0 && dedented[dedented.length - 1] === '') {
    dedented.pop();
  }
  if (mode === '|') return dedented.join('\n').trim();
  const paragraphs: string[] = [];
  let buf: string[] = [];
  for (const line of dedented) {
    if (line.trim() === '') {
      if (buf.length > 0) {
        paragraphs.push(buf.join(' '));
        buf = [];
      }
    } else {
      buf.push(line.trim());
    }
  }
  if (buf.length > 0) paragraphs.push(buf.join(' '));
  return paragraphs.join('\n').trim();
}

/**
 * Isolated read-only frontmatter parser for legacy `.evo/` files (supports flow JSON & block scalars without relaxing PCOS-YAML-1.0).
 */
export function parseLegacyFrontmatterBlock(rawContent: string): {
  readonly fields: Record<string, unknown>;
  readonly body: string;
} {
  const norm = rawContent.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const lines = norm.split('\n');
  if (!/^---[ \t]*$/.test(lines[0] ?? '')) {
    return { fields: {}, body: norm };
  }
  const closeLine = findClosingFenceLine(lines);
  if (closeLine === -1) {
    return { fields: {}, body: norm };
  }
  const fmLines = lines.slice(1, closeLine);
  const body = lines.slice(closeLine + 1).join('\n');

  const fields: Record<string, unknown> = {};
  let activeListKey: string | null = null;
  let activeBlock: { key: string; mode: '|' | '>'; chomp: '' | '-' | '+'; lines: string[] } | null = null;

  const flushBlock = (): void => {
    if (!activeBlock) return;
    fields[activeBlock.key] = finalizeBlockScalar(activeBlock.mode, activeBlock.chomp, activeBlock.lines);
    activeBlock = null;
  };

  for (const line of fmLines) {
    if (activeBlock) {
      if (line.trim() === '' || /^[ \t]+/.test(line)) {
        activeBlock.lines.push(line);
        continue;
      }
      flushBlock();
    }
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const listMatch = /^\s*-\s+(.*)$/.exec(line);
    if (listMatch && activeListKey) {
      const arr = Array.isArray(fields[activeListKey]) ? (fields[activeListKey] as unknown[]) : [];
      arr.push(parseLegacyScalar(listMatch[1] ?? ''));
      fields[activeListKey] = arr;
      continue;
    }
    const kvMatch = /^([A-Za-z0-9_.-]+)\s*:\s*(.*)$/.exec(line);
    if (!kvMatch || !kvMatch[1]) {
      activeListKey = null;
      continue;
    }
    const key = kvMatch[1];
    const valStr = (kvMatch[2] ?? '').trim();
    const blockMatch = /^([|>])([-+])?$/.exec(valStr);
    if (blockMatch && blockMatch[1]) {
      activeListKey = null;
      activeBlock = {
        key,
        mode: blockMatch[1] as '|' | '>',
        chomp: (blockMatch[2] ?? '') as '' | '-' | '+',
        lines: [],
      };
    } else if (valStr === '') {
      fields[key] = [];
      activeListKey = key;
    } else {
      fields[key] = parseLegacyScalar(valStr);
      activeListKey = null;
    }
  }
  flushBlock();
  return { fields, body };
}

function normalizeIsoTimestamp(raw: unknown, fallbackIso: string): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (ISO_DATE_RE.test(trimmed)) return trimmed;
    const parsed = Date.parse(trimmed);
    if (!Number.isNaN(parsed)) return new Date(parsed).toISOString();
  }
  return fallbackIso;
}

function extractH1OrFallback(body: string, fallback: string): string {
  for (const line of body.split('\n')) {
    const m = /^#\s+(.+)$/.exec(line);
    if (m?.[1]) return m[1].trim().slice(0, 200);
  }
  return fallback.slice(0, 200);
}

function extractCodeAnchors(rawAst: unknown, repoId: string): CodeAnchor[] {
  if (!rawAst || typeof rawAst !== 'object' || Array.isArray(rawAst)) return [];
  const anchors: CodeAnchor[] = [];
  for (const [specKey, entryRaw] of Object.entries(rawAst as Record<string, unknown>)) {
    if (!entryRaw || typeof entryRaw !== 'object' || Array.isArray(entryRaw)) continue;
    const entry = entryRaw as Record<string, unknown>;
    const rawFile = typeof entry['file_path'] === 'string'
      ? entry['file_path']
      : typeof entry['file'] === 'string'
        ? entry['file']
        : specKey.split('#')[0] ?? '';
    const normFile = rawFile.trim().replace(/\\/g, '/').replace(/^\.\/+/, '').replace(/^\/+/, '');
    if (!normFile || normFile.split('/').includes('..')) continue;

    const rawSym = typeof entry['symbol'] === 'string' ? entry['symbol'].trim() : specKey;
    const hashIdx = rawSym.indexOf('#');
    const symPart = (hashIdx !== -1 ? rawSym.slice(hashIdx + 1) : '').trim();
    const symbol = symPart.length > 0 ? symPart : '*';

    const startLine = typeof entry['start_line'] === 'number' && Number.isInteger(entry['start_line']) && entry['start_line'] >= 1
      ? entry['start_line']
      : undefined;
    const endLine = typeof entry['end_line'] === 'number' && Number.isInteger(entry['end_line']) && startLine !== undefined && entry['end_line'] >= startLine
      ? entry['end_line']
      : undefined;
    const rawHash = typeof entry['ast_hash'] === 'string' ? entry['ast_hash'].trim().toLowerCase() : '';
    const sigHash = SIG_HASH_RE.test(rawHash) ? rawHash : undefined;

    anchors.push({
      repo_id: repoId.slice(0, 64),
      file: normFile.slice(0, 260),
      symbol: symbol.slice(0, 200),
      ...(startLine !== undefined ? { line_start: startLine } : {}),
      ...(endLine !== undefined ? { line_end: endLine } : {}),
      ...(sigHash !== undefined ? { signature_hash: sigHash } : {}),
    });
  }
  return anchors;
}

function normalizeStringList(raw: unknown, maxItemLen = 64): string[] {
  if (typeof raw === 'string' && raw.trim()) return [raw.trim().slice(0, maxItemLen)];
  if (!Array.isArray(raw)) return [];
  return [...new Set(raw.map((v) => String(v).trim().slice(0, maxItemLen)).filter(Boolean))];
}

function normalizeSupersedes(fields: Record<string, unknown>, selfId: string): string[] {
  const rawList = [
    ...normalizeStringList(fields['supersedes_id'], 256),
    ...normalizeStringList(fields['supersedes'], 256),
  ];
  const out: string[] = [];
  for (const item of rawList) {
    const clean = QUALIFIED_REF_RE.test(item) ? item : sanitizeLegacyId(item, '');
    if (clean && clean.length >= 2 && clean !== selfId && !out.includes(clean)) out.push(clean);
  }
  return out;
}

/**
 * Parse a legacy `.evo/` Markdown file (`memories`, `rules`, `skills`, `preferences`).
 */
export function parseLegacyMarkdownAsset(
  filePath: string,
  bucket: Exclude<LegacyBucket, 'tools'>,
  repoId: string
): ParsedLegacyAsset {
  const rawContent = fs.readFileSync(filePath, 'utf8');
  const mtimeIso = fs.statSync(filePath).mtime.toISOString().slice(0, 10);
  const { fields, body } = parseLegacyFrontmatterBlock(rawContent);

  const fileStem = path.basename(filePath, path.extname(filePath));
  const fallbackStem = fileStem.toLowerCase() === 'skill' ? path.basename(path.dirname(filePath)) : fileStem;
  const rawId = sanitizeLegacyId(String(fields['id'] ?? fields['name'] ?? fallbackStem), 'legacy-item');
  const title = typeof fields['title'] === 'string' && fields['title'].trim()
    ? fields['title'].trim().slice(0, 200)
    : extractH1OrFallback(body, rawId);
  const rawSummary =
    (typeof fields['l0_summary'] === 'string' && fields['l0_summary'].trim()) ||
    (typeof fields['summary'] === 'string' && fields['summary'].trim()) ||
    (typeof fields['description'] === 'string' && fields['description'].trim()) ||
    `Migrated ${bucket} entry: ${title}`;
  const updated = normalizeIsoTimestamp(fields['updated_at'] ?? fields['updated'] ?? fields['created_at'], mtimeIso);
  const tags = normalizeStringList(fields['tags']);
  const supersedes = normalizeSupersedes(fields, rawId);
  const enabled = fields['enabled'] !== false;
  const codeAnchors = extractCodeAnchors(fields['ast_fingerprints'], repoId);

  const legacyMeta: Record<string, FlatYamlValue> = {
    raw_type: bucket === 'memories' ? 'memory' : bucket === 'rules' ? 'rule' : bucket === 'skills' ? 'skill' : 'preference',
    enabled,
  };
  for (const k of ['origin', 'memory_type', 'created_commit', 'created_branch', 'scope_glob', 'trigger_cue']) {
    if (typeof fields[k] === 'string' && fields[k].trim()) legacyMeta[k] = fields[k].trim().slice(0, 200);
  }
  return {
    sourceFile: filePath,
    bucket,
    rawId,
    title,
    summary: rawSummary.slice(0, 120),
    updated,
    tags,
    supersedes,
    enabled,
    codeAnchors,
    body: body.trim() ? body : `${title}\n`,
    legacyMeta,
  };
}

/**
 * Parse a legacy `.evo/tools/<name>/` micro-tool directory into a read-only migration candidate record.
 */
export function parseLegacyToolAsset(toolDir: string): ParsedLegacyAsset {
  const dirName = path.basename(toolDir);
  const manifestPath = path.join(toolDir, 'manifest.json');
  let manifest: Record<string, unknown> = {};
  if (fs.existsSync(manifestPath)) {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
    } catch {
      manifest = {};
    }
  }
  const mtimeIso = fs.statSync(fs.existsSync(manifestPath) ? manifestPath : toolDir).mtime.toISOString().slice(0, 10);
  const rawId = sanitizeLegacyId(String(manifest['id'] ?? dirName), 'legacy-tool');
  const title =
    typeof manifest['title'] === 'string' && manifest['title'].trim()
      ? manifest['title'].trim().slice(0, 200)
      : rawId;
  const rawDesc =
    (typeof manifest['l0_summary'] === 'string' && manifest['l0_summary'].trim()) ||
    (typeof manifest['description'] === 'string' && manifest['description'].trim()) ||
    `Legacy micro-tool: ${title}`;
  const summary = rawDesc.slice(0, 120);
  const runtime = typeof manifest['runtime'] === 'string' ? manifest['runtime'] : 'unknown';
  const entryScript = typeof manifest['entry_script'] === 'string' ? manifest['entry_script'] : '';
  const updated = normalizeIsoTimestamp(manifest['updated_at'] ?? manifest['created_at'], mtimeIso);

  const body = [
    `# Legacy Tool: ${title}`,
    '',
    `- **Legacy ID**: \`${rawId}\``,
    `- **Runtime**: \`${runtime}\``,
    ...(entryScript ? [`- **Entry Script**: \`${entryScript}\``] : []),
    '',
    summary,
    '',
  ].join('\n');

  return {
    sourceFile: fs.existsSync(manifestPath) ? manifestPath : toolDir,
    bucket: 'tools',
    rawId,
    title,
    summary,
    updated,
    tags: ['legacy-tool', runtime].filter(Boolean),
    supersedes: [],
    enabled: manifest['enabled'] !== false,
    codeAnchors: [],
    body,
    legacyMeta: {
      raw_type: 'tool',
      runtime,
      ...(entryScript ? { entry_script: entryScript } : {}),
    },
  };
}
