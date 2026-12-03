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
