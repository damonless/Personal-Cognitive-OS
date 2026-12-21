import {
  isVisibility,
  type CodeAnchor,
  type CoreFrontmatter,
  type FlatYamlValue,
  type Visibility,
} from '@pcos/contracts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
const QUALIFIED_REF_RE = /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*(#[a-z0-9._-]+)?$/;
const SIG_HASH_RE = /^[a-f0-9]{8,64}$/;
const BRANCH_RE = /^(?!-)(?!.*\.\.)[^\s\u0000-\u001f~^:?*\[\\]{1,128}$/;
const CODE_ANCHOR_KEYS = new Set([
  'repo_id',
  'file',
  'symbol',
  'signature_hash',
  'line_start',
  'line_end',
  'branch',
]);

export type AssetUriProjector = (
  rawUri: string,
  visibility: Visibility,
  bindings?: Readonly<Record<string, string>>
) => string | null;

export interface NativeMergeContext {
  readonly mountVisibility: Visibility;
  readonly bindings?: Readonly<Record<string, string>>;
  readonly projectAssetUri: AssetUriProjector;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function toStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const items = value
    .filter((entry): entry is string => typeof entry === 'string')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return items.length > 0 ? items : undefined;
}

function toRawStringList(value: unknown): string[] | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed ? [trimmed] : undefined;
  }
  return toStringArray(value);
}

export function isFlatValue(value: unknown): value is FlatYamlValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return true;
  }
  return Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object');
}

export function normalizeIsoDate(value: unknown): string | undefined {
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (ISO_DATE_RE.test(trimmed)) return trimmed;
    const ms = Date.parse(trimmed);
    if (!Number.isNaN(ms)) return new Date(ms).toISOString();
  }
  return undefined;
}

export function extractNativeUpdated(raw: Record<string, unknown>): string | undefined {
  const val = raw['updated'];
  return typeof val === 'string' && ISO_DATE_RE.test(val.trim()) ? val.trim() : undefined;
}

export function resolveAdapterUpdated(
  raw: Record<string, unknown>,
  updatedFields: readonly string[] | undefined,
  fallback: 'file_mtime' | 'now_iso' | undefined,
  mtimeMs: number
): string {
  for (const uf of updatedFields ?? ['updated']) {
    const parsed = normalizeIsoDate(raw[uf]);
    if (parsed) return parsed;
  }
  const nativeUpdated = extractNativeUpdated(raw);
  if (nativeUpdated) return nativeUpdated;
  return fallback === 'now_iso' ? new Date().toISOString() : new Date(mtimeMs).toISOString();
}

export function pickNonEmptyString(
  raw: Record<string, unknown>,
  customField: string | undefined,
  nativeField: string
): string | undefined {
  if (customField) {
    const customVal = raw[customField];
    if (typeof customVal === 'string' && customVal.trim().length > 0) return customVal.trim();
  }
  const nativeVal = raw[nativeField];
  return typeof nativeVal === 'string' && nativeVal.trim().length > 0 ? nativeVal.trim() : undefined;
}

export function resolveEffectiveVisibility(rawVisibility: unknown, mountVisibility: Visibility): Visibility {
  if (mountVisibility === 'employer') return 'employer';
  return isVisibility(rawVisibility) ? rawVisibility : mountVisibility;
}

function isNonEmptyStr(val: unknown, maxLen: number): val is string {
  return typeof val === 'string' && val.trim().length >= 1 && val.length <= maxLen;
}

export function isValidCodeAnchor(item: unknown): item is CodeAnchor {
  if (!isPlainObject(item)) return false;
  for (const key of Object.keys(item)) {
    if (!CODE_ANCHOR_KEYS.has(key)) return false;
  }
  if (!isNonEmptyStr(item['repo_id'], 64) || !isNonEmptyStr(item['file'], 260) || !isNonEmptyStr(item['symbol'], 200)) {
    return false;
  }
  const sig = item['signature_hash'];
  if (sig !== undefined && (typeof sig !== 'string' || !SIG_HASH_RE.test(sig))) return false;
  const ls = item['line_start'];
  const le = item['line_end'];
  if (ls !== undefined && (typeof ls !== 'number' || !Number.isInteger(ls) || ls < 1)) return false;
  if (le !== undefined && (typeof le !== 'number' || !Number.isInteger(le) || le < 1)) return false;
  if (typeof ls === 'number' && typeof le === 'number' && ls > le) return false;
  const br = item['branch'];
  return br === undefined || (typeof br === 'string' && br.length >= 1 && br.length <= 128 && BRANCH_RE.test(br));
}

function mergeExtFields(
  raw: Record<string, unknown>,
  projected: Record<string, unknown>,
  extNamespaceKey: string,
  extBucket: Record<string, FlatYamlValue>
): void {
  const mergedExt: Record<string, Record<string, FlatYamlValue>> = {};
  if (isPlainObject(raw['ext'])) {
    for (const [ns, bucket] of Object.entries(raw['ext'])) {
      if (!isPlainObject(bucket)) continue;
      const cleanBucket: Record<string, FlatYamlValue> = {};
      for (const [k, v] of Object.entries(bucket)) {
        if (isFlatValue(v)) cleanBucket[k] = v;
      }
      if (Object.keys(cleanBucket).length > 0) mergedExt[ns] = cleanBucket;
    }
  }
  if (Object.keys(extBucket).length > 0) {
    mergedExt[extNamespaceKey] = { ...(mergedExt[extNamespaceKey] ?? {}), ...extBucket };
  }
  if (Object.keys(mergedExt).length > 0) {
    projected['ext'] = mergedExt as CoreFrontmatter['ext'];
  }
}

export function mergeNativeAdapterFields(
  raw: Record<string, unknown>,
  projected: Record<string, unknown>,
  assetRefs: string[],
  extNamespaceKey: string,
  extBucket: Record<string, FlatYamlValue>,
  ctx: NativeMergeContext
): void {
  const effectiveVisibility = resolveEffectiveVisibility(raw['visibility'], ctx.mountVisibility);
  projected['visibility'] = effectiveVisibility;

  const nativeRefs = toRawStringList(raw['asset_refs']);
  if (nativeRefs) {
    for (const ref of nativeRefs) {
      const projectedUri = ctx.projectAssetUri(ref, effectiveVisibility, ctx.bindings);
      if (projectedUri && !assetRefs.includes(projectedUri)) assetRefs.push(projectedUri);
    }
  }
  if (assetRefs.length > 0) projected['asset_refs'] = assetRefs;

  if (Array.isArray(raw['code_anchors']) && raw['code_anchors'].length > 0) {
    const validAnchors = raw['code_anchors'].filter(isValidCodeAnchor);
    if (validAnchors.length > 0) projected['code_anchors'] = validAnchors;
  }

  for (const field of ['links', 'caused_by'] as const) {
    const rawList = toStringArray(raw[field])?.filter((ref) => ref.length >= 2 && ref.length <= 256 && QUALIFIED_REF_RE.test(ref));
    const list = rawList ? [...new Set(rawList)] : undefined;
    if (list && list.length > 0 && projected[field] === undefined) {
      projected[field] = list;
    }
  }

  mergeExtFields(raw, projected, extNamespaceKey, extBucket);
}
