import type {
  CorrectionAction,
  CorrectionCategory,
  CorrectionIntent,
  CorrectionSignalResult,
  DetectedLanguage,
} from './types.js';

interface PatternRule {
  readonly category: CorrectionCategory;
  readonly re: RegExp;
}

const TECHNICAL_NOISE_RES: readonly RegExp[] = [
  /\b(?:sql|mysql|postgres|sqlite|fts5|database|db|hash|lookup|routing|pivot|symbol|virtual|data|html|css|dom|markdown\s+ast)\s+tables?\b/gi,
  /\b(?:date|time|string|number|json|yaml|xml|csv|xlsx|file|log|wire|packet|binary|url|iso|clang|prettier|eslint)\s+format(?:ting)?\b/gi,
  /\b(?:code|coding|lint|css|font|border)\s+styles?\b/gi,
  /(?:数据库|数据表|哈希|路由|符号|虚拟|多维|电子|SQL|HTML|CSS|Excel|FTS5)[^\n。！？；;,.]{0,6}(?:表格|表结构|格式|排版)/gi,
  /(?:日期|时间|字符串|报文|文件|日志|JSON|YAML|XML|CSV|编码)[^\n。！？；;,.]{0,4}格式/gi,
];

const HEDGED_OR_QUESTION_RE =
  /(?:[?？]\s*$|是不是|要不要|要不|或许|也许|可能|大概|好像|似乎|你觉得|请问|吗\s*$|呢\s*$|合适吗|比较好\s*$|\b(?:should\s+we|could\s+we|would\s+it\s+be|maybe|perhaps|what\s+if|do\s+you\s+think|i\s+wonder\s+if|might\s+be\s+better)\b)/i;

const EXPLICIT_DIRECTIVE_RULES: readonly PatternRule[] = [
  {
    category: 'style',
    re: /(?:回复|输出|回答)(?:不要|别|禁止)(?:用|使用)?表格|以后(?:统一|都|一律|默认|请)?(?:用|使用|采用|保持|精简|别用|不用)[^\n，,。！？!?]{0,20}|(?:always\s+(?:prefer|reply|keep|write)\s+(?:concisely|bullet|plain|short)|(?:never|do\s+not\s+ever|don't\s+ever|stop)\s+(?:use|using)\s+(?:markdown\s+)?tables?)/i,
  },
  {
    category: 'workflow',
    re: /(?:从现在开始|接下来统一|全局默认|记住我的(?:偏好|要求|习惯|规则)|写进(?:个人)?偏好|记入(?:个人)?偏好|以后都按这个流程|以后都这样|每次写周报|汇报标准|\b(?:from\s+now\s+on|going\s+forward|in\s+all\s+future\s+(?:replies|sessions|tasks)|remember\s+my\s+(?:preference|requirement|rule|habit)|save\s+this\s+preference|my\s+standing\s+rule\s+is|always\s+follow\s+this\s+workflow)\b)/i,
  },
  {
    category: 'tooling_preference',
    re: /(?:以后(?:统一|都|一律|默认)|统一采用|默认使用|一律使用|不要再|别再|严禁再|永远不要|绝对不要|禁止(?:再|使用)?)[^\n，,。！？!?]{0,20}|(?:\b(?:always\s+(?:prefer|use)|never\s+use|do\s+not\s+ever\s+use|don't\s+ever\s+use|stop\s+using|default\s+to\s+using|by\s+default\s+use)\b)/i,
  },
];

const AMBIGUOUS_PREFERENCE_RULES: readonly PatternRule[] = [
  {
    category: 'style',
    re: /(?:太啰嗦|稍微精简|精简(?:一点|一些|一下|回复|回答)|写得太详细|大白话|读起来(?:有点)?(?:吃力|费劲)|看(?:起来)?(?:吃力|费劲)|不太美观|换个排版|\b(?:too\s+verbose|(?:a\s+bit|more|keep\s+this)\s+concise|reply\s+concisely|in\s+plain\s+language|hard\s+to\s+read|prefer\s+bullet\s+points)\b)/i,
  },
  {
    category: 'tooling_preference',
    re: /(?:尽量(?:少用|不用|别用)|最好(?:别|不要)|我一般(?:比较)?喜欢|倾向于|\b(?:try\s+to\s+avoid|i\s+(?:usually|kinda|generally)\s+(?:like|prefer)|i\s+lean\s+towards)\b)/i,
  },
];

const PERSONAL_NOTE_RULE: PatternRule = {
  category: 'personal_note',
  re: /(?:记住这个经验|踩过的坑|个人备忘|个人经验|\b(?:lesson\s+learned|note\s+to\s+self|remember\s+this\s+lesson)\b)/i,
};

const FACTUAL_CORRECTION_RULE: PatternRule = {
  category: 'bug_or_fact',
  re: /(?:不对|错了|没改对|还是报错|还是不行|漏了|不一致|实测(?:发现|结果|显示)|实际(?:运行|测试)|重新核实|你搞混了|回退了|\b(?:that's\s+wrong|that\s+is\s+(?:wrong|incorrect)|still\s+broken|you\s+broke|regression|missed\s+a\s+case|doesn't\s+match|does\s+not\s+match|in\s+fact,|confirmed\s+that)\b)/i,
};

/**
 * Strip fenced code blocks and inline backticks in linear O(n) time without backtracking.
 */
function stripBacktickSpans(input: string): string {
  const out: string[] = [];
  let i = 0;
  let inFence = false;
  let fenceChar = '';
  let inInline = false;

  while (i < input.length) {
    const ch = input[i] ?? '';
    const next3 = input.slice(i, i + 3);
    if (!inInline && (next3 === '```' || next3 === '~~~')) {
      if (!inFence) {
        inFence = true;
        fenceChar = next3;
      } else if (next3 === fenceChar) {
        inFence = false;
        fenceChar = '';
      }
      out.push(' ');
      i += 3;
      continue;
    }
    if (!inFence && ch === '`') {
      inInline = !inInline;
      out.push(' ');
      i += 1;
      continue;
    }
    if (inFence || inInline) {
      if (ch === '\n') out.push('\n');
      i += 1;
      continue;
    }
    out.push(ch);
    i += 1;
  }
  return out.join('');
}

export function stripCodeAndTechnicalNoise(raw: string): string {
  let cleaned = stripBacktickSpans(raw);
  for (const re of TECHNICAL_NOISE_RES) {
    cleaned = cleaned.replace(re, ' ');
  }
  return cleaned;
}

function detectLanguage(text: string): DetectedLanguage {
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const enWords = (text.match(/\b[A-Za-z]{2,}\b/g) ?? []).length;
  if (cjkCount >= 3 && enWords >= 3) return 'mixed';
  if (cjkCount > 0) return 'zh';
  return 'en';
}

function scanClauses(clauses: readonly string[]): {
  hasUnhedgedExplicit: boolean;
  hasHedgedExplicit: boolean;
  hasAmbiguous: boolean;
  hasFactual: boolean;
  hasPersonalNote: boolean;
  categories: Set<CorrectionCategory>;
  matchedPhrases: string[];
} {
  let hasUnhedgedExplicit = false;
  let hasHedgedExplicit = false;
  let hasAmbiguous = false;
  let hasFactual = false;
  let hasPersonalNote = false;
  const categories = new Set<CorrectionCategory>();
  const matchedPhrases: string[] = [];

  for (const rawClause of clauses) {
    const clause = rawClause.trim();
    if (!clause) continue;
    const isHedged = HEDGED_OR_QUESTION_RE.test(clause);

    for (const rule of EXPLICIT_DIRECTIVE_RULES) {
      const m = rule.re.exec(clause);
      if (!m) continue;
      categories.add(rule.category);
      matchedPhrases.push(m[0].trim());
      if (isHedged) hasHedgedExplicit = true;
      else hasUnhedgedExplicit = true;
    }

    for (const rule of AMBIGUOUS_PREFERENCE_RULES) {
      const m = rule.re.exec(clause);
      if (!m) continue;
      categories.add(rule.category);
      matchedPhrases.push(m[0].trim());
      hasAmbiguous = true;
    }

    const noteMatch = PERSONAL_NOTE_RULE.re.exec(clause);
    if (noteMatch) {
      categories.add(PERSONAL_NOTE_RULE.category);
      matchedPhrases.push(noteMatch[0].trim());
      hasPersonalNote = true;
    }

    const factMatch = FACTUAL_CORRECTION_RULE.re.exec(clause);
    if (factMatch) {
      categories.add(FACTUAL_CORRECTION_RULE.category);
      matchedPhrases.push(factMatch[0].trim());
      hasFactual = true;
    }
  }

  return {
    hasUnhedgedExplicit,
    hasHedgedExplicit,
    hasAmbiguous,
    hasFactual,
    hasPersonalNote,
    categories,
    matchedPhrases: [...new Set(matchedPhrases)],
  };
}

function resolveIntentAndAction(scan: ReturnType<typeof scanClauses>): {
  intent: CorrectionIntent;
  action: CorrectionAction;
} {
  if (scan.hasUnhedgedExplicit) {
    return { intent: 'explicit_directive', action: 'write_preference_now' };
  }
  if (scan.hasHedgedExplicit || scan.hasAmbiguous) {
    return { intent: 'ambiguous_inference', action: 'ask_clarification' };
  }
  if (scan.hasFactual || scan.hasPersonalNote) {
    return { intent: 'factual_correction', action: 'verify_and_distill' };
  }
  return { intent: 'none', action: 'none' };
}

/**
 * Build a PCOS-native bilingual guidance hint for downstream hooks and MCP callers.
 */
export function buildCorrectionGuidanceHint(
  intent: CorrectionIntent,
  language: DetectedLanguage
): string {
  const isZh = language !== 'en';
  if (intent === 'explicit_directive') {
    return isZh
      ? '检测到明确个人偏好指令：可通过 pcos_propose(source_channel: "explicit_preference") 即时写入 10-Self/ 并支持 1 秒 undo-pref 撤销。'
      : 'Explicit personal preference detected: write to 10-Self/ via pcos_propose(source_channel: "explicit_preference") with 1s undo-pref support.';
  }
  if (intent === 'ambiguous_inference') {
    return isZh
      ? '检测到模糊或试探性偏好反馈：请先向用户确认是否为长期通用偏好，再写入 10-Self/。'
      : 'Ambiguous or hedged preference feedback detected: ask the user to confirm before writing to 10-Self/.';
  }
  if (intent === 'factual_correction') {
    return isZh
      ? '检测到事实/代码纠偏或个人经验信号：请核实根因后通过 pcos_propose(source_channel: "verified_code_memory" | "ai_distilled") 沉淀。'
      : 'Factual correction or lesson detected: verify root cause before distilling via pcos_propose.';
  }
  return '';
}

/**
 * Detect bilingual (ZH/EN) correction and preference signals while distinguishing
 * unhedged explicit directives from hedged/ambiguous feedback and code-context noise.
 */
export function detectCorrectionSignals(rawText: string): CorrectionSignalResult {
  if (!rawText || typeof rawText !== 'string') {
    return {
      intent: 'none',
      recommended_action: 'none',
      categories: [],
      language: 'en',
      matched_phrases: [],
      should_write_preference_immediately: false,
      should_ask_before_write: false,
      hint_message: '',
    };
  }

  const cleaned = stripCodeAndTechnicalNoise(rawText);
  const language = detectLanguage(cleaned);
  const clauses = cleaned.split(/[。！？!?\n；;]+/);
  const scan = scanClauses(clauses);
  const { intent, action } = resolveIntentAndAction(scan);

  return {
    intent,
    recommended_action: action,
    categories: [...scan.categories],
    language,
    matched_phrases: scan.matchedPhrases,
    should_write_preference_immediately: intent === 'explicit_directive',
    should_ask_before_write: intent === 'ambiguous_inference',
    hint_message: buildCorrectionGuidanceHint(intent, language),
  };
}
