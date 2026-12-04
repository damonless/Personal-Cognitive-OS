import { findPlaceholderLeaks } from './text-checks.mjs';

function parseDelimitedWithState(text, delimiter) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let quoteStartRow = 1;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
      quoteStartRow = rows.length + 1;
    } else if (ch === delimiter) {
      row.push(field);
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field);
      field = '';
      rows.push(row);
      row = [];
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return { rows, unclosedQuote: inQuotes, quoteStartRow };
}

function checkDelimitedHeaders(headerRow, format, expectedShape, defects) {
  const headersMap = expectedShape?.headers;
  if (!headersMap) return;
  const reqHeaders = Array.isArray(headersMap)
    ? headersMap
    : headersMap.default ?? headersMap[format] ?? Object.values(headersMap)[0] ?? [];
  for (const reqCol of reqHeaders) {
    if (!headerRow.includes(reqCol)) {
      defects.push({
        code: 'SHAPE_CONFORMANCE_DEVIATION',
        severity: 'error',
        location: 'Headers',
        message: `Missing required header column "${reqCol}".`,
      });
    }
  }
  if (expectedShape.strictColumns) {
    for (const act of headerRow) {
      if (act && !reqHeaders.includes(act)) {
        defects.push({
          code: 'SHAPE_CONFORMANCE_DEVIATION',
          severity: 'error',
          location: 'Headers',
          message: `Unexpected extra header column "${act}".`,
        });
      }
    }
  }
}

export function inspectDelimited(content, delimiter, format, options = {}) {
  const defects = [];
  const stats = { rows: 0, cols: 0 };
  if (!content.trim()) {
    defects.push({ code: 'EMPTY_TABLE', severity: 'error', location: options.filePath || format, message: `Delimited file (.${format}) is empty.` });
    return { ok: false, format, filePath: options.filePath, canonicalText: '', defects, stats };
  }
  const parsed = parseDelimitedWithState(content, delimiter);
  const rows = parsed.rows;
  if (parsed.unclosedQuote) {
    defects.push({ code: 'UNCLOSED_QUOTE', severity: 'error', location: `Row ${parsed.quoteStartRow}`, message: `Unclosed quoted field starting at row ${parsed.quoteStartRow}.` });
  }
  while (rows.length > 0 && rows[rows.length - 1].every((c) => c.trim().length === 0)) rows.pop();
  stats.rows = rows.length;
  if (rows.length === 0) {
    defects.push({ code: 'EMPTY_TABLE', severity: 'error', location: options.filePath || format, message: `Delimited file (.${format}) contains no rows.` });
    return { ok: false, format, filePath: options.filePath, canonicalText: '', defects, stats };
  }
  const headerRow = rows[0] ?? [];
  stats.cols = headerRow.length;
  for (let r = 1; r < rows.length; r += 1) {
    if ((rows[r] ?? []).length !== headerRow.length) {
      defects.push({ code: 'RAGGED_COLUMNS', severity: 'error', location: `Row ${r + 1}`, message: `Row ${r + 1} has ${rows[r].length} columns, expected ${headerRow.length}.` });
    }
  }
  checkDelimitedHeaders(headerRow, format, options.expectedShape, defects);
  const canonicalText = rows.map((r) => r.join('\t')).join('\n');
  if (options.checkPlaceholders !== false) defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || format));
  return { ok: defects.every((d) => d.severity !== 'error'), format, filePath: options.filePath, canonicalText, defects, stats };
}

function validateJsonObjectShape(obj, expectedShape, defects, prefix = '') {
  if (!expectedShape || obj === null || typeof obj !== 'object' || Array.isArray(obj)) return;
  const reqKeys = expectedShape.requiredKeys ?? [];
  for (const k of reqKeys) {
    if (!(k in obj)) {
      defects.push({ code: 'SHAPE_CONFORMANCE_DEVIATION', severity: 'error', location: `${prefix}${k}`, message: `Required key "${k}" is missing.` });
    }
  }
  if (expectedShape.strictKeys && reqKeys.length > 0) {
    for (const k of Object.keys(obj)) {
      if (!reqKeys.includes(k)) {
        defects.push({ code: 'SHAPE_CONFORMANCE_DEVIATION', severity: 'error', location: `${prefix}${k}`, message: `Unexpected extra key "${k}".` });
      }
    }
  }
}

export function inspectJson(content, options = {}) {
  const defects = [];
  const stats = { keys: 0 };
  if (!content.trim()) {
    defects.push({ code: 'INVALID_JSON', severity: 'error', location: options.filePath || 'json', message: 'JSON document is empty.' });
    return { ok: false, format: 'json', filePath: options.filePath, canonicalText: '', defects, stats };
  }
  let parsed;
  try {
    parsed = JSON.parse(content);
  } catch (err) {
    defects.push({ code: 'INVALID_JSON', severity: 'error', location: options.filePath || 'json', message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` });
    return { ok: false, format: 'json', filePath: options.filePath, canonicalText: '', defects, stats };
  }
  const canonicalText = JSON.stringify(parsed, null, 2);
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    stats.keys = Object.keys(parsed).length;
    validateJsonObjectShape(parsed, options.expectedShape, defects);
  }
  if (options.checkPlaceholders !== false) defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || 'json'));
  return { ok: defects.every((d) => d.severity !== 'error'), format: 'json', filePath: options.filePath, canonicalText, defects, stats };
}

export function inspectJsonl(content, options = {}) {
  const defects = [];
  const lines = content.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const stats = { lines: lines.length };
  if (lines.length === 0) {
    defects.push({ code: 'EMPTY_DOCUMENT', severity: 'error', location: options.filePath || 'jsonl', message: 'JSONL document is empty.' });
    return { ok: false, format: 'jsonl', filePath: options.filePath, canonicalText: '', defects, stats };
  }
  const canonicalLines = [];
  lines.forEach((line, idx) => {
    try {
      const parsed = JSON.parse(line);
      canonicalLines.push(JSON.stringify(parsed));
      validateJsonObjectShape(parsed, options.expectedShape, defects, `Line ${idx + 1}:`);
    } catch (err) {
      defects.push({ code: 'INVALID_JSON', severity: 'error', location: `Line ${idx + 1}`, message: `Invalid JSON on line ${idx + 1}: ${err instanceof Error ? err.message : String(err)}` });
    }
  });
  const canonicalText = canonicalLines.join('\n');
  if (options.checkPlaceholders !== false) defects.push(...findPlaceholderLeaks(canonicalText, options.filePath || 'jsonl'));
  return { ok: defects.every((d) => d.severity !== 'error'), format: 'jsonl', filePath: options.filePath, canonicalText, defects, stats };
}

export function inspectMarkdown(content, options = {}) {
  const defects = [];
  const lines = content.split(/\r?\n/);
  const stats = { lines: lines.length };
  if (!content.trim()) {
    defects.push({ code: 'EMPTY_DOCUMENT', severity: 'error', location: options.filePath || 'md', message: 'Document is empty.' });
    return { ok: false, format: 'md', filePath: options.filePath, canonicalText: '', defects, stats };
  }
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let fenceStart = 0;
  const prose = [];
  lines.forEach((line, idx) => {
    if (!inFence) {
      const m = /^\s*(```+|~~~+)/.exec(line);
      if (m?.[1]) {
        inFence = true;
        fenceChar = m[1][0] ?? '`';
        fenceLen = m[1].length;
        fenceStart = idx + 1;
      } else {
        prose.push({ text: line, lineNum: idx + 1 });
      }
    } else {
      const c = /^\s*(```+|~~~+)\s*$/.exec(line);
      if (c?.[1]?.[0] === fenceChar && c[1].length >= fenceLen) inFence = false;
    }
  });
  if (inFence) defects.push({ code: 'UNCLOSED_CODE_FENCE', severity: 'error', location: `Line ${fenceStart}`, message: `Unclosed code fence starting at line ${fenceStart}.` });
  for (const h of options.expectedShape?.headings ?? []) {
    if (!content.toLowerCase().includes(h.toLowerCase())) {
      defects.push({ code: 'SHAPE_CONFORMANCE_DEVIATION', severity: 'error', location: 'headings', message: `Expected heading "${h}" was not found.` });
    }
  }
  if (options.checkPlaceholders !== false) {
    for (const item of prose) defects.push(...findPlaceholderLeaks(item.text, `${options.filePath || 'md'}:${item.lineNum}`));
  }
  return { ok: defects.every((d) => d.severity !== 'error'), format: 'md', filePath: options.filePath, canonicalText: content, defects, stats };
}
