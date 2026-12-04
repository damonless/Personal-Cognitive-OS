import path from 'node:path';
import { PcosError, type HostTarget, type PreferenceCard } from '@pcos/contracts';
import {
  PCOS_MARKER_BEGIN,
  PCOS_MARKER_END,
  WINDSURF_MAX_CHARS,
  estimatePreferenceTokens,
  findManagedMarkerBlock,
  removeManagedBlock,
  renderPreferenceBlockWithBudget,
  truncateManagedBlockToChars,
  upsertManagedBlock,
} from './marker-block.js';
import {
  MarkerFileHostAdapter,
  isRealDirectory,
  isRealFile,
  type BaseHostAdapterOptions,
  type PlannedHostFileWrite,
} from './marker-host-adapter.js';

export const DEFAULT_WINDSURF_MAX_TOKENS = 2000;

export type WindsurfAdapterOptions = BaseHostAdapterOptions;

/**
 * Phase 3 HostAdapter for Windsurf (`.windsurfrules` / `global_rules.md`)
 * with strict <=6,000-char ceiling and priority-aware token budget trimming.
 */
export class WindsurfAdapter extends MarkerFileHostAdapter {
  readonly hostId = 'windsurf' as const;
  private readonly charLimit: number;
  private readonly tokenLimit: number;

  constructor(options?: WindsurfAdapterOptions) {
    const charLimit = options?.maxChars ?? WINDSURF_MAX_CHARS;
    const tokenLimit = options?.maxTokens ?? DEFAULT_WINDSURF_MAX_TOKENS;
    super({ ...options, maxChars: charLimit, maxTokens: tokenLimit }, 'windsurf-profile');
    this.charLimit = charLimit;
    this.tokenLimit = tokenLimit;
  }

  resolveDefaultTarget(homeDir?: string, workspaceRoot?: string): HostTarget {
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      return {
        host_id: 'windsurf',
        target_path: path.join(absWs, '.windsurfrules'),
        workspace_root: absWs,
      };
    }
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    if (isRealDirectory(path.join(baseHome, '.codeium', 'windsurf'))) {
      return {
        host_id: 'windsurf',
        target_path: path.join(baseHome, '.codeium', 'windsurf', 'memories', 'global_rules.md'),
      };
    }
    return {
      host_id: 'windsurf',
      target_path: path.join(baseHome, '.windsurfrules'),
    };
  }

  async detectPresence(workspaceRoot?: string): Promise<boolean> {
    if (
      isRealDirectory(path.join(this.homeDir, '.codeium', 'windsurf')) ||
      isRealDirectory(path.join(this.homeDir, '.windsurf')) ||
      isRealFile(path.join(this.homeDir, '.windsurfrules'))
    ) {
      return true;
    }
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      if (isRealFile(path.join(absWs, '.windsurfrules')) || isRealDirectory(path.join(absWs, '.windsurf'))) {
        return true;
      }
    }
    return false;
  }

  protected override planContent(
    cards: readonly PreferenceCard[],
    existingContent: string,
    existed: boolean,
    target: HostTarget
  ): PlannedHostFileWrite {
    const normalized = existingContent.replace(/\r\n/g, '\n');
    const markers = findManagedMarkerBlock(normalized);
    if (markers.status === 'malformed') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Malformed PCOS-MANAGED markers in ${target.target_path}`, {
        target_path: target.target_path,
      });
    }

    if (cards.length === 0) {
      return super.planContent(cards, existingContent, existed, target);
    }

    let overhead: number;
    if (markers.status === 'paired') {
      const before = normalized.slice(0, markers.startIdx).trimEnd();
      const after = normalized.slice(markers.endIdx + PCOS_MARKER_END.length).trimStart();
      overhead = (before ? before.length + 2 : 0) + (after ? after.length + 2 : 0) + 1;
    } else {
      const trimmedExisting = normalized.trimEnd();
      overhead = trimmedExisting ? trimmedExisting.length + 3 : 1;
    }

    const availableChars = Math.max(0, this.charLimit - overhead);
    const minWrapperLen = `${PCOS_MARKER_BEGIN}\n${PCOS_MARKER_END}`.length;

    if (availableChars < minWrapperLen) {
      if (existed && markers.status === 'paired') {
        const cleaned = removeManagedBlock(existingContent);
        return {
          action: cleaned.removed ? 'write' : 'unchanged',
          nextContent: cleaned.content,
          truncated: true,
          charCount: cleaned.content.length,
          warning: `Removed PCOS block from ${target.target_path}: surrounding content fills ${this.charLimit}-char Windsurf limit.`,
        };
      }
      return {
        action: 'skip',
        nextContent: existingContent,
        truncated: true,
        charCount: existingContent.length,
        warning: `Skipped ${target.target_path}: surrounding content fills ${this.charLimit}-char Windsurf limit.`,
      };
    }

    const rendered = renderPreferenceBlockWithBudget(cards, {
      maxChars: availableChars,
      maxTokens: this.tokenLimit,
    });
    let candidateBlock = rendered.block;
    let upserted = upsertManagedBlock(existingContent, candidateBlock);

    if (upserted.content.length > this.charLimit) {
      const excess = upserted.content.length - this.charLimit;
      const tightened = Math.max(minWrapperLen, availableChars - excess);
      candidateBlock = truncateManagedBlockToChars(candidateBlock, tightened).block.trim();
      upserted = upsertManagedBlock(existingContent, candidateBlock);
    }

    const warning = rendered.truncated
      ? `Trimmed PCOS preference block for Windsurf (${upserted.content.length}/${this.charLimit} chars, ${estimatePreferenceTokens(candidateBlock)}/${this.tokenLimit} tokens).`
      : undefined;

    if (upserted.status === 'unchanged') {
      return {
        action: 'unchanged',
        nextContent: existingContent,
        ...(rendered.truncated ? { truncated: true } : {}),
        tokenEstimate: rendered.tokenEstimate,
        charCount: existingContent.length,
        ...(warning !== undefined ? { warning } : {}),
      };
    }

    return {
      action: 'write',
      nextContent: upserted.content,
      ...(rendered.truncated ? { truncated: true } : {}),
      tokenEstimate: estimatePreferenceTokens(candidateBlock),
      charCount: upserted.content.length,
      ...(warning !== undefined ? { warning } : {}),
    };
  }
}
