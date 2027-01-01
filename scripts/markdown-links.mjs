import path from 'node:path';

const SKIP_SCHEME_RE = /^(?:#|\/\/|https?:|mailto:|data:)/i;
const FENCE_BACKTICK_RE = /^ {0,3}(`{3,})[^`\r\n]*\r?\n?$/;
const FENCE_TILDE_RE = /^ {0,3}(~{3,})[^\r\n]*\r?\n?$/;
const INLINE_CODE_RE = /(?<!`)(`+)(?!`)([\s\S]*?)(?<!`)\1(?!`)/g;

export function upgradeRepoSlug(text, repoSlug) {
  const [owner, repo] = repoSlug.split('/');
  return text
    .replace(/damonless\/Personal-Cognitive-OS/g, repoSlug)
    .replace(/damonless\.github\.io\/Personal-Cognitive-OS/g, `${owner}.github.io/${repo}`);
}

export function matchFenceOpen(line) {
  const m = FENCE_BACKTICK_RE.exec(line) ?? FENCE_TILDE_RE.exec(line);
  return m ? m[1] : null;
}

export function isFenceClose(line, fence) {
  return new RegExp(`^ {0,3}${fence[0]}{${fence.length},}[ \\t]*\\r?\\n?$`).test(line);
}

function encodeRepoPath(relPath) {
  return relPath.split('/').map((seg) => {
    try { return encodeURIComponent(decodeURIComponent(seg)); }
    catch { return encodeURIComponent(seg); }
  }).join('/');
}

function resolveUrl(rawUrl, kind, ctx) {
  const trimmed = rawUrl.trim();
  if (!trimmed || SKIP_SCHEME_RE.test(trimmed)) return upgradeRepoSlug(trimmed, ctx.repoSlug);
  const suffixIdx = trimmed.search(/[?#]/);
  const [pathPart, suffix] = suffixIdx === -1 ? [trimmed, ''] : [trimmed.slice(0, suffixIdx), trimmed.slice(suffixIdx)];
  const rel = ctx.mapRelativePath(pathPart);
  if (!rel) return trimmed;
  const encoded = encodeRepoPath(rel);
  return kind === 'image' ? `${ctx.rawBase}/${encoded}${suffix}` : `${ctx.blobBase}/${encoded}${suffix}`;
}

function rewriteSrcset(value, ctx) {
  return value.split(',').map((part) => {
    const t = part.trim();
    if (!t) return part;
    const sp = t.search(/\s/);
    return sp === -1 ? resolveUrl(t, 'image', ctx) : `${resolveUrl(t.slice(0, sp), 'image', ctx)}${t.slice(sp)}`;
  }).join(', ');
}

function rewriteSegment(segment, ctx) {
  let marker = '\u0000PCOS_CODE_';
  while (segment.includes(marker)) marker += 'X';
  const spans = [];
  const rewriteMd = (kind) => (_m, pre, target, post) => {
    const raw = target.startsWith('<') && target.endsWith('>') ? target.slice(1, -1) : target;
    return `${pre}${resolveUrl(raw, kind, ctx)}${post}`;
  };
  let text = segment.replace(INLINE_CODE_RE, (m) => `${marker}${spans.push(m) - 1}\u0000`);
  text = text.replace(/<[a-zA-Z][\w:-]*\b[^>]*>/g, (tag) =>
    tag.replace(/\b(src|href|srcset)=(["'])([^"']+)\2/gi, (_m, attr, q, val) => {
      const k = attr.toLowerCase();
      return `${attr}=${q}${k === 'srcset' ? rewriteSrcset(val, ctx) : resolveUrl(val, k === 'src' ? 'image' : 'link', ctx)}${q}`;
    })
  );
  text = text.replace(/(!\[[^\]]*\]\()(<[^>]+>|[^)\s]+)((?:\s+"[^"]*"|\s+'[^']*')?\))/g, rewriteMd('image'));
  text = text.replace(/((?<!!)\[(?:[^\[\]]|\[[^\]]*\])*\]\()(<[^>]+>|[^)\s]+)((?:\s+"[^"]*"|\s+'[^']*')?\))/g, rewriteMd('link'));
  return upgradeRepoSlug(text, ctx.repoSlug).replace(new RegExp(`${marker}(\\d+)\\u0000`, 'g'), (_m, idx) => spans[Number(idx)]);
}

export function walkOutsideFences(markdown, onChunk) {
  let fence = null;
  let chunk = [];
  const out = [];
  const flush = () => {
    if (chunk.length === 0) return;
    const joined = chunk.join('');
    out.push(onChunk ? onChunk(joined) : joined);
    chunk = [];
  };
  for (const line of String(markdown).split(/(?<=\n)/)) {
    const open = fence ? null : matchFenceOpen(line);
    if (fence) {
      out.push(line);
      if (isFenceClose(line, fence)) fence = null;
    } else if (open) {
      flush(); fence = open; out.push(line);
    } else if (/^[ \t]*\r?\n?$/.test(line)) {
      flush(); out.push(line);
    } else {
      chunk.push(line);
    }
  }
  flush();
  return out.join('');
}

export function rewriteMarkdownUrls(markdown, { version, repoSlug = 'damonless/palacekernel', mapRelativePath, onChunk }) {
  const ver = String(version).replace(/^v/, '');
  const ctx = {
    repoSlug,
    mapRelativePath: mapRelativePath ?? ((p) => {
      const norm = path.posix.normalize(p).replace(/^\.\//, '').replace(/^\/+/, '');
      return !norm || norm === '.' || norm.startsWith('..') ? null : norm;
    }),
    rawBase: `https://raw.githubusercontent.com/${repoSlug}/v${ver}`,
    blobBase: `https://github.com/${repoSlug}/blob/v${ver}`,
  };
  return walkOutsideFences(markdown, (chunk) => {
    if (onChunk) onChunk(chunk);
    return rewriteSegment(chunk, ctx);
  });
}
