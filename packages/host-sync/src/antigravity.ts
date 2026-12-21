import path from 'node:path';
import type { HostTarget } from '@pcos/contracts';
import {
  MarkerFileHostAdapter,
  isRealDirectory,
  type BaseHostAdapterOptions,
} from './marker-host-adapter.js';

export const ANTIGRAVITY_DEFAULT_MAX_TOKENS = 1500;

export type AntigravityAdapterOptions = BaseHostAdapterOptions;

/**
 * Phase 2 HostAdapter for Antigravity (`~/.gemini/GEMINI.md` managed marker sync + undo).
 */
export class AntigravityAdapter extends MarkerFileHostAdapter {
  readonly hostId = 'antigravity' as const;

  constructor(options?: AntigravityAdapterOptions) {
    super(
      {
        ...options,
        maxTokens: options?.maxTokens ?? ANTIGRAVITY_DEFAULT_MAX_TOKENS,
      },
      'antigravity-profile'
    );
  }

  resolveDefaultTarget(homeDir?: string): HostTarget {
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    return {
      host_id: 'antigravity',
      target_path: path.join(baseHome, '.gemini', 'GEMINI.md'),
    };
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
}
