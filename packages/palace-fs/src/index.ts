import fs from 'node:fs';
import {
  PcosError,
  assertValid,
  validateCoreFrontmatter,
  type CoreFrontmatter,
  type HydratedDocument,
  type ResolvedAsset,
  type Sha256,
} from '@pcos/contracts';
import { assertAssetAllowed, locateAsset, type AssetLocateContext } from './asset-provider.js';
import { atomicWriteFile, computeSha256, resolveContainedPath, type AtomicWriteResult } from './atomic-io.js';
import { applySchemaAdapter, deriveZone, hydrateCoreFrontmatter } from './hydrator.js';
import { loadPalaceConfig, type LoadedPalaceConfig } from './manifest-loader.js';
import { moveToTrash, purgeExpiredTrash, restoreFromTrash, type TrashMetadata } from './trash.js';
import { formatMarkdownDocument, splitFrontmatter } from './yaml-stringify.js';

export interface WriteDocumentInput {
  readonly mountId: string;
  readonly relPath: string;
  readonly frontmatter: CoreFrontmatter;
  readonly body: string;
  readonly expectedSha256?: Sha256;
  readonly createOnly?: boolean;
}

export class PalaceFs {
  readonly config: LoadedPalaceConfig;

  private constructor(config: LoadedPalaceConfig) {
    this.config = config;
  }

  static open(palaceRoot: string, options?: { localOverrideJson?: string }): PalaceFs {
    return new PalaceFs(loadPalaceConfig(palaceRoot, options));
  }

  readDocument(
    mountId: string,
    relPath: string,
    preloaded?: { readonly rawBuf: Buffer; readonly mtimeMs: number; readonly size: number }
  ): HydratedDocument {
    const mount = this.config.registry.get(mountId);
    const { absPath, posixRelPath } = resolveContainedPath(mount.root_path, relPath);
    let rawBuf: Buffer;
    let mtimeMs: number;
    let sizeBytes: number;
    if (preloaded) {
      rawBuf = preloaded.rawBuf;
      mtimeMs = preloaded.mtimeMs;
      sizeBytes = preloaded.size;
    } else {
      try {
        rawBuf = fs.readFileSync(absPath);
        const stat = fs.statSync(absPath);
        mtimeMs = stat.mtimeMs;
        sizeBytes = stat.size;
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
          throw new PcosError('PCOS_ERR_NOT_FOUND', `Document not found: ${mountId}:${posixRelPath}`);
        }
        throw err;
      }
    }
    const sha256 = computeSha256(rawBuf);
    const { frontmatter: parsedFm, body } = splitFrontmatter(rawBuf.toString('utf8'));
    const ctx = {
      mountId: mount.id,
      relPath: posixRelPath,
      body,
      mtimeMs,
      mountVisibility: mount.visibility,
      ...(this.config.localBinding?.bindings ? { bindings: this.config.localBinding.bindings } : {}),
    };

    let frontmatter: CoreFrontmatter;
    let hydrated: boolean;
    if (mount.schema_adapter) {
      frontmatter = applySchemaAdapter(parsedFm ?? {}, mount.schema_adapter, ctx);
      hydrated = true;
    } else if (this.config.manifest.indexing.auto_hydrate_human_notes || parsedFm !== null) {
      const res = hydrateCoreFrontmatter(parsedFm, ctx);
      frontmatter = res.frontmatter;
      hydrated = res.hydrated;
    } else {
      frontmatter = assertValid(validateCoreFrontmatter(parsedFm), `Invalid frontmatter in ${posixRelPath}`);
      hydrated = false;
    }

    return {
      doc_key: `${mount.id}:${frontmatter.id}`,
      mount_id: mount.id,
      ring: mount.ring,
      rel_path: posixRelPath,
      zone: deriveZone(posixRelPath),
      frontmatter,
      body,
      sha256,
      mtime_ms: mtimeMs,
      size_bytes: sizeBytes,
      hydrated,
    };
  }

  async writeDocument(input: WriteDocumentInput): Promise<AtomicWriteResult & { doc_key: string }> {
    const mount = this.config.registry.get(input.mountId);
    const { absPath, posixRelPath } = resolveContainedPath(mount.root_path, input.relPath);
    const validatedFm = assertValid(
      validateCoreFrontmatter(input.frontmatter),
      `Strict frontmatter validation failed for ${posixRelPath}`
    );
    const visibility = validatedFm.visibility ?? mount.visibility;
    for (const uri of validatedFm.asset_refs ?? []) {
      assertAssetAllowed(uri, visibility, this.config.manifest.asset_policy);
    }

    const isUpdate = !input.createOnly && input.expectedSha256 !== undefined;
    this.config.registry.assertMountWritable(mount, posixRelPath, {
      isUpdate,
      ...(input.expectedSha256 !== undefined ? { expectedSha256: input.expectedSha256 } : {}),
      schemaValidated: true,
    });

    const rendered = formatMarkdownDocument(validatedFm as unknown as Record<string, unknown>, input.body);
    const byteLen = Buffer.byteLength(rendered, 'utf8');
    if (byteLen > this.config.manifest.asset_policy.max_git_file_bytes) {
      throw new PcosError(
        'PCOS_ERR_SCHEMA_INVALID',
        `Document exceeds max_git_file_bytes (${byteLen} > ${this.config.manifest.asset_policy.max_git_file_bytes})`
      );
    }

    const result = await atomicWriteFile(absPath, rendered, {
      ...(input.expectedSha256 !== undefined ? { expectedSha256: input.expectedSha256 } : {}),
      ...(input.createOnly !== undefined ? { createOnly: input.createOnly } : {}),
    });
    return { ...result, doc_key: `${mount.id}:${validatedFm.id}` };
  }

  locateAsset(uri: string, mountId = 'ring0', strict = false): ResolvedAsset {
    const mount = this.config.registry.get(mountId);
    const ctx: AssetLocateContext = {
      visibility: mount.visibility,
      assetPolicy: this.config.manifest.asset_policy,
      bindings: this.config.localBinding?.bindings ?? {},
    };
    return locateAsset(uri, ctx, { strict });
  }

  moveToTrash(
    mountId: string,
    relPath: string,
    options?: { expectedSha256?: Sha256; now?: Date }
  ): Promise<TrashMetadata> {
    return moveToTrash(this.config.palaceRoot, this.config.registry, mountId, relPath, {
      retentionDays: this.config.manifest.indexing.trash_retention_days,
      ...options,
    });
  }

  restoreFromTrash(trashId: string): Promise<{ mount_id: string; rel_path: string; sha256: Sha256 }> {
    return restoreFromTrash(this.config.palaceRoot, this.config.registry, trashId);
  }

  purgeExpiredTrash(now?: Date): string[] {
    return purgeExpiredTrash(this.config.palaceRoot, now);
  }
}

export { parsePcosYaml } from './yaml.js';
export {
  formatMarkdownDocument,
  splitFrontmatter,
  stringifyPcosYaml,
} from './yaml-stringify.js';
export {
  atomicWriteFile,
  computeSha256,
  resolveContainedPath,
  type AtomicWriteOptions,
  type AtomicWriteResult,
} from './atomic-io.js';
export {
  assertAssetAllowed,
  locateAsset,
  parseAssetScheme,
  parseFeishuUriMeta,
  type AssetLocateContext,
} from './asset-provider.js';
export {
  MountRegistry,
  assertPortableManifest,
  loadPalaceConfig,
  resolveEffectivePolicies,
  resolveInstallProfile,
  type LoadedPalaceConfig,
  type PolicyCard,
  type ResolvedMount,
} from './manifest-loader.js';
export {
  deriveEffectiveRing,
  type RingDeriveInput,
} from './ring-deriver.js';
export {
  assertDisjointMountTopology,
  assertUniqueMountIds,
  assertUniqueRepoIdClaims,
  computeChildMountExclusions,
  normalizePortableRelPath,
  resolveMountRootPath,
  resolveOwnerRing0Root,
} from './mount-topology.js';
export {
  extractFirstCodeAnchorRepoId,
  getMountSubdirs,
  isPathInMountInbox,
  resolveMountForPropose,
  resolveMountForRepoId,
  type MountSubdirs,
} from './mount-routing.js';
export {
  applySchemaAdapter,
  deriveZone,
  hydrateCoreFrontmatter,
  type HydrateContext,
} from './hydrator.js';
export {
  listTrashEntries,
  moveToTrash,
  purgeExpiredTrash,
  purgeMountTrash,
  restoreFromTrash,
  type TrashMetadata,
} from './trash.js';
