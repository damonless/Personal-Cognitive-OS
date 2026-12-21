import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type DocType, type Ring } from '@pcos/contracts';
import { computeSha256, splitFrontmatter } from '@pcos/palace-fs';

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

export function findMarkdownFileById(
  rootDir: string,
  docId: string,
  skipPrefixes: readonly string[] = []
): string | null {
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
