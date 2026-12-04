import path from 'node:path';
import { PcosError, type HostTarget, type PreferenceCard } from '@pcos/contracts';
import {
  renderPreferenceBlock,
  renderPreferenceBlockWithBudget,
  upsertManagedBlock,
} from './marker-block.js';
import {
  MarkerFileHostAdapter,
  isRealDirectory,
  type BaseHostAdapterOptions,
  type PlannedHostFileWrite,
} from './marker-host-adapter.js';

export const CURSOR_DEFAULT_MDC_FILENAME = 'pcos-preferences.mdc';

export const CURSOR_DEFAULT_MDC_HEADER = [
  '---',
  'description: PCOS Personal Style & Cross-Workspace Preferences (Auto-Managed)',
  'globs: "**/*"',
  'alwaysApply: true',
  '---',
].join('\n');

export type CursorAdapterOptions = BaseHostAdapterOptions;

function isMdcRuleFile(targetPath: string): boolean {
  return targetPath.toLowerCase().endsWith('.mdc');
}

function stripLeadingFrontmatter(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---(?:\n|$)/, '');
}

/**
 * Phase 3 HostAdapter for Cursor (`.cursor/rules/pcos-preferences.mdc` with MDC frontmatter).
 */
export class CursorAdapter extends MarkerFileHostAdapter {
  readonly hostId = 'cursor' as const;

  constructor(options?: CursorAdapterOptions) {
    super(options, 'cursor-profile');
  }

  resolveDefaultTarget(homeDir?: string, workspaceRoot?: string): HostTarget {
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      return {
        host_id: 'cursor',
        target_path: path.join(absWs, '.cursor', 'rules', CURSOR_DEFAULT_MDC_FILENAME),
        workspace_root: absWs,
      };
    }
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    return {
      host_id: 'cursor',
      target_path: path.join(baseHome, '.cursor', 'rules', CURSOR_DEFAULT_MDC_FILENAME),
    };
  }

  async detectPresence(workspaceRoot?: string): Promise<boolean> {
    if (isRealDirectory(path.join(this.homeDir, '.cursor'))) {
      return true;
    }
    if (workspaceRoot && isRealDirectory(path.join(path.resolve(workspaceRoot), '.cursor'))) {
      return true;
    }
    return false;
  }

  protected override planContent(
    cards: readonly PreferenceCard[],
    existingContent: string,
    existed: boolean,
    target: HostTarget
  ): PlannedHostFileWrite {
    if (!isMdcRuleFile(target.target_path)) {
      return super.planContent(cards, existingContent, existed, target);
    }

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
          };

    if (!block.block) {
      if (!existed) {
        return { action: 'unchanged', nextContent: '', charCount: 0 };
      }
      const upserted = upsertManagedBlock(existingContent, '');
      if (upserted.status === 'malformed') {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Malformed PCOS-MANAGED markers in ${target.target_path}`, {
          target_path: target.target_path,
        });
      }
      const bodyWithoutFm = stripLeadingFrontmatter(upserted.content).trim();
      if (!bodyWithoutFm) {
        return { action: 'delete', nextContent: '', charCount: 0 };
      }
      if (upserted.status === 'unchanged') {
        return { action: 'unchanged', nextContent: existingContent, charCount: existingContent.length };
      }
      return { action: 'write', nextContent: upserted.content, charCount: upserted.content.length };
    }

    if (!existingContent.trim()) {
      const next = `${CURSOR_DEFAULT_MDC_HEADER}\n\n${block.block.trim()}\n`;
      return {
        action: next === existingContent ? 'unchanged' : 'write',
        nextContent: next,
        ...(block.truncated ? { truncated: true } : {}),
        ...(block.tokenEstimate > 0 ? { tokenEstimate: block.tokenEstimate } : {}),
        charCount: next.length,
      };
    }

    const upserted = upsertManagedBlock(existingContent, block.block);
    if (upserted.status === 'malformed') {
      throw new PcosError('PCOS_ERR_SCHEMA_INVALID', `Malformed PCOS-MANAGED markers in ${target.target_path}`, {
        target_path: target.target_path,
      });
    }
    if (upserted.status === 'unchanged') {
      return {
        action: 'unchanged',
        nextContent: existingContent,
        ...(block.truncated ? { truncated: true } : {}),
        ...(block.tokenEstimate > 0 ? { tokenEstimate: block.tokenEstimate } : {}),
        charCount: existingContent.length,
      };
    }
    return {
      action: 'write',
      nextContent: upserted.content,
      ...(block.truncated ? { truncated: true } : {}),
      ...(block.tokenEstimate > 0 ? { tokenEstimate: block.tokenEstimate } : {}),
      charCount: upserted.content.length,
    };
  }
}
