import type { CoreFrontmatter } from '@pcos/contracts';

export type Gate1_5ViolationCode =
  | 'ERR_SCOPE_TOO_NARROW'
  | 'ERR_POINT_BUG_CASE_LOG'
  | 'ERR_RULE_CONTAINS_DOMAIN_NUMBERS'
  | 'ERR_RULE_COUPLED_TO_IDENTIFIERS'
  | 'ERR_CONCRETE_PRODUCT_MODEL';

export interface Gate1_5Violation {
  readonly code: Gate1_5ViolationCode;
  readonly message: string;
  readonly details?: readonly string[];
}

const CASE_ANCHOR_HEADING_RE = /(?:Case Anchors?|反例锚点|典型反例|反例案例|Case Examples?)/i;
const CASE_ANCHOR_LINE_RE =
  /^\s*(?:[-*>]+\s*)?(?:\*\*)?(?:Case Anchors?|反例锚点|典型反例|反例案例|[^:：\n]{0,8}反例锚点)(?:\*\*)?\s*[:：]/i;

export function stripCaseAnchorLines(text: string): string {
  const result: string[] = [];
  let inAnchorSection = false;
  let anchorHeadingLevel = 0;
  for (const line of text.split(/\r?\n/)) {
    const h = line.match(/^(#{1,6})\s+(.*)$/);
    if (h && h[1] && h[2] !== undefined) {
      const level = h[1].length;
      if (CASE_ANCHOR_HEADING_RE.test(h[2])) {
        inAnchorSection = true;
        anchorHeadingLevel = level;
        continue;
      }
      if (inAnchorSection && level <= anchorHeadingLevel) inAnchorSection = false;
    }
    if (inAnchorSection || CASE_ANCHOR_LINE_RE.test(line)) continue;
    result.push(line);
  }
  return result.join('\n');
}

export function detectConcreteProductModels(text: string): string[] {
  const found = new Set<string>();
  const patterns = [
    /\b\d{1,3}(?:-\d{1,3})?K(?:U|VA|-UPS|-INV)\b/g,
    /\b(?:UPS|INV|PCS|ESS|BMS|MPPT|OBC|DCDC|PDU)-[A-Z0-9]{2,}(?:-[A-Z0-9]+)*\b/g,
    /\b(?:EmployerKB|STM32[FGHWLU]\d{3}[A-Z0-9]*|TMS320F28\d{2,4}[A-Z0-9]*|DSP28\d{2,3})\b/g,
  ];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) found.add(m[0].trim());
  }
  return [...found];
}

export function detectDomainNumbersInRule(text: string): {
  readonly thresholds: readonly string[];
  readonly intervals: readonly string[];
} {
  const thresholds = new Set<string>();
  const intervals = new Set<string>();
  const unitRe =
    /(?<!\b(?:[Ss]tep|[Rr]ule|[Oo]ption|[Ii]tem|[Ss]ection|[Pp]art|[Pp]hase)\s*)\b\d+(?:\.\d+)?(?:A\b|\s*(?:k?V|mV|mA|kA|Amps?|Amperes?|k?W|kVA|Hz|kHz|MHz|Ohm|degC|℃|%SOC)\b)/g;
  const hungarianCmpRe =
    /\b(?:w|dw|u8|u16|u32|s16|s32|i16|i32|b|f|cb|st|en)[A-Z][A-Za-z0-9_]*\s*(?:==|!=|>=|<=|>|<|=)\s*[-+]?\d+(?:\.\d+)?\b/g;
  const intervalRe = /\[[-+]?\d+(?:\.\d+)?\s*[A-Za-z%]*\s*,\s*[-+]?\d+(?:\.\d+)?\s*[A-Za-z%]*[)\]]/g;

  for (const m of text.matchAll(unitRe)) thresholds.add(m[0].trim());
  for (const m of text.matchAll(hungarianCmpRe)) thresholds.add(m[0].trim());
  for (const m of text.matchAll(intervalRe)) intervals.add(m[0].trim());
  return { thresholds: [...thresholds], intervals: [...intervals] };
}

const ALLOWED_META_IDENTIFIERS = new Set([
  'pcos_search',
  'pcos_inspect',
  'pcos_run',
  'pcos_propose',
  'pcos_curate',
  'doc_key',
  'mount_id',
  'rel_path',
  'expected_sha256',
  'policy_level',
  'asset_refs',
  'code_anchors',
  'source_channel',
  'owner_override',
  'GatePipeline',
  'HostAdapter',
  'PalaceFs',
  'TelemetryDb',
  'TypeScript',
  'JavaScript',
  'PowerShell',
  'Markdown',
  'SQLite',
  'NodeJS',
  'Antigravity',
]);

const STDLIB_ROOT_RECEIVERS = new Set([
  'Object',
  'Array',
  'Promise',
  'JSON',
  'Math',
  'Number',
  'String',
  'Boolean',
  'RegExp',
  'Date',
  'Error',
  'Map',
  'Set',
  'Buffer',
  'URL',
  'console',
  'process',
  'fs',
  'path',
  'os',
  'crypto',
]);

const CODE_EXT_RE =
  /\.(?:c|h|cpp|hpp|cs|ts|tsx|js|jsx|mjs|cjs|py|sh|ps1|json|md|mdc|yml|yaml|toml|sql|txt|html|css)$/i;

export function detectCoupledIdentifiersInRule(text: string): {
  readonly strongSymbols: readonly string[];
  readonly backtickSymbols: readonly string[];
} {
  const strongSymbols = new Set<string>();
  const backtickSymbols = new Set<string>();
  const hungarianRe = /\b(?:w|dw|u8|u16|u32|s16|s32|i16|i32|f|cb|st|en|g_|s_)[A-Z][A-Za-z0-9_]{2,}\b/g;
  const boolHungarianRe = /\bb[A-Z][a-z]+[A-Z][A-Za-z0-9_]*\b/g;
  const macroRe = /\b[A-Z][A-Z0-9]+(?:_[A-Z0-9]+){2,}\b/g;

  for (const m of text.matchAll(hungarianRe)) strongSymbols.add(m[0]);
  for (const m of text.matchAll(boolHungarianRe)) strongSymbols.add(m[0]);
  for (const m of text.matchAll(macroRe)) {
    if (!/^(?:PCOS_|ERR_|NODE_|AST_|MCP_|CLI_|L0_|L1_|L2_|SSOT_|SOP_|FTS5_|JSON_|UTF_|SQLITE_)/.test(m[0])) {
      strongSymbols.add(m[0]);
    }
  }
  for (const m of text.matchAll(/`([A-Za-z_][A-Za-z0-9_.]*\(\))`/g)) {
    const call = m[1] ?? '';
    const root = call.includes('.') ? (call.split('.')[0] ?? '') : '';
    if (!/^(?:pcos_|process\.|fs\.|path\.|os\.)/i.test(call) && (!root || !STDLIB_ROOT_RECEIVERS.has(root))) {
      backtickSymbols.add(call);
    }
  }
  for (const m of text.matchAll(/`([A-Za-z_][A-Za-z0-9_.]{2,})`/g)) {
    const ident = m[1] ?? '';
    if (ALLOWED_META_IDENTIFIERS.has(ident) || CODE_EXT_RE.test(ident)) continue;
    if (/^(?:pcos_|process\.|fs\.|path\.|os\.)/i.test(ident)) continue;
    const root = ident.includes('.') ? (ident.split('.')[0] ?? '') : '';
    if (root && STDLIB_ROOT_RECEIVERS.has(root)) continue;
    if (/[a-z0-9][A-Z]/.test(ident) || /^[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]+$/.test(ident) || ident.includes('.')) {
      backtickSymbols.add(ident);
    }
  }
  return { strongSymbols: [...strongSymbols], backtickSymbols: [...backtickSymbols] };
}

function getScopeGlob(frontmatter: CoreFrontmatter): string | undefined {
  for (const fields of Object.values(frontmatter.ext ?? {})) {
    const raw = fields['scope_glob'];
    if (typeof raw === 'string' && raw.trim()) return raw.trim();
  }
  return undefined;
}

export function auditGate1_5(input: {
  readonly frontmatter: CoreFrontmatter;
  readonly body: string;
  readonly targetZone: string;
  readonly isKitTarget?: boolean;
}): Gate1_5Violation[] {
  const violations: Gate1_5Violation[] = [];
  const id = input.frontmatter.id;
  const auditedText = stripCaseAnchorLines(`${input.frontmatter.title}\n${input.frontmatter.summary}\n${input.body}`);

  const scopeGlob = getScopeGlob(input.frontmatter);
  if (scopeGlob && scopeGlob !== '**/*' && !/[*?[\]{}]/.test(scopeGlob)) {
    violations.push({
      code: 'ERR_SCOPE_TOO_NARROW',
      message: `Scope "${scopeGlob}" targets a single literal file without glob wildcards`,
    });
  }

  const isPointBugLog =
    input.frontmatter.type === 'memory' ||
    /-(?:bug|defect|hotfix|crash)$/i.test(id) ||
    /\b(?:fixed in commit|root cause in commit|regression in commit)\s+[0-9a-f]{7,40}\b/i.test(auditedText) ||
    /\b[0-9a-f]{7,40}\s+(?:fix|feat|chore|refactor|docs|test|hotfix|revert)\b/i.test(auditedText);
  if (isPointBugLog) {
    violations.push({
      code: 'ERR_POINT_BUG_CASE_LOG',
      message: `Card "${id}" looks like a point-bug case log; store in Ring 3 70-Projects/<slug>/memories/ instead`,
    });
  }

  const models = detectConcreteProductModels(auditedText);
  if (models.length >= 1) {
    violations.push({
      code: 'ERR_CONCRETE_PRODUCT_MODEL',
      message: `Gate 1.5 blocked concrete product model(s): ${models.slice(0, 4).join(', ')}`,
      details: models,
    });
  }

  const { thresholds, intervals } = detectDomainNumbersInRule(auditedText);
  if (thresholds.length >= 1 || intervals.length >= 2) {
    const details = [...thresholds, ...intervals];
    violations.push({
      code: 'ERR_RULE_CONTAINS_DOMAIN_NUMBERS',
      message: `Gate 1.5 blocked hardcoded physical thresholds/intervals: ${details.slice(0, 4).join(', ')}`,
      details,
    });
  }

  const { strongSymbols, backtickSymbols } = detectCoupledIdentifiersInRule(auditedText);
  const allIdents = [...strongSymbols, ...backtickSymbols];
  if (strongSymbols.length >= 1 || backtickSymbols.length >= 2 || allIdents.length >= 3) {
    violations.push({
      code: 'ERR_RULE_COUPLED_TO_IDENTIFIERS',
      message: `Gate 1.5 blocked concrete code identifier(s): ${allIdents.slice(0, 4).join(', ')}`,
      details: allIdents,
    });
  }

  return violations;
}
