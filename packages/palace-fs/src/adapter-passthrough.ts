import {
  isVisibility,
  type CodeAnchor,
  type CoreFrontmatter,
  type FlatYamlValue,
} from '@pcos/contracts';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2}))?$/;
const QUALIFIED_REF_RE = /^([a-z0-9][a-z0-9_-]*:)?[a-z0-9][a-z0-9._/-]*(#[a-z0-9._-]+)?$/;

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

function isFlatValue(value: unknown): value is FlatYamlValue {
  if (value === null || typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return true;
  }
  return Array.isArray(value) && value.every((item) => item === null || typeof item !== 'object');
}

export function extractNativeUpdated(raw: Record<string, unknown>): string | undefined {
  const val = raw['updated'];
  return typeof val === 'string' && ISO_DATE_RE.test(val.trim()) ? val.trim() : undefined;
}

export function mergeNativeAdapterFields(
  raw: Record<string, unknown>,
  projected: Record<string, unknown>,
  assetRefs: string[],
  extNamespaceKey: string,
  extBucket: Record<string, FlatYamlValue>
): void {
  const nativeRefs = toStringArray(raw['asset_refs']);
  if (nativeRefs) {
    for (const ref of nativeRefs) {
      if (!assetRefs.includes(ref)) assetRefs.push(ref);
    }
  }
  if (assetRefs.length > 0) projected['asset_refs'] = assetRefs;

  if (Array.isArray(raw['code_anchors']) && raw['code_anchors'].length > 0) {
    const validAnchors = raw['code_anchors'].filter(
      (item): item is CodeAnchor =>
        isPlainObject(item) &&
        typeof item['repo_id'] === 'string' &&
        typeof item['file'] === 'string' &&
        typeof item['symbol'] === 'string'
    );
    if (validAnchors.length > 0) projected['code_anchors'] = validAnchors;
  }

  for (const field of ['links', 'caused_by'] as const) {
    const list = toStringArray(raw[field])?.filter((ref) => QUALIFIED_REF_RE.test(ref));
    if (list && list.length > 0 && projected[field] === undefined) {
      projected[field] = list;
    }
  }

  if (isVisibility(raw['visibility'])) {
    projected['visibility'] = raw['visibility'];
  }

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
