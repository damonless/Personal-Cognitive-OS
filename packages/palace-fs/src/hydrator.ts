import path from 'node:path';
import {
  DOC_STATUSES,
  DOC_TYPES,
  EDITABLE_MODES,
  PcosError,
  assertValid,
  isDocStatus,
  isDocType,
  validateCoreFrontmatter,
  type CoreFrontmatter,
  type DocStatus,
  type DocType,
  type EditableMode,
  type FlatYamlValue,
  type PolicyLevel,
  type SchemaAdapterConfig,
  type Visibility,
} from '@pcos/contracts';
import { computeSha256 } from './atomic-io.js';

export interface HydrateContext {
  readonly mountId: string;
  readonly relPath: string;
  readonly body: string;
  readonly mtimeMs: number;
  readonly mountVisibility: Visibility;
}

const ZONE_TO_TYPE: Readonly<Record<string, DocType>> = {
  '00-Atlas': 'atlas',
  '05-Inbox': 'inbox',
  '10-Self': 'preference',
  '20-Exploration': 'exploration',
  '20-Explorations': 'exploration',
  '30-Product': 'prd',
  '40-Architecture': 'architecture',
  '50-Research': 'research',
  '60-Learning': 'learning',
  '70-Projects': 'memory',
  '80-Domains': 'domain',
  '90-Capabilities': 'skill',
  '95-Templates': 'template',
  '99-Archive': 'note',
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
const FEISHU_URL_RE = /^https?:\/\/[^/]*(?:feishu\.cn|larksuite\.com)\/([a-z0-9_-]+)\/([A-Za-z0-9_-]+)/i;
const QUALIFIED_REF_RE = /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*(#[a-z0-9._-]+)?$/;

export function deriveZone(relPath: string): string {
  const posix = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = posix.split('/');
  return parts.length > 1 && parts[0] ? parts[0] : 'root';
}

function extractH1OrStem(body: string, relPath: string): string {
  for (const line of body.replace(/\r\n/g, '\n').split('\n')) {
    const match = line.match(/^#\s+(.+)$/);
    if (match && match[1]) return match[1].trim().slice(0, 200);
  }
  const stem = path.posix.basename(relPath.replace(/\\/g, '/'), path.extname(relPath));
  return (stem || 'Untitled').slice(0, 200);
}

function extractFirstParagraph120(body: string, fallbackTitle: string): string {
  const lines = body.replace(/\r\n/g, '\n').split('\n');
  const buf: string[] = [];
  let inCode = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith('```')) {
      inCode = !inCode;
      continue;
    }
    if (inCode) continue;
    if (!trimmed) {
      if (buf.length > 0) break;
      continue;
    }
    if (/^#{1,6}\s+/.test(trimmed) || /^>/.test(trimmed) || /^[-*_]{3,}$/.test(trimmed)) continue;
    buf.push(trimmed.replace(/[`*_[\]]/g, ''));
  }
  const joined = buf.join(' ').replace(/\s+/g, ' ').trim();
  const text = joined || fallbackTitle;
  return text.slice(0, 120);
}

function sanitizeId(rawId: string, fallbackHashSeed: string): string {
  const lower = rawId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '-')
    .replace(/^[^a-z0-9]+|[-_.]+$/g, '');
  if (lower.length >= 2 && lower.length <= 128 && /^[a-z0-9][a-z0-9._-]{1,127}$/.test(lower)) {
    return lower;
  }
  return `auto-${computeSha256(fallbackHashSeed).slice(0, 12)}`;
}

function sanitizeAdapterRef(rawRef: string, hashSeed: string): string {
  const trimmed = rawRef.trim();
  if (QUALIFIED_REF_RE.test(trimmed)) return trimmed;
  return sanitizeId(trimmed, `${hashSeed}:ref:${trimmed}`);
}

function normalizeIsoDate(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (ISO_DATE_RE.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return undefined;
}

function toStringArray(value: unknown): string[] | undefined {
  if (typeof value === 'string' && value.trim()) return [value.trim()];
  if (Array.isArray(value)) {
    const items = [...new Set(value.map((v) => String(v).trim()).filter(Boolean))];
    return items.length > 0 ? items : undefined;
  }
  return undefined;
}

/**
 * Read-only Auto-Hydration for human Markdown notes missing Core 6 Frontmatter.
 */
export function hydrateCoreFrontmatter(
  raw: Record<string, unknown> | null,
  ctx: HydrateContext
): { frontmatter: CoreFrontmatter; hydrated: boolean } {
  const src = raw ?? {};
  const zone = deriveZone(ctx.relPath);
  const hashSeed = `${ctx.mountId}:${ctx.relPath.replace(/\\/g, '/')}`;
  let hydrated = raw === null;

  const id =
    typeof src['id'] === 'string' && /^[a-z0-9][a-z0-9._-]{1,127}$/.test(src['id'])
      ? src['id']
      : ((hydrated = true), `auto-${computeSha256(hashSeed).slice(0, 12)}`);

  const title =
    typeof src['title'] === 'string' && src['title'].trim().length > 0
      ? src['title'].trim().slice(0, 200)
      : ((hydrated = true), extractH1OrStem(ctx.body, ctx.relPath));

  const type: DocType = isDocType(src['type'])
    ? src['type']
    : ((hydrated = true), ZONE_TO_TYPE[zone] ?? 'note');

  const status: DocStatus = isDocStatus(src['status'])
    ? src['status']
    : ((hydrated = true), 'inbox');

  const parsedUpdated = normalizeIsoDate(src['updated']);
  const updated = parsedUpdated ?? ((hydrated = true), new Date(ctx.mtimeMs).toISOString());

  const summary =
    typeof src['summary'] === 'string' && src['summary'].trim().length > 0
      ? src['summary'].trim().slice(0, 120)
      : ((hydrated = true), extractFirstParagraph120(ctx.body, title));

  const editable: EditableMode =
    typeof src['editable'] === 'string' && (EDITABLE_MODES as readonly string[]).includes(src['editable'])
      ? (src['editable'] as EditableMode)
      : 'human-owned';

  const visibility: Visibility =
    typeof src['visibility'] === 'string' ? (src['visibility'] as Visibility) : ctx.mountVisibility;

  const tags = toStringArray(src['tags']);
  const candidate: Record<string, unknown> = {
    ...src,
    id,
    type,
    title,
    status,
    updated,
    summary,
    editable,
    visibility,
    ...(tags ? { tags } : {}),
  };
  const frontmatter = assertValid(validateCoreFrontmatter(candidate), `Hydrated frontmatter invalid for ${ctx.relPath}`);
  return { frontmatter, hydrated };
}

function buildValueMap(entries: readonly string[] | undefined): Map<string, Map<string, string>> {
  const result = new Map<string, Map<string, string>>();
  for (const item of entries ?? []) {
    const colon = item.indexOf(':');
    const eq = item.indexOf('=', colon + 1);
    if (colon <= 0 || eq <= colon + 1) continue;
    const field = item.slice(0, colon);
    const from = item.slice(colon + 1, eq);
    const to = item.slice(eq + 1);
    let fieldMap = result.get(field);
    if (!fieldMap) {
      fieldMap = new Map<string, string>();
      result.set(field, fieldMap);
    }
    fieldMap.set(from, to);
  }
  return result;
}

function projectAssetUri(rawUri: string, visibility: Visibility): string | null {
  const trimmed = rawUri.trim();
  if (!trimmed || /^(?:manual|none|n\/a)$/i.test(trimmed)) return null;
  if (/^gdrive:\/\//i.test(trimmed)) {
    if (visibility === 'employer') {
      throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', 'Employer Ring 2 pack cannot reference gdrive://');
    }
    return trimmed;
  }
  if (/^(?:local:\/\/\$\{[A-Z0-9_]+\}\/[^\s]+|feishu:\/\/[^\s]+)$/.test(trimmed)) {
    return trimmed;
  }
  const feishuMatch = trimmed.match(FEISHU_URL_RE);
  if (feishuMatch && feishuMatch[1] && feishuMatch[2]) {
    return `feishu://${feishuMatch[1]}/${feishuMatch[2]}`;
  }
  const posix = trimmed.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  return posix && !/\s/.test(posix) ? `local://\${ASSETS_ROOT}/${posix}` : null;
}

/**
 * Pure read-time projection for external Ring 2 packs (0 bytes modified on disk).
 */
export function applySchemaAdapter(
  raw: Record<string, unknown>,
  adapter: SchemaAdapterConfig,
  ctx: HydrateContext
): CoreFrontmatter {
  const vmaps = buildValueMap(adapter.value_maps);
  const hashSeed = `${ctx.mountId}:${ctx.relPath.replace(/\\/g, '/')}`;
  const rawId = String(raw[adapter.id_field] ?? '');
  const id = sanitizeId(rawId, hashSeed);

  const rawType = typeof raw[adapter.type_field] === 'string' ? (raw[adapter.type_field] as string) : '';
  const mappedType = vmaps.get('type')?.get(rawType) ?? rawType;
  const type: DocType = (DOC_TYPES as readonly string[]).includes(mappedType)
    ? (mappedType as DocType)
    : ((adapter.type_default as DocType | undefined) ?? 'domain');

  const rawTitle = adapter.title_field ? raw[adapter.title_field] : raw['title'];
  const title =
    typeof rawTitle === 'string' && rawTitle.trim()
      ? rawTitle.trim().slice(0, 200)
      : adapter.title_fallback === 'id'
        ? id
        : extractH1OrStem(ctx.body, ctx.relPath);

  const rawStatus = adapter.status_field ? raw[adapter.status_field] : raw['status'];
  const mappedStatus = typeof rawStatus === 'string' ? (vmaps.get('status')?.get(rawStatus) ?? rawStatus) : '';
  const status: DocStatus = (DOC_STATUSES as readonly string[]).includes(mappedStatus)
    ? (mappedStatus as DocStatus)
    : (adapter.status_default ?? 'active');

  let updated: string | undefined;
  for (const uf of adapter.updated_fields ?? ['updated']) {
    updated = normalizeIsoDate(raw[uf]);
    if (updated) break;
  }
  updated ??= adapter.updated_fallback === 'now_iso' ? new Date().toISOString() : new Date(ctx.mtimeMs).toISOString();

  const rawSummary = adapter.summary_field ? raw[adapter.summary_field] : raw['summary'];
  const summary =
    typeof rawSummary === 'string' && rawSummary.trim()
      ? rawSummary.trim().slice(0, 120)
      : adapter.summary_fallback === 'title'
        ? title.slice(0, 120)
        : extractFirstParagraph120(ctx.body, title);

  const rawEditable = adapter.editable_field ? raw[adapter.editable_field] : raw['editable'];
  const mappedEditable = typeof rawEditable === 'string' ? (vmaps.get('editable')?.get(rawEditable) ?? rawEditable) : '';
  const editable: EditableMode = (EDITABLE_MODES as readonly string[]).includes(mappedEditable)
    ? (mappedEditable as EditableMode)
    : (adapter.editable_default ?? 'human-owned');

  const tags = toStringArray(raw[adapter.tags_field ?? 'tags']);
  const rawSupersedes = toStringArray(raw[adapter.supersedes_field ?? 'supersedes']);
  const supersedes = rawSupersedes?.map((item) => sanitizeAdapterRef(item, hashSeed));

  const assetRefs: string[] = [];
  for (const field of adapter.asset_ref_fields ?? []) {
    const val = raw[field];
    if (typeof val === 'string') {
      const projected = projectAssetUri(val, ctx.mountVisibility);
      if (projected && !assetRefs.includes(projected)) assetRefs.push(projected);
    }
  }

  const extKey = adapter.ext_namespace.startsWith('ext.') ? adapter.ext_namespace.slice(4) : adapter.ext_namespace;
  const extBucket: Record<string, FlatYamlValue> = {};
  if (adapter.preserve_raw_type_in_ext !== false && rawType) {
    extBucket['raw_type'] = rawType;
  }
  for (const ef of adapter.ext_fields ?? []) {
    const val = raw[ef];
    if (val !== undefined) extBucket[ef] = val as FlatYamlValue;
  }

  const policyLevel: PolicyLevel | undefined =
    raw['policy_level'] === 'hard-invariant' || raw['policy_level'] === 'default-preference'
      ? raw['policy_level']
      : undefined;

  const projected: Record<string, unknown> = {
    id,
    type,
    title,
    status,
    updated,
    summary,
    visibility: ctx.mountVisibility,
    editable,
    ...(policyLevel ? { policy_level: policyLevel } : {}),
    ...(tags ? { tags } : {}),
    ...(supersedes ? { supersedes } : {}),
    ...(assetRefs.length > 0 ? { asset_refs: assetRefs } : {}),
    ...(Object.keys(extBucket).length > 0 ? { ext: { [extKey]: extBucket } } : {}),
  };
  return assertValid(validateCoreFrontmatter(projected), `SchemaAdapter projection invalid for ${ctx.relPath}`);
}
