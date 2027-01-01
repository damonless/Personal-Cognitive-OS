import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { InstallProfile, LocalBinding } from '@pcos/contracts';
import { resolveInstallProfile } from '@pcos/palace-fs';

export type OptionalLayerStatus = 'present' | 'pending_first_open' | 'missing' | 'skipped_by_profile';

export interface OptionalLayersReport {
  readonly obsidian: { readonly layer: 'layer-b'; readonly status: OptionalLayerStatus };
  readonly cataloging_assets: { readonly layer: 'layer-c'; readonly status: OptionalLayerStatus };
}

/** Resolve CLI package version from bundle root or relative `package.json`. */
export function resolveCliPackageVersion(): string {
  const envRoot = process.env['PCOS_PACKAGE_ROOT']?.trim();
  const candidates = [
    ...(envRoot ? [path.join(envRoot, 'package.json')] : []),
    fileURLToPath(new URL('../../package.json', import.meta.url)),
    fileURLToPath(new URL('../../../../package.json', import.meta.url)),
  ];
  for (const file of candidates) {
    if (!fs.existsSync(file)) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as { version?: unknown };
      if (typeof parsed.version === 'string' && parsed.version.trim()) return parsed.version.trim();
    } catch { /* Try next candidate manifest. */ }
  }
  return 'unknown';
}

function evaluateObsidianStatus(palaceRoot: string, installProfile: InstallProfile): OptionalLayerStatus {
  if (installProfile === 'core') return 'skipped_by_profile';
  const obsidianPath = path.join(palaceRoot, '.obsidian');
  try {
    const lstat = fs.lstatSync(obsidianPath);
    if (lstat.isDirectory()) return 'present';
    if (lstat.isSymbolicLink()) {
      try {
        return fs.statSync(obsidianPath).isDirectory() ? 'present' : 'missing';
      } catch {
        return 'missing';
      }
    }
    return 'missing';
  } catch (err) {
    return (err as NodeJS.ErrnoException | null)?.code === 'ENOENT' ? 'pending_first_open' : 'missing';
  }
}

/** Evaluate optional Layer B/C presence based on `.pcos/local.yaml` `install_profile`. */
export function evaluateOptionalLayers(
  palaceRoot: string,
  localBinding?: LocalBinding | null
): { readonly installProfile: InstallProfile; readonly optionalLayers: OptionalLayersReport } {
  const installProfile = resolveInstallProfile(localBinding);
  const obsidianStatus = evaluateObsidianStatus(palaceRoot, installProfile);
  let assetsStatus: OptionalLayerStatus = 'skipped_by_profile';
  if (installProfile === 'full') {
    const rawAssets = localBinding?.bindings?.['ASSETS_ROOT'];
    const assetsRoot = rawAssets ? path.resolve(palaceRoot, rawAssets) : path.join(palaceRoot, '.pcos', 'assets');
    assetsStatus = fs.existsSync(path.join(assetsRoot, 'manifest.yaml')) ? 'present' : 'missing';
  }
  return {
    installProfile,
    optionalLayers: {
      obsidian: { layer: 'layer-b', status: obsidianStatus },
      cataloging_assets: { layer: 'layer-c', status: assetsStatus },
    },
  };
}

export function collectOptionalLayerWarnings(installProfile: InstallProfile, layers: OptionalLayersReport): string[] {
  const warnings: string[] = [];
  if (layers.obsidian.status === 'missing') {
    warnings.push(
      `Optional Layer B (.obsidian/) is not an accessible directory (blocked by a non-directory file, broken symlink, or permission error) for install_profile "${installProfile}"`
    );
  }
  if (layers.cataloging_assets.status === 'missing') {
    warnings.push(`Optional Layer C (ASSETS_ROOT/manifest.yaml) is missing for install_profile "${installProfile}"`);
  }
  return warnings;
}
