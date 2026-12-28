import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { LazyProbeResult } from './lazy-probe.js';
import type { CapturedSignalReport } from './signal-capture.js';

const nodeRequire = createRequire(import.meta.url);
function openReadOnlySqlite(dbPath: string): DatabaseSync {
  const { DatabaseSync: Ctor } = nodeRequire('node:sqlite') as typeof import('node:sqlite');
  return new Ctor(dbPath, { readOnly: true });
}

export const L0_HOOK_TOKEN_BUDGET = 500;
export const L1_HOOK_TOKEN_BUDGET = 2000;
export const TOTAL_HOOK_TOKEN_BUDGET = 2500;

export interface L0OverviewOptions {
  readonly maxTokens?: number;
  readonly activeMountIds?: readonly string[];
  readonly ring0Only?: boolean;
}

export interface L0ContextSlice {
  readonly text: string;
  readonly tokens: number;
  readonly entryCount: number;
}

export interface HookComposeInput {
  readonly probe: LazyProbeResult;
  readonly signals: CapturedSignalReport;
  readonly l0Overview?: L0ContextSlice | null;
  readonly l1Hints?: readonly string[];
  readonly notifyDirtyIndex?: boolean;
}

export interface HookInjectionResult {
  readonly injectSteps: readonly { readonly systemMessage: string }[];
  readonly totalTokens: number;
  readonly l0Tokens: number;
  readonly l1Tokens: number;
}

/**
 * Conservatively estimate mixed CJK/code tokens as `ceil(utf8_bytes / 3)`.
 */
export function estimateHookTokens(text: string): number {
  if (!text) return 0;
  return Math.ceil(Buffer.byteLength(text, 'utf8') / 3);
}

/**
 * Truncate lines at clean boundaries so token count never exceeds `maxTokens`.
 */
export function truncateLinesToBudget(
  lines: readonly string[],
  maxTokens: number
): { readonly text: string; readonly tokens: number; readonly truncated: boolean } {
  if (maxTokens <= 0 || lines.length === 0) {
    return { text: '', tokens: 0, truncated: lines.length > 0 };
  }
  const kept: string[] = [];
  let truncated = false;
  for (const line of lines) {
    const candidate = kept.length === 0 ? line : `${kept.join('\n')}\n${line}`;
    if (estimateHookTokens(candidate) <= maxTokens) {
      kept.push(line);
      continue;
    }
    truncated = true;
    break;
  }
  const text = kept.join('\n');
  return { text, tokens: estimateHookTokens(text), truncated };
}

function resolveAllowedMountIds(options: L0OverviewOptions): readonly string[] | null {
  const ring0Only = options.ring0Only !== false;
  const normalizedActive = options.activeMountIds !== undefined
    ? [...new Set(options.activeMountIds.map((id) => id.trim()).filter(Boolean))]
    : undefined;
  if (ring0Only) {
    if (normalizedActive !== undefined) {
      return normalizedActive.includes('ring0') ? ['ring0'] : [];
    }
    return ['ring0'];
  }
  return normalizedActive ?? null;
}

/**
 * Load an L0 overview of active `hard-invariant` and `10-Self/` rules from `.pcos/palace.db` within 500 tokens.
 */
export function loadL0PalaceOverview(
  palaceRoot: string | null | undefined,
  options?: number | L0OverviewOptions
): L0ContextSlice | null {
  if (!palaceRoot) return null;
  const normalizedOptions: L0OverviewOptions = typeof options === 'number' ? { maxTokens: options } : (options ?? {});
  const maxTokens = normalizedOptions.maxTokens ?? L0_HOOK_TOKEN_BUDGET;
  const allowedMountIds = resolveAllowedMountIds(normalizedOptions);
  if (allowedMountIds !== null && allowedMountIds.length === 0) return null;

  const dbPath = path.join(path.resolve(palaceRoot), '.pcos', 'palace.db');
  if (!fs.existsSync(dbPath)) return null;
  let db: DatabaseSync | undefined;
  try {
    db = openReadOnlySqlite(dbPath);
    let mountClause = '';
    const params: string[] = [];
    if (allowedMountIds !== null) {
      if (allowedMountIds.length === 1) {
        mountClause = ' AND mount_id = ?';
        params.push(allowedMountIds[0]!);
      } else {
        mountClause = ` AND mount_id IN (${allowedMountIds.map(() => '?').join(', ')})`;
        params.push(...allowedMountIds);
      }
    }
    const rows = db
      .prepare(
        `SELECT doc_key, title, summary, policy_level
         FROM documents
         WHERE status = 'active' AND (policy_level = 'hard-invariant' OR zone LIKE '10-Self%')${mountClause}
         ORDER BY CASE WHEN policy_level = 'hard-invariant' THEN 0 ELSE 1 END, updated_at DESC
         LIMIT 12`
      )
      .all(...params) as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const lines = rows.map((row) => {
      const level = String(row['policy_level'] ?? 'default-preference');
      const docKey = String(row['doc_key'] ?? '');
      const summary = String(row['summary'] ?? row['title'] ?? '').trim();
      return `- [${level}] ${docKey}: ${summary}`;
    });
    const bounded = truncateLinesToBudget(lines, maxTokens);
    if (!bounded.text) return null;
    return {
      text: bounded.text,
      tokens: bounded.tokens,
      entryCount: bounded.text.split('\n').length,
    };
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

function buildSignalInstruction(signals: CapturedSignalReport): string | null {
  if (!signals.shouldInject) return null;
  if (signals.kind === 'explicit_preference') {
    return 'Explicit preference detected: persist to 10-Self via pcos_propose(source_channel="explicit_preference") and report undo ID.';
  }
  if (signals.kind === 'ambiguous_preference') {
    return 'Ambiguous preference signal detected: ask user for confirmation before modifying 10-Self.';
  }
  if (signals.kind === 'verified_distillation_candidate') {
    if (signals.reason === 'unstaged_raw_attachment') {
      return 'Raw attachment inspected without distillation: run pcos-catalog stage + pcos_propose(operations, fact_ledger) if durable domain essence applies.';
    }
    return `Distillation candidate (${signals.reason}): review and capture via pcos_propose after verification.`;
  }
  return null;
}

/**
 * Compose an ephemeral Antigravity hook injection within L0 (<=500t) and L1 (<=2000t) budgets.
 */
export function composeHookInjection(input: HookComposeInput): HookInjectionResult {
  const l1Lines: string[] = [];
  if (input.probe.incomingCount > 0) {
    const preview = input.probe.incomingFiles.slice(0, 5).join(', ');
    l1Lines.push(`Inbox incoming (${input.probe.incomingCount}): ${preview}`);
  }
  if (input.probe.needsIncrementalSync && input.notifyDirtyIndex) {
    l1Lines.push(`Index sync needed (${input.probe.indexState}): ${input.probe.dirtyMountDirs.slice(0, 4).join(', ')}`);
  }
  const signalLine = buildSignalInstruction(input.signals);
  if (signalLine) l1Lines.push(signalLine);
  for (const hint of input.l1Hints ?? []) {
    if (hint.trim()) l1Lines.push(hint.trim());
  }

  const l0Text = input.l0Overview?.text
    ? truncateLinesToBudget(input.l0Overview.text.split('\n'), L0_HOOK_TOKEN_BUDGET).text
    : '';
  const l0Tokens = estimateHookTokens(l0Text);
  const remainingForL1 = Math.max(0, Math.min(L1_HOOK_TOKEN_BUDGET, TOTAL_HOOK_TOKEN_BUDGET - l0Tokens));
  const l1Bounded = truncateLinesToBudget(l1Lines, remainingForL1);

  if (!l1Bounded.text && !l0Text) {
    return { injectSteps: [], totalTokens: 0, l0Tokens: 0, l1Tokens: 0 };
  }
  if (!l1Bounded.text && l0Text) {
    return { injectSteps: [], totalTokens: 0, l0Tokens: 0, l1Tokens: 0 };
  }

  const sections = ['[PCOS Hook]', l1Bounded.text];
  if (l0Text) sections.push('Active L0 Invariants:', l0Text);
  let message = sections.join('\n');
  while (estimateHookTokens(message) > TOTAL_HOOK_TOKEN_BUDGET && message.includes('\n')) {
    message = message.slice(0, message.lastIndexOf('\n'));
  }
  return {
    injectSteps: [{ systemMessage: message }],
    totalTokens: estimateHookTokens(message),
    l0Tokens,
    l1Tokens: l1Bounded.tokens,
  };
}
