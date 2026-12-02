import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { PcosError, type Sha256 } from '@pcos/contracts';

const DEFAULT_RETRY_DELAYS_MS = [10, 20, 40, 80, 160] as const;
const RETRIABLE_LOCK_CODES: ReadonlySet<string> = new Set(['EPERM', 'EBUSY', 'EACCES']);

export interface AtomicWriteOptions {
  readonly expectedSha256?: Sha256;
  readonly createOnly?: boolean;
  readonly retryDelaysMs?: readonly number[];
  readonly renameImpl?: (oldPath: string, newPath: string) => void;
}

export interface AtomicWriteResult {
  readonly sha256: Sha256;
  readonly sizeBytes: number;
}

export function computeSha256(input: string | Uint8Array): Sha256 {
  return createHash('sha256').update(input).digest('hex');
}

/**
 * Resolve a relative path inside `rootDir`, blocking `..` or cross-root traversal.
 */
export function resolveContainedPath(
  rootDir: string,
  relPath: string
): { absPath: string; posixRelPath: string } {
  if (!relPath || path.isAbsolute(relPath)) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Path must be relative to root: "${relPath}"`);
  }
  const normalizedRoot = path.resolve(rootDir);
  const absPath = path.resolve(normalizedRoot, relPath);
  const rel = path.relative(normalizedRoot, absPath);
  if (!rel || rel === '..' || rel.startsWith(`..${path.sep}`) || path.isAbsolute(rel)) {
    throw new PcosError('PCOS_ERR_CONFIDENTIALITY_BLOCK', `Path escapes root boundary: "${relPath}"`);
  }
  return { absPath, posixRelPath: rel.replace(/\\/g, '/') };
}

function readExistingSha256(targetPath: string): Sha256 | null {
  if (!fs.existsSync(targetPath)) return null;
  return computeSha256(fs.readFileSync(targetPath));
}

function assertOptimisticPrecondition(targetPath: string, options?: AtomicWriteOptions): void {
  const existingSha = readExistingSha256(targetPath);
  if (options?.createOnly && existingSha !== null) {
    throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Target already exists: ${targetPath}`, {
      existing_sha256: existingSha,
    });
  }
  if (options?.expectedSha256 !== undefined) {
    if (existingSha === null || existingSha !== options.expectedSha256) {
      throw new PcosError('PCOS_ERR_CONFLICT_SHA256', `Optimistic lock mismatch for ${targetPath}`, {
        expected_sha256: options.expectedSha256,
        actual_sha256: existingSha,
      });
    }
  }
}

function isRetriableLockError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null || !('code' in err)) return false;
  return RETRIABLE_LOCK_CODES.has(String((err as { code: unknown }).code));
}

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function renameWithBackoff(
  tmpPath: string,
  targetPath: string,
  delays: readonly number[],
  renameImpl: (oldPath: string, newPath: string) => void
): Promise<void> {
  for (let attempt = 0; attempt <= delays.length; attempt += 1) {
    try {
      renameImpl(tmpPath, targetPath);
      return;
    } catch (err) {
      const delay = delays[attempt];
      if (!isRetriableLockError(err) || delay === undefined) {
        if (isRetriableLockError(err)) {
          throw new PcosError('PCOS_ERR_IO_LOCKED', `Target file remained locked after retries: ${targetPath}`);
        }
        throw err;
      }
      await sleepMs(delay);
    }
  }
}

/**
 * Atomically write a file with temp+fsync, optimistic SHA-256 locking, and Windows lock backoff.
 */
export async function atomicWriteFile(
  targetPath: string,
  content: string | Uint8Array,
  options?: AtomicWriteOptions
): Promise<AtomicWriteResult> {
  const absTarget = path.resolve(targetPath);
  const buffer = typeof content === 'string' ? Buffer.from(content, 'utf8') : Buffer.from(content);
  assertOptimisticPrecondition(absTarget, options);
  fs.mkdirSync(path.dirname(absTarget), { recursive: true });

  const suffix = `.pcos-tmp-${process.pid}-${randomBytes(6).toString('hex')}`;
  const tmpPath = `${absTarget}${suffix}`;
  const delays = options?.retryDelaysMs ?? DEFAULT_RETRY_DELAYS_MS;
  const renameImpl = options?.renameImpl ?? fs.renameSync;

  try {
    const fd = fs.openSync(tmpPath, 'w');
    try {
      fs.writeSync(fd, buffer);
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    assertOptimisticPrecondition(absTarget, options);
    await renameWithBackoff(tmpPath, absTarget, delays, renameImpl);
    return {
      sha256: computeSha256(buffer),
      sizeBytes: buffer.byteLength,
    };
  } finally {
    if (fs.existsSync(tmpPath)) {
      fs.rmSync(tmpPath, { force: true });
    }
  }
}
