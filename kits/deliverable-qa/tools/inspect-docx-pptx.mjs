import { decodeXmlEntities, findPlaceholderLeaks } from './text-checks.mjs';

function parseDocxParagraph(content) {
  let headingPrefix = '';
  const styleMatch = /<w:pStyle\s+[^>]*?w:val=["'](?:Heading\s*(\d+)|heading\s*(\d+)|Title)["']/i.exec(content);
  if (styleMatch) {
    const rawLevel = styleMatch[1] ?? styleMatch[2];
    const level = rawLevel ? Math.min(6, Math.max(1, Number.parseInt(rawLevel, 10))) : 1;
    headingPrefix = `${'#'.repeat(level)} `;
  }
  let pText = '';
  for (const run of content.matchAll(/<w:r(?:\s+[^>]*)?>([\s\S]*?)<\/w:r>/g)) {
    const innerRe = /<w:(t|tab|br)(?:\s+[^>]*)?>([\s\S]*?)<\/w:\1>|<w:(tab|br)\/>/g;
    for (const im of (run[1] ?? '').matchAll(innerRe)) {
      const tag = im[1] || im[3];
      if (tag === 't') pText += decodeXmlEntities(im[2] ?? '');
      else if (tag === 'tab') pText += '\t';
      else if (tag === 'br') pText += '\n';
    }
  }
  const trimmed = pText.trim();
  return trimmed ? `${headingPrefix}${trimmed}` : '';
}

function parseDocxTable(content) {
  const rows = [];
  for (const rm of content.matchAll(/<w:tr(?:\s+[^>]*)?>([\s\S]*?)<\/w:tr>/g)) {
    const cells = [];
    for (const cm of (rm[1] ?? '').matchAll(/<w:tc(?:\s+[^>]*)?>([\s\S]*?)<\/w:tc>/g)) {
      let cellText = '';
      for (const tm of (cm[1] ?? '').matchAll(/<w:t(?:\s+[^>]*)?>([\s\S]*?)<\/w:t>/g)) {
        cellText += decodeXmlEntities(tm[1] ?? '');
      }
      cells.push(cellText.trim());
    }
    if (cells.length > 0) rows.push(`| ${cells.join(' | ')} |`);
  }
  return rows;
}

export function inspectDocx(archive, options = {}) {
  const defects = [];
  const stats = { paragraphs: 0, tables: 0 };
  const docXml = archive.readEntryText('word/document.xml');
  if (!docXml) {
    defects.push(
      archive.defect ?? {
        code: 'ERR_ARCHIVE_CORRUPTED',
        severity: 'error',
        location: 'word/document.xml',
        message: 'Missing word/document.xml in DOCX archive.',
      }
    );
    return { ok: false, format: 'docx', filePath: options.filePath, canonicalText: '', defects, stats };
  }

  const parts = [];
  for (const block of docXml.matchAll(/<w:(p|tbl)(?:\s+[^>]*)?>([\s\S]*?)<\/w:\1>/g)) {
    if (block[1] === 'p') {
      stats.paragraphs += 1;
      const text = parseDocxParagraph(block[2] ?? '');
      if (text) parts.push(text);
    } else if (block[1] === 'tbl') {
      stats.tables += 1;
      parts.push(...parseDocxTable(block[2] ?? ''));
    }
  }

  const canonicalText = parts.join('\n\n');
  if (!canonicalText.trim()) {
    defects.push({
      code: 'EMPTY_DOCUMENT',
      severity: 'error',
      location: options.filePath || 'document',
      message: 'Word document (.docx) contains no readable text.',
    });
  }
  for (const h of options.expectedShape?.headings ?? []) {
    if (!canonicalText.toLowerCase().includes(h.toLowerCase())) {
      defects.push({
        code: 'SHAPE_CONFORMANCE_DEVIATION',
        severity: 'error',
        location: 'headings',
        message: `Expected heading "${h}" was not found in document.`,
      });
    }
  }
  if (options.checkPlaceholders !== false) {
    defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || 'docx'));
  }
  if (archive.defect && !defects.includes(archive.defect)) defects.unshift(archive.defect);

  return {
    ok: defects.every((d) => d.severity !== 'error'),
    format: 'docx',
    filePath: options.filePath,
    canonicalText,
    defects,
    stats,
  };
}

function extractSlideText(slideXml) {
  const texts = [];
  const pMatches = [...slideXml.matchAll(/<a:p(?:\s+[^>]*)?>([\s\S]*?)<\/a:p>/g)];
  if (pMatches.length > 0) {
    for (const pm of pMatches) {
      let line = '';
      for (const tm of (pm[1] ?? '').matchAll(/<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/g)) {
        line += decodeXmlEntities(tm[1] ?? '');
      }
      if (line.trim()) texts.push(line.trim());
    }
  } else {
    for (const tm of slideXml.matchAll(/<a:t(?:\s+[^>]*)?>([\s\S]*?)<\/a:t>/g)) {
      const dec = decodeXmlEntities(tm[1] ?? '').trim();
      if (dec) texts.push(dec);
    }
  }
  return texts.join('\n');
}

export function inspectPptx(archive, options = {}) {
  const defects = [];
  const stats = { slides: 0, emptySlides: 0 };
  const slideEntries = [];
  for (const name of archive.entries?.keys() ?? []) {
    const m = /^ppt\/slides\/slide(\d+)\.xml$/i.exec(name);
    if (m?.[1]) slideEntries.push({ num: Number.parseInt(m[1], 10), path: name });
  }
  slideEntries.sort((a, b) => a.num - b.num);
  stats.slides = slideEntries.length;

  if (slideEntries.length === 0) {
    defects.push(
      archive.defect ?? {
        code: 'EMPTY_PRESENTATION',
        severity: 'error',
        location: options.filePath || 'pptx',
        message: 'Presentation (.pptx) contains no slides.',
      }
    );
    return { ok: false, format: 'pptx', filePath: options.filePath, canonicalText: '', defects, stats };
  }

  const parts = [];
  let nonEmptySlides = 0;
  for (const slide of slideEntries) {
    const content = extractSlideText(archive.readEntryText(slide.path) ?? '');
    if (!content.trim()) {
      stats.emptySlides += 1;
      defects.push({
        code: 'EMPTY_SLIDE',
        severity: 'warning',
        location: `Slide ${slide.num}`,
        message: `Slide ${slide.num} contains no readable text.`,
      });
    } else {
      nonEmptySlides += 1;
    }
    parts.push(`## Slide ${slide.num}\n${content}`);
  }

  if (nonEmptySlides === 0) {
    defects.push(
      archive.defect ?? {
        code: 'EMPTY_PRESENTATION',
        severity: 'error',
        location: options.filePath || 'pptx',
        message: 'All slides in presentation (.pptx) are empty.',
      }
    );
  }
  const canonicalText = parts.join('\n\n');
  if (options.checkPlaceholders !== false) {
    defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || 'pptx'));
  }
  if (archive.defect && !defects.includes(archive.defect)) defects.unshift(archive.defect);

  return {
    ok: defects.every((d) => d.severity !== 'error'),
    format: 'pptx',
    filePath: options.filePath,
    canonicalText,
    defects,
    stats,
  };
}
