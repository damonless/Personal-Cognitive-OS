import { colLettersToIndex, decodeXmlEntities, findPlaceholderLeaks } from './text-checks.mjs';

const FORMULA_ERRORS = new Set(['#REF!', '#DIV/0!', '#VALUE!', '#NAME?', '#N/A', '#N/A!', '#NUM!', '#NULL!']);

function parseWorkbookRels(archive) {
  const relsText = archive.readEntryText('xl/_rels/workbook.xml.rels') ?? '';
  const relMap = new Map();
  for (const m of relsText.matchAll(/<Relationship\s+([^>]+?)\/?>/g)) {
    const id = /\bId=["']([^"']+)["']/.exec(m[1] ?? '')?.[1];
    const target = /\bTarget=["']([^"']+)["']/.exec(m[1] ?? '')?.[1];
    if (!id || !target) continue;
    const clean = target.replace(/^\/+/, '').replace(/^\.\//, '');
    relMap.set(id, clean.startsWith('xl/') ? clean : `xl/${clean}`);
  }
  return relMap;
}

function parseWorkbookSheets(archive, relMap) {
  const wbText = archive.readEntryText('xl/workbook.xml') ?? '';
  const sheets = [];
  for (const m of wbText.matchAll(/<sheet\s+([^>]+?)\/?>/g)) {
    const name = /\bname=["']([^"']+)["']/.exec(m[1] ?? '')?.[1];
    const rId = /\b(?:r:id|id)=["']([^"']+)["']/.exec(m[1] ?? '')?.[1];
    const targetPath = rId ? relMap.get(rId) : undefined;
    if (name && targetPath) sheets.push({ name: decodeXmlEntities(name), path: targetPath });
  }
  return { wbText, sheets };
}

function stripPhoneticAndReadRuns(xml) {
  const clean = xml.replace(/<rPh\b[^>]*\/>|<rPh\b[^>]*>[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const tm of clean.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += tm[1] ?? '';
  return decodeXmlEntities(out);
}

function parseSharedStrings(archive) {
  const sstText = archive.readEntryText('xl/sharedStrings.xml');
  if (!sstText) return [];
  const list = [];
  for (const si of sstText.matchAll(/<si\b([^>]*?)(?:\/>|>([\s\S]*?)<\/si>)/g)) {
    list.push(si[2] ? stripPhoneticAndReadRuns(si[2]) : '');
  }
  return list;
}

function resolveCellValue(attrs, inner, sharedStrings, sheetName, defects, stats) {
  const rMatch = /\br=["']([A-Za-z]+)(\d+)["']/.exec(attrs);
  const cellType = /\bt=["']([^"']+)["']/.exec(attrs)?.[1] ?? '';
  const cellRef = rMatch ? `${rMatch[1]}${rMatch[2]}` : '';
  const colIdx = rMatch?.[1] ? colLettersToIndex(rMatch[1]) : -1;
  if (colIdx > 16383) {
    defects.push({
      code: 'INVALID_CELL_COORDINATE',
      severity: 'error',
      location: `${sheetName}!${cellRef || attrs}`,
      message: `Cell column index ${colIdx} exceeds Excel max 16383 (XFD).`,
    });
    return null;
  }

  const hasFormula = /<f(?:\s[^>]*)?>([\s\S]*?)<\/f>/.test(inner) || /<f\b[^>]*\/>/.test(inner);
  const vRaw = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1]?.trim() ?? '';
  const isBlock = /<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] ?? null;
  const inlineText = isBlock !== null ? stripPhoneticAndReadRuns(isBlock) : null;

  let val = '';
  if (vRaw.length > 0) {
    if (cellType === 's') val = sharedStrings[Number.parseInt(vRaw, 10)] ?? '';
    else if (cellType === 'b') val = vRaw === '1' ? 'TRUE' : 'FALSE';
    else if (cellType === 'str') val = decodeXmlEntities(vRaw);
    else val = vRaw;
  } else if (inlineText !== null) {
    val = inlineText;
  }

  if (hasFormula && vRaw.length === 0 && inlineText === null) {
    stats.uncachedFormulas += 1;
    defects.push({
      code: 'UNCACHED_FORMULA',
      severity: 'error',
      location: `${sheetName}!${cellRef}`,
      message: `Uncached formula in cell ${sheetName}!${cellRef}.`,
    });
    val = '';
  }
  if (cellType === 'e' || FORMULA_ERRORS.has(val)) {
    stats.formulaErrors += 1;
    defects.push({
      code: 'FORMULA_ERROR',
      severity: 'error',
      location: `${sheetName}!${cellRef}`,
      message: `Excel formula error "${val || '#ERROR!'}" in cell ${sheetName}!${cellRef}.`,
    });
  }
  return { colIdx, val };
}

function validateExpectedHeaders(sheetName, actualHeaders, expectedShape, defects) {
  if (!expectedShape?.headers) return;
  const expectedCols = Array.isArray(expectedShape.headers)
    ? expectedShape.headers
    : expectedShape.headers[sheetName];
  if (!expectedCols || expectedCols.length === 0) return;
  for (const req of expectedCols) {
    if (!actualHeaders.includes(req)) {
      defects.push({
        code: 'SHAPE_CONFORMANCE_DEVIATION',
        severity: 'error',
        location: `${sheetName}!Headers`,
        message: `Missing required header column "${req}" in sheet "${sheetName}".`,
      });
    }
  }
  if (expectedShape.strictColumns) {
    for (const act of actualHeaders) {
      if (act && !expectedCols.includes(act)) {
        defects.push({
          code: 'SHAPE_CONFORMANCE_DEVIATION',
          severity: 'error',
          location: `${sheetName}!Headers`,
          message: `Unexpected extra header column "${act}" in sheet "${sheetName}".`,
        });
      }
    }
  }
}

function inspectSingleSheet(sheet, sheetXml, sharedStrings, options, defects, stats) {
  const sheetRows = [];
  let sheetCells = 0;
  for (const rowMatch of sheetXml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rowCells = [];
    for (const cm of (rowMatch[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const cell = resolveCellValue(cm[1] ?? '', cm[2] ?? '', sharedStrings, sheet.name, defects, stats);
      if (!cell) continue;
      const idx = cell.colIdx >= 0 ? cell.colIdx : rowCells.length;
      while (rowCells.length < idx) rowCells.push('');
      rowCells[idx] = cell.val;
      sheetCells += 1;
    }
    sheetRows.push(rowCells);
  }
  stats.cells += sheetCells;
  if (sheetCells === 0 || !sheetRows.some((r) => r.some((c) => c.trim().length > 0))) {
    defects.push({
      code: 'EMPTY_SHEET',
      severity: 'error',
      location: sheet.name,
      message: `Worksheet "${sheet.name}" is completely empty.`,
    });
  }
  validateExpectedHeaders(sheet.name, sheetRows[0] ?? [], options.expectedShape, defects);
  return [`## Sheet: ${sheet.name}`, ...sheetRows.map((r) => r.join('\t'))].join('\n');
}

export function inspectXlsx(archive, options = {}) {
  const defects = [];
  const stats = { sheets: 0, cells: 0, uncachedFormulas: 0, formulaErrors: 0 };
  const relMap = parseWorkbookRels(archive);
  const { wbText, sheets } = parseWorkbookSheets(archive, relMap);
  stats.sheets = sheets.length;

  if (!wbText || sheets.length === 0) {
    defects.push(
      archive.defect ?? {
        code: 'ERR_ARCHIVE_CORRUPTED',
        severity: 'error',
        location: 'xl/workbook.xml',
        message: 'Missing or empty xl/workbook.xml in XLSX archive.',
      }
    );
    return { ok: false, format: 'xlsx', filePath: options.filePath, canonicalText: '', defects, stats };
  }

  const names = sheets.map((s) => s.name);
  for (const req of options.expectedShape?.sheets ?? []) {
    if (!names.includes(req)) {
      defects.push({
        code: 'SHAPE_CONFORMANCE_DEVIATION',
        severity: 'error',
        location: req,
        message: `Expected sheet "${req}" is missing from workbook.`,
      });
    }
  }
  if (options.expectedShape?.strictColumns && options.expectedShape.sheets) {
    for (const act of names) {
      if (!options.expectedShape.sheets.includes(act)) {
        defects.push({
          code: 'SHAPE_CONFORMANCE_DEVIATION',
          severity: 'error',
          location: act,
          message: `Unexpected sheet "${act}" present in workbook.`,
        });
      }
    }
  }

  const sharedStrings = parseSharedStrings(archive);
  const parts = sheets.map((s) =>
    inspectSingleSheet(s, archive.readEntryText(s.path) ?? '', sharedStrings, options, defects, stats)
  );
  const canonicalText = parts.join('\n');
  if (options.checkPlaceholders !== false) {
    defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || 'xlsx'));
  }
  if (archive.defect && !defects.includes(archive.defect)) defects.unshift(archive.defect);

  return {
    ok: defects.every((d) => d.severity !== 'error'),
    format: 'xlsx',
    filePath: options.filePath,
    canonicalText,
    defects,
    stats,
  };
}
