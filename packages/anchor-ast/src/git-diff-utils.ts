import { execFile, spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { promisify } from 'node:util';
import type { CodeAnchor } from '@pcos/contracts';
import { computeAstHash, computeStructuralSkeletonHash } from './ast-hash.js';
import { extractRelativeBarrelSpecifiers } from './extract-ts-js.js';
import { maskSourceLexical } from './lexical-mask.js';
import { defaultExtractorRegistry, extractSymbolBlockFromLines } from './symbol-registry.js';
import { isRealSubpathOf, parseSymbolTarget } from './target-locator.js';
import {
  SUPPORTED_SOURCE_EXTENSIONS,
  toCodeAnchor,
  type GitHeadSnapshot,
  type GitPaths,
  type ParsedSymbolTarget,
  type SymbolFingerprint,
} from './types.js';

const execFileAsync = promisify(execFile);
const gitPathsCache = new Map<string, GitPaths>();
const packedRefsCache = new Map<string, { mtimeMs: number; size: number; refs: Map<string, string> }>();
const BARREL_EXTS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx'] as const;
const BARREL_JS_EXTS = new Set(['.js', '.mjs', '.cjs', '.jsx']);
const BARREL_IDX_EXTS = ['.ts', '.tsx', '.js', '.mjs'] as const;

export interface GitCommandResult {
  readonly status: number;
  readonly stdout: string;
  readonly stderr: string;
}

export function spawnGitSync(cwd: string, args: readonly string[], timeoutMs = 1500): GitCommandResult {
  try {
    const res = spawnSync('git', args, {
      cwd,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return { status: typeof res.status === 'number' ? res.status : 1, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
  } catch {
    return { status: 1, stdout: '', stderr: '' };
  }
}

export async function spawnGitAsync(cwd: string, args: readonly string[], timeoutMs = 1500): Promise<GitCommandResult> {
  try {
    const { stdout, stderr } = await execFileAsync('git', [...args], {
      cwd,
      encoding: 'utf8',
      timeout: timeoutMs,
      maxBuffer: 4 * 1024 * 1024,
      windowsHide: true,
    });
    return { status: 0, stdout: String(stdout ?? ''), stderr: String(stderr ?? '') };
  } catch (err) {
    const e = err as { code?: unknown; stdout?: unknown; stderr?: unknown };
    return {
      status: typeof e.code === 'number' ? e.code : 1,
      stdout: typeof e.stdout === 'string' ? e.stdout : '',
      stderr: typeof e.stderr === 'string' ? e.stderr : '',
    };
  }
}

export function clearGitPathsCache(): void {
  gitPathsCache.clear();
}

export function resolveGitPaths(workspaceRoot: string): GitPaths {
  const root = path.resolve(workspaceRoot);
  const cached = gitPathsCache.get(root);
  if (cached) return cached;
  let repoRoot: string | undefined;
  let gitDir = process.env['GIT_DIR'] ? path.resolve(root, process.env['GIT_DIR']) : '';
  if (gitDir) repoRoot = root;
  let cur = root;
  while (!gitDir) {
    const cand = path.join(cur, '.git');
    if (fs.existsSync(cand)) {
      gitDir = cand;
      repoRoot = cur;
      break;
    }
    const parent = path.dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  if (!gitDir) gitDir = path.join(root, '.git');
  try {
    if (fs.statSync(gitDir).isFile()) {
      const m = fs.readFileSync(gitDir, 'utf8').trim().match(/^gitdir:\s*(.+)$/i);
      if (m?.[1]) gitDir = path.resolve(path.dirname(gitDir), m[1].trim());
    }
  } catch { /* ignore */ }
  let commonDir = gitDir;
  try {
    const cdFile = path.join(gitDir, 'commondir');
    if (fs.existsSync(cdFile)) {
      const rel = fs.readFileSync(cdFile, 'utf8').trim();
      if (rel) commonDir = path.resolve(gitDir, rel);
    }
  } catch { /* ignore */ }
  const res: GitPaths = { gitDir, commonDir, ...(repoRoot !== undefined ? { repoRoot } : {}) };
  gitPathsCache.set(root, res);
  return res;
}

function readPackedRef(commonDir: string, refPath: string): string {
  const packedPath = path.join(commonDir, 'packed-refs');
  try {
    if (!fs.existsSync(packedPath)) return '';
    const stat = fs.statSync(packedPath);
    let cached = packedRefsCache.get(commonDir);
    if (!cached || cached.mtimeMs !== stat.mtimeMs || cached.size !== stat.size) {
      const refs = new Map<string, string>();
      for (const raw of fs.readFileSync(packedPath, 'utf8').split(/\r?\n/)) {
        const line = raw.trim();
        if (!line || line.startsWith('#') || line.startsWith('^')) continue;
        const sp = line.indexOf(' ');
        if (sp !== -1) refs.set(line.slice(sp + 1).trim(), line.slice(0, sp).trim());
      }
      cached = { mtimeMs: stat.mtimeMs, size: stat.size, refs };
      packedRefsCache.set(commonDir, cached);
    }
    return cached.refs.get(refPath) ?? '';
  } catch {
    return '';
  }
}

function readGitHeadRefFromFiles(workspaceRoot: string): { hasHeadFile: boolean; branch?: string; fullCommit: string } {
  const { gitDir, commonDir } = resolveGitPaths(workspaceRoot);
  const headFile = path.join(gitDir, 'HEAD');
  if (!fs.existsSync(headFile)) return { hasHeadFile: false, fullCommit: '' };
  let head = '';
  try {
    head = fs.readFileSync(headFile, 'utf8').trim();
  } catch {
    return { hasHeadFile: false, fullCommit: '' };
  }
  let branch: string | undefined;
  let fullCommit = '';
  if (head.startsWith('ref: ')) {
    const refPath = head.slice(5).trim();
    branch = refPath.startsWith('refs/heads/') ? refPath.slice(11) : refPath;
    for (const p of [path.join(commonDir, refPath), path.join(gitDir, refPath)]) {
      if (fs.existsSync(p)) {
        try { fullCommit = fs.readFileSync(p, 'utf8').trim(); break; } catch { /* next */ }
      }
    }
    if (!fullCommit) fullCommit = readPackedRef(commonDir, refPath);
  } else if (/^[0-9a-f]{40,64}$/i.test(head)) {
    fullCommit = head;
  }
  return { hasHeadFile: true, fullCommit, ...(branch !== undefined ? { branch } : {}) };
}

function formatHeadSnapshot(fullCommit: string, branch?: string): GitHeadSnapshot {
  const clean = fullCommit.trim();
  if (!clean) return { commit: 'uncommitted', fullCommit: 'uncommitted', ...(branch !== undefined ? { branch } : {}) };
  return { commit: clean.slice(0, 7), fullCommit: clean, ...(branch !== undefined ? { branch } : {}) };
}

export function readGitHeadSnapshot(workspaceRoot: string): GitHeadSnapshot {
  const { hasHeadFile, branch, fullCommit } = readGitHeadRefFromFiles(workspaceRoot);
  if (!hasHeadFile) return { commit: 'uncommitted', fullCommit: 'uncommitted' };
  let commit = fullCommit;
  if (!commit) {
    const res = spawnGitSync(workspaceRoot, ['rev-parse', 'HEAD'], 1000);
    if (res.status === 0) commit = res.stdout.trim();
  }
  return formatHeadSnapshot(commit, branch);
}

export async function readGitHeadSnapshotAsync(workspaceRoot: string): Promise<GitHeadSnapshot> {
  const { hasHeadFile, branch, fullCommit } = readGitHeadRefFromFiles(workspaceRoot);
  if (!hasHeadFile) return { commit: 'uncommitted', fullCommit: 'uncommitted' };
  let commit = fullCommit;
  if (!commit) {
    const res = await spawnGitAsync(workspaceRoot, ['rev-parse', 'HEAD'], 1000);
    if (res.status === 0) commit = res.stdout.trim();
  }
  return formatHeadSnapshot(commit, branch);
}

export function resolveCurrentGitCommit(workspaceRoot: string): string {
  const snap = readGitHeadSnapshot(workspaceRoot);
  return snap.commit && snap.commit !== 'uncommitted' ? snap.commit : 'uncommitted';
}

export function resolveCurrentGitBranch(workspaceRoot: string): string | undefined {
  const snap = readGitHeadSnapshot(workspaceRoot);
  return snap.branch && snap.branch !== 'HEAD' ? snap.branch : undefined;
}

function collectCandidateRelFiles(root: string, rawSpec: string, fileHint?: string): { parsed: ParsedSymbolTarget; files: string[]; seen: Set<string> } {
  const parsed = parseSymbolTarget(rawSpec);
  const files: string[] = [];
  const seen = new Set<string>();
  const add = (cand?: string) => {
    if (!cand || cand === '(unrecorded)') return;
    let norm = cand.trim();
    if (path.isAbsolute(norm) || /^[A-Za-z]:[/\\]/.test(norm)) {
      const rel = path.relative(root, norm);
      if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return;
      norm = rel;
    }
    const clean = norm.replace(/^[/\\]+/, '').replace(/\\/g, '/').replace(/^\.\/+/, '').trim();
    if (clean && !clean.startsWith('..') && !seen.has(clean)) { seen.add(clean); files.push(clean); }
  };
  add(parsed.fileHint);
  add(fileHint);
  return { parsed, files, seen };
}

function extractCommitContentFp(rawSpec: string, cleanRel: string, raw: string, parsed: ParsedSymbolTarget): SymbolFingerprint | null {
  const ext = path.extname(cleanRel).toLowerCase();
  const lines = raw.split(/\r?\n/);
  if (parsed.isWholeFile) {
    return {
      symbol: rawSpec, file: cleanRel, kind: 'file', start_line: 1, end_line: lines.length,
      signature: `file ${cleanRel} (${lines.length} lines)`,
      ast_hash: computeAstHash(raw, ext), skeleton_hash: computeStructuralSkeletonHash(raw, ext),
    };
  }
  if (!raw.includes(parsed.symbolName)) return null;
  const block = extractSymbolBlockFromLines(lines, parsed.symbolName, parsed.classHint, ext);
  return block ? {
    symbol: rawSpec, file: cleanRel, kind: block.kind, start_line: block.start_line, end_line: block.end_line,
    signature: block.signature, ast_hash: block.ast_hash, skeleton_hash: block.skeleton_hash,
  } : null;
}

function expandBarrelCandidates(cleanRel: string, raw: string, seen: Set<string>): string[] {
  const dir = path.posix.dirname(cleanRel);
  const out: string[] = [];
  for (const spec of extractRelativeBarrelSpecifiers(raw, path.extname(cleanRel).toLowerCase())) {
    const norm = path.posix.normalize(dir === '.' ? spec : `${dir}/${spec}`).replace(/^\.\/+/, '');
    if (!norm || norm === '..' || norm.startsWith('../') || norm.startsWith('/')) continue;
    const ext = path.posix.extname(spec).toLowerCase();
    const list = BARREL_JS_EXTS.has(ext)
      ? BARREL_EXTS.map((e) => norm.slice(0, -ext.length) + e)
      : !ext ? [...BARREL_EXTS.map((e) => norm + e), ...BARREL_IDX_EXTS.map((e) => `${norm}/index${e}`)] : [norm];
    for (const c of list) if (!seen.has(c)) { seen.add(c); out.push(c); }
  }
  return out;
}

function selectTreeFallbacks(stdout: string, seen: Set<string>, parsed: ParsedSymbolTarget, fileHint?: string): string[] {
  const hints = [parsed.fileHint, fileHint].filter((h): h is string => Boolean(h && h !== '(unrecorded)'))
    .map((h) => h.replace(/^[/\\]+/, '').replace(/\\/g, '/').replace(/^\.\/+/, '').toLowerCase());
  const all = stdout.split(/\r?\n/).map((f) => f.trim().replace(/\\/g, '/').replace(/^\.\/+/, ''))
    .filter((f) => f && !seen.has(f) && SUPPORTED_SOURCE_EXTENSIONS.has(path.extname(f).toLowerCase()));
  const matched = hints.length > 0 ? all.filter((f) => hints.some((h) => f.toLowerCase() === h || f.toLowerCase().endsWith(`/${h}`))) : [];
  return matched.length > 0 ? matched : (parsed.isWholeFile ? [] : all.slice(0, 60));
}

export function extractSymbolFingerprintAtCommit(workspaceRoot: string, commitSha: string, rawSpec: string, fileHint?: string): SymbolFingerprint | null {
  const root = path.resolve(workspaceRoot);
  const { parsed, files, seen } = collectCandidateRelFiles(root, rawSpec, fileHint);
  const sha = commitSha.trim();
  const missed: Array<{ rel: string; raw: string }> = [];
  const tryList = (rels: readonly string[], collect: boolean): SymbolFingerprint | null => {
    for (const r of rels) {
      const res = spawnGitSync(root, ['show', `${sha}:./${r}`], 2000);
      if (res.status !== 0) continue;
      const fp = extractCommitContentFp(rawSpec, r, res.stdout, parsed);
      if (fp) return fp;
      if (collect && !parsed.isWholeFile) missed.push({ rel: r, raw: res.stdout });
    }
    return null;
  };
  const direct = tryList(files, true);
  if (direct) return direct;
  for (const m of missed) {
    const barrelHit = tryList(expandBarrelCandidates(m.rel, m.raw, seen), false);
    if (barrelHit) return barrelHit;
  }
  const tree = spawnGitSync(root, ['ls-tree', '-r', '--name-only', sha, './'], 2000);
  return tree.status === 0 ? tryList(selectTreeFallbacks(tree.stdout, seen, parsed, fileHint), false) : null;
}

export async function extractSymbolFingerprintAtCommitAsync(workspaceRoot: string, commitSha: string, rawSpec: string, fileHint?: string): Promise<SymbolFingerprint | null> {
  const root = path.resolve(workspaceRoot);
  const { parsed, files, seen } = collectCandidateRelFiles(root, rawSpec, fileHint);
  const sha = commitSha.trim();
  const missed: Array<{ rel: string; raw: string }> = [];
  const tryList = async (rels: readonly string[], collect: boolean): Promise<SymbolFingerprint | null> => {
    for (const r of rels) {
      const res = await spawnGitAsync(root, ['show', `${sha}:./${r}`], 2000);
      if (res.status !== 0) continue;
      const fp = extractCommitContentFp(rawSpec, r, res.stdout, parsed);
      if (fp) return fp;
      if (collect && !parsed.isWholeFile) missed.push({ rel: r, raw: res.stdout });
    }
    return null;
  };
  const direct = await tryList(files, true);
  if (direct) return direct;
  for (const m of missed) {
    const barrelHit = await tryList(expandBarrelCandidates(m.rel, m.raw, seen), false);
    if (barrelHit) return barrelHit;
  }
  const tree = await spawnGitAsync(root, ['ls-tree', '-r', '--name-only', sha, './'], 2000);
  return tree.status === 0 ? tryList(selectTreeFallbacks(tree.stdout, seen, parsed, fileHint), false) : null;
}

function parseUnifiedDiffLines(diffText: string): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  let currentFile = '';
  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith('+++ b/')) {
      currentFile = line.slice(6).trim().replace(/\\/g, '/');
      if (!map.has(currentFile)) map.set(currentFile, new Set());
    } else if (line.startsWith('@@ ') && currentFile) {
      const m = line.match(/\+(\d+)(?:,(\d+))?/);
      if (!m?.[1]) continue;
      const start = Number.parseInt(m[1], 10);
      const count = m[2] !== undefined ? Number.parseInt(m[2], 10) : 1;
      const set = map.get(currentFile);
      for (let i = 0; i < Math.max(1, count); i++) set?.add(start + i);
    }
  }
  return map;
}

function collectHunkSymbolsInFile(root: string, relFile: string, changedLines: ReadonlySet<number>, repoId: string): CodeAnchor[] {
  const abs = path.resolve(root, relFile);
  if (!isRealSubpathOf(root, abs) || !fs.existsSync(abs)) return [];
  const ext = path.extname(relFile).toLowerCase();
  if (!SUPPORTED_SOURCE_EXTENSIONS.has(ext)) return [];
  const extractor = defaultExtractorRegistry.getByExtension(ext);
  if (!extractor) return [];
  const raw = fs.readFileSync(abs, 'utf8');
  const lines = raw.split(/\r?\n/);
  const maskedLines = maskSourceLexical(raw, ext).split(/\r?\n/);
  const maxChangedIdx = Math.max(...changedLines) - 1;
  const tested = new Set<string>();
  const anchors: CodeAnchor[] = [];
  for (let i = 0; i <= Math.min(maxChangedIdx, maskedLines.length - 1); i++) {
    const m = (maskedLines[i] ?? '').match(/\b([A-Za-z_][A-Za-z0-9_]*)\b/g) ?? [];
    for (const sym of m) {
      if (sym.length < 2 || tested.has(sym)) continue;
      tested.add(sym);
      for (const d of extractor.findDeclarations({ lines, maskedLines, ext, symbolName: sym })) {
        const endIdx = extractor.findBlockEnd(lines, maskedLines, d.lineIndex, ext);
        if ([...changedLines].some((ln) => ln - 1 >= d.lineIndex && ln - 1 <= endIdx)) {
          const block = extractSymbolBlockFromLines(lines, sym, d.containerName, ext);
          if (block) {
            const spec = d.containerName ? `${d.containerName}::${sym}` : sym;
            anchors.push(toCodeAnchor(repoId, { symbol: spec, file: relFile, kind: block.kind, start_line: block.start_line, end_line: block.end_line, signature: block.signature, ast_hash: block.ast_hash, skeleton_hash: block.skeleton_hash }));
          }
          break;
        }
      }
    }
  }
  return anchors.length > 0 ? anchors : [toCodeAnchor(repoId, { symbol: relFile, file: relFile, kind: 'file', start_line: 1, end_line: lines.length, signature: `file ${relFile}`, ast_hash: computeAstHash(raw, ext), skeleton_hash: computeStructuralSkeletonHash(raw, ext) })];
}

export function extractChangedAnchorsFromGitDiff(
  workspaceRoot: string,
  options?: { baseRef?: string; headRef?: string; commitSha?: string; repoId?: string }
): CodeAnchor[] {
  const root = path.resolve(workspaceRoot);
  const args = options?.commitSha
    ? ['show', '--unified=0', '--format=', options.commitSha.trim()]
    : options?.baseRef
      ? ['diff', '--unified=0', `${options.baseRef}...${options.headRef ?? 'HEAD'}`]
      : ['diff', '--unified=0', 'HEAD'];
  const res = spawnGitSync(root, args, 2500);
  if (res.status !== 0 || !res.stdout) return [];
  const fileHunks = parseUnifiedDiffLines(res.stdout);
  const repoId = options?.repoId ?? 'default';
  const anchors: CodeAnchor[] = [];
  for (const [relFile, changedLines] of fileHunks) {
    anchors.push(...collectHunkSymbolsInFile(root, relFile, changedLines, repoId));
  }
  return anchors;
}

export function extractSymbolsFromGitCommit(workspaceRoot: string, commitSha: string, touchedFiles?: readonly string[]): string[] {
  const anchors = extractChangedAnchorsFromGitDiff(workspaceRoot, { commitSha });
  const filter = touchedFiles && touchedFiles.length > 0 ? new Set(touchedFiles.map((f) => f.replace(/\\/g, '/'))) : null;
  const specs: string[] = [];
  for (const a of anchors) {
    if (filter && !filter.has(a.file)) continue;
    const spec = a.symbol === a.file ? a.file : `${a.file}#${a.symbol}`;
    if (!specs.includes(spec)) specs.push(spec);
  }
  return specs;
}
