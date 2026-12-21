import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  PcosError,
  type DriftReport,
  type HostAdapter,
  type HostId,
  type HostTarget,
  type MirrorPair,
  type PreferenceCard,
  type SyncResult,
} from '@pcos/contracts';
import { atomicWriteFile, computeSha256 } from '@pcos/palace-fs';
import { recordPreferenceChange, undoPreferenceChange, type TelemetryDb } from '@pcos/telemetry';
import type { HostSyncUndoResult } from './adapter.js';
import {
  findManagedMarkerBlock,
  renderPreferenceBlock,
  renderPreferenceBlockWithBudget,
  upsertManagedBlock,
} from './marker-block.js';
import { checkMirrorDrift } from './mirror.js';

export interface BaseHostAdapterOptions {
  readonly homeDir?: string;
  readonly telemetryDb?: TelemetryDb;
  readonly prefKey?: string;
  readonly maxTokens?: number;
  readonly maxChars?: number;
}

export interface PlannedHostFileWrite {
  readonly action: 'write' | 'delete' | 'unchanged' | 'skip';
  readonly nextContent: string;
  readonly truncated?: boolean;
  readonly tokenEstimate?: number;
  readonly charCount?: number;
  readonly warning?: string;
}

interface FallbackUndoRecord {
  readonly targetPath: string;
  readonly prevContent: Buffer | null;
  reverted: boolean;
}

export function isRealDirectory(dirPath: string): boolean {
  try {
    const stat = fs.lstatSync(dirPath);
    return !stat.isSymbolicLink() && stat.isDirectory();
  } catch {
    return false;
  }
}

export function isRealFile(filePath: string): boolean {
  try {
    const stat = fs.lstatSync(filePath);
    return !stat.isSymbolicLink() && stat.isFile();
  } catch {
    return false;
  }
}

export function assertValidTargetFile(absTarget: string): void {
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
 * Shared base class for marker-managed instruction file HostAdapters with atomic write,
 * symlink protection, malformed-marker safety, and <1s TelemetryDb rollback.
 */
export abstract class MarkerFileHostAdapter implements HostAdapter {
  abstract readonly hostId: HostId;
  protected readonly homeDir: string;
  protected readonly telemetryDb: TelemetryDb | undefined;
  protected readonly defaultPrefKey: string;
  protected readonly maxTokens: number | undefined;
  protected readonly maxChars: number | undefined;
  private readonly fallbackUndos = new Map<string, FallbackUndoRecord>();
  private lastUndoId: string | null = null;

  constructor(options?: BaseHostAdapterOptions, fallbackPrefKey = 'host-profile') {
    this.homeDir = path.resolve(options?.homeDir ?? os.homedir());
    this.telemetryDb = options?.telemetryDb;
    this.defaultPrefKey = options?.prefKey ?? fallbackPrefKey;
    this.maxTokens = options?.maxTokens;
    this.maxChars = options?.maxChars;
  }

  abstract resolveDefaultTarget(homeDir?: string, workspaceRoot?: string): HostTarget;
  abstract detectPresence(workspaceRoot?: string): Promise<boolean>;

  getLastUndoId(): string | null {
    return this.lastUndoId;
  }

  protected planContent(
    cards: readonly PreferenceCard[],
    existingContent: string,
    existed: boolean,
    _target: HostTarget
  ): PlannedHostFileWrite {
    const block =
      this.maxChars !== undefined || this.maxTokens !== undefined
        ? renderPreferenceBlockWithBudget(cards, {
            ...(this.maxChars !== undefined ? { maxChars: this.maxChars } : {}),
            ...(this.maxTokens !== undefined ? { maxTokens: this.maxTokens } : {}),
          })
        : {
            block: renderPreferenceBlock(cards),
            truncated: false,
            tokenEstimate: 0,
            charCount: 0,
            warning: undefined as string | undefined,
          };

    const upserted = upsertManagedBlock(existingContent, block.block);
    if (upserted.status === 'malformed') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Malformed PCOS-MANAGED markers in ${_target.target_path}`, {
        target_path: _target.target_path,
      });
    }
    if ((!existed && upserted.content === '') || upserted.status === 'unchanged') {
      return {
        action: 'unchanged',
        nextContent: existingContent,
        ...(block.truncated ? { truncated: true } : {}),
        ...(block.tokenEstimate > 0 ? { tokenEstimate: block.tokenEstimate } : {}),
        charCount: existingContent.length,
        ...(block.warning !== undefined ? { warning: block.warning } : {}),
      };
    }
    return {
      action: 'write',
      nextContent: upserted.content,
      ...(block.truncated ? { truncated: true } : {}),
      ...(block.tokenEstimate > 0 ? { tokenEstimate: block.tokenEstimate } : {}),
      charCount: upserted.content.length,
      ...(block.warning !== undefined ? { warning: block.warning } : {}),
    };
  }

  private recordUndoSnapshot(
    absTarget: string,
    prevBuffer: Buffer | null,
    cards: readonly PreferenceCard[],
    options?: { readonly undoId?: string; readonly prefKey?: string }
  ): { undoId: string; snapshotId?: string } {
    if (this.telemetryDb) {
      const record = recordPreferenceChange(this.telemetryDb, {
        ...(options?.undoId !== undefined ? { undo_id: options.undoId } : {}),
        pref_key: options?.prefKey ?? this.defaultPrefKey,
        target_path: absTarget,
        ...(cards[0] ? { doc_key: cards[0].doc_key } : {}),
      });
      this.lastUndoId = record.undo_id;
      return { undoId: record.undo_id, snapshotId: record.snapshot_id };
    }
    const undoId = options?.undoId ?? randomUUID();
    this.fallbackUndos.set(undoId, { targetPath: absTarget, prevContent: prevBuffer, reverted: false });
    this.lastUndoId = undoId;
    return { undoId };
  }

  async syncPreferencesWithUndo(
    cards: readonly PreferenceCard[],
    target: HostTarget,
    options?: { readonly undoId?: string; readonly prefKey?: string }
  ): Promise<HostSyncUndoResult> {
    if (target.host_id !== this.hostId) {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `${this.hostId} adapter cannot sync host "${target.host_id}"`);
    }
    const absTarget = path.resolve(target.target_path);
    assertValidTargetFile(absTarget);

    const existed = fs.existsSync(absTarget);
    const prevBuffer = existed ? fs.readFileSync(absTarget) : null;
    const existingContent = prevBuffer ? prevBuffer.toString('utf8') : '';
    const plan = this.planContent(cards, existingContent, existed, { ...target, target_path: absTarget });

    if (plan.action === 'unchanged' || plan.action === 'skip') {
      return {
        host_id: this.hostId,
        target_path: absTarget,
        changed: false,
        sha256: computeSha256(prevBuffer ?? ''),
        ...(plan.truncated !== undefined ? { truncated: plan.truncated } : {}),
        ...(plan.tokenEstimate !== undefined ? { token_estimate: plan.tokenEstimate } : {}),
        ...(plan.charCount !== undefined ? { char_count: plan.charCount } : {}),
        ...(plan.warning !== undefined ? { warning: plan.warning } : {}),
      };
    }

    const { undoId, snapshotId } = this.recordUndoSnapshot(absTarget, prevBuffer, cards, options);

    if (plan.action === 'delete') {
      if (existed) {
        fs.rmSync(absTarget, { force: true });
      }
      return {
        host_id: this.hostId,
        target_path: absTarget,
        changed: existed,
        sha256: computeSha256(''),
        undo_id: undoId,
        ...(snapshotId !== undefined ? { snapshot_id: snapshotId } : {}),
        ...(plan.warning !== undefined ? { warning: plan.warning } : {}),
      };
    }

    const writeRes = await atomicWriteFile(absTarget, plan.nextContent);
    return {
      host_id: this.hostId,
      target_path: absTarget,
      changed: true,
      sha256: writeRes.sha256,
      undo_id: undoId,
      ...(snapshotId !== undefined ? { snapshot_id: snapshotId } : {}),
      ...(plan.truncated !== undefined ? { truncated: plan.truncated } : {}),
      ...(plan.tokenEstimate !== undefined ? { token_estimate: plan.tokenEstimate } : {}),
      ...(plan.charCount !== undefined ? { char_count: plan.charCount } : {}),
      ...(plan.warning !== undefined ? { warning: plan.warning } : {}),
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

  async checkPreferenceDrift(cards: readonly PreferenceCard[], target: HostTarget): Promise<boolean> {
    const absTarget = path.resolve(target.target_path);
    const existed = fs.existsSync(absTarget);
    if (!existed) {
      return cards.length > 0;
    }
    try {
      assertValidTargetFile(absTarget);
      const raw = fs.readFileSync(absTarget, 'utf8');
      if (findManagedMarkerBlock(raw).status === 'malformed') {
        return true;
      }
      const plan = this.planContent(cards, raw, true, { ...target, target_path: absTarget });
      return plan.action === 'write' || plan.action === 'delete';
    } catch {
      return true;
    }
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
