import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PcosError,
  type DriftReport,
  type HostAdapter,
  type HostTarget,
  type MirrorPair,
  type PreferenceCard,
  type SyncResult,
} from '@pcos/contracts';
import { atomicWriteFile, computeSha256 } from '@pcos/palace-fs';
import { recordPreferenceChange, undoPreferenceChange, type TelemetryDb } from '@pcos/telemetry';
import type { HostSyncUndoResult } from './adapter.js';
import { renderPreferenceBlock, upsertManagedBlock } from './marker-block.js';
import { checkMirrorDrift } from './mirror.js';

export interface AntigravityAdapterOptions {
  readonly homeDir?: string;
  readonly telemetryDb?: TelemetryDb;
  readonly prefKey?: string;
}

interface FallbackUndoRecord {
  readonly targetPath: string;
  readonly prevContent: Buffer | null;
  reverted: boolean;
}

function isRealDirectory(dirPath: string): boolean {
  try {
    const stat = fs.lstatSync(dirPath);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}

function assertValidTargetFile(absTarget: string): void {
  try {
    const stat = fs.lstatSync(absTarget);
    if (stat.isSymbolicLink()) {
      throw new PcosError('PCOS_ERR_PORTABILITY_VIOLATION', `Target must not be a symlink: ${absTarget}`);
    }
    if (!stat.isFile()) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Target is not a regular file: ${absTarget}`);
    }
  } catch (err) {
    if (err instanceof PcosError) throw err;
    const code = typeof err === 'object' && err !== null && 'code' in err ? String((err as { code: unknown }).code) : '';
    if (code !== 'ENOENT') throw err;
  }
}

/**
 * Phase 2 HostAdapter for Antigravity (`~/.gemini/GEMINI.md` managed marker sync + undo).
 */
export class AntigravityAdapter implements HostAdapter {
  readonly hostId = 'antigravity' as const;
  private readonly homeDir: string;
  private readonly telemetryDb: TelemetryDb | undefined;
  private readonly defaultPrefKey: string;
  private readonly fallbackUndos = new Map<string, FallbackUndoRecord>();
  private lastUndoId: string | null = null;

  constructor(options?: AntigravityAdapterOptions) {
    this.homeDir = path.resolve(options?.homeDir ?? os.homedir());
    this.telemetryDb = options?.telemetryDb;
    this.defaultPrefKey = options?.prefKey ?? 'antigravity-profile';
  }

  resolveDefaultTarget(homeDir?: string): HostTarget {
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    return {
      host_id: 'antigravity',
      target_path: path.join(baseHome, '.gemini', 'GEMINI.md'),
    };
  }

  getLastUndoId(): string | null {
    return this.lastUndoId;
  }

  async detectPresence(workspaceRoot?: string): Promise<boolean> {
    if (isRealDirectory(path.join(this.homeDir, '.gemini'))) {
      return true;
    }
    if (workspaceRoot && isRealDirectory(path.join(path.resolve(workspaceRoot), '.agents'))) {
      return true;
    }
    return false;
  }

  async syncPreferencesWithUndo(
    cards: readonly PreferenceCard[],
    target: HostTarget,
    options?: { readonly undoId?: string; readonly prefKey?: string }
  ): Promise<HostSyncUndoResult> {
    if (target.host_id !== 'antigravity') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `AntigravityAdapter cannot sync host "${target.host_id}"`);
    }
    const absTarget = path.resolve(target.target_path);
    assertValidTargetFile(absTarget);

    const existed = fs.existsSync(absTarget);
    const prevBuffer = existed ? fs.readFileSync(absTarget) : null;
    const existingContent = prevBuffer ? prevBuffer.toString('utf8') : '';
    const block = renderPreferenceBlock(cards);
    const upserted = upsertManagedBlock(existingContent, block);

    if (upserted.status === 'malformed') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Malformed PCOS-MANAGED markers in ${absTarget}`, {
        target_path: absTarget,
      });
    }
    if ((!existed && upserted.content === '') || upserted.status === 'unchanged') {
      return {
        host_id: 'antigravity',
        target_path: absTarget,
        changed: false,
        sha256: computeSha256(prevBuffer ?? ''),
      };
    }

    let undoId: string;
    let snapshotId: string | undefined;
    if (this.telemetryDb) {
      const record = recordPreferenceChange(this.telemetryDb, {
        ...(options?.undoId !== undefined ? { undo_id: options.undoId } : {}),
        pref_key: options?.prefKey ?? this.defaultPrefKey,
        target_path: absTarget,
        ...(cards[0] ? { doc_key: cards[0].doc_key } : {}),
      });
      undoId = record.undo_id;
      snapshotId = record.snapshot_id;
    } else {
      undoId = options?.undoId ?? randomUUID();
      this.fallbackUndos.set(undoId, { targetPath: absTarget, prevContent: prevBuffer, reverted: false });
    }
    this.lastUndoId = undoId;

    const writeRes = await atomicWriteFile(absTarget, upserted.content);
    return {
      host_id: 'antigravity',
      target_path: absTarget,
      changed: true,
      sha256: writeRes.sha256,
      undo_id: undoId,
      ...(snapshotId !== undefined ? { snapshot_id: snapshotId } : {}),
    };
  }

  async syncPreferences(cards: readonly PreferenceCard[], target: HostTarget): Promise<SyncResult> {
    const res = await this.syncPreferencesWithUndo(cards, target);
    return {
      host_id: res.host_id,
      target_path: res.target_path,
      changed: res.changed,
      sha256: res.sha256,
    };
  }

  cleanPreferences(
    target: HostTarget,
    options?: { readonly undoId?: string; readonly prefKey?: string }
  ): Promise<HostSyncUndoResult> {
    return this.syncPreferencesWithUndo([], target, options);
  }

  async rollbackPreferences(undoId: string): Promise<void> {
    if (this.telemetryDb) {
      await undoPreferenceChange(this.telemetryDb, { undo_id: undoId });
      return;
    }
    const record = this.fallbackUndos.get(undoId);
    if (!record || record.reverted) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `Undo record "${undoId}" not found or already reverted`);
    }
    if (record.prevContent === null) {
      if (fs.existsSync(record.targetPath)) {
        fs.rmSync(record.targetPath, { force: true });
      }
    } else {
      await atomicWriteFile(record.targetPath, record.prevContent);
    }
    record.reverted = true;
  }

  async checkDrift(mirrorPairs: readonly MirrorPair[]): Promise<DriftReport> {
    const report = checkMirrorDrift(mirrorPairs);
    return {
      clean: report.clean,
      drifted_paths: report.drifted_paths,
      missing_paths: report.missing_paths,
    };
  }
}
