export const MIN_NODE_VERSION = '22.5.0';

function parseSemverTuple(raw: string): readonly [number, number, number] | null {
  const match = raw.trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

/** Return true when `version` (e.g. `22.5.0` or `v24.0.0`) is `>= 22.5.0`. */
export function isSupportedNodeVersion(version: string): boolean {
  const cur = parseSemverTuple(version);
  const min = parseSemverTuple(MIN_NODE_VERSION)!;
  if (!cur) return false;
  if (cur[0] !== min[0]) return cur[0] > min[0];
  if (cur[1] !== min[1]) return cur[1] > min[1];
  return cur[2] >= min[2];
}

/** Format user-facing upgrade message for unsupported Node.js versions. */
export function formatNodeVersionError(version: string): string {
  const normalized = version.trim().replace(/^v/i, '');
  return `PalaceKernel requires Node.js >= ${MIN_NODE_VERSION} (detected v${normalized}). Upgrade at https://nodejs.org/`;
}

/** Write a friendly error to stderr and return false when Node.js is below `22.5.0`. */
export function assertSupportedNodeVersion(
  version: string = process.versions.node,
  stderr: (chunk: string) => void = (chunk) => process.stderr.write(chunk)
): boolean {
  if (isSupportedNodeVersion(version)) return true;
  stderr(`${formatNodeVersionError(version)}\n`);
  return false;
}
