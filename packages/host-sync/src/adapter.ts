import { PcosError } from '@pcos/contracts';
import type {
  DriftReport,
  HostAdapter,
  HostId,
  HostTarget,
  MirrorPair,
  PreferenceCard,
  SyncResult,
} from '@pcos/contracts';

import type { TelemetryDb } from '@pcos/telemetry';
import { AntigravityAdapter } from './antigravity.js';
import { ClaudeCodeAdapter, CodexAdapter } from './claude-codex.js';
import { CursorAdapter } from './cursor.js';
import { WindsurfAdapter } from './windsurf.js';

export type {
  DriftReport,
  HostAdapter,
  HostId,
  HostTarget,
  MirrorPair,
  PreferenceCard,
  SyncResult,
};

export interface HostSyncUndoResult extends SyncResult {
  readonly undo_id?: string;
  readonly snapshot_id?: string;
  readonly truncated?: boolean;
  readonly token_estimate?: number;
  readonly char_count?: number;
  readonly warning?: string;
}

export interface DefaultHostRegistryOptions {
  readonly homeDir?: string;
  readonly telemetryDb?: TelemetryDb;
}

/**
 * Registry for HostAdapter implementations across Phase 2 and Phase 3 hosts.
 */
export class HostAdapterRegistry {
  private readonly adapters = new Map<HostId, HostAdapter>();

  register(adapter: HostAdapter): this {
    this.adapters.set(adapter.hostId, adapter);
    return this;
  }

  has(hostId: HostId): boolean {
    return this.adapters.has(hostId);
  }

  get(hostId: HostId): HostAdapter {
    const adapter = this.adapters.get(hostId);
    if (!adapter) {
      throw new PcosError('PCOS_ERR_NOT_FOUND', `No HostAdapter registered for "${hostId}"`, {
        host_id: hostId,
      });
    }
    return adapter;
  }

  list(): readonly HostAdapter[] {
    return [...this.adapters.values()];
  }

  async detectAvailableHosts(workspaceRoot?: string): Promise<HostAdapter[]> {
    const available: HostAdapter[] = [];
    for (const adapter of this.adapters.values()) {
      if (await adapter.detectPresence(workspaceRoot)) {
        available.push(adapter);
      }
    }
    return available;
  }
}

/**
 * Register any missing built-in HostAdapters across all 5 supported hosts.
 */
export function registerDefaultHostAdapters(
  registry: HostAdapterRegistry,
  options?: DefaultHostRegistryOptions
): HostAdapterRegistry {
  const baseOpts = {
    ...(options?.homeDir !== undefined ? { homeDir: options.homeDir } : {}),
    ...(options?.telemetryDb !== undefined ? { telemetryDb: options.telemetryDb } : {}),
  };
  const factories: readonly (readonly [HostId, () => HostAdapter])[] = [
    ['antigravity', () => new AntigravityAdapter(baseOpts)],
    ['claude-code', () => new ClaudeCodeAdapter(baseOpts)],
    ['codex', () => new CodexAdapter(baseOpts)],
    ['cursor', () => new CursorAdapter(baseOpts)],
    ['windsurf', () => new WindsurfAdapter(baseOpts)],
  ];
  for (const [hostId, create] of factories) {
    if (!registry.has(hostId)) {
      registry.register(create());
    }
  }
  return registry;
}

/**
 * Create a HostAdapterRegistry pre-populated with all 5 built-in HostAdapters.
 */
export function createDefaultHostRegistry(options?: DefaultHostRegistryOptions): HostAdapterRegistry {
  return registerDefaultHostAdapters(new HostAdapterRegistry(), options);
}
