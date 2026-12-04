import path from 'node:path';
import type { HostTarget } from '@pcos/contracts';
import {
  MarkerFileHostAdapter,
  isRealDirectory,
  isRealFile,
  type BaseHostAdapterOptions,
} from './marker-host-adapter.js';

export type ClaudeCodeAdapterOptions = BaseHostAdapterOptions;
export type CodexAdapterOptions = BaseHostAdapterOptions;

/**
 * Phase 3 HostAdapter for Claude Code (`~/.claude/CLAUDE.md` or `<workspace>/CLAUDE.md`).
 */
export class ClaudeCodeAdapter extends MarkerFileHostAdapter {
  readonly hostId = 'claude-code' as const;

  constructor(options?: ClaudeCodeAdapterOptions) {
    super(options, 'claude-code-profile');
  }

  resolveDefaultTarget(homeDir?: string, workspaceRoot?: string): HostTarget {
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      return {
        host_id: 'claude-code',
        target_path: path.join(absWs, 'CLAUDE.md'),
        workspace_root: absWs,
      };
    }
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    return {
      host_id: 'claude-code',
      target_path: path.join(baseHome, '.claude', 'CLAUDE.md'),
    };
  }

  async detectPresence(workspaceRoot?: string): Promise<boolean> {
    if (isRealDirectory(path.join(this.homeDir, '.claude'))) {
      return true;
    }
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      if (isRealDirectory(path.join(absWs, '.claude')) || isRealFile(path.join(absWs, 'CLAUDE.md'))) {
        return true;
      }
    }
    return false;
  }
}

/**
 * Phase 3 HostAdapter for Codex (`~/.codex/AGENTS.md` or `<workspace>/AGENTS.md`).
 */
export class CodexAdapter extends MarkerFileHostAdapter {
  readonly hostId = 'codex' as const;

  constructor(options?: CodexAdapterOptions) {
    super(options, 'codex-profile');
  }

  resolveDefaultTarget(homeDir?: string, workspaceRoot?: string): HostTarget {
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      return {
        host_id: 'codex',
        target_path: path.join(absWs, 'AGENTS.md'),
        workspace_root: absWs,
      };
    }
    const baseHome = path.resolve(homeDir ?? this.homeDir);
    return {
      host_id: 'codex',
      target_path: path.join(baseHome, '.codex', 'AGENTS.md'),
    };
  }

  async detectPresence(workspaceRoot?: string): Promise<boolean> {
    if (isRealDirectory(path.join(this.homeDir, '.codex'))) {
      return true;
    }
    if (workspaceRoot) {
      const absWs = path.resolve(workspaceRoot);
      if (isRealDirectory(path.join(absWs, '.codex')) || isRealFile(path.join(absWs, 'AGENTS.md'))) {
        return true;
      }
    }
    return false;
  }
}
