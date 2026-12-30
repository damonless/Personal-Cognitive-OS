import fs from 'node:fs';

export const TAIL_READ_BYTES = 128 * 1024;
export const HOOK_COOLDOWN_STEPS = 4;
export const MAX_HOOK_REMINDERS_PER_TURN = 1;

export type HookSignalKind =
  | 'explicit_preference'
  | 'ambiguous_preference'
  | 'verified_distillation_candidate'
  | 'none';

export interface TranscriptStep {
  readonly step_index?: number;
  readonly type?: string;
  readonly source?: string;
  readonly content?: string;
  readonly output?: string;
  readonly result?: string;
  readonly status?: string;
  readonly exit_code?: number;
  readonly tool_calls?: readonly Record<string, unknown>[];
}

export interface HookConversationState {
  lastRemindedStep: number;
  turnReminderCount: number;
  lastObservedUserStep: number;
  lastClearedStep: number;
  lastPalaceRoot?: string;
  recentFailureFingerprints?: Record<string, number>;
}

export interface CapturedSignalReport {
  readonly kind: HookSignalKind;
  readonly shouldInject: boolean;
  readonly reason: string;
  readonly latestStepIndex: number;
  readonly latestUserStepIndex: number;
  readonly lastPcosProposeStep: number;
  readonly editCountSincePropose: number;
  readonly hasCorrection: boolean;
  readonly hasErrorRecovery: boolean;
  readonly matchedPhrases: readonly string[];
}

const TECHNICAL_NOISE_RES: readonly RegExp[] = [
  /\b(?:sql|sqlite|fts5|database|db|hash|lookup|routing|markdown\s+ast)\s+tables?\b/gi,
  /\b(?:date|time|string|json|yaml|xml|csv|xlsx|file|log)\s+format(?:ting)?\b/gi,
  /\b(?:code|coding|lint|css|font|border)\s+styles?\b/gi,
];

const HEDGED_QUESTION_RE =
  /(?:[?？]\s*$|是不是|要不要|或许|也许|可能|好像|似乎|你觉得|请问|吗\s*$|呢\s*$|\b(?:should\s+we|could\s+we|maybe|perhaps|do\s+you\s+think|might\s+be\s+better)\b)/i;

const EXPLICIT_PREF_RE =
  /(?:(?:回复|输出|回答)(?:不要|别|禁止)(?:用|使用)?表格|以后(?:统一|都|一律|默认|请)?(?:用|使用|采用|保持|精简|别用|不用)[^\n，,。！？!?]{0,20}|(?:从现在开始|记住我的(?:偏好|要求|规则)|写进(?:个人)?偏好|不要再|别再|严禁再|永远不要)|\b(?:from\s+now\s+on|always\s+(?:prefer|use|reply|keep)|never\s+use|do\s+not\s+ever\s+use|don't\s+ever\s+use|stop\s+using|remember\s+my\s+preference)\b)/i;

const AMBIGUOUS_PREF_RE =
  /(?:太啰嗦|稍微精简|精简(?:一点|一些|一下)|写得太详细|读起来(?:有点)?(?:吃力|费劲)|尽量(?:少用|不用|别用)|倾向于|\b(?:too\s+verbose|a\s+bit\s+concise|more\s+concise|hard\s+to\s+read|try\s+to\s+avoid|i\s+(?:usually|generally)\s+prefer)\b)/i;

const FACTUAL_CORRECTION_RE =
  /(?:不对|错了|没改对|还是报错|还是不行|漏了|不一致|实测(?:发现|结果|显示)|重新核实|回退了|\b(?:that's\s+wrong|incorrect|still\s+broken|you\s+broke|regression|missed\s+a\s+case|confirmed\s+that)\b)/i;

const CMD_ERROR_RE =
  /(?:Command exited with code [1-9]|Traceback \(most recent call last\)|SyntaxError:|TypeError:|Error:)/i;
const RAW_ATTACHMENT_RE =
  /(?:[\\/](?:\.user_uploaded|documents|00-intake)[\\/][^\r\n"'`|;<>]*?\.(?:xlsx|xlsm|xls|pdf|docx|pptx|schdoc))(?=$|[\s"'`|;<>),\]}])/i;

const EDIT_TOOLS = new Set(['edit_file', 'write_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content']);
const PCOS_WRITE_TOOLS = new Set(['pcos_propose', 'pcos_curate', 'evo_propose', 'evo_compact']);

export function createDefaultHookConvState(): HookConversationState {
  return {
    lastRemindedStep: -999,
    turnReminderCount: 0,
    lastObservedUserStep: -1,
    lastClearedStep: -1,
  };
}

/**
 * Unwrap up to 2 levels of Antigravity double-JSON-encoded string arguments.
 */
export function normalizeTranscriptString(val: unknown): string {
  if (val === undefined || val === null) return '';
  let str = String(val).trim();
  for (let depth = 0; depth < 2; depth += 1) {
    if (str.length >= 2 && str.startsWith('"') && str.endsWith('"')) {
      try {
        const parsed = JSON.parse(str);
        if (typeof parsed === 'string') {
          str = parsed.trim();
          continue;
        }
      } catch {
        str = str.slice(1, -1).trim();
      }
    }
    break;
  }
  return str;
}

export function parseTranscriptObject(val: unknown): Record<string, unknown> {
  if (!val) return {};
  if (typeof val === 'object' && !Array.isArray(val)) return val as Record<string, unknown>;
  if (typeof val !== 'string') return {};
  let cur = val.trim();
  for (let depth = 0; depth < 2; depth += 1) {
    try {
      const parsed: unknown = JSON.parse(cur);
      if (typeof parsed === 'string') {
        cur = parsed.trim();
        continue;
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, unknown>;
      }
    } catch {
      return {};
    }
  }
  return {};
}

/**
 * Strip fenced code blocks and inline backticks in O(n) time without backtracking.
 */
export function stripCodeSpans(input: string): string {
  const out: string[] = [];
  let inFence = false;
  let fence = '';
  let inInline = false;
  for (let i = 0; i < input.length; i += 1) {
    const next3 = input.slice(i, i + 3);
    if (!inInline && (next3 === '```' || next3 === '~~~')) {
      if (!inFence) {
        inFence = true;
        fence = next3;
      } else if (next3 === fence) {
        inFence = false;
        fence = '';
      }
      out.push(' ');
      i += 2;
      continue;
    }
    const ch = input[i] ?? '';
    if (!inFence && ch === '`') {
      inInline = !inInline;
      out.push(' ');
      continue;
    }
    if (!inFence && !inInline) out.push(ch);
    else if (ch === '\n') out.push('\n');
  }
  let cleaned = out.join('');
  for (const re of TECHNICAL_NOISE_RES) cleaned = cleaned.replace(re, ' ');
  return cleaned;
}

/**
 * Read only the trailing bytes of a JSONL transcript for O(1) hook latency.
 */
export function readTranscriptTailSteps(transcriptPath: string, maxBytes: number = TAIL_READ_BYTES): TranscriptStep[] {
  if (!transcriptPath || !fs.existsSync(transcriptPath)) return [];
  const stat = fs.statSync(transcriptPath);
  if (!stat.isFile() || stat.size === 0) return [];
  const readSize = Math.min(stat.size, maxBytes);
  const startOffset = Math.max(0, stat.size - readSize);
  const fd = fs.openSync(transcriptPath, 'r');
  try {
    const buf = Buffer.alloc(readSize);
    fs.readSync(fd, buf, 0, readSize, startOffset);
    const lines = buf.toString('utf8').split(/\r?\n/);
    if (startOffset > 0 && lines.length > 1) lines.shift();
    const steps: TranscriptStep[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      try {
        steps.push(JSON.parse(trimmed) as TranscriptStep);
      } catch {}
    }
    return steps;
  } finally {
    fs.closeSync(fd);
  }
}

function classifyUserText(text: string): { kind: HookSignalKind; phrases: string[] } {
  const cleaned = stripCodeSpans(text);
  const isHedged = HEDGED_QUESTION_RE.test(cleaned);
  const explicit = EXPLICIT_PREF_RE.exec(cleaned);
  if (explicit) {
    return {
      kind: isHedged ? 'ambiguous_preference' : 'explicit_preference',
      phrases: [explicit[0].trim()],
    };
  }
  const ambiguous = AMBIGUOUS_PREF_RE.exec(cleaned);
  if (ambiguous) {
    return { kind: 'ambiguous_preference', phrases: [ambiguous[0].trim()] };
  }
  const factual = FACTUAL_CORRECTION_RE.exec(cleaned);
  if (factual) {
    return { kind: 'verified_distillation_candidate', phrases: [factual[0].trim()] };
  }
  return { kind: 'none', phrases: [] };
}

interface StepScanSummary {
  readonly latestStepIndex: number;
  readonly latestUserStepIndex: number;
  readonly latestUserContent: string;
  readonly userHadPriorModel: boolean;
  readonly lastProposeStep: number;
  readonly editCount: number;
  readonly hasErrorRecovery: boolean;
  readonly lastAttachmentStep: number;
}

function scanTranscriptSteps(steps: readonly TranscriptStep[], afterStep = -1): StepScanSummary {
  let latestStepIndex = steps.length > 0 ? steps.length - 1 : -1;
  let latestUserStepIndex = -1;
  let latestUserContent = '';
  let seenModelStep = false;
  let userHadPriorModel = false;
  let lastProposeStep = -1;
  let editCount = 0;
  let hasUnrecoveredErr = false;
  let hasErrorRecovery = false;
  let lastAttachmentStep = -1;

  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (!step) continue;
    const idx = typeof step.step_index === 'number' ? step.step_index : i;
    latestStepIndex = idx;
    if (step.type === 'PLANNER_RESPONSE' || step.source === 'MODEL') seenModelStep = true;
    if ((step.type === 'USER_INPUT' || step.source === 'USER_EXPLICIT') && step.source !== 'SYSTEM') {
      latestUserStepIndex = idx;
      latestUserContent = normalizeTranscriptString(step.content ?? '');
      userHadPriorModel = seenModelStep;
    }
    const toolCalls = Array.isArray(step.tool_calls) ? step.tool_calls : [];
    if (toolCalls.length > 0) seenModelStep = true;
    for (const tc of toolCalls) {
      const name = normalizeTranscriptString(tc['name'] ?? tc['tool_name'] ?? tc['ToolName']);
      const args = parseTranscriptObject(tc['arguments'] ?? tc['args'] ?? tc['Arguments']);
      const innerName = normalizeTranscriptString(args['ToolName'] ?? args['tool_name']);
      if (PCOS_WRITE_TOOLS.has(name) || PCOS_WRITE_TOOLS.has(innerName)) {
        lastProposeStep = idx;
        editCount = 0;
        hasUnrecoveredErr = false;
        hasErrorRecovery = false;
        lastAttachmentStep = -1;
        continue;
      }
      if (idx <= Math.max(afterStep, lastProposeStep)) continue;
      if (EDIT_TOOLS.has(name) || EDIT_TOOLS.has(innerName)) {
        editCount += 1;
      } else if (name === 'read_file' || innerName === 'read_file') {
        const rawPath = normalizeTranscriptString(args['Path'] ?? args['path'] ?? tc['arguments']);
        if (RAW_ATTACHMENT_RE.test(rawPath)) lastAttachmentStep = idx;
      } else if (name === 'run_command' || innerName === 'run_command') {
        const cmd = normalizeTranscriptString(args['CommandLine'] ?? args['command']);
        if (RAW_ATTACHMENT_RE.test(cmd)) lastAttachmentStep = idx;
        const out = normalizeTranscriptString(tc['output'] ?? tc['result'] ?? step.output);
        const failed = tc['status'] === 'ERROR' || (typeof tc['exit_code'] === 'number' && tc['exit_code'] !== 0) || CMD_ERROR_RE.test(out);
        if (failed) hasUnrecoveredErr = true;
        else if (hasUnrecoveredErr) {
          hasErrorRecovery = true;
          hasUnrecoveredErr = false;
        }
      }
    }
  }
  return {
    latestStepIndex,
    latestUserStepIndex,
    latestUserContent,
    userHadPriorModel,
    lastProposeStep,
    editCount,
    hasErrorRecovery,
    lastAttachmentStep,
  };
}

/**
 * Analyze tail transcript steps for bilingual preference directives and distillation triggers.
 */
export function captureTranscriptSignals(
  steps: readonly TranscriptStep[],
  convState: HookConversationState = createDefaultHookConvState()
): CapturedSignalReport {
  const scan = scanTranscriptSteps(steps, convState.lastClearedStep);
  const userSignal = scan.latestUserStepIndex > scan.lastProposeStep && scan.latestUserStepIndex > convState.lastClearedStep
    ? classifyUserText(scan.latestUserContent)
    : { kind: 'none' as HookSignalKind, phrases: [] };

  let kind: HookSignalKind = 'none';
  let reason = '';
  if (userSignal.kind === 'explicit_preference' || userSignal.kind === 'ambiguous_preference') {
    kind = userSignal.kind;
    reason = kind === 'explicit_preference' ? 'explicit_bilingual_preference' : 'ambiguous_preference_feedback';
  } else if ((userSignal.kind === 'verified_distillation_candidate' && scan.userHadPriorModel) || scan.hasErrorRecovery || scan.editCount >= 4) {
    kind = 'verified_distillation_candidate';
    reason = userSignal.kind === 'verified_distillation_candidate' ? 'factual_correction' : scan.hasErrorRecovery ? 'error_recovery' : 'unproposed_edits';
  } else if (scan.lastAttachmentStep > Math.max(convState.lastClearedStep, scan.lastProposeStep)) {
    kind = 'verified_distillation_candidate';
    reason = 'unstaged_raw_attachment';
  }

  const underCap = convState.turnReminderCount < MAX_HOOK_REMINDERS_PER_TURN;
  const cooldownOk = scan.latestStepIndex - convState.lastRemindedStep >= HOOK_COOLDOWN_STEPS;
  const isNewUserSignal = scan.latestUserStepIndex > convState.lastObservedUserStep && userSignal.kind !== 'none';

  return {
    kind,
    shouldInject: kind !== 'none' && underCap && (isNewUserSignal || cooldownOk),
    reason,
    latestStepIndex: scan.latestStepIndex,
    latestUserStepIndex: scan.latestUserStepIndex,
    lastPcosProposeStep: scan.lastProposeStep,
    editCountSincePropose: scan.editCount,
    hasCorrection: userSignal.kind !== 'none',
    hasErrorRecovery: scan.hasErrorRecovery,
    matchedPhrases: userSignal.phrases,
  };
}
