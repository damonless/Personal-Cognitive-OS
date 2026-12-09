import * as fs from 'node:fs';
import * as path from 'node:path';
import { extractRelativeBarrelSpecifiers } from './extract-ts-js.js';
import { SUPPORTED_SOURCE_EXTENSIONS, type ParsedSymbolTarget } from './types.js';

const IGNORED_DIRS = new Set([
  'node_modules',
  '.git',
  '.pcos',
  'dist',
  'build',
  'out',
  'coverage',
  '.evo',
  '.codegraph',
  '.next',
  'target',
  '__pycache__',
  '.venv',
  'venv',
  '.agents',
  '.claude',
  '.cursor',
  '.windsurf',
  '.roo',
  '.gemini',
  '.codex',
]);

const VENDOR_DIRS = new Set([
  'drivers',
  'middlewares',
  'cmsis',
  'third_party',
  'third-party',
  'vendor',
  'external',
  'lib',
]);

const BARREL_EXTENSIONS = ['.ts', '.tsx', '.mts', '.cts', '.js', '.mjs', '.cjs', '.jsx'] as const;
const BARREL_JS_EXTENSIONS = new Set(['.js', '.mjs', '.cjs', '.jsx']);
const BARREL_INDEX_EXTENSIONS = ['.ts', '.tsx', '.js', '.mjs'] as const;

export function safeRealpathNative(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  try {
    return fs.realpathSync.native(resolved);
  } catch {
    return resolved;
  }
}

function resolveWithNearestExistingParent(targetPath: string): string {
  const resolved = path.resolve(targetPath);
  if (fs.existsSync(resolved)) return safeRealpathNative(resolved);
  const tailSegments: string[] = [];
  let current = resolved;
  while (!fs.existsSync(current)) {
    const parent = path.dirname(current);
    if (parent === current) return resolved;
    tailSegments.unshift(path.basename(current));
    current = parent;
  }
  return path.join(safeRealpathNative(current), ...tailSegments);
}

export function isRealSubpathOf(root: string, candidate: string): boolean {
  let realRoot = resolveWithNearestExistingParent(root);
  let realCand = resolveWithNearestExistingParent(candidate);
  if (process.platform === 'win32') {
    realRoot = realRoot.toLowerCase();
    realCand = realCand.toLowerCase();
  }
  if (realCand === realRoot) return true;
  const prefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
  return realCand.startsWith(prefix);
}

function splitQualifiedSymbolName(symPart: string): { classHint?: string; symbolName: string } {
  const clean = symPart.trim();
  const scopeIdx = clean.lastIndexOf('::');
  if (scopeIdx !== -1) {
    const scopePrefix = clean.slice(0, scopeIdx).trim();
    const symbolName = clean.slice(scopeIdx + 2).trim();
    const lastScope = scopePrefix.split('::').filter(Boolean).pop();
    return lastScope ? { classHint: lastScope, symbolName } : { symbolName };
  }
  const dotIdx = clean.lastIndexOf('.');
  if (dotIdx !== -1) {
    const scopePrefix = clean.slice(0, dotIdx).trim();
    const symbolName = clean.slice(dotIdx + 1).trim();
    const lastScope = scopePrefix.split('.').filter(Boolean).pop();
    return lastScope ? { classHint: lastScope, symbolName } : { symbolName };
  }
  return { symbolName: clean };
}

function findSingleSeparatorColon(spec: string): number {
  for (let i = spec.length - 1; i > 1; i--) {
    if (spec[i] === ':' && spec[i - 1] !== ':' && spec[i + 1] !== ':') return i;
  }
  return -1;
}

export function parseSymbolTarget(rawSpec: string): ParsedSymbolTarget {
  const trimmed = rawSpec.trim();
  const norm = trimmed.replace(/\\/g, '/');

  const hashIdx = norm.indexOf('#');
  if (hashIdx !== -1) {
    const fileHint = norm.slice(0, hashIdx).trim();
    const q = splitQualifiedSymbolName(norm.slice(hashIdx + 1).trim());
    return {
      raw: trimmed,
      fileHint,
      ...(q.classHint !== undefined ? { classHint: q.classHint } : {}),
      symbolName: q.symbolName,
      isWholeFile: false,
    };
  }

  const colonIdx = findSingleSeparatorColon(norm);
  if (colonIdx > 1) {
    const fileHint = norm.slice(0, colonIdx).trim();
    const symPart = norm.slice(colonIdx + 1).trim();
    if (symPart && !/^\d+$/.test(symPart)) {
      const q = splitQualifiedSymbolName(symPart);
      return {
        raw: trimmed,
        fileHint,
        ...(q.classHint !== undefined ? { classHint: q.classHint } : {}),
        symbolName: q.symbolName,
        isWholeFile: false,
      };
    }
  }

  const ext = path.extname(norm).toLowerCase();
  if (SUPPORTED_SOURCE_EXTENSIONS.has(ext) || norm.includes('/')) {
    return { raw: trimmed, fileHint: norm, symbolName: path.basename(norm), isWholeFile: true };
  }

  if (norm.includes('::') || norm.includes('.')) {
    const q = splitQualifiedSymbolName(norm);
    return {
      raw: trimmed,
      ...(q.classHint !== undefined ? { classHint: q.classHint } : {}),
      symbolName: q.symbolName,
      isWholeFile: false,
    };
  }

  return { raw: trimmed, symbolName: norm, isWholeFile: false };
}

export function collectWorkspaceSourceFiles(workspaceRoot: string, maxFiles = 2500): string[] {
  const root = path.resolve(workspaceRoot);
  const results: string[] = [];

  const walk = (dir: string, depth: number) => {
    if (depth > 6 || results.length >= maxFiles || !fs.existsSync(dir)) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => {
      const av = a.isDirectory() && VENDOR_DIRS.has(a.name.toLowerCase()) ? 1 : 0;
      const bv = b.isDirectory() && VENDOR_DIRS.has(b.name.toLowerCase()) ? 1 : 0;
      return av !== bv ? av - bv : a.name.localeCompare(b.name);
    });
    for (const entry of entries) {
      if (results.length >= maxFiles) break;
      if (IGNORED_DIRS.has(entry.name)) continue;
      const fullPath = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(fullPath, depth + 1);
      } else if (entry.isFile() && SUPPORTED_SOURCE_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
        results.push(fullPath);
      }
    }
  };

  walk(root, 0);
  return results;
}

export function resolveCandidateFilesForSymbol(
  root: string,
  parsed: ParsedSymbolTarget
): string[] {
  const candidates: string[] = [];
  if (!parsed.fileHint) return candidates;

  const isAbs = path.isAbsolute(parsed.fileHint);
  const cleanHint = parsed.fileHint.replace(/^[/\\]+/, '');
  const directHint = path.resolve(root, cleanHint);
  const absHint = path.resolve(parsed.fileHint);
  const directValid =
    !isAbs && isRealSubpathOf(root, directHint) && fs.existsSync(directHint) && fs.statSync(directHint).isFile();
  const absValid =
    isAbs && isRealSubpathOf(root, absHint) && fs.existsSync(absHint) && fs.statSync(absHint).isFile();

  if (directValid) {
    candidates.push(directHint);
  } else if (absValid) {
    candidates.push(absHint);
  } else if (!isAbs && !cleanHint.includes('..')) {
    const allFiles = collectWorkspaceSourceFiles(root);
    const normHint = cleanHint.replace(/\\/g, '/').toLowerCase();
    for (const f of allFiles) {
      if (!isRealSubpathOf(root, f)) continue;
      const rel = path.relative(root, f).replace(/\\/g, '/').toLowerCase();
      if (rel === normHint || rel.endsWith(`/${normHint}`)) candidates.push(f);
    }
  }
  return candidates;
}

function resolveRelativeBarrelFile(root: string, fromDir: string, specifier: string): string | null {
  const rawTarget = path.resolve(fromDir, specifier);
  const specExt = path.extname(specifier).toLowerCase();
  const candidates: string[] = [];

  if (BARREL_JS_EXTENSIONS.has(specExt)) {
    const stem = rawTarget.slice(0, -specExt.length);
    for (const ext of BARREL_EXTENSIONS) candidates.push(stem + ext);
  } else if (!specExt) {
    for (const ext of BARREL_EXTENSIONS) candidates.push(rawTarget + ext);
    for (const idxExt of BARREL_INDEX_EXTENSIONS) candidates.push(path.join(rawTarget, `index${idxExt}`));
  } else {
    candidates.push(rawTarget);
  }

  for (const cand of candidates) {
    if (!isRealSubpathOf(root, cand) || !fs.existsSync(cand)) continue;
    try {
      if (fs.statSync(cand).isFile()) return cand;
    } catch {
      // ignore stat errors
    }
  }
  return null;
}

export function resolveBarrelReexportTargets(root: string, filePath: string, maxDepth = 2): string[] {
  if (maxDepth <= 0) return [];
  const resolvedRoot = path.resolve(root);
  const startFile = path.isAbsolute(filePath)
    ? path.resolve(filePath)
    : path.resolve(resolvedRoot, filePath);
  if (!isRealSubpathOf(resolvedRoot, startFile) || !fs.existsSync(startFile)) return [];
  try {
    if (!fs.statSync(startFile).isFile()) return [];
  } catch {
    return [];
  }

  const visited = new Set<string>([safeRealpathNative(startFile)]);
  const results: string[] = [];
  const queue: Array<{ file: string; depth: number }> = [{ file: startFile, depth: 0 }];

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || current.depth >= maxDepth) continue;
    let rawContent: string;
    try {
      rawContent = fs.readFileSync(current.file, 'utf8');
    } catch {
      continue;
    }
    const specifiers = extractRelativeBarrelSpecifiers(rawContent, path.extname(current.file).toLowerCase());
    const fromDir = path.dirname(current.file);
    for (const spec of specifiers) {
      const target = resolveRelativeBarrelFile(resolvedRoot, fromDir, spec);
      if (!target) continue;
      const canonical = safeRealpathNative(target);
      if (visited.has(canonical)) continue;
      visited.add(canonical);
      results.push(target);
      if (current.depth + 1 < maxDepth) queue.push({ file: target, depth: current.depth + 1 });
    }
  }
  return results;
}

export function resolveCanonicalRelativePath(root: string, targetFile: string): string {
  const realRoot = safeRealpathNative(root);
  const realTarget = safeRealpathNative(targetFile);
  const relReal = path.relative(realRoot, realTarget).replace(/\\/g, '/');
  if (relReal && !relReal.startsWith('..') && !path.isAbsolute(relReal)) return relReal;
  return path.relative(root, targetFile).replace(/\\/g, '/');
}
