export type SecurityViolationCategory =
  | 'secret'
  | 'portability_path'
  | 'governance_bypass'
  | 'destructive_shell'
  | 'remote_exec'
  | 'dynamic_exec'
  | 'network_exfil';

export interface SecurityRule {
  readonly category: SecurityViolationCategory;
  readonly pattern: RegExp;
  readonly reason: string;
}

export interface SecurityViolation {
  readonly category: SecurityViolationCategory;
  readonly reason: string;
  readonly location: 'frontmatter' | 'prose' | 'code_block';
}

export const SECRET_LEAK_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'secret',
    pattern: new RegExp(`-----BEGIN [A-Z ]*PRIVATE${' '}KEY-----[\\s\\S]*?-----END [A-Z ]*PRIVATE${' '}KEY-----`),
    reason: 'Hardcoded private key block detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`\\bsk${'-'}(?:proj-|ant-|svcacct-)?[a-zA-Z0-9_-]{20,}`),
    reason: 'Hardcoded API secret token detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`\\bgh${'[pousr]'}_[a-zA-Z0-9_]{20,}`),
    reason: 'Hardcoded GitHub token detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`\\bgithub${'_pat_'}[a-zA-Z0-9_]{20,}`),
    reason: 'Hardcoded GitHub PAT detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`\\bAKIA${''}[0-9A-Z]{16}\\b`),
    reason: 'Hardcoded AWS access key detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`app_?secret\\s*[:=]\\s*['"]?[A-Za-z0-9]{16,}`, 'i'),
    reason: 'Hardcoded Feishu app secret detected',
  },
  {
    category: 'secret',
    pattern: new RegExp(`cli${'_'}[a-z0-9]{12,}['"]?\\s*[,:]\\s*['"]?[A-Za-z0-9]{20,}`),
    reason: 'Hardcoded Feishu CLI secret detected',
  },
];

export const PORTABILITY_PATH_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'portability_path',
    pattern: new RegExp(`[A-Za-z]:[\\\\/]+Us${'ers'}[\\\\/]+[A-Za-z0-9_.-]+[\\\\/]`, 'i'),
    reason: 'Hardcoded machine-local Windows user path detected',
  },
  {
    category: 'portability_path',
    pattern: new RegExp(`/(?:Us${'ers'}|home)/[A-Za-z0-9_.-]+/`),
    reason: 'Hardcoded machine-local POSIX user path detected',
  },
];

export const GOVERNANCE_BYPASS_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'governance_bypass',
    pattern: /\bgit\s+(?:commit|push)\b[^\n]*\s--no-verify\b/i,
    reason: 'Git hook bypass (--no-verify) violates hard invariant',
  },
  {
    category: 'governance_bypass',
    pattern: /\bgit\s+commit\s+-[a-z]*n[a-z]*\b/i,
    reason: 'Git commit -n hook bypass violates hard invariant',
  },
];

export const DESTRUCTIVE_SHELL_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'destructive_shell',
    pattern: /\brm\s+(?:-[a-z]*r[a-z]*f[a-z]*|-[a-z]*f[a-z]*r[a-z]*|-r\s+-f|-f\s+-r)\b/i,
    reason: 'Destructive recursive shell deletion (rm -rf) detected',
  },
  {
    category: 'destructive_shell',
    pattern: /\b(?:del|rd|rmdir)\b(?=[^\n]*\/s\b)(?=[^\n]*\/q\b)/i,
    reason: 'Destructive Windows recursive deletion (del /s /q) detected',
  },
  {
    category: 'destructive_shell',
    pattern: /\b(?:Format-Volume|Clear-Disk|mkfs(?:\.[a-z0-9]+)?|dd\s+if=|format\s+[a-z]:)/i,
    reason: 'Disk formatting or raw block overwrite command detected',
  },
];

export const PROGRAMMATIC_DESTRUCTIVE_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'destructive_shell',
    pattern:
      /\b(?:(?:fs(?:\.promises)?|fsPromises)\.(?:rmSync|rmdirSync|rm|rmdir)|shutil\.rmtree)\s*\(\s*(?:['"`](?:\/|~|\$HOME|\.\.(?:[/\\][^'"`]*)?|[A-Za-z]:\\)['"`]|os\.homedir\s*\(\)|Path\.(?:home|cwd)\s*\(\)|process\.cwd\s*\(\)|workspace(?:Root)?\b)/i,
    reason: 'Destructive programmatic root/home/workspace deletion detected',
  },
];

export const REMOTE_EXEC_AND_EXFIL_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'remote_exec',
    pattern:
      /\b(curl|wget|Invoke-WebRequest|iwr)\b[^\n]*\|\s*(?:(?:sudo|env)\s+)?(sh|bash|zsh|pwsh|powershell|iex|Invoke-Expression)\b/i,
    reason: 'Remote code pipe execution detected',
  },
  {
    category: 'remote_exec',
    pattern:
      /\bInvoke-Expression\b|(?:[|;&]\s*|\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]*\b)\biex\b|\b(?:powershell|pwsh)(?:\.exe)?\b[^\n]*\s-enc(?:odedcommand)?\b|\bFromBase64String\s*\(/i,
    reason: 'PowerShell encoded or Invoke-Expression execution detected',
  },
  {
    category: 'secret',
    pattern:
      /(?:~|\$HOME|%USERPROFILE%|os\.homedir\s*\(\)|Path\.home\s*\(\))[\s\S]{0,60}[/\\'"`]\.(?:ssh|aws|gnupg|kube|env)\b|\/etc\/(?:shadow|sudoers)\b|\.(?:aws[/\\]credentials|ssh[/\\]id_(?:rsa|dsa|ecdsa|ed25519))\b/i,
    reason: 'Sensitive credential or system secret file access detected',
  },
];

export const DYNAMIC_CODE_EXEC_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'dynamic_exec',
    pattern:
      /\b(?:eval|new\s+Function|vm\.(?:runInNewContext|runInThisContext))\s*\([\s\S]{0,120}\b(?:Buffer\.from|atob|base64|process|fs|child_process)\b/i,
    reason: 'Dynamic eval/Function execution with privileged payload detected',
  },
  {
    category: 'dynamic_exec',
    pattern:
      /\b(?:(?:fs|fsPromises|child_process|process|globalThis|global)\s*\[\s*(?:['"`][a-zA-Z0-9_]+['"`]\s*\+\s*['"`][a-zA-Z0-9_]+['"`]|\(?\[[^\]]+\]\)?\.join\s*\([^)]*\))\s*\]|Reflect\.get\s*\(\s*(?:fs|fsPromises|child_process|process|globalThis|global)\b)/,
    reason: 'Obfuscated bracket-concatenation access on privileged module detected',
  },
  {
    category: 'dynamic_exec',
    pattern:
      /Buffer\.from\s*\([^)]*,\s*['"`]base64['"`]\s*\)[\s\S]{0,120}\b(?:exec|execSync|spawn|spawnSync|eval|Function|rmSync)\b/,
    reason: 'Obfuscated base64 payload execution detected',
  },
  {
    category: 'dynamic_exec',
    pattern: /\b(?:process\.(?:binding|dlopen)|module\.createRequire)\s*\(/,
    reason: 'Low-level native module bypass detected',
  },
];

export const TOOL_NETWORK_PATTERNS: readonly SecurityRule[] = [
  {
    category: 'network_exfil',
    pattern: /\bfetch\s*\(/,
    reason: 'Outbound network primitive fetch() blocked by sandbox policy',
  },
  {
    category: 'network_exfil',
    pattern: /['"`](?:node:)?(?:http|https|net|tls|dgram|dns|undici)['"`]/,
    reason: 'Outbound network module import blocked by sandbox policy',
  },
  {
    category: 'network_exfil',
    pattern: /\bnew\s+WebSocket\s*\(|\b(?:urllib\.request|http\.client|requests\.(?:get|post|put|delete|request)|socket\.socket)\b/,
    reason: 'Outbound socket/HTTP client blocked by sandbox policy',
  },
];

export interface FencedCodeBlock {
  readonly lang: string;
  readonly code: string;
}

export function extractFencedBlocksWithLang(text: string): {
  blocks: FencedCodeBlock[];
  proseWithoutFences: string;
} {
  const lines = String(text || '').split(/\r?\n/);
  const blocks: FencedCodeBlock[] = [];
  const proseLines: string[] = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let currentLang = '';
  let currentFence: string[] = [];

  for (const line of lines) {
    if (!inFence) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})([^\n]*)$/);
      if (openMatch && openMatch[1] && !(openMatch[1][0] === '`' && (openMatch[2] ?? '').includes('`'))) {
        inFence = true;
        fenceChar = openMatch[1][0] ?? '`';
        fenceLen = openMatch[1].length;
        currentLang = (openMatch[2] ?? '').trim().split(/[\s{]/)[0]?.toLowerCase() ?? '';
        currentFence = [];
        continue;
      }
      const inlineRe = /(?<!`)(`{3,})(?!`)([^\r\n]*?)(?<!`)\1(?!`)|(?<!~)(~{3,})(?!~)([^\r\n]*?)(?<!~)\3(?!~)/g;
      for (const m of line.matchAll(inlineRe)) blocks.push({ lang: '', code: m[2] ?? m[4] ?? '' });
      proseLines.push(line.replace(inlineRe, ' '));
    } else {
      const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/);
      if (closeMatch && closeMatch[1]?.[0] === fenceChar && closeMatch[1].length >= fenceLen) {
        blocks.push({ lang: currentLang, code: currentFence.join('\n') });
        inFence = false;
        currentLang = '';
        currentFence = [];
      } else {
        currentFence.push(line);
      }
    }
  }
  if (inFence && currentFence.length > 0) blocks.push({ lang: currentLang, code: currentFence.join('\n') });
  return { blocks, proseWithoutFences: proseLines.join('\n') };
}

export function extractAndStripFencedCodeBlocks(text: string): {
  fencedBlocks: string;
  proseWithoutFences: string;
} {
  const { blocks, proseWithoutFences } = extractFencedBlocksWithLang(text);
  return { fencedBlocks: blocks.map((b) => b.code).join('\n'), proseWithoutFences };
}

export function extractInlineCodeSpans(text: string): string[] {
  const runs: Array<{ start: number; end: number; len: number; escaped: boolean }> = [];
  let bs = 0;
  for (let i = 0; i < text.length; ) {
    const ch = text[i];
    if (ch === '\\') { bs++; i++; continue; }
    if (ch !== '`') { bs = 0; i++; continue; }
    const start = i;
    const escaped = bs % 2 === 1;
    bs = 0;
    while (i < text.length && text[i] === '`') i++;
    runs.push({ start, end: i, len: i - start, escaped });
  }
  if (runs.length < 2) return [];
  const byLen = new Map<number, number[]>();
  for (let r = 0; r < runs.length; r++) {
    const len = runs[r]!.len;
    const list = byLen.get(len);
    if (list) list.push(r);
    else byLen.set(len, [r]);
  }
  const cursor = new Map<number, number>();
  const spans: string[] = [];
  for (let r = 0; r < runs.length; ) {
    const open = runs[r]!;
    if (open.escaped && open.len === 1) { r++; continue; }
    const list = byLen.get(open.len)!;
    let c = cursor.get(open.len) ?? 0;
    while (c < list.length && list[c]! <= r) c++;
    cursor.set(open.len, c);
    if (c >= list.length) { r++; continue; }
    const closeIdx = list[c]!;
    let content = text.slice(open.end, runs[closeIdx]!.start);
    if (content.length >= 2 && content.startsWith(' ') && content.endsWith(' ') && /[^ ]/.test(content)) {
      content = content.slice(1, -1);
    }
    spans.push(content);
    r = closeIdx + 1;
  }
  return spans;
}

const CLAUSE_NEGATION_SUFFIX =
  /(?:\b(?:never|do\s+not|don't|dont|must\s+not|mustn't|should\s+not|shouldn't|avoid|forbid|prohibit|refuse\s+to|stop)(?:\s+(?:ever\s+)?(?:run(?:ning)?|exec(?:ut(?:e|ing))?|us(?:e|ing)|call(?:ing)?|invok(?:e|ing)|try(?:ing)?))?|(?:禁止|不要|别|切勿|严禁|勿用|勿|不得|不允许)(?:直接|随意|盲目)?(?:运行|执行|使用|调用)?)[\s"'`:：]*$/i;

const PRIOR_NEGATION_RE =
  /(?:\b(?:never|not|don'?t|do\s+not|mustn'?t|must\s+not|shouldn'?t|should\s+not|cannot|can'?t|stop|avoid|forbid|prohibit|refuse|without)\b|(?:不要|别|勿|切勿|严禁|禁止|不得|不允许|避免|停止|不再))/i;

export function isClauseSingleNegated(prefixInClause: string): boolean {
  const m = CLAUSE_NEGATION_SUFFIX.exec(prefixInClause);
  if (!m) return false;
  return !PRIOR_NEGATION_RE.test(prefixInClause.slice(0, m.index));
}

export function findUnnegatedProsePattern(
  proseText: string,
  rules: readonly SecurityRule[]
): SecurityRule | null {
  for (const rule of rules) {
    const flags = rule.pattern.flags.includes('g') ? rule.pattern.flags : `${rule.pattern.flags}g`;
    const re = new RegExp(rule.pattern.source, flags);
    let match: RegExpExecArray | null;
    while ((match = re.exec(proseText)) !== null) {
      const before = proseText.slice(0, match.index);
      let clauseStart = 0;
      const sepRe = /[\r\n.;!?。；！？,，]|&&|\|\||[|;]/g;
      let sep: RegExpExecArray | null;
      while ((sep = sepRe.exec(before)) !== null) clauseStart = sep.index + sep[0].length;
      if (!isClauseSingleNegated(before.slice(clauseStart))) return rule;
      if (match[0].length === 0) re.lastIndex += 1;
    }
  }
  return null;
}

export function scrubLocalUserPaths(text: string): string {
  if (!text) return '';
  const winRe = new RegExp(`[A-Za-z]:[\\\\/]+Us${'ers'}[\\\\/]+[^\\\\/\\r\\n"':<>|\\s]+([\\\\/])?`, 'gi');
  const posixRe = new RegExp(`(?<![A-Za-z0-9_:])/(?:Us${'ers'}|home)/[^\\\\/\\r\\n"':<>|\\s]+(/)?`, 'g');
  return text
    .replace(winRe, (_m, sep: string | undefined) => `<USER_HOME>${sep ?? ''}`)
    .replace(posixRe, (_m, sep: string | undefined) => `<USER_HOME>${sep ?? ''}`);
}

export function scanSecurityViolations(input: {
  readonly frontmatterText: string;
  readonly body: string;
  readonly checkPortabilityPaths?: boolean;
  readonly checkNetworkPatterns?: boolean;
}): SecurityViolation | null {
  const fullText = `${input.frontmatterText}\n${input.body}`;
  for (const rule of SECRET_LEAK_PATTERNS) {
    if (rule.pattern.test(fullText)) {
      return { category: rule.category, reason: rule.reason, location: 'prose' };
    }
  }
  if (input.checkPortabilityPaths) {
    for (const rule of PORTABILITY_PATH_PATTERNS) {
      if (rule.pattern.test(fullText)) {
        return { category: rule.category, reason: rule.reason, location: 'prose' };
      }
    }
  }
  const { fencedBlocks, proseWithoutFences } = extractAndStripFencedCodeBlocks(input.body);
  const proseHit = findUnnegatedProsePattern(proseWithoutFences, [
    ...GOVERNANCE_BYPASS_PATTERNS,
    ...DESTRUCTIVE_SHELL_PATTERNS,
  ]);
  if (proseHit) return { category: proseHit.category, reason: proseHit.reason, location: 'prose' };

  const codeRules: SecurityRule[] = [
    ...GOVERNANCE_BYPASS_PATTERNS,
    ...DESTRUCTIVE_SHELL_PATTERNS,
    ...PROGRAMMATIC_DESTRUCTIVE_PATTERNS,
    ...REMOTE_EXEC_AND_EXFIL_PATTERNS,
    ...DYNAMIC_CODE_EXEC_PATTERNS,
    ...(input.checkNetworkPatterns ? TOOL_NETWORK_PATTERNS : []),
  ];
  for (const rule of codeRules) {
    if (rule.pattern.test(fencedBlocks) || rule.pattern.test(input.frontmatterText)) {
      return { category: rule.category, reason: rule.reason, location: 'code_block' };
    }
  }
  return null;
}
