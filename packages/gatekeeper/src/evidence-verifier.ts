import fs from 'node:fs';
import path from 'node:path';

export const CONTRASTIVE_STOPWORDS = new Set([
  'before', 'after', 'fix', 'fixed', 'fixes', 'test', 'tests', 'tested',
  'pass', 'passed', 'passes', 'fail', 'failed', 'fails', 'failure',
  'error', 'errors', 'prior', 'instead', 'vs', 'versus', 'with', 'without',
  'the', 'and', 'for', 'from', 'that', 'this', 'when', 'code', 'command',
  'commands', 'run', 'runs', 'ran', 'issue', 'issues', 'bug', 'bugs',
  'change', 'changes', 'changed', 'edit', 'edited', 'edits', 'only',
  '修改前', '修改后', '修复前', '修复后', '对比', '之前', '之后',
  '通过', '失败', '报错', '测试',
]);

const CONTRASTIVE_MARKER_RE =
  /\b(?:before\b[\s\S]*\bafter|before\s*:|after\s*:|vs\.?|versus|prior\s+to|previously|instead\s+of|without\s+\S+[\s\S]*\b(?:with|fail|pass|error|crash|block)|with\s+\S+[\s\S]*\bwithout\b|when\s+.+\s+(?:failed|passed|skipped|blocked|crashed|succeeded)|exit(?:ed)?\s+(?:with\s+)?(?:code\s+)?\d+|pass(?:ed|es)?\b[\s\S]*\bfail(?:ed|s|ure)?|fail(?:ed|s|ure)?\b[\s\S]*\bpass(?:ed|es)?|regress(?:ion|ed|es)?|root\s+cause|baseline|reproduc(?:ed|ible)|reverted)\b|(?:->|=>|→)|(?:修复前|修复后|修改前|修改后|对比|之前|之后)/i;

const CODE_FILE_REF_RE =
  /(?:^|[\\/\s(['"`])[A-Za-z0-9_.-]+\.(?:ts|tsx|js|jsx|mjs|cjs|py|rs|go|c|cpp|cc|cxx|h|hpp|java|cs|rb|php|swift|kt)(?:#|:|\b)/i;

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.pcos', '.codegraph']);

function collectWorkspaceFiles(rootDir: string, limit = 150): string[] {
  const results: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (depth > 8 || results.length >= limit) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (results.length >= limit) break;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full, depth + 1);
      else if (entry.isFile()) results.push(full);
    }
  };
  walk(path.resolve(rootDir), 0);
  return results;
}

function checkTokenGrounded(
  rawTok: string,
  workspaceRoot: string,
  wsFiles: readonly string[],
  wsRelLower: readonly string[]
): { readonly matched: boolean; readonly explicitAnchor: boolean } {
  const clean = rawTok.replace(/^[./\\]+|[.,:;()[\]{}]+$/g, '');
  if (clean.length < 3) return { matched: false, explicitAnchor: false };
  const sep = clean.includes('#') ? '#' : clean.includes(':') ? ':' : '';
  const filePart = sep ? (clean.split(sep)[0] ?? '') : clean;
  const symPart = sep ? (clean.split(sep)[1] ?? '') : '';
  const fileLower = filePart.replace(/\\/g, '/').toLowerCase();

  let matchedFile: string | undefined;
  const direct = path.resolve(workspaceRoot, filePart);
  if (fs.existsSync(direct) && fs.statSync(direct).isFile()) {
    matchedFile = direct;
  } else {
    const idx = wsRelLower.findIndex(
      (r) => r === fileLower || r.endsWith(`/${fileLower}`) || path.basename(r) === fileLower
    );
    if (idx !== -1) matchedFile = wsFiles[idx];
  }
  if (!matchedFile) return { matched: false, explicitAnchor: false };
  if (!sep || !symPart) return { matched: true, explicitAnchor: false };

  const content = fs.readFileSync(matchedFile, 'utf8');
  if (/^L?\d+(?:-L?\d+)?$/i.test(symPart)) {
    const nums = (symPart.match(/\d+/g) ?? []).map((n) => Number.parseInt(n, 10));
    const total = content.split(/\r?\n/).length;
    const valid = nums.length > 0 && nums.every((n) => n >= 1 && n <= total);
    return { matched: valid, explicitAnchor: valid };
  }
  const leaf = symPart.includes('.') ? (symPart.split('.').pop() ?? symPart) : symPart;
  const escaped = leaf.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ok = leaf.length >= 2 && new RegExp(`\\b${escaped}\\b`).test(content);
  return { matched: ok, explicitAnchor: ok };
}

/**
 * Validate that empirical/contrastive evidence is substantive and grounded against workspace files when supplied.
 */
export function isValidContrastiveEvidence(
  rawEvidence: string | undefined,
  workspaceRoot?: string
): boolean {
  if (typeof rawEvidence !== 'string') return false;
  const trimmed = rawEvidence.trim();
  if (trimmed.length < 12) return false;

  const rawTokens = trimmed.match(/[A-Za-z0-9_.\u4e00-\u9fa5/#:-]{2,}/g) ?? [];
  const substantive = new Set<string>();
  for (const tok of rawTokens) {
    if (/^[->=→:]+$/.test(tok)) continue;
    const norm = tok.replace(/^[:.,;()[\]{}]+|[:.,;()[\]{}]+$/g, '').toLowerCase();
    if (norm.length >= 2 && !/^[->=→:]+$/.test(norm) && !CONTRASTIVE_STOPWORDS.has(norm)) {
      substantive.add(norm);
    }
  }
  if (substantive.size < 3) return false;

  const hasMarkers = CONTRASTIVE_MARKER_RE.test(trimmed);
  if (!workspaceRoot || !fs.existsSync(workspaceRoot)) return hasMarkers;

  const wsFiles = collectWorkspaceFiles(workspaceRoot);
  if (wsFiles.length === 0) return hasMarkers;

  const wsRelLower = wsFiles.map((f) => path.relative(workspaceRoot, f).replace(/\\/g, '/').toLowerCase());
  let grounded = 0;
  let explicitAnchors = 0;
  for (const tok of rawTokens) {
    const hit = checkTokenGrounded(tok, workspaceRoot, wsFiles, wsRelLower);
    if (hit.matched) grounded += 1;
    if (hit.explicitAnchor) explicitAnchors += 1;
  }
  if (CODE_FILE_REF_RE.test(trimmed) && grounded < 1) return false;
  return hasMarkers || (explicitAnchors >= 1 && grounded >= 2);
}
