import {
  PcosError,
  isPcosError,
  validateMcpToolInput,
  type CurateInput,
  type CurateOutput,
} from '@pcos/contracts';
import {
  runAnchorAudit,
  runDecayAudit,
  runDedupScan,
  runHealthScore,
} from './audits.js';
import { triageInboxBatch } from './inbox-triage.js';
import { executeMove, executeRestoreFromTrash, executeRetire } from './lifecycle-moves.js';
import { resolvePreferenceConflict } from './pref-conflict.js';
import { undoPreferenceWithSync } from './preferences.js';
import { runReflectBrief } from './reflect-brief.js';
import type { CuratorContext } from './types.js';

async function runCurateAction(ctx: CuratorContext, input: CurateInput, dryRun: boolean): Promise<CurateOutput> {
  switch (input.action) {
    case 'move': {
      const res = await executeMove(ctx, {
        target_id: input.target_id!,
        expected_sha256: input.expected_sha256!,
        destination_zone: input.destination_zone!,
        ...(input.destination_mount !== undefined ? { destination_mount: input.destination_mount } : {}),
        dry_run: dryRun,
        ...(input.owner_override !== undefined ? { owner_override: input.owner_override } : {}),
      });
      return {
        action: 'move',
        dry_run: dryRun,
        summary: `${dryRun ? '[dry-run] Would move' : 'Moved'} ${res.doc_key} to ${res.rel_path} (${res.affected_keys.length} doc(s))`,
        affected_keys: res.affected_keys,
        ...(res.snapshot_id ? { snapshot_id: res.snapshot_id } : {}),
        findings: [{ doc_key: res.doc_key, rel_path: res.rel_path, new_sha256: res.new_sha256 }],
      };
    }
    case 'retire': {
      const res = await executeRetire(ctx, {
        target_id: input.target_id!,
        expected_sha256: input.expected_sha256!,
        retire_mode: input.retire_mode!,
        dry_run: dryRun,
        ...(input.owner_override !== undefined ? { owner_override: input.owner_override } : {}),
      });
      return {
        action: 'retire',
        dry_run: dryRun,
        summary: `${dryRun ? '[dry-run] Would retire' : 'Retired'} ${res.doc_key} (${input.retire_mode})`,
        affected_keys: res.affected_keys,
        ...(res.snapshot_id ? { snapshot_id: res.snapshot_id } : {}),
        findings: [{ doc_key: res.doc_key, rel_path: res.rel_path, new_sha256: res.new_sha256 }],
      };
    }
    case 'inbox_triage': {
      const triage = await triageInboxBatch(ctx, [], dryRun);
      return {
        action: 'inbox_triage',
        dry_run: triage.dry_run,
        summary: `Found ${triage.candidates.length} inbox card(s) and ${triage.incoming_files.length} incoming file(s)`,
        affected_keys: triage.candidates.map((c) => c.doc_key),
        findings: triage.candidates.map((c) => ({ ...c })),
      };
    }
    case 'decay_audit': {
      const findings = await runDecayAudit(ctx, {
        ...(input.decay_mode !== undefined ? { decay_mode: input.decay_mode } : {}),
        ...(input.grace_days !== undefined ? { grace_days: input.grace_days } : {}),
        ...(input.target_mount !== undefined ? { target_mount: input.target_mount } : {}),
      });
      return {
        action: 'decay_audit',
        dry_run: true,
        summary: `Decay audit found ${findings.length} stale non-invariant card(s)`,
        affected_keys: findings.map((f) => f.doc_key),
        findings: findings.map((f) => ({ ...f })),
      };
    }
    case 'reflect_brief': {
      return runReflectBrief(ctx, {
        ...(input.target_mount !== undefined ? { target_mount: input.target_mount } : {}),
        ...(input.grace_days !== undefined ? { grace_days: input.grace_days } : {}),
        ...(input.owner_override !== undefined ? { owner_override: input.owner_override } : {}),
      });
    }
    case 'dedup_scan': {
      const findings = await runDedupScan(ctx);
      return {
        action: 'dedup_scan',
        dry_run: true,
        summary: `Dedup scan found ${findings.length} candidate pair(s)`,
        findings: findings.map((f) => ({ ...f })),
      };
    }
    case 'anchor_audit': {
      const findings = await runAnchorAudit(ctx);
      const drifted = findings.filter((f) => f.has_drift !== false).length;
      const branchOnly = findings.filter(
        (f) => f.has_drift === false && (f.branch_warnings?.length ?? 0) > 0
      ).length;
      const movedOnly = findings.filter(
        (f) => f.has_drift === false && (f.branch_warnings?.length ?? 0) === 0
      ).length;
      const notes: string[] = [];
      if (drifted > 0) notes.push(`${drifted} drifted`);
      if (branchOnly > 0) notes.push(`${branchOnly} branch-mismatch only`);
      if (movedOnly > 0) notes.push(`${movedOnly} line-shift only`);
      const summary =
        notes.length > 0 && (branchOnly > 0 || movedOnly > 0)
          ? `Anchor audit found ${findings.length} card(s) (${notes.join(', ')})`
          : `Anchor audit found ${findings.length} card(s) with drifted/missing code anchors`;
      return {
        action: 'anchor_audit',
        dry_run: true,
        summary,
        affected_keys: findings.map((f) => f.doc_key),
        findings: findings.map((f) => ({ ...f })),
      };
    }
    case 'health_score': {
      const report = await runHealthScore(ctx);
      return {
        action: 'health_score',
        dry_run: true,
        summary: `Palace health score: ${report.score}/100 (docs=${report.total_docs}, inbox=${report.inbox_backlog}, broken_links=${report.broken_links})`,
        findings: [{ ...report }],
      };
    }
    case 'undo_pref': {
      if (dryRun) {
        return {
          action: 'undo_pref',
          dry_run: true,
          summary: `[dry-run] Would revert preference change ${input.undo_id}`,
        };
      }
      const undone = await undoPreferenceWithSync(ctx, input.undo_id!);
      return {
        action: 'undo_pref',
        dry_run: false,
        summary: `Reverted preference ${undone.pref_key} and synced ${undone.host_sync_count} host target(s)`,
        affected_keys: [undone.pref_key],
        findings: [{ ...undone }],
      };
    }
    case 'restore': {
      if (!input.trash_id) {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'curate(restore) requires trash_id');
      }
      const restored = await executeRestoreFromTrash(ctx, input.trash_id, dryRun);
      return {
        action: 'restore',
        dry_run: dryRun,
        summary: `${dryRun ? '[dry-run] Would restore' : 'Restored'} ${restored.doc_key}`,
        affected_keys: [restored.doc_key],
        findings: [{ ...restored }],
      };
    }
    case 'resolve_pref_conflict': {
      if (!input.target_id) {
        throw new PcosError('PCOS_ERR_SCHEMA_INVALID', 'curate(resolve_pref_conflict) requires target_id');
      }
      if (!dryRun && input.conflict_choice === 'keep_old') {
        const res = await resolvePreferenceConflict(ctx, {
          conflict_choice: 'keep_old',
          existing_doc_key: input.target_id,
          ...(input.expected_sha256 !== undefined ? { expected_sha256: input.expected_sha256 } : {}),
          incoming_frontmatter: {},
          incoming_body: '',
        });
        return {
          action: 'resolve_pref_conflict',
          dry_run: false,
          summary: `Kept existing preference ${res.active_doc_keys[0]}`,
          affected_keys: res.active_doc_keys,
          findings: [{ ...res }],
        };
      }
      return {
        action: 'resolve_pref_conflict',
        dry_run: dryRun,
        summary: `Preference conflict choice "${input.conflict_choice}" prepared for ${input.target_id}`,
        affected_keys: [input.target_id],
        findings: [{ target_id: input.target_id, conflict_choice: input.conflict_choice }],
      };
    }
  }
}

export async function dispatchCurate(ctx: CuratorContext, input: CurateInput): Promise<CurateOutput> {
  const check = validateMcpToolInput('pcos_curate', input);
  const dryRun = input.dry_run !== false;
  if (!check.ok) {
    const msg = check.issues.map((i) => `${i.path}: ${i.message}`).join('; ');
    return {
      action: input.action,
      dry_run: dryRun,
      summary: `Invalid pcos_curate input: ${msg}`,
      error: new PcosError('PCOS_ERR_SCHEMA_INVALID', msg).toErrorEnvelope(),
    };
  }
  try {
    return await runCurateAction(ctx, check.value, dryRun);
  } catch (err) {
    if (isPcosError(err)) {
      return {
        action: input.action,
        dry_run: dryRun,
        summary: err.message,
        error: err.toErrorEnvelope(),
      };
    }
    throw err;
  }
}
