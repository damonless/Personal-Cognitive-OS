import path from 'node:path';
import {
  DOC_STATUSES,
  DOC_TYPES,
  EDITABLE_MODES,
  PcosError,
  assertValid,
  isDocStatus,
  isDocType,
  isVisibility,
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
import {
  isFlatValue,
  mergeNativeAdapterFields,
  normalizeIsoDate,
  pickNonEmptyString,
  resolveAdapterUpdated,
  resolveEffectiveVisibility,
} from './adapter-passthrough.js';

export interface HydrateContext {
  readonly mountId: string;
  readonly relPath: string;
  readonly body: string;
  readonly mtimeMs: number;
  readonly mountVisibility: Visibility;
  readonly bindings?: Readonly<Record<string, string>>;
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

  const rawVisibility = isVisibility(src['visibility']) ? src['visibility'] : ctx.mountVisibility;
  const visibility: Visibility = ctx.mountVisibility === 'employer' ? 'employer' : rawVisibility;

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

function normalizeBindingCandidates(
  bindings?: Readonly<Record<string, string>>
): { envKey: string; normRoot: string }[] {
  const out: { envKey: string; normRoot: string }[] = [];
  for (const [rawKey, rawRoot] of Object.entries(bindings ?? {})) {
    if (!rawRoot) continue;
    const envKey = rawKey.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^[^A-Z]+/, '');
    if (!/^[A-Z][A-Z0-9_]{1,31}$/.test(envKey)) continue;
    const normRoot = rawRoot.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');
    if (normRoot) out.push({ envKey, normRoot });
  }
  return out.sort((a, b) => b.normRoot.length - a.normRoot.length);
}

function projectFileUrlAsset(rawFileUri: string, bindings?: Readonly<Record<string, string>>): string | null {
  let rawPath = rawFileUri.replace(/^file:\/\/\/?/i, '');
  if (/^\/[A-Za-z]:\//.test(rawPath)) rawPath = rawPath.slice(1);
  else if (!/^[A-Za-z]:\//.test(rawPath)) rawPath = `/${rawPath}`;
  let decoded: string;
  try {
    decoded = decodeURIComponent(rawPath);
  } catch {
    return null;
  }
  const decodedNorm = decoded.replace(/\\/g, '/').replace(/\/+/g, '/').replace(/\/+$/, '');
  if (!decodedNorm || decodedNorm.split('/').includes('..')) return null;

  for (const { envKey, normRoot } of normalizeBindingCandidates(bindings)) {
    const winRoot = /^[A-Za-z]:\//.test(normRoot);
    const decodedCmp = winRoot ? decodedNorm.toLowerCase() : decodedNorm;
    const rootCmp = winRoot ? normRoot.toLowerCase() : normRoot;
    if (decodedCmp.startsWith(`${rootCmp}/`)) {
      const segs = decodedNorm.slice(normRoot.length + 1).split('/').filter(Boolean);
      if (segs.length > 0) return `local://\${${envKey}}/${segs.map((s) => encodeURIComponent(s)).join('/')}`;
    }
  }

  const stripped = decodedNorm.replace(/^\/+/, '').replace(/^[A-Za-z]:\//, '');
  const segs = stripped.split('/').filter((s) => s.length > 0 && s !== '.');
  return segs.length > 0 ? `local://\${UNMAPPED_FILE_ROOT}/${segs.map((s) => encodeURIComponent(s)).join('/')}` : null;
}

function projectAssetUri(
  rawUri: string,
  visibility: Visibility,
  bindings?: Readonly<Record<string, string>>
): string | null {
  const trimmed = rawUri.trim().replace(/^['"]+|['"]+$/g, '').trim();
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
  if (/^file:\/\//i.test(trimmed)) {
    return projectFileUrlAsset(trimmed, bindings);
  }
  const posix = trimmed.replace(/\\/g, '/').replace(/^\.\//, '').replace(/^\/+/, '');
  const segs = posix.split('/').filter(Boolean);
  if (segs.length === 0 || segs.includes('..')) return null;
  return `local://\${ASSETS_ROOT}/${segs.map((s) => encodeURIComponent(s)).join('/')}`;
}

function collectAdapterAssetsAndExt(
  raw: Record<string, unknown>,
  adapter: SchemaAdapterConfig,
  effectiveVisibility: Visibility,
  rawType: string,
  bindings?: Readonly<Record<string, string>>
): { assetRefs: string[]; extKey: string; extBucket: Record<string, FlatYamlValue> } {
  const assetRefs: string[] = [];
  for (const field of adapter.asset_ref_fields ?? []) {
    const val = raw[field];
    if (typeof val === 'string') {
      const projected = projectAssetUri(val, effectiveVisibility, bindings);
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
    if (val !== undefined && isFlatValue(val)) extBucket[ef] = val;
  }
  return { assetRefs, extKey, extBucket };
}

function resolveMappedEnum<T extends string>(
  raw: Record<string, unknown>,
  customField: string | undefined,
  nativeField: string,
  vmap: Map<string, string> | undefined,
  allowed: readonly string[],
  fallback: T
): T {
  const picked = pickNonEmptyString(raw, customField, nativeField) ?? '';
  const mapped = vmap?.get(picked) ?? picked;
  return allowed.includes(mapped) ? (mapped as T) : fallback;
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
  const id = sanitizeId(String(raw[adapter.id_field] ?? ''), hashSeed);
  const rawType = typeof raw[adapter.type_field] === 'string' ? (raw[adapter.type_field] as string) : '';
  const type = resolveMappedEnum<DocType>(raw, adapter.type_field, adapter.type_field, vmaps.get('type'), DOC_TYPES, (adapter.type_default as DocType | undefined) ?? 'domain');
  const rawTitle = pickNonEmptyString(raw, adapter.title_field, 'title');
  const title = rawTitle ? rawTitle.slice(0, 200) : adapter.title_fallback === 'id' ? id : extractH1OrStem(ctx.body, ctx.relPath);
  const status = resolveMappedEnum<DocStatus>(raw, adapter.status_field, 'status', vmaps.get('status'), DOC_STATUSES, adapter.status_default ?? 'active');
  const updated = resolveAdapterUpdated(raw, adapter.updated_fields, adapter.updated_fallback, ctx.mtimeMs);
  const rawSummary = pickNonEmptyString(raw, adapter.summary_field, 'summary');
  const summary = rawSummary ? rawSummary.slice(0, 120) : adapter.summary_fallback === 'title' ? title.slice(0, 120) : extractFirstParagraph120(ctx.body, title);
  const editable = resolveMappedEnum<EditableMode>(raw, adapter.editable_field, 'editable', vmaps.get('editable'), EDITABLE_MODES, adapter.editable_default ?? 'human-owned');
  const tags = (adapter.tags_field ? toStringArray(raw[adapter.tags_field]) : undefined) ?? toStringArray(raw['tags']);
  const rawSupersedes = (adapter.supersedes_field ? toStringArray(raw[adapter.supersedes_field]) : undefined) ?? toStringArray(raw['supersedes']);
  const supersedes = rawSupersedes?.map((item) => sanitizeAdapterRef(item, hashSeed));
  const effectiveVisibility = resolveEffectiveVisibility(raw['visibility'], ctx.mountVisibility);
  const { assetRefs, extKey, extBucket } = collectAdapterAssetsAndExt(raw, adapter, effectiveVisibility, rawType, ctx.bindings);
  const policyLevel: PolicyLevel | undefined = raw['policy_level'] === 'hard-invariant' || raw['policy_level'] === 'default-preference' ? raw['policy_level'] : undefined;
  const projected: Record<string, unknown> = {
    id, type, title, status, updated, summary, visibility: effectiveVisibility, editable,
    ...(policyLevel ? { policy_level: policyLevel } : {}),
    ...(tags ? { tags } : {}),
    ...(supersedes ? { supersedes } : {}),
  };
  mergeNativeAdapterFields(raw, projected, assetRefs, extKey, extBucket, {
    mountVisibility: ctx.mountVisibility,
    ...(ctx.bindings ? { bindings: ctx.bindings } : {}),
    projectAssetUri,
  });
  return assertValid(validateCoreFrontmatter(projected), `SchemaAdapter projection invalid for ${ctx.relPath}`);
}
