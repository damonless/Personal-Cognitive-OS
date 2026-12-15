import { PcosError, type Scalar } from '@pcos/contracts';

interface YamlLine {
  readonly lineNo: number;
  readonly indent: number;
  readonly text: string;
}

const STRICT_NUM_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const KEY_VAL_RE = /^([A-Za-z0-9_.-]+)\s*:(?:\s+(.*))?$/;

function failYaml(lineNo: number, message: string): never {
  throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `YAML line ${lineNo}: ${message}`, { line: lineNo });
}

function stripInlineComment(raw: string): string {
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && quote === '"') {
      i += 1;
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) {
      quote = ch;
    } else if (ch === quote) {
      quote = null;
    } else if (ch === '#' && quote === null && (i === 0 || /\s/.test(raw[i - 1] ?? ''))) {
      return raw.slice(0, i).trimEnd();
    }
  }
  return raw.trimEnd();
}

function assertSupportedSyntax(text: string, lineNo: number): void {
  if (text === '---' || text === '...') failYaml(lineNo, 'Multi-document markers are unsupported');
  if (text.startsWith('<<:') || text.startsWith('? ')) failYaml(lineNo, 'Merge keys and complex keys are unsupported');
  if (text.startsWith('&') || text.startsWith('*') || text.startsWith('!')) {
    failYaml(lineNo, 'YAML anchors, aliases, and tags are unsupported');
  }
  if (text.startsWith('{') && !text.startsWith('"') && !text.startsWith("'")) {
    failYaml(lineNo, 'Flow objects are unsupported in PCOS-YAML-1.0');
  }
}

function parseDoubleQuoted(raw: string, lineNo: number): string {
  if (raw.length < 2 || !raw.endsWith('"')) failYaml(lineNo, 'Unterminated double-quoted string');
  let out = '';
  for (let i = 1; i < raw.length - 1; i += 1) {
    const ch = raw[i];
    if (ch !== '\\') {
      out += ch;
      continue;
    }
    const next = raw[++i];
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === '"' || next === '\\') out += next;
    else failYaml(lineNo, `Unsupported escape \\${next ?? ''}`);
  }
  return out;
}

function parseScalar(raw: string, lineNo: number): Scalar {
  const trimmed = raw.trim();
  if (trimmed === '' || trimmed === 'null' || trimmed === '~') return null;
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed.startsWith('"')) return parseDoubleQuoted(trimmed, lineNo);
  if (trimmed.startsWith("'")) {
    if (trimmed.length < 2 || !trimmed.endsWith("'")) failYaml(lineNo, 'Unterminated single-quoted string');
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  if (/^(?:&|\*|!)/.test(trimmed)) failYaml(lineNo, 'YAML anchors, aliases, and tags are unsupported');
  if (trimmed.startsWith('{')) failYaml(lineNo, 'Flow objects are unsupported in PCOS-YAML-1.0');
  if (STRICT_NUM_RE.test(trimmed)) return Number(trimmed);
  return trimmed;
}

function splitInlineItems(inner: string, lineNo: number): string[] {
  const items: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i += 1) {
    const ch = inner[i];
    if (ch === '\\' && quote === '"') {
      cur += ch + (inner[++i] ?? '');
      continue;
    }
    if ((ch === '"' || ch === "'") && quote === null) quote = ch;
    else if (ch === quote) quote = null;
    else if (quote === null && (ch === '[' || ch === '{')) failYaml(lineNo, 'Nested flow structures are unsupported');
    else if (ch === ',' && quote === null) {
      items.push(cur);
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (quote !== null) failYaml(lineNo, 'Unterminated quote inside inline array');
  if (cur.trim() !== '' || items.length > 0) items.push(cur);
  return items;
}

function parseInlineArray(raw: string, lineNo: number): Scalar[] {
  if (!raw.endsWith(']')) failYaml(lineNo, 'Unterminated inline array');
  const inner = raw.slice(1, -1).trim();
  if (!inner) return [];
  return splitInlineItems(inner, lineNo).map((item) => parseScalar(item, lineNo));
}

function parseInlineValue(raw: string, lineNo: number): Scalar | Scalar[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith('[')) return parseInlineArray(trimmed, lineNo);
  return parseScalar(trimmed, lineNo);
}

function tokenizeLines(source: string): YamlLine[] {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const result: YamlLine[] = [];
  for (let i = 0; i < rawLines.length; i += 1) {
    const lineNo = i + 1;
    const raw = rawLines[i] ?? '';
    if (/^\t/.test(raw) || /^ +\t/.test(raw)) failYaml(lineNo, 'Tab indentation is forbidden');
    const cleaned = stripInlineComment(raw);
    if (!cleaned.trim()) continue;
    const indent = cleaned.length - cleaned.trimStart().length;
    const text = cleaned.trimStart();
    assertSupportedSyntax(text, lineNo);
    result.push({ lineNo, indent, text });
  }
  return result;
}

function readBlockScalar(
  rawLines: string[],
  startRawIdx: number,
  parentIndent: number,
  indicator: string,
  lineNo: number
): { value: string; nextRawIdx: number } {
  if (!/^([|>])([-+])?$/.test(indicator)) failYaml(lineNo, `Invalid block scalar indicator "${indicator}"`);
  const folded = indicator.startsWith('>');
  const chomp = indicator.endsWith('-') ? 'strip' : indicator.endsWith('+') ? 'keep' : 'clip';
  const collected: string[] = [];
  let blockIndent: number | null = null;
  let idx = startRawIdx;
  for (; idx < rawLines.length; idx += 1) {
    const line = rawLines[idx] ?? '';
    if (!line.trim()) {
      collected.push('');
      continue;
    }
    const indent = line.length - line.trimStart().length;
    if (indent <= parentIndent) break;
    if (blockIndent === null) {
      if (indent < parentIndent + 2) failYaml(idx + 1, 'Block scalar must be indented >= parent + 2');
      blockIndent = indent;
    }
    collected.push(line.slice(Math.min(blockIndent, line.length)));
  }
  while (chomp !== 'keep' && collected.length > 0 && collected[collected.length - 1] === '') collected.pop();
  const joined = folded ? collected.join(' ').replace(/ +/g, ' ') : collected.join('\n');
  const suffix = chomp === 'strip' || joined.length === 0 ? '' : '\n';
  return { value: `${joined}${suffix}`, nextRawIdx: idx };
}

function parseScalarArray(lines: YamlLine[], idx: number, baseIndent: number): { items: Scalar[]; nextIdx: number } {
  const items: Scalar[] = [];
  let i = idx;
  while (i < lines.length) {
    const line = lines[i];
    if (!line || line.indent < baseIndent) break;
    if (line.indent > baseIndent) failYaml(line.lineNo, 'Unexpected indentation in scalar array');
    if (!line.text.startsWith('-')) break;
    const rest = line.text.slice(1).trim();
    if (!rest || rest.startsWith('-') || rest.startsWith('[')) {
      failYaml(line.lineNo, 'Nested arrays or maps inside scalar array are unsupported');
    }
    if (KEY_VAL_RE.test(rest)) failYaml(line.lineNo, 'Nested objects inside non-root arrays are unsupported');
    items.push(parseScalar(rest, line.lineNo));
    i += 1;
  }
  return { items, nextIdx: i };
}

function parseRootArray(lines: YamlLine[], idx: number, baseIndent: number): { items: unknown[]; nextIdx: number } {
  const items: unknown[] = [];
  let i = idx;
  while (i < lines.length) {
    const line = lines[i];
    if (!line || line.indent < baseIndent) break;
    if (line.indent > baseIndent) failYaml(line.lineNo, 'Unexpected indentation in root array');
    if (!line.text.startsWith('-')) break;
    const rest = line.text.slice(1).trim();
    if (!rest || rest.startsWith('-')) failYaml(line.lineNo, 'Nested arrays inside array items are unsupported');
    const kv = rest.match(KEY_VAL_RE);
    if (!kv) {
      items.push(parseInlineValue(rest, line.lineNo));
      i += 1;
      continue;
    }
    const obj: Record<string, unknown> = {};
    const firstKey = kv[1] ?? '';
    const firstVal = (kv[2] ?? '').trim();
    i += 1;
    if (firstVal) {
      obj[firstKey] = parseInlineValue(firstVal, line.lineNo);
    } else {
      const nextLine = lines[i];
      if (!nextLine || nextLine.indent <= baseIndent || !nextLine.text.startsWith('-')) {
        failYaml(line.lineNo, `Nested map "${firstKey}" inside array object is unsupported`);
      }
      const sub = parseScalarArrayAtOrAbove(lines, i, baseIndent + 2);
      obj[firstKey] = sub.items;
      i = sub.nextIdx;
    }
    while (i < lines.length) {
      const propLine = lines[i];
      if (!propLine || propLine.indent <= baseIndent) break;
      if (propLine.indent !== baseIndent + 2) failYaml(propLine.lineNo, 'Invalid array object property indent');
      const propKv = propLine.text.match(KEY_VAL_RE);
      if (!propKv) failYaml(propLine.lineNo, 'Expected key: value inside array object');
      const pKey = propKv[1] ?? '';
      const pVal = (propKv[2] ?? '').trim();
      i += 1;
      if (pVal) {
        obj[pKey] = parseInlineValue(pVal, propLine.lineNo);
      } else {
        const nextLine = lines[i];
        if (!nextLine || !nextLine.text.startsWith('-')) {
          failYaml(propLine.lineNo, `Nested map "${pKey}" inside array object is unsupported`);
        }
        const sub = parseScalarArrayAtOrAbove(lines, i, propLine.indent + 2);
        obj[pKey] = sub.items;
        i = sub.nextIdx;
      }
    }
    items.push(obj);
  }
  return { items, nextIdx: i };
}

function parseScalarArrayAtOrAbove(
  lines: YamlLine[],
  idx: number,
  expectedIndent: number
): { items: Scalar[]; nextIdx: number } {
  const first = lines[idx];
  if (!first || first.indent < expectedIndent - 2 || !first.text.startsWith('-')) {
    return { items: [], nextIdx: idx };
  }
  return parseScalarArray(lines, idx, first.indent);
}

function parseLevel2Map(
  lines: YamlLine[],
  rawLines: string[],
  idx: number,
  baseIndent: number
): { map: Record<string, unknown>; nextIdx: number } {
  const map: Record<string, unknown> = {};
  let i = idx;
  while (i < lines.length) {
    const line = lines[i];
    if (!line || line.indent < baseIndent) break;
    if (line.indent > baseIndent) failYaml(line.lineNo, 'Map depth > 2 is unsupported in PCOS-YAML-1.0');
    const kv = line.text.match(KEY_VAL_RE);
    if (!kv) failYaml(line.lineNo, 'Expected key: value in Level 2 map');
    const key = kv[1] ?? '';
    const val = (kv[2] ?? '').trim();
    i += 1;
    if (/^[|>][+-]?$/.test(val)) {
      const blk = readBlockScalar(rawLines, line.lineNo, line.indent, val, line.lineNo);
      map[key] = blk.value;
      while (i < lines.length && (lines[i]?.lineNo ?? 0) <= blk.nextRawIdx) i += 1;
    } else if (val) {
      map[key] = parseInlineValue(val, line.lineNo);
    } else {
      const next = lines[i];
      if (!next || next.indent < line.indent || (next.indent === line.indent && !next.text.startsWith('-'))) {
        map[key] = null;
      } else if (next.text.startsWith('-')) {
        const arr = parseScalarArray(lines, i, next.indent);
        map[key] = arr.items;
        i = arr.nextIdx;
      } else {
        failYaml(next.lineNo, 'Map depth > 2 is unsupported in PCOS-YAML-1.0');
      }
    }
  }
  return { map, nextIdx: i };
}

function parseLevel1Map(
  lines: YamlLine[],
  rawLines: string[],
  idx: number,
  baseIndent: number
): { map: Record<string, unknown>; nextIdx: number } {
  const map: Record<string, unknown> = {};
  let i = idx;
  while (i < lines.length) {
    const line = lines[i];
    if (!line || line.indent < baseIndent) break;
    if (line.indent > baseIndent) failYaml(line.lineNo, 'Unexpected indentation in Level 1 map');
    const kv = line.text.match(KEY_VAL_RE);
    if (!kv) failYaml(line.lineNo, 'Expected key: value in Level 1 map');
    const key = kv[1] ?? '';
    const val = (kv[2] ?? '').trim();
    i += 1;
    if (/^[|>][+-]?$/.test(val)) {
      const blk = readBlockScalar(rawLines, line.lineNo, line.indent, val, line.lineNo);
      map[key] = blk.value;
      while (i < lines.length && (lines[i]?.lineNo ?? 0) <= blk.nextRawIdx) i += 1;
    } else if (val) {
      map[key] = parseInlineValue(val, line.lineNo);
    } else {
      const next = lines[i];
      if (!next || next.indent <= line.indent) {
        map[key] = null;
      } else if (next.text.startsWith('-')) {
        const arr = parseScalarArray(lines, i, next.indent);
        map[key] = arr.items;
        i = arr.nextIdx;
      } else {
        const l2 = parseLevel2Map(lines, rawLines, i, next.indent);
        map[key] = l2.map;
        i = l2.nextIdx;
      }
    }
  }
  return { map, nextIdx: i };
}

/**
 * Parse a PCOS-YAML-1.0 document into a plain object (map depth <= 2).
 */
export function parsePcosYaml(source: string): Record<string, unknown> {
  const rawLines = source.replace(/\r\n/g, '\n').split('\n');
  const lines = tokenizeLines(source);
  const root: Record<string, unknown> = {};
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line) break;
    if (line.indent !== 0) failYaml(line.lineNo, 'Root entries must have indent 0');
    const kv = line.text.match(KEY_VAL_RE);
    if (!kv) failYaml(line.lineNo, 'Expected root key: value entry');
    const key = kv[1] ?? '';
    const val = (kv[2] ?? '').trim();
    i += 1;
    if (/^[|>][+-]?$/.test(val)) {
      const blk = readBlockScalar(rawLines, line.lineNo, 0, val, line.lineNo);
      root[key] = blk.value;
      while (i < lines.length && (lines[i]?.lineNo ?? 0) <= blk.nextRawIdx) i += 1;
    } else if (val) {
      root[key] = parseInlineValue(val, line.lineNo);
    } else {
      const next = lines[i];
      if (!next || next.indent === 0 && !next.text.startsWith('-')) {
        root[key] = null;
      } else if (next.text.startsWith('-')) {
        const arr = parseRootArray(lines, i, next.indent);
        root[key] = arr.items;
        i = arr.nextIdx;
      } else {
        const l1 = parseLevel1Map(lines, rawLines, i, next.indent);
        root[key] = l1.map;
        i = l1.nextIdx;
      }
    }
  }
  return root;
}
