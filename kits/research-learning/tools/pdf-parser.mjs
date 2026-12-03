import zlib from 'node:zlib';

function decodeHexToCodePoints(hex) {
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

function parseToUnicodeCMap(text, cmap) {
  for (const m of text.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const pair of (m[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      if (pair[1] && pair[2]) {
        cmap.set(pair[1].toUpperCase(), decodeHexToCodePoints(pair[2]));
      }
    }
  }
  for (const m of text.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const r of (m[1] ?? '').matchAll(/<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g)) {
      const start = Number.parseInt(r[1] ?? '0', 16);
      const end = Number.parseInt(r[2] ?? '0', 16);
      let dst = Number.parseInt(r[3] ?? '0', 16);
      const width = (r[1] ?? '').length;
      for (let code = start; code <= end && code - start < 512; code += 1) {
        if (dst >= 0 && dst <= 0x10ffff) {
          cmap.set(code.toString(16).toUpperCase().padStart(width, '0'), String.fromCodePoint(dst));
        }
        dst += 1;
      }
    }
  }
}

function decodePdfLiteral(raw) {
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

function decodePdfHex(hex, cmap) {
  const clean = hex.replace(/\s+/g, '').toUpperCase();
  if (!clean) return '';
  if (cmap.size > 0) {
    for (const width of [4, 2]) {
      if (clean.length % width === 0) {
        let mapped = '';
        let hits = 0;
        for (let i = 0; i < clean.length; i += width) {
          const code = clean.slice(i, i + width);
          const val = cmap.get(code);
          if (val !== undefined) {
            mapped += val;
            hits += 1;
          } else {
            mapped += decodeHexToCodePoints(code);
          }
        }
        if (hits > 0) return mapped;
      }
    }
  }
  return decodeHexToCodePoints(clean);
}

function readBalancedLiteral(src, openIdx) {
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

function extractTextFromBtBlock(block, cmap) {
  const parts = [];
  let i = 0;
  while (i < block.length) {
    const ch = block[i];
    if (ch === '(') {
      const { raw, endIdx } = readBalancedLiteral(block, i);
      const tail = block.slice(endIdx, endIdx + 16);
      if (/^\s*(?:Tj|'|")/.test(tail)) parts.push(decodePdfLiteral(raw));
      i = endIdx;
      continue;
    }
    if (ch === '<' && block[i + 1] !== '<') {
      const close = block.indexOf('>', i + 1);
      if (close !== -1) {
        const tail = block.slice(close + 1, close + 16);
        if (/^\s*(?:Tj|'|")/.test(tail)) parts.push(decodePdfHex(block.slice(i + 1, close), cmap));
        i = close + 1;
        continue;
      }
    }
    if (ch === '[') {
      const arrEnd = block.indexOf(']', i + 1);
      if (arrEnd !== -1 && /^\s*TJ/.test(block.slice(arrEnd + 1, arrEnd + 16))) {
        const inner = block.slice(i + 1, arrEnd);
        let j = 0;
        let line = '';
        while (j < inner.length) {
          if (inner[j] === '(') {
            const lit = readBalancedLiteral(inner, j);
            line += decodePdfLiteral(lit.raw);
            j = lit.endIdx;
          } else if (inner[j] === '<') {
            const hc = inner.indexOf('>', j + 1);
            if (hc === -1) break;
            line += decodePdfHex(inner.slice(j + 1, hc), cmap);
            j = hc + 1;
          } else {
            j += 1;
          }
        }
        if (line) parts.push(line);
        i = arrEnd + 1;
        continue;
      }
    }
    i += 1;
  }
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

function decompressStreamBytes(rawStream, dictText) {
  if (!/\/FlateDecode\b/.test(dictText)) return rawStream;
  try {
    return zlib.inflateSync(rawStream);
  } catch {
    try {
      return zlib.inflateRawSync(rawStream);
    } catch {
      return null;
    }
  }
}

export function extractPdf(buffer) {
  const latin = buffer.toString('latin1');
  if (!latin.startsWith('%PDF-')) {
    throw new Error('Invalid PDF header (missing %PDF-)');
  }
  if (/\/Encrypt\b/.test(latin)) {
    return {
      ok: false,
      encrypted: true,
      sections: [],
      text: '',
      fallback_hint: 'encrypted_pdf_use_multimodal_or_decrypt',
    };
  }

  const cmap = new Map();
  const decodedStreams = [];
  const streamRe = /<<([\s\S]{0,1200}?)>>\s*stream\r?\n/g;
  for (const m of latin.matchAll(streamRe)) {
    const dict = m[1] ?? '';
    if (/\/Subtype\s*\/Image\b/.test(dict)) continue;
    const start = (m.index ?? 0) + m[0].length;
    const end = latin.indexOf('endstream', start);
    if (end === -1) continue;
    const rawSlice = buffer.subarray(start, end);
    const inflated = decompressStreamBytes(rawSlice, dict);
    if (!inflated) continue;
    const streamText = inflated.toString('latin1');
    if (streamText.includes('beginbfchar') || streamText.includes('beginbfrange')) {
      parseToUnicodeCMap(streamText, cmap);
    }
    decodedStreams.push(streamText);
  }

  const lines = [];
  for (const st of decodedStreams) {
    for (const bt of st.matchAll(/BT\b([\s\S]*?)ET\b/g)) {
      const line = extractTextFromBtBlock(bt[1] ?? '', cmap);
      if (line) lines.push(line);
    }
  }
  const text = lines.join('\n').trim();
  if (!text) {
    return {
      ok: true,
      encrypted: false,
      sections: [],
      text: '',
      fallback_hint: 'scanned_or_image_pdf_use_multimodal_read_file',
    };
  }
  return { ok: true, encrypted: false, sections: [{ title: 'PDF Content', text }], text };
}

export function buildSamplePdfBuffer(lines, compress = false) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const ops = ['BT', '/F1 12 Tf'];
  lines.forEach((line, idx) => ops.push(`1 0 0 1 72 ${720 - idx * 18} Tm (${esc(line)}) Tj`));
  ops.push('ET');
  const rawPayload = Buffer.from(ops.join('\n'), 'latin1');
  const payload = compress ? zlib.deflateSync(rawPayload) : rawPayload;
  const filter = compress ? ' /Filter /FlateDecode' : '';

  const objs = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${payload.length}${filter} >> stream\n${payload.toString('latin1')}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ];
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}
