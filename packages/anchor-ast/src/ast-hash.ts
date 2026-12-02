import * as crypto from 'node:crypto';
import { stripCStyleComments } from './comment-stripper.js';
import { maskSourceLexical } from './lexical-mask.js';

const PY_EXT_RE = /^\.(?:py|pyw|pyi)$/i;

const LOG_START_RE =
  /\b(?:console\.(?:log|debug|info|warn|error)|printf|printk|logging\.(?:debug|info|warning|error))\s*\(/g;

const SKELETON_TOKEN_RE =
  /""|(?:\.[a-zA-Z_$][a-zA-Z0-9_$]*|[a-zA-Z_$][a-zA-Z0-9_$]*)\s*\(|===|!==|==|!=|<=|>=|=>|->|&&|\|\||\?\?|\+\+|--|\+=|-=|\*=|\/=|%=|&=|\|=|\^=|<<=|>>=|<<|>>|\b(?:if|else|for|while|do|switch|case|default|break|continue|return|throw|try|catch|finally|await|async|yield|new|typeof|delete|void|instanceof|in|true|false|null|undefined)\b|\b\d+(?:\.\d+)?\b|\b[a-zA-Z_$][a-zA-Z0-9_$]*\b|[{}[\]();,?:+\-*/%&|^~<>=!]/g;

export function normalizeCodeStructure(code: string, ext = '.ts'): string {
  if (!code) return '';
  let stripped = code;
  if (PY_EXT_RE.test(ext)) {
    stripped = stripped
      .replace(/"""[\s\S]*?"""|'''[\s\S]*?'''/g, ' ')
      .replace(/(^|\s)#[^\r\n]*/g, ' ');
  } else {
    stripped = stripCStyleComments(stripped, ext);
  }
  return stripped
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}()[\];,:<>+=*/&|!?-])\s*/g, '$1')
    .trim();
}

export function computeAstHash(code: string, ext = '.ts'): string {
  const canonical = normalizeCodeStructure(code, ext);
  return crypto.createHash('sha256').update(canonical, 'utf8').digest('hex').slice(0, 16);
}

function stripDiagnosticLogCalls(stripped: string): string {
  let noLog = '';
  let lastIdx = 0;
  LOG_START_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LOG_START_RE.exec(stripped)) !== null) {
    noLog += stripped.slice(lastIdx, match.index);
    let depth = 1;
    let i = match.index + match[0].length;
    while (i < stripped.length && depth > 0) {
      const ch = stripped[i] ?? '';
      if (ch === '(') depth++;
      else if (ch === ')') depth--;
      i++;
    }
    while (i < stripped.length && (stripped[i] === ' ' || stripped[i] === '\t')) {
      i++;
    }
    if (i < stripped.length && stripped[i] === ';') {
      i++;
    }
    lastIdx = i;
    LOG_START_RE.lastIndex = i;
  }
  return noLog + stripped.slice(lastIdx);
}

function splitHeaderAndBody(noLog: string, ext: string): { header: string; body: string } {
  if (PY_EXT_RE.test(ext)) {
    let parenDepth = 0;
    for (let i = 0; i < noLog.length; i++) {
      const ch = noLog[i] ?? '';
      if (ch === '(' || ch === '[' || ch === '{') parenDepth++;
      else if (ch === ')' || ch === ']' || ch === '}') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === ':' && parenDepth === 0) {
        return { header: noLog.slice(0, i).trim(), body: noLog.slice(i + 1) };
      }
    }
  } else {
    let parenDepth = 0;
    let bracketDepth = 0;
    for (let i = 0; i < noLog.length; i++) {
      const ch = noLog[i] ?? '';
      if (ch === '(') parenDepth++;
      else if (ch === ')') parenDepth = Math.max(0, parenDepth - 1);
      else if (ch === '[') bracketDepth++;
      else if (ch === ']') bracketDepth = Math.max(0, bracketDepth - 1);
      else if (parenDepth === 0 && bracketDepth === 0 && ch === '{') {
        return { header: noLog.slice(0, i).trim(), body: noLog.slice(i) };
      }
    }
  }
  const lines = noLog.split(/\r?\n/);
  return {
    header: (lines[0] ?? '').trim(),
    body: lines.slice(1).join('\n'),
  };
}

export function computeStructuralSkeletonHash(code: string, ext = '.ts'): string {
  if (!code || !code.trim()) return '';
  const masked = maskSourceLexical(code, ext, { keepStringPlaceholder: true });
  const noLog = stripDiagnosticLogCalls(masked);
  const { header, body } = splitHeaderAndBody(noLog, ext);
  const normHeader = header
    .replace(/\s+/g, ' ')
    .replace(/\s*([()[],:;{}])\s*/g, '$1')
    .trim();

  const tokens: string[] = [];
  SKELETON_TOKEN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = SKELETON_TOKEN_RE.exec(body)) !== null) {
    tokens.push(m[0].replace(/\s+/g, ''));
  }

  const skeleton = `${normHeader} ${tokens.join(' ')}`;
  return crypto.createHash('sha256').update(skeleton, 'utf8').digest('hex').slice(0, 16);
}
