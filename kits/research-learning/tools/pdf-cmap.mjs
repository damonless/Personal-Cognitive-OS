/**
 * Zero-dependency PDF ToUnicode CMap parser, UTF-16BE decoder, and text-quality assessor.
 * Implements ISO 32000-1 §9.10.3 (ToUnicode CMaps without BOM, beginbfchar, beginbfrange scalar & array).
 */

export function decodePdfStringHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0) return '';
  const bytes = Buffer.from(clean, 'hex');
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
    }
    return out;
  }
  return bytes.toString('latin1');
}

export function decodeToUnicodeHex(hex) {
  const clean = hex.replace(/\s+/g, '');
  if (!clean || clean.length % 2 !== 0) return '';
  const bytes = Buffer.from(clean, 'hex');
  if (bytes.length === 1) return String.fromCharCode(bytes[0]);
  const start = bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 2 : 0;
  let out = '';
  for (let i = start; i + 1 < bytes.length; i += 2) {
    out += String.fromCharCode((bytes[i] << 8) | bytes[i + 1]);
  }
  return out;
}

function incrementUtf16BeHex(dstHex, offset) {
  const clean = dstHex.replace(/\s+/g, '');
  const bytes = Buffer.from(clean, 'hex');
  if (bytes.length === 0) return '';
  if (bytes.length === 1) {
    return String.fromCharCode((bytes[0] + offset) & 0xff);
  }
  const copy = Buffer.from(bytes);
  const last = copy.length - 2;
  const val = ((copy[last] << 8) | copy[last + 1]) + offset;
  if (val > 0xffff) return '';
  copy[last] = (val >> 8) & 0xff;
  copy[last + 1] = val & 0xff;
  return decodeToUnicodeHex(copy.toString('hex'));
}

export function createEmptyCMap() {
  return { map: new Map(), codeWidths: [4, 2] };
}

export function mergeToUnicodeCMap(text, target) {
  const widthSet = new Set(target.codeWidths ?? []);
  for (const m of text.matchAll(/begincodespacerange([\s\S]*?)endcodespacerange/g)) {
    for (const pair of (m[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (pair[1] && pair[1].length >= 2 && pair[1].length % 2 === 0) {
        widthSet.add(pair[1].length);
      }
    }
  }
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of (m[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (pair[1] && pair[2]) {
        const src = pair[1].toUpperCase();
        if (src.length >= 2 && src.length % 2 === 0) widthSet.add(src.length);
        target.map.set(src, decodeToUnicodeHex(pair[2]));
      }
    }
  }
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(\[[\s\S]*?\]|<[0-9a-fA-F]+>)/g;
    for (const r of (m[1] ?? '').matchAll(rangeRe)) {
      const startHex = r[1] ?? '00';
      const endHex = r[2] ?? '00';
      const rhs = r[3] ?? '';
      const start = Number.parseInt(startHex, 16);
      const end = Number.parseInt(endHex, 16);
      const width = startHex.length;
      if (width >= 2 && width % 2 === 0) widthSet.add(width);
      if (rhs.startsWith('[')) {
        const items = [...rhs.matchAll(/<([0-9a-fA-F]+)>/g)].map((x) => x[1] ?? '');
        const count = Math.min(end - start + 1, items.length, 4096);
        for (let i = 0; i < count; i += 1) {
          const codeHex = (start + i).toString(16).toUpperCase().padStart(width, '0');
          target.map.set(codeHex, decodeToUnicodeHex(items[i]));
        }
      } else {
        const dstHex = rhs.slice(1, -1);
        const count = Math.min(end - start + 1, 4096);
        for (let i = 0; i < count; i += 1) {
          const ch = incrementUtf16BeHex(dstHex, i);
          if (!ch) break;
          const codeHex = (start + i).toString(16).toUpperCase().padStart(width, '0');
          target.map.set(codeHex, ch);
        }
      }
    }
  }
  const widths = [...widthSet].filter((w) => w >= 2 && w % 2 === 0).sort((a, b) => b - a);
  target.codeWidths = widths.length > 0 ? widths : [4, 2];
  return target;
}

export function parseToUnicodeCMap(text) {
  return mergeToUnicodeCMap(text, { map: new Map(), codeWidths: [] });
}

export function decodePdfHexWithCMap(hex, cmapObj) {
  const clean = hex.replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  if (cmapObj && cmapObj.map.size > 0) {
    const widths = cmapObj.codeWidths?.length ? cmapObj.codeWidths : [4, 2];
    for (const width of widths) {
      if (clean.length % width === 0) {
        let mapped = '';
        let hits = 0;
        for (let i = 0; i < clean.length; i += width) {
          const code = clean.slice(i, i + width);
          const val = cmapObj.map.get(code);
          if (val !== undefined) {
            mapped += val;
            hits += 1;
          } else {
            mapped += decodePdfStringHex(code);
          }
        }
        if (hits > 0) return mapped;
      }
    }
  }
  return decodePdfStringHex(clean);
}

export function decodePdfLiteral(raw) {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === '(' || next === ')' || next === '\\') out += next;
    else if (next && /[0-7]/.test(next)) {
      const oct = (next + raw.slice(i + 1, i + 3)).match(/^[0-7]{1,3}/)?.[0] ?? next;
      i += oct.length - 1;
      out += String.fromCharCode(Number.parseInt(oct, 8));
    } else if (next === '\n' || next === '\r') {
      if (next === '\r' && raw[i + 1] === '\n') i += 1;
    } else if (next) {
      out += next;
    }
  }
  return out;
}

export function readBalancedLiteral(src, openIdx) {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === '(') depth += 1;
    else if (ch === ')') {
      depth -= 1;
      if (depth === 0) return { raw: src.slice(openIdx + 1, i), endIdx: i + 1 };
    }
    i += 1;
  }
  return { raw: src.slice(openIdx + 1), endIdx: src.length };
}

export function assessTextQuality(text) {
  let nonSpace = 0;
  let badChars = 0;
  for (const ch of text) {
    if (/\s/.test(ch)) continue;
    nonSpace += 1;
    const cp = ch.codePointAt(0) ?? 0;
    const isHighLatinMojibake = cp >= 0x80 && cp <= 0xff;
    const isControl = cp < 0x20 || cp === 0xfffd;
    if (isHighLatinMojibake || isControl) badChars += 1;
  }
  const mojibakeRatio = nonSpace > 0 ? badChars / nonSpace : 0;
  return {
    garbled: nonSpace >= 40 && mojibakeRatio > 0.35,
    mojibakeRatio: Number(mojibakeRatio.toFixed(3)),
    nonSpace,
  };
}
