import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { evaluatePreToolUseCommandGuard } from './command-guard.js';
import { composeHookInjection, loadL0PalaceOverview } from './context-injector.js';
import { probePalaceLazy } from './lazy-probe.js';
import {
  captureTranscriptSignals,
  createDefaultHookConvState,
  readTranscriptTailSteps,
  type HookConversationState,
} from './signal-capture.js';

export type HookEventName = 'PreInvocation' | 'Stop' | 'PreToolUse' | 'PostToolUseFailure';
const HOOK_EVENTS = new Set<HookEventName>(['PreInvocation', 'Stop', 'PreToolUse', 'PostToolUseFailure']);

export interface HookRuntimeOptions {
  readonly statePath?: string;
  readonly palaceRoot?: string | null;
  readonly notifyDirtyIndex?: boolean;
  readonly includeL0Overview?: boolean;
  readonly activeMountIds?: readonly string[];
  readonly cwd?: string;
  readonly allowGitPush?: boolean;
}

export type HookOutputPayload =
  | { readonly decision: 'allow' }
  | { readonly decision: 'block'; readonly reason: string }
  | { readonly injectSteps?: readonly { readonly systemMessage: string }[] };

function isBoundaryDir(dirPath: string): boolean {
  const norm = path.resolve(dirPath).toLowerCase();
  return norm === path.resolve(os.homedir()).toLowerCase() || norm === path.resolve(os.tmpdir()).toLowerCase();
}

function findNearestPalaceRoot(startDir: string): string | null {
  let cursor = path.resolve(startDir);
  try {
    if (fs.existsSync(cursor) && fs.statSync(cursor).isFile()) cursor = path.dirname(cursor);
  } catch {
    return null;
  }
  for (let depth = 0; depth < 24; depth += 1) {
    if (isBoundaryDir(cursor)) return null;
    if (fs.existsSync(path.join(cursor, 'palace.yaml'))) return cursor;
    const parent = path.dirname(cursor);
    if (parent === cursor) return null;
    cursor = parent;
  }
  return null;
}

/**
 * Resolve the active PCOS palace root from hook payload, `PCOS_PALACE_ROOT`, or upward `palace.yaml` lookup.
 */
export function resolveHookPalaceRoot(
  payload: Record<string, unknown>,
  env: NodeJS.ProcessEnv = process.env
): string | null {
  const direct = payload['palaceRoot'] ?? payload['palace_root'] ?? env['PCOS_PALACE_ROOT'];
  if (typeof direct === 'string' && direct.trim()) {
    const resolved = path.resolve(direct.trim());
    return fs.existsSync(resolved) ? resolved : null;
  }
  const candidates: string[] = [];
  for (const key of ['workspacePaths', 'workspace_paths']) {
    const list = payload[key];
    if (Array.isArray(list)) {
      for (const item of list) if (typeof item === 'string' && item.trim()) candidates.push(item);
    }
  }
  for (const key of ['workspace', 'workspaceRoot', 'workspace_root', 'cwd']) {
    const val = payload[key];
    if (typeof val === 'string' && val.trim()) candidates.push(val);
  }
  for (const cand of candidates) {
    const found = findNearestPalaceRoot(cand);
    if (found) return found;
  }
  return null;
}

function resolvePayloadActiveMountIds(
  payload: Record<string, unknown>,
  options?: HookRuntimeOptions
): readonly string[] | undefined {
  if (options?.activeMountIds !== undefined) return options.activeMountIds;
  const raw = payload['activeMountIds'] ?? payload['active_mount_ids'];
  if (!Array.isArray(raw)) return undefined;
  return raw.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

function resolveStatePath(conversationId: string, overridePath?: string): string {
  if (overridePath) return path.resolve(overridePath);
  const envPath = process.env['PCOS_HOOK_STATE_PATH'];
  if (envPath?.trim()) return path.resolve(envPath.trim());
  const convHash = createHash('sha1').update(conversationId).digest('hex').slice(0, 10);
  return path.join(os.tmpdir(), `pcos-agy-hook-state-${convHash}.json`);
}

function loadHookConvState(statePath: string, conversationId: string): HookConversationState {
  try {
    if (!fs.existsSync(statePath)) return createDefaultHookConvState();
    const raw = fs.readFileSync(statePath, 'utf8').replace(/^\uFEFF/, '').trim();
    if (!raw) return createDefaultHookConvState();
    const parsed = JSON.parse(raw) as Record<string, Partial<HookConversationState>>;
    const entry = parsed[conversationId];
    return { ...createDefaultHookConvState(), ...(entry ?? {}) };
  } catch {
    return createDefaultHookConvState();
  }
}

function saveHookConvState(statePath: string, conversationId: string, state: HookConversationState): void {
  try {
    fs.mkdirSync(path.dirname(statePath), { recursive: true });
    let disk: Record<string, HookConversationState> = {};
    if (fs.existsSync(statePath)) {
      try {
        const raw = fs.readFileSync(statePath, 'utf8').replace(/^\uFEFF/, '').trim();
        if (raw) disk = JSON.parse(raw) as Record<string, HookConversationState>;
      } catch {}
    }
    disk[conversationId] = state;
    const tmp = `${statePath}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(disk), 'utf8');
    fs.renameSync(tmp, statePath);
  } catch {}
}

/**
 * Execute Antigravity hook logic (`PreInvocation`, `Stop`, `PreToolUse`, `PostToolUseFailure`).
 */
export async function handleHookInvocation(
  event: HookEventName,
  payload: Record<string, unknown>,
  options?: HookRuntimeOptions
): Promise<HookOutputPayload> {
  try {
    if (event === 'PreToolUse') {
      const verdict = evaluatePreToolUseCommandGuard(payload, {
        ...(options?.cwd !== undefined ? { cwd: options.cwd } : {}),
        ...(options?.allowGitPush !== undefined ? { allowGitPush: options.allowGitPush } : {}),
      });
      return verdict.blocked ? { decision: 'block', reason: verdict.reason } : {};
    }
    if (event === 'PostToolUseFailure') {
      return {};
    }
    const conversationId = String(payload['conversationId'] ?? payload['conversation_id'] ?? 'default').trim() || 'default';
    const statePath = resolveStatePath(conversationId, options?.statePath);
    const convState = loadHookConvState(statePath, conversationId);

    if (event === 'Stop') {
      convState.turnReminderCount = 0;
      convState.lastClearedStep = Math.max(
        convState.lastClearedStep,
        convState.lastObservedUserStep,
        convState.lastRemindedStep
      );
      saveHookConvState(statePath, conversationId, convState);
      return { decision: 'allow' };
    }

    const palaceRoot = options?.palaceRoot !== undefined ? options.palaceRoot : resolveHookPalaceRoot(payload);
    const normPalace = palaceRoot ? path.resolve(palaceRoot).toLowerCase() : '';
    if (normPalace && convState.lastPalaceRoot !== normPalace) {
      convState.turnReminderCount = 0;
      convState.lastRemindedStep = -999;
    }
    if (normPalace) convState.lastPalaceRoot = normPalace;
    const probe = await probePalaceLazy(palaceRoot);
    const transcriptPath = String(payload['transcriptPath'] ?? payload['transcript_path'] ?? '').trim();
    const steps = readTranscriptTailSteps(transcriptPath);
    let rawSignals = captureTranscriptSignals(steps, convState);
    if (rawSignals.latestUserStepIndex > convState.lastObservedUserStep) {
      convState.lastObservedUserStep = rawSignals.latestUserStepIndex;
      const hadPriorReminders = convState.turnReminderCount > 0;
      convState.turnReminderCount = 0;
      if (hadPriorReminders) {
        rawSignals = captureTranscriptSignals(steps, convState);
      }
    }
    const isReadOnlySubagent =
      payload['readOnly'] === true ||
      payload['enableWriteTools'] === false ||
      /research|audit|review|readonly|read-only/i.test(String(payload['subagentRole'] ?? payload['role'] ?? ''));
    const signals = isReadOnlySubagent ? { ...rawSignals, shouldInject: false } : rawSignals;
    const invocationNum = typeof payload['invocationNum'] === 'number' ? payload['invocationNum'] : undefined;
    const allowMidTurnAttachment =
      signals.shouldInject &&
      signals.reason === 'unstaged_raw_attachment' &&
      convState.turnReminderCount === 0;
    if (invocationNum !== undefined && invocationNum > 0 && !allowMidTurnAttachment) {
      saveHookConvState(statePath, conversationId, convState);
      return {};
    }

    const effectiveProbe = isReadOnlySubagent ? { ...probe, incomingCount: 0, incomingFiles: [] } : probe;
    const activeMountIds = resolvePayloadActiveMountIds(payload, options);
    const composed = composeHookInjection({
      probe: effectiveProbe,
      signals,
      l0Overview: options?.includeL0Overview
        ? loadL0PalaceOverview(palaceRoot, {
            ring0Only: true,
            ...(activeMountIds !== undefined ? { activeMountIds } : {}),
          })
        : null,
      notifyDirtyIndex: options?.notifyDirtyIndex ?? false,
    });
    const inboxAlreadyReminded = !signals.shouldInject && convState.turnReminderCount > 0;
    if (inboxAlreadyReminded) {
      saveHookConvState(statePath, conversationId, convState);
      return {};
    }
    if (composed.injectSteps.length > 0) {
      convState.lastRemindedStep = Math.max(signals.latestStepIndex, signals.latestUserStepIndex);
      convState.turnReminderCount += 1;
    }
    saveHookConvState(statePath, conversationId, convState);
    return composed.injectSteps.length > 0 ? { injectSteps: composed.injectSteps } : {};
  } catch {
    return event === 'Stop' ? { decision: 'allow' } : {};
  }
}

async function readStdinJson(timeoutMs = 200): Promise<Record<string, unknown>> {
  try {
    if (process.stdin.isTTY) return {};
  } catch {}
  return new Promise((resolve) => {
    let raw = '';
    let done = false;
    const finish = (text: string): void => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        const cleaned = text.replace(/^\uFEFF/, '').trim();
        resolve(cleaned ? (JSON.parse(cleaned) as Record<string, unknown>) : {});
      } catch {
        resolve({});
      }
    };
    const timer = setTimeout(() => finish(raw), timeoutMs);
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk) => {
      raw += String(chunk);
    });
    process.stdin.on('end', () => finish(raw));
    process.stdin.on('error', () => finish(''));
    process.stdin.resume();
  });
}

async function runHookSelfTest(): Promise<number> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-hook-selftest-'));
  try {
    const incoming = path.join(tmpDir, '05-Inbox', 'incoming');
    fs.mkdirSync(incoming, { recursive: true });
    fs.writeFileSync(path.join(incoming, 'capture.md'), '# Note\n', 'utf8');
    const probe = await probePalaceLazy(tmpDir, { bypassCache: true });
    if (probe.incomingCount !== 1 || probe.incomingFiles[0] !== 'capture.md') {
      throw new Error(`Lazy probe self-test failed: ${JSON.stringify(probe)}`);
    }
    const statePath = path.join(tmpDir, 'hook-state.json');
    const pre = await handleHookInvocation('PreInvocation', { palaceRoot: tmpDir, conversationId: 'self-test' }, { statePath });
    const stop = await handleHookInvocation('Stop', { conversationId: 'self-test' }, { statePath });
    const blockRes = await handleHookInvocation('PreToolUse', { tool_name: 'bash', tool_input: { command: 'git commit --no-verify -m "x"' } });
    const allowRes = await handleHookInvocation('PreToolUse', { tool_name: 'bash', tool_input: { command: 'git status' } });
    if (
      !('injectSteps' in pre) ||
      !('decision' in stop) || stop.decision !== 'allow' ||
      !('decision' in blockRes) || blockRes.decision !== 'block' ||
      'decision' in allowRes
    ) {
      throw new Error('Hook invocation self-test failed');
    }
    process.stdout.write(`pcos-antigravity-hook --self-test passed (${probe.elapsedMs.toFixed(2)}ms).\n`);
    return 0;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function parsePalaceArg(argv: readonly string[]): string | undefined {
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--palace' && argv[i + 1]) return path.resolve(argv[i + 1]!);
    if (argv[i]?.startsWith('--palace=')) return path.resolve(argv[i]!.slice('--palace='.length));
  }
  return undefined;
}

function parseHookEventArg(argv: readonly string[], payload: Record<string, unknown>): HookEventName {
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]!;
    if (arg === '--palace') { i += 1; continue; }
    if (arg.startsWith('-')) continue;
    if (HOOK_EVENTS.has(arg as HookEventName)) return arg as HookEventName;
  }
  const fromPayload = payload['hook_event_name'] ?? payload['hookEventName'] ?? payload['event'];
  if (typeof fromPayload === 'string' && HOOK_EVENTS.has(fromPayload as HookEventName)) {
    return fromPayload as HookEventName;
  }
  return 'PreInvocation';
}

export async function runHookCli(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  if (argv.includes('--help') || argv.includes('-h') || argv[0] === 'help') {
    process.stdout.write('Usage: pcos-antigravity-hook [PreInvocation|Stop|PreToolUse|PostToolUseFailure] [--palace <dir>] [--allow-git-push] [--self-test] [--help]\n');
    return 0;
  }
  if (argv.includes('--self-test')) {
    return runHookSelfTest();
  }
  const payload = await readStdinJson();
  const event = parseHookEventArg(argv, payload);
  const explicitPalace = parsePalaceArg(argv);
  const allowGitPush = argv.includes('--allow-git-push');
  const opts: HookRuntimeOptions | undefined =
    explicitPalace !== undefined || allowGitPush
      ? {
          ...(explicitPalace !== undefined ? { palaceRoot: explicitPalace } : {}),
          ...(allowGitPush ? { allowGitPush: true } : {}),
        }
      : undefined;
  const output = await handleHookInvocation(event, payload, opts);
  process.stdout.write(`${JSON.stringify(output)}\n`);
  return 0;
}
