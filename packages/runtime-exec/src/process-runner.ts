import { spawn } from 'node:child_process';
import type { ProcessExecutionResult } from './types.js';
import { MAX_STDERR_BYTES, MAX_STDOUT_BYTES } from './types.js';

let cachedPythonBinary: string | undefined;

export function resetPythonBinaryCache(): void {
  cachedPythonBinary = undefined;
}

function utf8LeadExpectedLength(leadByte: number): number {
  if (leadByte < 0x80) return 1;
  if ((leadByte & 0xe0) === 0xc0) return 2;
  if ((leadByte & 0xf0) === 0xe0) return 3;
  if ((leadByte & 0xf8) === 0xf0) return 4;
  return 1;
}

/**
 * Decode up to `maxBytes` of UTF-8 without splitting a multi-byte sequence or emitting U+FFFD.
 */
export function decodeSafeUtf8(buf: Buffer, maxBytes: number): string {
  const sub = buf.length > maxBytes ? buf.subarray(0, maxBytes) : buf;
  if (sub.length === 0) return '';

  let end = sub.length;
  let contCount = 0;
  while (end > 0 && contCount < 3) {
    const byte = sub[end - 1];
    if (byte === undefined || (byte & 0xc0) !== 0x80) break;
    contCount += 1;
    end -= 1;
  }

  if (end === 0) {
    return '';
  }

  const leadIdx = end - 1;
  const leadByte = sub[leadIdx] ?? 0;
  const expected = utf8LeadExpectedLength(leadByte);
  const available = sub.length - leadIdx;
  if (expected > available) {
    return sub.subarray(0, leadIdx).toString('utf8');
  }
  return sub.toString('utf8');
}

export interface BoundedByteCollector {
  push(chunk: Buffer | string): void;
  read(): { readonly text: string; readonly truncated: boolean };
}

/**
 * Collect raw output bytes up to `maxBytes`, discarding excess chunks in constant memory.
 */
export function createBoundedByteCollector(maxBytes: number): BoundedByteCollector {
  const chunks: Buffer[] = [];
  let storedBytes = 0;
  let truncated = false;

  return {
    push(chunk: Buffer | string): void {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'utf8');
      if (buf.length === 0) return;
      if (storedBytes >= maxBytes) {
        truncated = true;
        return;
      }
      const remaining = maxBytes - storedBytes;
      if (buf.length > remaining) {
        chunks.push(buf.subarray(0, remaining));
        storedBytes = maxBytes;
        truncated = true;
        return;
      }
      chunks.push(buf);
      storedBytes += buf.length;
    },
    read(): { readonly text: string; readonly truncated: boolean } {
      const merged = Buffer.concat(chunks, storedBytes);
      return {
        text: truncated ? decodeSafeUtf8(merged, maxBytes) : merged.toString('utf8'),
        truncated,
      };
    },
  };
}

function runKillCmdAsync(cmd: string, args: readonly string[], timeoutMs: number): Promise<boolean> {
  return new Promise((resolve) => {
    let settled = false;
    let proc: ReturnType<typeof spawn> | null = null;
    const finish = (ok: boolean): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => {
      try {
        proc?.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(false);
    }, timeoutMs);
    try {
      proc = spawn(cmd, args, { stdio: 'ignore', windowsHide: true });
      proc.on('error', () => finish(false));
      proc.on('close', (code) => finish(code === 0));
    } catch {
      finish(false);
    }
  });
}

/**
 * Terminate a spawned process and its entire descendant tree on Windows or POSIX.
 */
export async function killProcessTreeAsync(pid: number | undefined): Promise<void> {
  if (!pid || pid <= 0) return;
  if (process.platform === 'win32') {
    const killed = await runKillCmdAsync('taskkill', ['/PID', String(pid), '/T', '/F'], 3_000);
    if (!killed) {
      await runKillCmdAsync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Get-CimInstance Win32_Process -Filter "ParentProcessId = ${pid}" | ForEach-Object { taskkill /PID $_.ProcessId /T /F }`,
        ],
        4_000
      );
    }
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // ignore
    }
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    // ignore
  }
  await runKillCmdAsync('pkill', ['-KILL', '-P', String(pid)], 2_000);
  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // ignore
  }
}

export async function resolvePythonBinaryAsync(): Promise<string> {
  if (cachedPythonBinary) return cachedPythonBinary;
  const candidates = process.platform === 'win32' ? ['python', 'python3'] : ['python3', 'python'];
  for (const bin of candidates) {
    const ok = await runKillCmdAsync(bin, ['--version'], 2_000);
    if (ok) {
      cachedPythonBinary = bin;
      return bin;
    }
  }
  cachedPythonBinary = candidates[0] ?? 'python';
  return cachedPythonBinary;
}

export interface SpawnBoundedOptions {
  readonly cmd: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly timeoutMs: number;
}

function attachCollectors(
  child: ReturnType<typeof spawn>,
  stdoutCollector: BoundedByteCollector,
  stderrCollector: BoundedByteCollector
): void {
  child.stdout?.on('data', (chunk: Buffer | string) => {
    stdoutCollector.push(chunk);
  });
  child.stderr?.on('data', (chunk: Buffer | string) => {
    stderrCollector.push(chunk);
  });
}

/**
 * Spawn a child process with strict timeout enforcement, process-tree cleanup, and 64KB output caps.
 */
export function spawnBoundedProcess(opts: SpawnBoundedOptions): Promise<ProcessExecutionResult> {
  return new Promise((resolve) => {
    const start = Date.now();
    let settled = false;
    let timedOut = false;
    const stdoutCollector = createBoundedByteCollector(MAX_STDOUT_BYTES);
    const stderrCollector = createBoundedByteCollector(MAX_STDERR_BYTES);

    let child: ReturnType<typeof spawn>;
    try {
      child = spawn(opts.cmd, opts.args, {
        cwd: opts.cwd,
        env: opts.env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
        detached: process.platform !== 'win32',
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      resolve({
        exitCode: 1,
        stdout: '',
        stderr: msg,
        durationMs: Date.now() - start,
        timedOut: false,
        stdoutTruncated: false,
        stderrTruncated: false,
      });
      return;
    }

    attachCollectors(child, stdoutCollector, stderrCollector);

    const finalize = (code: number | null, spawnErr?: string): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const out = stdoutCollector.read();
      const err = stderrCollector.read();
      const fallbackErr = timedOut ? `Process timed out after ${opts.timeoutMs}ms` : '';
      resolve({
        exitCode: timedOut ? 124 : (code ?? 1),
        stdout: out.text,
        stderr: err.text || spawnErr || fallbackErr,
        durationMs: Date.now() - start,
        timedOut,
        stdoutTruncated: out.truncated,
        stderrTruncated: err.truncated,
      });
    };

    const timer = setTimeout(() => {
      if (settled) return;
      timedOut = true;
      void killProcessTreeAsync(child.pid).finally(() => {
        try {
          child.stdout?.destroy();
          child.stderr?.destroy();
        } catch {
          // ignore
        }
        finalize(124);
      });
    }, opts.timeoutMs);

    child.on('error', (err) => finalize(1, err.message));
    child.on('close', (code) => finalize(code));
  });
}
