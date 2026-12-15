import fs from 'node:fs';
import path from 'node:path';
import {
  PcosError,
  isPcosError,
  type AssetPolicy,
  type AssetScheme,
  type ResolvedAsset,
  type Visibility,
} from '@pcos/contracts';
import { resolveContainedPath } from './atomic-io.js';

export interface AssetLocateContext {
  readonly visibility: Visibility;
  readonly assetPolicy: AssetPolicy;
  readonly bindings: Readonly<Record<string, string>>;
}

const LOCAL_URI_RE = /^local:\/\/\$\{([A-Z][A-Z0-9_]{1,31})\}\/([^\s]+)$/;
const FEISHU_URI_RE = /^feishu:\/\/([^\s]+)$/;
const GDRIVE_URI_RE = /^gdrive:\/\/([^\s]+)$/;

export function parseAssetScheme(uri: string): AssetScheme {
  if (LOCAL_URI_RE.test(uri)) return 'local';
  if (FEISHU_URI_RE.test(uri)) return 'feishu';
  if (GDRIVE_URI_RE.test(uri)) return 'gdrive';
  throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Unsupported asset URI syntax: "${uri}"`);
}

/**
 * Enforce AssetPolicy & employer confidentiality isolation before persisting or resolving an asset URI.
 */
export function assertAssetAllowed(
  uri: string,
  visibility: Visibility,
  policy: AssetPolicy
): AssetScheme {
  const scheme = parseAssetScheme(uri);
  if (visibility === 'employer' && scheme === 'gdrive') {
    throw new PcosError(
      'PCOS_ERR_CONFIDENTIALITY_BLOCK',
      'gdrive:// asset URIs are strictly forbidden under employer visibility'
    );
  }
  const allowed: readonly string[] =
    visibility === 'employer'
      ? policy.employer_allowed_schemes
      : visibility === 'public'
        ? (policy.public_allowed_schemes ?? policy.personal_allowed_schemes)
        : policy.personal_allowed_schemes;
  if (!allowed.includes(scheme)) {
    throw new PcosError(
      'PCOS_ERR_CONFIDENTIALITY_BLOCK',
      `Asset scheme "${scheme}://" is disallowed under visibility "${visibility}"`
    );
  }
  return scheme;
}

export function parseFeishuUriMeta(uri: string): { kind: string; token: string } | null {
  const match = uri.match(FEISHU_URI_RE);
  if (!match || !match[1]) return null;
  const parts = match[1].split('/').filter(Boolean);
  if (parts.length < 2) return { kind: 'doc', token: parts[0] ?? match[1] };
  return { kind: parts[0] ?? 'doc', token: parts.slice(1).join('/') };
}

function lookupBindingRoot(bindings: Readonly<Record<string, string>>, rootId: string): string | undefined {
  if (bindings[rootId]) return bindings[rootId];
  const lower = rootId.toLowerCase();
  if (bindings[lower]) return bindings[lower];
  for (const [k, v] of Object.entries(bindings)) {
    const norm = k.trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').replace(/^[^A-Z]+/, '');
    if (norm === rootId) return v;
  }
  return undefined;
}

function locateLocalAsset(uri: string, bindings: Readonly<Record<string, string>>): ResolvedAsset {
  const match = uri.match(LOCAL_URI_RE);
  if (!match || !match[1] || !match[2]) {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid local asset URI: "${uri}"`);
  }
  const rootId = match[1];
  const rawSegs = match[2].split('/');
  if (rawSegs.some((seg) => seg === '..' || seg === '')) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Illegal traversal in asset URI: "${uri}"`);
  }
  let decodedSegs: string[];
  try {
    decodedSegs = rawSegs.map((seg) => decodeURIComponent(seg));
  } catch {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid percent-encoding in asset URI: "${uri}"`);
  }
  if (decodedSegs.some((seg) => seg === '..' || seg === '.' || seg === '' || seg.includes('/') || seg.includes('\\'))) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Illegal traversal in asset URI: "${uri}"`);
  }
  const baseRoot = lookupBindingRoot(bindings, rootId);
  if (!baseRoot) {
    return { uri, scheme: 'local', status: 'offline_uri' };
  }
  const { absPath } = resolveContainedPath(baseRoot, decodedSegs.join('/'));
  if (fs.existsSync(absPath)) {
    return { uri, scheme: 'local', status: 'resolved', resolved_path: absPath };
  }
  return { uri, scheme: 'local', status: 'offline_uri' };
}

function locateGdriveAsset(
  uri: string,
  ctx: AssetLocateContext,
  strict: boolean
): ResolvedAsset {
  const allowedSchemes: readonly string[] =
    ctx.visibility === 'employer'
      ? ctx.assetPolicy.employer_allowed_schemes
      : ctx.visibility === 'public'
        ? (ctx.assetPolicy.public_allowed_schemes ?? ctx.assetPolicy.personal_allowed_schemes)
        : ctx.assetPolicy.personal_allowed_schemes;

  if (ctx.visibility === 'employer' || !allowedSchemes.includes('gdrive')) {
    if (strict) {
      throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Blocked gdrive:// URI under ${ctx.visibility}`);
    }
    return { uri, scheme: 'gdrive', status: 'blocked' };
  }
  const match = uri.match(GDRIVE_URI_RE);
  const rawRelPath = match?.[1] ?? '';
  const rawSegs = rawRelPath.split('/');
  if (rawSegs.some((seg) => seg === '..' || seg === '')) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Illegal traversal in gdrive URI: "${uri}"`);
  }
  let decodedSegs: string[];
  try {
    decodedSegs = rawSegs.map((seg) => decodeURIComponent(seg));
  } catch {
    throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Invalid percent-encoding in gdrive URI: "${uri}"`);
  }
  if (decodedSegs.some((seg) => seg === '..' || seg === '.' || seg === '' || seg.includes('/') || seg.includes('\\'))) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Illegal traversal in gdrive URI: "${uri}"`);
  }
  const driveRoot = lookupBindingRoot(ctx.bindings, 'GDRIVE_ROOT');
  if (driveRoot && decodedSegs.length > 0) {
    const { absPath } = resolveContainedPath(driveRoot, decodedSegs.join('/'));
    if (fs.existsSync(absPath)) {
      return { uri, scheme: 'gdrive', status: 'resolved', resolved_path: absPath };
    }
  }
  return { uri, scheme: 'gdrive', status: 'offline_uri' };
}

/**
 * Resolve an AssetProvider URI into a strict `ResolvedAsset` handle without transferring binary payloads.
 */
export function locateAsset(
  uri: string,
  ctx: AssetLocateContext,
  options?: { strict?: boolean }
): ResolvedAsset {
  const scheme = parseAssetScheme(uri);
  try {
    assertAssetAllowed(uri, ctx.visibility, ctx.assetPolicy);
  } catch (err) {
    if (isPcosError(err) && err.code === 'PCOS_ERR_CONFIDENTIALITY_BLOCK' && !options?.strict) {
      return { uri, scheme, status: 'blocked' };
    }
    throw err;
  }
  if (scheme === 'local') return locateLocalAsset(uri, ctx.bindings);
  if (scheme === 'feishu') return { uri, scheme: 'feishu', status: 'offline_uri' };
  return locateGdriveAsset(uri, ctx, Boolean(options?.strict));
}
