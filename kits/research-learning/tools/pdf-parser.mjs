import zlib from 'node:zlib';
import {
  assessTextQuality,
  createEmptyCMap,
  decodePdfHexWithCMap,
  decodePdfLiteral,
  mergeToUnicodeCMap,
  parseToUnicodeCMap,
  readBalancedLiteral,
} from './pdf-cmap.mjs';

const COMPLEX_FALLBACK_HINT = 'complex_or_garbled_pdf_use_cataloging_workbench_or_multimodal';
const SCANNED_FALLBACK_HINT = 'scanned_or_image_pdf_use_multimodal_read_file';

function readBalancedDict(src, openIdx) {
  let depth = 0;
  let i = openIdx;
  while (i < src.length) {
    if (src[i] === '(') {
      i = readBalancedLiteral(src, i).endIdx;
      continue;
    }
    if (src[i] === '<' && src[i + 1] === '<') {
      depth += 1;
      i += 2;
      continue;
    }
    if (src[i] === '>' && src[i + 1] === '>') {
      depth -= 1;
      i += 2;
      if (depth === 0) return { inner: src.slice(openIdx + 2, i - 2), endIdx: i };
      continue;
    }
    i += 1;
  }
  return null;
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

function parseIndirectObjects(buffer, latin) {
  const objects = new Map();
  const objRe = /(?:^|[\r\n])\s*(\d+)\s+(\d+)\s+obj\b/g;
  for (const m of latin.matchAll(objRe)) {
    const objNum = Number.parseInt(m[1], 10);
    const bodyStart = (m.index ?? 0) + m[0].length;
    const endObjIdx = latin.indexOf('endobj', bodyStart);
    if (endObjIdx === -1) continue;
    let dict = '';
    let dictEnd = bodyStart;
    const afterWs = latin.slice(bodyStart).match(/^\s*/)?.[0].length ?? 0;
    const firstPos = bodyStart + afterWs;
    if (latin[firstPos] === '<' && latin[firstPos + 1] === '<') {
      const balanced = readBalancedDict(latin, firstPos);
      if (balanced && balanced.endIdx <= endObjIdx) {
        dict = balanced.inner;
        dictEnd = balanced.endIdx;
      }
    }
    let streamText = null;
    const streamMatch = latin.slice(dictEnd, Math.min(endObjIdx, dictEnd + 64)).match(/^\s*stream\r?\n/);
    if (streamMatch) {
      const sStart = dictEnd + streamMatch[0].length;
      const lenMatch = dict.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/);
      const declaredLen = lenMatch ? Number.parseInt(lenMatch[1], 10) : -1;
      let sEnd = -1;
      if (declaredLen >= 0 && sStart + declaredLen <= endObjIdx) {
        const tail = latin.slice(sStart + declaredLen, Math.min(endObjIdx, sStart + declaredLen + 16));
        if (/^\s*endstream/.test(tail)) sEnd = sStart + declaredLen;
      }
      if (sEnd === -1) sEnd = latin.indexOf('endstream', sStart);
      if (sEnd !== -1 && sEnd <= endObjIdx && !/\/Subtype\s*\/Image\b/.test(dict)) {
        const inflated = decompressStreamBytes(buffer.subarray(sStart, sEnd), dict);
        if (inflated) streamText = inflated.toString('latin1');
      }
    }
    objects.set(objNum, { objNum, dict, body: latin.slice(bodyStart, endObjIdx), streamText });
  }
  return objects;
}

function extractSubDict(dictText, keyName, objects) {
  const keyRe = new RegExp(`/${keyName}\\b`);
  const km = keyRe.exec(dictText);
  if (!km) return '';
  const rest = dictText.slice(km.index + km[0].length);
  const wsLen = rest.match(/^\s*/)?.[0].length ?? 0;
  const start = km.index + km[0].length + wsLen;
  if (dictText[start] === '<' && dictText[start + 1] === '<') {
    return readBalancedDict(dictText, start)?.inner ?? '';
  }
  const refMatch = rest.match(/^\s*(\d+)\s+\d+\s+R\b/);
  if (refMatch) return objects.get(Number.parseInt(refMatch[1], 10))?.dict ?? '';
  return '';
}

function resolvePageOrder(objects) {
  let rootPagesNum = null;
  for (const obj of objects.values()) {
    if (/\/Type\s*\/Catalog\b/.test(obj.dict)) {
      const pm = obj.dict.match(/\/Pages\s+(\d+)\s+\d+\s+R\b/);
      if (pm) rootPagesNum = Number.parseInt(pm[1], 10);
      break;
    }
  }
  const pages = [];
  const visited = new Set();
  const visit = (objNum, inheritedRes) => {
    if (visited.has(objNum)) return;
    visited.add(objNum);
    const obj = objects.get(objNum);
    if (!obj) return;
    const ownRes = extractSubDict(obj.dict, 'Resources', objects);
    const resDict = ownRes || inheritedRes;
    const kidsMatch = obj.dict.match(/\/Kids\s*\[([\s\S]*?)\]/);
    if (kidsMatch && /\/Type\s*\/Pages\b/.test(obj.dict)) {
      for (const ref of kidsMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)) {
        visit(Number.parseInt(ref[1], 10), resDict);
      }
      return;
    }
    if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict) || !kidsMatch) {
      pages.push({ obj, resourcesDict: resDict });
    }
  };
  if (rootPagesNum !== null) visit(rootPagesNum, '');
  if (pages.length === 0) {
    for (const obj of objects.values()) {
      if (/\/Type\s*\/Page\b(?!s)/.test(obj.dict)) {
        pages.push({ obj, resourcesDict: extractSubDict(obj.dict, 'Resources', objects) });
      }
    }
  }
  return pages;
}

function resolvePageFonts(resourcesDict, objects, fontCmapByObj) {
  const fontMap = new Map();
  if (!resourcesDict) return fontMap;
  const fontDict = extractSubDict(resourcesDict, 'Font', objects);
  if (!fontDict) return fontMap;
  for (const fm of fontDict.matchAll(/\/([A-Za-z0-9_.+-]+)\s+(\d+)\s+\d+\s+R\b/g)) {
    const cmap = fontCmapByObj.get(Number.parseInt(fm[2], 10));
    if (cmap) fontMap.set(fm[1], cmap);
  }
  return fontMap;
}

function extractTextFromBtBlock(block, pageFonts, fallbackCmap) {
  const parts = [];
  let activeCmap = fallbackCmap;
  let i = 0;
  while (i < block.length) {
    const ch = block[i];
    if (ch === '/') {
      const tf = block.slice(i).match(/^\/([A-Za-z0-9_.+-]+)\s+[-+]?\d*\.?\d+\s+Tf\b/);
      if (tf) {
        activeCmap = pageFonts.get(tf[1]) ?? fallbackCmap;
        i += tf[0].length;
        continue;
      }
    }
    if (ch === '(') {
      const { raw, endIdx } = readBalancedLiteral(block, i);
      if (/^\s*(?:Tj|'|")/.test(block.slice(endIdx, endIdx + 16))) parts.push(decodePdfLiteral(raw));
      i = endIdx;
      continue;
    }
    if (ch === '<' && block[i + 1] !== '<') {
      const close = block.indexOf('>', i + 1);
      if (close !== -1) {
        if (/^\s*(?:Tj|'|")/.test(block.slice(close + 1, close + 16))) {
          parts.push(decodePdfHexWithCMap(block.slice(i + 1, close), activeCmap));
        }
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
            line += decodePdfHexWithCMap(inner.slice(j + 1, hc), activeCmap);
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

function extractStreamsText(streams, pageFonts, fallbackCmap) {
  const lines = [];
  for (const st of streams) {
    for (const bt of st.matchAll(/BT\b([\s\S]*?)ET\b/g)) {
      const line = extractTextFromBtBlock(bt[1] ?? '', pageFonts, fallbackCmap);
      if (line) lines.push(line);
    }
  }
  return lines.join('\n').trim();
}

export function extractPdf(buffer, options = {}) {
  const latin = buffer.toString('latin1');
  if (!latin.startsWith('%PDF-')) throw new Error('Invalid PDF header (missing %PDF-)');
  if (/\/Encrypt\b/.test(latin)) {
    return { ok: false, encrypted: true, total_pages: 0, pages_extracted: 0, sections: [], text: '', fallback_hint: 'encrypted_pdf_use_multimodal_or_decrypt' };
  }

  const objects = parseIndirectObjects(buffer, latin);
  const fontCmapByObj = new Map();
  const fallbackCmap = createEmptyCMap();
  for (const obj of objects.values()) {
    if (obj.streamText && (obj.streamText.includes('beginbfchar') || obj.streamText.includes('beginbfrange'))) {
      mergeToUnicodeCMap(obj.streamText, fallbackCmap);
    }
    const tu = obj.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R\b/);
    if (tu) {
      const tuObj = objects.get(Number.parseInt(tu[1], 10));
      if (tuObj?.streamText) fontCmapByObj.set(obj.objNum, parseToUnicodeCMap(tuObj.streamText));
    }
  }

  const orderedPages = resolvePageOrder(objects);
  let pageTexts = [];
  if (orderedPages.length > 0) {
    for (const p of orderedPages) {
      const streams = [];
      const arrMatch = p.obj.dict.match(/\/Contents\s*\[([\s\S]*?)\]/);
      const singleMatch = p.obj.dict.match(/\/Contents\s+(\d+)\s+\d+\s+R\b/);
      const refs = arrMatch ? [...arrMatch[1].matchAll(/(\d+)\s+\d+\s+R\b/g)].map((r) => Number.parseInt(r[1], 10)) : singleMatch ? [Number.parseInt(singleMatch[1], 10)] : [];
      for (const id of refs) {
        const st = objects.get(id)?.streamText;
        if (st) streams.push(st);
      }
      pageTexts.push(extractStreamsText(streams, resolvePageFonts(p.resourcesDict, objects, fontCmapByObj), fallbackCmap));
    }
  } else {
    const allStreams = [...objects.values()].map((o) => o.streamText).filter(Boolean);
    const legacy = extractStreamsText(allStreams, new Map(), fallbackCmap);
    if (legacy) pageTexts = [legacy];
  }

  const totalPages = orderedPages.length > 0 ? orderedPages.length : pageTexts.length;
  const pStart = Number.isInteger(options.page_start) && options.page_start >= 1 ? options.page_start : 1;
  const pEnd = Number.isInteger(options.page_end) && options.page_end >= pStart ? Math.min(options.page_end, Math.max(totalPages, 1)) : Math.max(totalPages, 1);
  const slicedSections = [];
  for (let p = pStart; p <= pEnd && p <= pageTexts.length; p += 1) {
    const pt = pageTexts[p - 1] ?? '';
    slicedSections.push({ title: `Page ${p}`, page: p, text: pt, char_count: pt.length, is_likely_scanned: pt.trim().length < 20 });
  }

  if (options.mode === 'metadata') {
    return { ok: true, encrypted: false, total_pages: totalPages, pages_extracted: slicedSections.length, sections: slicedSections, text: '' };
  }
  const combined = slicedSections.map((s) => s.text).filter(Boolean).join('\n').trim();
  if (!combined) {
    const hasObjStm = /\/ObjStm\b/.test(latin);
    return {
      ok: true,
      encrypted: false,
      total_pages: totalPages,
      pages_extracted: slicedSections.length,
      sections: slicedSections,
      text: '',
      fallback_hint: hasObjStm ? COMPLEX_FALLBACK_HINT : SCANNED_FALLBACK_HINT,
    };
  }
  const quality = assessTextQuality(combined);
  if (quality.garbled) {
    return {
      ok: true,
      encrypted: false,
      total_pages: totalPages,
      pages_extracted: slicedSections.length,
      sections: slicedSections,
      text: combined.slice(0, 400),
      quality_warning: `High mojibake/control ratio (${quality.mojibakeRatio}); truncated preview.`,
      fallback_hint: COMPLEX_FALLBACK_HINT,
    };
  }
  return { ok: true, encrypted: false, total_pages: totalPages, pages_extracted: slicedSections.length, sections: slicedSections, text: combined };
}

function finalizePdfObjects(objs, rootObjNum) {
  let pdf = '%PDF-1.4\n';
  const offsets = [0];
  for (const obj of objs) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += `${obj}\n`;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer << /Size ${objs.length + 1} /Root ${rootObjNum} 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

export function buildSamplePdfBuffer(lines, compress = false) {
  const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
  const ops = ['BT', '/F1 12 Tf'];
  lines.forEach((line, idx) => ops.push(`1 0 0 1 72 ${720 - idx * 18} Tm (${esc(line)}) Tj`));
  ops.push('ET');
  const rawPayload = Buffer.from(ops.join('\n'), 'latin1');
  const payload = compress ? zlib.deflateSync(rawPayload) : rawPayload;
  const filter = compress ? ' /Filter /FlateDecode' : '';
  return finalizePdfObjects([
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj',
    `4 0 obj << /Length ${payload.length}${filter} >> stream\n${payload.toString('latin1')}\nendstream endobj`,
    '5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
  ], 1);
}

export function buildSampleCjkPdfBuffer() {
  const cmap1 = zlib.deflateSync(Buffer.from('begincodespacerange\n<0001> <0003>\nendcodespacerange\nbeginbfchar\n<0001> <4E2D>\nendbfchar\nbeginbfrange\n<0002> <0003> [<6587> <6D4B>]\nendbfrange\n', 'latin1'));
  const cmap2 = zlib.deflateSync(Buffer.from('begincodespacerange\n<0001> <0002>\nendcodespacerange\nbeginbfchar\n<0001> <8BD5>\n<0002> <9875>\nendbfchar\n', 'latin1'));
  const p1 = zlib.deflateSync(Buffer.from('BT\n/F1 12 Tf\n<000100020003> Tj\n/F2 12 Tf\n<0001> Tj\nET', 'latin1'));
  const p2 = zlib.deflateSync(Buffer.from('BT\n/F2 12 Tf\n<0002> Tj\nET', 'latin1'));
  return finalizePdfObjects([
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 /Resources << /Font << /F1 7 0 R /F2 8 0 R >> >> >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Page /Parent 2 0 R /Contents 6 0 R >> endobj',
    `5 0 obj << /Length ${p1.length} /Filter /FlateDecode >> stream\n${p1.toString('latin1')}\nendstream endobj`,
    `6 0 obj << /Length ${p2.length} /Filter /FlateDecode >> stream\n${p2.toString('latin1')}\nendstream endobj`,
    '7 0 obj << /Type /Font /Subtype /Type0 /ToUnicode 9 0 R >> endobj',
    '8 0 obj << /Type /Font /Subtype /Type0 /ToUnicode 10 0 R >> endobj',
    `9 0 obj << /Length ${cmap1.length} /Filter /FlateDecode >> stream\n${cmap1.toString('latin1')}\nendstream endobj`,
    `10 0 obj << /Length ${cmap2.length} /Filter /FlateDecode >> stream\n${cmap2.toString('latin1')}\nendstream endobj`,
  ], 1);
}
