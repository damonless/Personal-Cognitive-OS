export function decodeXmlEntities(str) {
  return str
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function stripTagsAndDecode(xml) {
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, ''));
}

function extractParagraphs(xml, paraTag, textTag) {
  const lines = [];
  const paraRe = new RegExp(`<${paraTag}\\b[^>]*>([\\s\\S]*?)<\\/${paraTag}>`, 'g');
  const textRe = new RegExp(`<${textTag}\\b[^>]*>([\\s\\S]*?)<\\/${textTag}>`, 'g');
  for (const pm of xml.matchAll(paraRe)) {
    const normalized = (pm[1] ?? '')
      .replace(/<w:tab\b[^>]*\/>/g, '\t')
      .replace(/<(?:w:br|a:br)\b[^>]*\/>/g, '\n');
    const chunks = [];
    for (const tm of normalized.matchAll(textRe)) {
      chunks.push(decodeXmlEntities(tm[1] ?? ''));
    }
    const line = chunks.join('').trim();
    if (line) lines.push(line);
  }
  return lines;
}

export function extractDocx(entries) {
  const docBuf = entries.get('word/document.xml');
  if (!docBuf) throw new Error('Missing word/document.xml in DOCX archive');
  const xml = docBuf.toString('utf8');
  const lines = extractParagraphs(xml, 'w:p', 'w:t');
  const text = lines.join('\n');
  return {
    sections: text ? [{ title: 'Document', text }] : [],
    text,
  };
}

function parseSharedStrings(entries) {
  const buf = entries.get('xl/sharedStrings.xml');
  if (!buf) return [];
  const xml = buf.toString('utf8');
  const strings = [];
  for (const m of xml.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) {
    const parts = [];
    for (const tm of (m[1] ?? '').matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/g)) {
      parts.push(decodeXmlEntities(tm[1] ?? ''));
    }
    strings.push(parts.join(''));
  }
  return strings;
}

function parseSheetNames(entries) {
  const buf = entries.get('xl/workbook.xml');
  if (!buf) return [];
  const names = [];
  for (const m of buf.toString('utf8').matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)) {
    if (m[1]) names.push(decodeXmlEntities(m[1]));
  }
  return names;
}

function parseCellText(attrs, body, sharedStrings) {
  const typeMatch = /\bt="([^"]+)"/.exec(attrs);
  const cellType = typeMatch?.[1] ?? '';
  if (cellType === 'inlineStr') {
    const tMatch = /<t\b[^>]*>([\s\S]*?)<\/t>/.exec(body);
    return tMatch?.[1] ? decodeXmlEntities(tMatch[1]) : stripTagsAndDecode(body);
  }
  const vMatch = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body);
  const rawVal = vMatch?.[1] ?? '';
  if (cellType === 's') {
    const idx = Number.parseInt(rawVal, 10);
    return Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? (sharedStrings[idx] ?? '') : '';
  }
  return decodeXmlEntities(rawVal);
}

function parseWorksheetRows(xml, sharedStrings) {
  const rows = [];
  for (const rm of xml.matchAll(/<row\b[^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [];
    for (const cm of (rm[1] ?? '').matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>/g)) {
      const val = parseCellText(cm[1] ?? '', cm[2] ?? '', sharedStrings).trim();
      if (val) cells.push(val);
    }
    if (cells.length > 0) rows.push(cells.join('\t'));
  }
  return rows;
}

export function extractXlsx(entries) {
  const sharedStrings = parseSharedStrings(entries);
  const sheetNames = parseSheetNames(entries);
  const sheetPaths = [...entries.keys()]
    .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0));
  if (sheetPaths.length === 0) throw new Error('No worksheets found in XLSX archive');

  const sections = [];
  for (let i = 0; i < sheetPaths.length; i += 1) {
    const sheetPath = sheetPaths[i];
    if (!sheetPath) continue;
    const xml = entries.get(sheetPath)?.toString('utf8') ?? '';
    const rows = parseWorksheetRows(xml, sharedStrings);
    const title = sheetNames[i] ?? `Sheet${i + 1}`;
    if (rows.length > 0) sections.push({ title, text: rows.join('\n') });
  }
  const text = sections.map((s) => `[${s.title}]\n${s.text}`).join('\n\n');
  return { sections, text };
}

export function extractPptx(entries) {
  const slidePaths = [...entries.keys()]
    .filter((k) => /^ppt\/slides\/slide\d+\.xml$/i.test(k))
    .sort((a, b) => Number(a.match(/\d+/)?.[0] ?? 0) - Number(b.match(/\d+/)?.[0] ?? 0));
  if (slidePaths.length === 0) throw new Error('No slides found in PPTX archive');

  const sections = [];
  for (let i = 0; i < slidePaths.length; i += 1) {
    const slidePath = slidePaths[i];
    if (!slidePath) continue;
    const xml = entries.get(slidePath)?.toString('utf8') ?? '';
    const lines = extractParagraphs(xml, 'a:p', 'a:t');
    if (lines.length > 0) sections.push({ title: `Slide ${i + 1}`, text: lines.join('\n') });
  }
  const text = sections.map((s) => `[${s.title}]\n${s.text}`).join('\n\n');
  return { sections, text };
}
