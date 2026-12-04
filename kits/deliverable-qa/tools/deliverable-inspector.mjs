#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { inspectDocx, inspectPptx } from './inspect-docx-pptx.mjs';
import { inspectDelimited, inspectJson, inspectJsonl, inspectMarkdown } from './inspect-structured.mjs';
import { inspectXlsx } from './inspect-xlsx.mjs';
import { truncateUtf8Safe } from './text-checks.mjs';
import { buildInMemoryZip, isOle2CompoundDocument, readZipEntries } from './zip-ooxml.mjs';

const MAX_CANONICAL_BYTES = 40_000;
const DEFAULT_MAX_CANONICAL_CHARS = 16_000;

function makeErrorResult(format, filePath, code, message, stats = {}) {
  return { ok: false, format, filePath, canonicalText: '', defects: [{ code, severity: 'error', location: filePath || 'archive', message }], stats };
}

export function inspectDeliverableBuffer(buf, options = {}) {
  if (isOle2CompoundDocument(buf)) {
    return makeErrorResult('ole2', options.filePath, 'UNSUPPORTED_LEGACY_OLE2', 'Legacy binary OLE2 format (.xls/.doc/.ppt) is unsupported. Convert to OOXML.', { legacy_ole2: true });
  }
  let format = options.format;
  if (!format && options.filePath) {
    const ext = path.extname(options.filePath).toLowerCase().replace(/^\./, '');
    if (ext === 'xls' || ext === 'doc' || ext === 'ppt') {
      return makeErrorResult('ole2', options.filePath, 'UNSUPPORTED_LEGACY_OLE2', 'Legacy binary OLE2 format (.xls/.doc/.ppt) is unsupported. Convert to OOXML.', { legacy_ole2: true });
    }
    format = ext;
  }

  const isZip = buf.length >= 4 && (buf.readUInt32LE(0) === 0x04034b50 || buf.includes(Buffer.from([0x50, 0x4b, 0x05, 0x06])));
  try {
    if (isZip || format === 'xlsx' || format === 'docx' || format === 'pptx') {
      const zipRes = readZipEntries(buf, options.maxUncompressedBytes);
      if (zipRes.defect || !zipRes.archive) {
        return { ok: false, format: format || 'zip', filePath: options.filePath, canonicalText: '', defects: [zipRes.defect], stats: {} };
      }
      const archive = zipRes.archive;
      if (format === 'xlsx' || archive.entries.has('xl/workbook.xml')) return inspectXlsx(archive, options);
      if (format === 'docx' || archive.entries.has('word/document.xml')) return inspectDocx(archive, options);
      if (format === 'pptx' || archive.entries.has('ppt/presentation.xml') || [...archive.entries.keys()].some((k) => k.startsWith('ppt/slides/'))) {
        return inspectPptx(archive, options);
      }
    }
    const text = buf.toString('utf8');
    if (format === 'csv') return inspectDelimited(text, ',', 'csv', options);
    if (format === 'tsv') return inspectDelimited(text, '\t', 'tsv', options);
    if (format === 'json') return inspectJson(text, options);
    if (format === 'jsonl') return inspectJsonl(text, options);
    if (format === 'md' || format === 'txt') return inspectMarkdown(text, options);
    const trimmed = text.trim();
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        JSON.parse(trimmed);
        return inspectJson(text, options);
      } catch {
        // fallback to markdown
      }
    }
    return inspectMarkdown(text, options);
  } catch (err) {
    return makeErrorResult(format || 'unknown', options.filePath, 'ERR_ARCHIVE_CORRUPTED', `Failed to inspect deliverable: ${err instanceof Error ? err.message : String(err)}`);
  }
}

export function inspectDeliverableFile(filePath, options = {}) {
  const base = process.env['PCOS_WORKSPACE'] || process.cwd();
  const resolved = path.isAbsolute(filePath) ? filePath : path.resolve(base, filePath);
  if (!fs.existsSync(resolved)) {
    return makeErrorResult('unknown', filePath, 'ERR_FILE_NOT_FOUND', `Target deliverable file "${filePath}" does not exist.`);
  }
  const stat = fs.statSync(resolved);
  if (stat.isDirectory()) {
    return makeErrorResult('unknown', filePath, 'ERR_IS_DIRECTORY', `Target deliverable path "${filePath}" is a directory.`);
  }
  return inspectDeliverableBuffer(fs.readFileSync(resolved), { ...options, filePath });
}

function buildSelfTestXlsxResult() {
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="/xl/worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/></Relationships>';
  const wb = '<?xml version="1.0"?><workbook><sheets><sheet name="Sheet1" sheetId="1" r:id="rId1"/></sheets></workbook>';
  const sst = '<?xml version="1.0"?><sst><si><t>HeaderA</t></si><si><t>HeaderB</t></si><si><t>ExtraCol</t></si><si><t>東京</t><rPh sb="0" eb="2"><t>とうきょう</t></rPh></si><si><rPh sb="0" eb="0"/><t>Preserved</t><rPh sb="0" eb="1"><t>カナ</t></rPh></si></sst>';
  const sheet = '<?xml version="1.0"?><worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c></row><row r="2"><c r="B2"><f t="shared" si="0"/></c><c r="C2" t="s"><v>3</v></c><c r="D2" t="s"><v>4</v></c></row></sheetData></worksheet>';
  const buf = buildInMemoryZip([
    { name: 'xl/_rels/workbook.xml.rels', content: rels, useBit3Descriptor: true },
    { name: 'xl/workbook.xml', content: wb, useBit3Descriptor: true },
    { name: 'xl/sharedStrings.xml', content: sst, useBit3Descriptor: true },
    { name: 'xl/worksheets/sheet1.xml', content: sheet, useBit3Descriptor: true },
  ]);
  return inspectDeliverableBuffer(buf, { filePath: 'mem.xlsx', expectedShape: { sheets: ['Sheet1'], headers: { Sheet1: ['HeaderA', 'HeaderB'] }, strictColumns: true } });
}

function runSelfTest() {
  const r1 = buildSelfTestXlsxResult();
  if (!r1.defects.some((d) => d.code === 'UNCACHED_FORMULA') || !r1.defects.some((d) => d.code === 'SHAPE_CONFORMANCE_DEVIATION')) {
    throw new Error('Vector 1 (bit-3 xlsx defects) failed');
  }
  if (!r1.canonicalText.includes('東京') || !r1.canonicalText.includes('Preserved') || r1.canonicalText.includes('とうきょう') || r1.canonicalText.includes('カナ')) {
    throw new Error('Vector 1 (<rPh> phonetic stripping) failed');
  }
  const errXlsx = buildInMemoryZip([
    { name: 'xl/_rels/workbook.xml.rels', content: '<Relationships><Relationship Id="rId1" Target="worksheets/sheet1.xml"/></Relationships>' },
    { name: 'xl/workbook.xml', content: '<workbook><sheets><sheet name="S1" r:id="rId1"/></sheets></workbook>' },
    { name: 'xl/worksheets/sheet1.xml', content: '<worksheet><sheetData><row r="1"><c r="A1" t="e"><v>#DIV/0!</v></c></row></sheetData></worksheet>' },
  ]);
  if (!inspectDeliverableBuffer(errXlsx, { filePath: 'err.xlsx' }).defects.some((d) => d.code === 'FORMULA_ERROR')) {
    throw new Error('Vector 2 (FORMULA_ERROR) failed');
  }
  const ole2 = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 0x00]);
  if (inspectDeliverableBuffer(ole2, { filePath: 'legacy.xls' }).defects[0]?.code !== 'UNSUPPORTED_LEGACY_OLE2') {
    throw new Error('Vector 3 (OLE2 rejection) failed');
  }
  const docx = buildInMemoryZip([{ name: 'word/document.xml', content: '<w:document><w:body><w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>Title TODO</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:t>C1</w:t></w:tc><w:tc><w:t>C2</w:t></w:tc></w:tr></w:tbl></w:body></w:document>' }]);
  const r4 = inspectDeliverableBuffer(docx, { filePath: 'a.docx' });
  if (!r4.canonicalText.includes('| C1 | C2 |') || !r4.defects.some((d) => d.code === 'PLACEHOLDER_LEAK')) {
    throw new Error('Vector 4 (DOCX table + placeholder) failed');
  }
  const pptx = buildInMemoryZip([
    { name: 'ppt/slides/slide1.xml', content: '<p:sld><a:p><a:r><a:t>Hello</a:t></a:r></a:p></p:sld>' },
    { name: 'ppt/slides/slide2.xml', content: '<p:sld></p:sld>' },
  ]);
  if (!inspectDeliverableBuffer(pptx, { filePath: 'a.pptx' }).defects.some((d) => d.code === 'EMPTY_SLIDE')) {
    throw new Error('Vector 5 (PPTX EMPTY_SLIDE) failed');
  }
  const r6 = inspectDeliverableBuffer(Buffer.from('a,b\n"unclosed,2,3\n', 'utf8'), { filePath: 'a.csv' });
  if (!r6.defects.some((d) => d.code === 'UNCLOSED_QUOTE') || !r6.defects.some((d) => d.code === 'RAGGED_COLUMNS')) {
    throw new Error('Vector 6 (CSV UNCLOSED_QUOTE + RAGGED_COLUMNS) failed');
  }
  const r7a = inspectDeliverableBuffer(Buffer.from('{"a":1}', 'utf8'), { filePath: 'a.json', expectedShape: { requiredKeys: ['a', 'b'] } });
  const r7b = inspectDeliverableBuffer(Buffer.from('# H1\n```ts\nconst x = 1;\n', 'utf8'), { filePath: 'a.md' });
  if (!r7a.defects.some((d) => d.code === 'SHAPE_CONFORMANCE_DEVIATION') || !r7b.defects.some((d) => d.code === 'UNCLOSED_CODE_FENCE')) {
    throw new Error('Vector 7 (JSON/MD defects) failed');
  }
  process.stdout.write('deliverable-inspector --self-test passed (7/7 vectors).\n');
}

function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--self-test')) {
    runSelfTest();
    process.exit(0);
  }
  try {
    const rawArgs = argv[0] ?? process.env['PCOS_ARGS_JSON'] ?? '{}';
    const args = JSON.parse(rawArgs);
    const filePath = args.file_path ?? args.filePath;
    if (!filePath || typeof filePath !== 'string') {
      process.stderr.write(`${JSON.stringify({ ok: false, error: 'Missing required argument: file_path' })}\n`);
      process.exit(1);
    }
    const opts = {
      ...(args.format ? { format: String(args.format) } : {}),
      ...(args.expected_shape ?? args.expectedShape ? { expectedShape: args.expected_shape ?? args.expectedShape } : {}),
      ...(args.check_placeholders !== undefined || args.checkPlaceholders !== undefined
        ? { checkPlaceholders: Boolean(args.check_placeholders ?? args.checkPlaceholders) }
        : {}),
    };
    const res = inspectDeliverableFile(filePath, opts);
    const maxChars = Number.isInteger(args.max_canonical_chars) && args.max_canonical_chars > 0 ? args.max_canonical_chars : DEFAULT_MAX_CANONICAL_CHARS;
    const bounded = truncateUtf8Safe(res.canonicalText, maxChars, MAX_CANONICAL_BYTES);
    const out = { ...res, canonicalText: bounded.text, canonical_truncated: bounded.truncated };
    process.stdout.write(`${JSON.stringify(out)}\n`);
    process.exit(args.strict && !out.ok ? 1 : 0);
  } catch (err) {
    process.stderr.write(`${JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) })}\n`);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) main();
