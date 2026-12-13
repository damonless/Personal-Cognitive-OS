#!/usr/bin/env node
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractDocx, extractPptx, extractXlsx } from './ooxml-parser.mjs';
import { buildSampleCjkPdfBuffer, buildSamplePdfBuffer, extractPdf } from './pdf-parser.mjs';
import { buildZipBuffer, readZipEntries } from './zip-archive.mjs';

const MAX_INPUT_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_CHARS = 6_000;
const DEFAULT_MAX_OUTPUT_UTF8_BYTES = 24_000;
const HARD_MAX_OUTPUT_UTF8_BYTES = 44_000;
const SUPPORTED_EXTS = new Set(['.pdf', '.docx', '.xlsx', '.pptx']);

function truncateUtf8Safe(text, maxChars, maxUtf8Bytes) {
  let truncated = false;
  let result = text;
  if (result.length > maxChars) {
    result = result.slice(0, maxChars);
    truncated = true;
  }
  if (Buffer.byteLength(result, 'utf8') > maxUtf8Bytes) {
    truncated = true;
    let low = 0;
    let high = result.length;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (Buffer.byteLength(result.slice(0, mid), 'utf8') <= maxUtf8Bytes) low = mid;
      else high = mid - 1;
    }
    result = result.slice(0, low);
  }
  return { text: result, truncated };
}

export function extractDocument(args) {
  const filePathRaw = typeof args.file_path === 'string' ? args.file_path.trim() : '';
  if (!filePathRaw) return { ok: false, error: 'Missing required argument: file_path' };
  const absPath = path.resolve(filePathRaw);
  if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return { ok: false, error: `File not found: ${absPath}` };
  const stat = fs.statSync(absPath);
  if (stat.size > MAX_INPUT_BYTES) return { ok: false, error: `File exceeds 25MB limit (${stat.size} bytes)` };
  const ext = path.extname(absPath).toLowerCase();
  if (!SUPPORTED_EXTS.has(ext)) return { ok: false, error: `Unsupported extension "${ext}" (supported: .pdf, .docx, .xlsx, .pptx)` };

  const mode = args.mode === 'metadata' ? 'metadata' : 'extract';
  const pageStart = Number.isInteger(args.page_start) && args.page_start >= 1 ? args.page_start : undefined;
  const pageEnd = Number.isInteger(args.page_end) && args.page_end >= 1 ? args.page_end : undefined;
  if (pageStart !== undefined && pageEnd !== undefined && pageStart > pageEnd) {
    return { ok: false, error: 'Invalid page range: page_start must be <= page_end' };
  }

  const hasExplicitMax = Number.isInteger(args.max_chars) && args.max_chars > 0;
  const maxChars = hasExplicitMax ? args.max_chars : DEFAULT_MAX_CHARS;
  const maxUtf8Bytes = hasExplicitMax ? HARD_MAX_OUTPUT_UTF8_BYTES : DEFAULT_MAX_OUTPUT_UTF8_BYTES;
  const buf = fs.readFileSync(absPath);
  const sha256 = createHash('sha256').update(buf).digest('hex');
  const fileName = path.basename(absPath);

  let parsed;
  if (ext === '.pdf') {
    parsed = extractPdf(buf, { page_start: pageStart, page_end: pageEnd, mode });
  } else {
    const entries = readZipEntries(buf);
    if (ext === '.docx') parsed = { ok: true, ...extractDocx(entries) };
    else if (ext === '.xlsx') parsed = { ok: true, ...extractXlsx(entries) };
    else parsed = { ok: true, ...extractPptx(entries) };
  }

  const bounded = mode === 'metadata' ? { text: '', truncated: false } : truncateUtf8Safe(parsed.text ?? '', maxChars, maxUtf8Bytes);
  const compactSections = (parsed.sections ?? []).slice(0, 64).map((s) => ({
    title: String(s.title ?? '').slice(0, 120),
    ...(s.page !== undefined ? { page: s.page } : {}),
    char_count: s.char_count ?? String(s.text ?? '').length,
    ...(s.is_likely_scanned !== undefined ? { is_likely_scanned: s.is_likely_scanned } : {}),
  }));
  return {
    ok: parsed.ok !== false,
    format: ext.slice(1),
    file_name: fileName,
    sha256,
    ...(parsed.total_pages !== undefined ? { total_pages: parsed.total_pages } : {}),
    ...(parsed.pages_extracted !== undefined ? { pages_extracted: parsed.pages_extracted } : {}),
    char_count: bounded.text.length,
    truncated: bounded.truncated,
    sections: compactSections,
    text: bounded.text,
    ...(parsed.quality_warning ? { quality_warning: parsed.quality_warning } : {}),
    ...(parsed.fallback_hint ? { fallback_hint: parsed.fallback_hint } : {}),
  };
}

function buildSampleDocx(textLines) {
  const paras = textLines.map((t) => `<w:p><w:r><w:t>${t}</w:t></w:r></w:p>`).join('');
  return buildZipBuffer([
    {
      name: 'word/document.xml',
      data: `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${paras}</w:body></w:document>`,
    },
  ]);
}

function buildSampleXlsx(sheetName, rows) {
  const rowXml = rows
    .map((cols, rIdx) => `<row r="${rIdx + 1}">${cols.map((c) => `<c t="inlineStr"><is><t>${c}</t></is></c>`).join('')}</row>`)
    .join('');
  return buildZipBuffer([
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8"?><workbook><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>` },
    { name: 'xl/worksheets/sheet1.xml', data: `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${rowXml}</sheetData></worksheet>` },
  ]);
}

function buildSamplePptx(slides) {
  return buildZipBuffer(
    slides.map((lines, idx) => ({
      name: `ppt/slides/slide${idx + 1}.xml`,
      data: `<?xml version="1.0" encoding="UTF-8"?><p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:cSld><p:spTree>${lines.map((l) => `<a:p><a:r><a:t>${l}</a:t></a:r></a:p>`).join('')}</p:spTree></p:cSld></p:sld>`,
    }))
  );
}

function runSelfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pcos-doc-extractor-test-'));
  try {
    const plainPdf = path.join(tmp, 'plain.pdf');
    fs.writeFileSync(plainPdf, buildSamplePdfBuffer(['PCOS PDF Plain Alpha', 'Second Line'], false));
    if (!extractDocument({ file_path: plainPdf }).text.includes('PCOS PDF Plain Alpha')) throw new Error('Plain PDF self-test failed');

    const compPdf = path.join(tmp, 'compressed.pdf');
    fs.writeFileSync(compPdf, buildSamplePdfBuffer(['PCOS FlateDecode Beta'], true));
    if (!extractDocument({ file_path: compPdf }).text.includes('PCOS FlateDecode Beta')) throw new Error('Compressed PDF self-test failed');

    const emptyPdf = path.join(tmp, 'scanned.pdf');
    fs.writeFileSync(emptyPdf, buildSamplePdfBuffer([], false));
    if (extractDocument({ file_path: emptyPdf }).fallback_hint !== 'scanned_or_image_pdf_use_multimodal_read_file') {
      throw new Error('Scanned PDF fallback_hint self-test failed');
    }

    const docxFile = path.join(tmp, 'sample.docx');
    fs.writeFileSync(docxFile, buildSampleDocx(['DOCX Heading One', 'DOCX Body Paragraph']));
    if (!extractDocument({ file_path: docxFile }).text.includes('DOCX Body Paragraph')) throw new Error('DOCX self-test failed');

    const xlsxFile = path.join(tmp, 'sample.xlsx');
    fs.writeFileSync(xlsxFile, buildSampleXlsx('Metrics', [['Metric', 'Target'], ['P95', '50ms']]));
    const rXlsx = extractDocument({ file_path: xlsxFile });
    if (!rXlsx.text.includes('Metrics') || !rXlsx.text.includes('50ms')) throw new Error('XLSX self-test failed');

    const pptxFile = path.join(tmp, 'sample.pptx');
    fs.writeFileSync(pptxFile, buildSamplePptx([['Slide One Title'], ['Slide Two Bullet']]));
    if (!extractDocument({ file_path: pptxFile }).text.includes('Slide Two Bullet')) throw new Error('PPTX self-test failed');

    const badExt = path.join(tmp, 'note.txt');
    fs.writeFileSync(badExt, 'plain text', 'utf8');
    if (extractDocument({ file_path: badExt }).ok || extractDocument({ file_path: path.join(tmp, 'missing.pdf') }).ok) {
      throw new Error('Unsupported/missing rejection self-test failed');
    }

    const hugeDocx = path.join(tmp, 'huge.docx');
    fs.writeFileSync(hugeDocx, buildSampleDocx(['中英混合PayloadLine_0123456789_'.repeat(3000)]));
    const rHuge = extractDocument({ file_path: hugeDocx, max_chars: 100_000 });
    const serializedBytes = Buffer.byteLength(JSON.stringify(rHuge), 'utf8');
    if (!rHuge.ok || !rHuge.truncated || serializedBytes >= 65_536) throw new Error('Large DOCX 64KB cap self-test failed');

    // 9. Dual-font CJK PDF without BOM + beginbfrange array
    const cjkPdf = path.join(tmp, 'cjk.pdf');
    fs.writeFileSync(cjkPdf, buildSampleCjkPdfBuffer());
    const rCjk = extractDocument({ file_path: cjkPdf });
    if (!rCjk.ok || rCjk.total_pages !== 2 || !rCjk.text.includes('中文测') || !rCjk.text.includes('试') || !rCjk.text.includes('页')) {
      throw new Error(`CJK dual-font PDF self-test failed: ${JSON.stringify(rCjk)}`);
    }

    // 10. Page slicing & metadata mode
    const rPage2 = extractDocument({ file_path: cjkPdf, page_start: 2, page_end: 2 });
    if (rPage2.pages_extracted !== 1 || rPage2.text !== '页') throw new Error('Page slice self-test failed');
    const rMeta = extractDocument({ file_path: cjkPdf, mode: 'metadata' });
    if (rMeta.total_pages !== 2 || rMeta.text !== '' || rMeta.sections.length !== 2) throw new Error('Metadata mode self-test failed');

    // 11. Garbled high-latin PDF fallback hint
    const garbledPdf = path.join(tmp, 'garbled.pdf');
    fs.writeFileSync(garbledPdf, buildSamplePdfBuffer(['\x81\x82\x83\x84\x85\x86\x87\x88\x89\x8a'.repeat(6)], false));
    const rGarbled = extractDocument({ file_path: garbledPdf });
    if (!rGarbled.quality_warning || rGarbled.fallback_hint !== 'complex_or_garbled_pdf_use_cataloging_workbench_or_multimodal') {
      throw new Error('Garbled PDF fallback self-test failed');
    }

    process.stdout.write('document-extractor --self-test passed (11/11 vectors).\n');
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  try {
    const rawArgs = argv[0] ?? process.env['PCOS_ARGS_JSON'] ?? '{}';
    const parsed = JSON.parse(rawArgs);
    const out = extractDocument(parsed);
    process.stdout.write(`${JSON.stringify(out)}\n`);
    process.exit(out.ok ? 0 : 1);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`${JSON.stringify({ ok: false, error: msg })}\n`);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
