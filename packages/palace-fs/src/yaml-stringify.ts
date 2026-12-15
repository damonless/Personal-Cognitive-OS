import { PcosError, type Scalar } from '@pcos/contracts';
import { parsePcosYaml } from './yaml.js';

const STRICT_NUM_RE = /^-?(?:0|[1-9]\d*)(?:\.\d+)?$/;
const FRONTMATTER_KEY_ORDER = ['id', 'type', 'title', 'status', 'updated', 'summary'] as const;

function formatScalar(val: Scalar): string {
  if (val === null) return 'null';
  if (typeof val === 'boolean' || typeof val === 'number') return String(val);
  const needsQuotes =
    val === '' ||
    val === 'true' ||
    val === 'false' ||
    val === 'null' ||
    val === '~' ||
    STRICT_NUM_RE.test(val) ||
    /^[-?]|[:#\[\]{}&*!|>'"]|^\s|\s$|\n/.test(val);
  if (!needsQuotes) return val;
  return `"${val.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t')}"`;
}

function isPlainRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

function isScalar(val: unknown): val is Scalar {
  return val === null || typeof val === 'string' || typeof val === 'number' || typeof val === 'boolean';
}

function stringifyNested(key: string, val: unknown, indent: number, depth: number, out: string[]): void {
  const pad = ' '.repeat(indent);
  if (isScalar(val)) {
    out.push(`${pad}${key}: ${formatScalar(val)}`);
    return;
  }
  if (Array.isArray(val)) {
    if (val.length === 0) {
      out.push(`${pad}${key}: []`);
      return;
    }
    if (val.every(isScalar)) {
      out.push(`${pad}${key}:`);
      for (const item of val) out.push(`${pad}  - ${formatScalar(item)}`);
      return;
    }
    if (depth > 0) throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Nested object array "${key}" is only allowed at root`);
    out.push(`${pad}${key}:`);
    for (const item of val) {
      if (!isPlainRecord(item)) throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Nested array inside "${key}" is unsupported`);
      const entries = Object.entries(item).filter(([, v]) => v !== undefined);
      if (entries.length === 0) throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Empty object item in "${key}" is unsupported`);
      entries.forEach(([k, v], idx) => {
        const prefix = idx === 0 ? `${pad}  - ` : `${pad}    `;
        if (isScalar(v)) out.push(`${prefix}${k}: ${formatScalar(v)}`);
        else if (Array.isArray(v) && v.every(isScalar)) {
          if (v.length === 0) {
            out.push(`${prefix}${k}: []`);
          } else {
            out.push(`${prefix}${k}:`);
            for (const sub of v) out.push(`${pad}      - ${formatScalar(sub)}`);
          }
        } else {
          throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Nested map "${k}" inside array item is unsupported`);
        }
      });
    }
    return;
  }
  if (isPlainRecord(val)) {
    if (depth >= 2) throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Map depth > 2 at "${key}" is unsupported`);
    out.push(`${pad}${key}:`);
    for (const [subKey, subVal] of Object.entries(val)) {
      if (subVal !== undefined) stringifyNested(subKey, subVal, indent + 2, depth + 1, out);
    }
    return;
  }
  throw new PcosError('PCOS_ERR_YAML_UNSUPPORTED', `Unsupported value type for key "${key}"`);
}

/**
 * Serialize a plain object into deterministic PCOS-YAML-1.0 text (LF).
 */
export function stringifyPcosYaml(obj: Record<string, unknown>, options?: { frontmatterOrder?: boolean }): string {
  const keys = Object.keys(obj).filter((k) => obj[k] !== undefined);
  const ordered = options?.frontmatterOrder
    ? [
        ...FRONTMATTER_KEY_ORDER.filter((k) => keys.includes(k)),
        ...keys.filter((k) => !(FRONTMATTER_KEY_ORDER as readonly string[]).includes(k)),
      ]
    : keys;
  const out: string[] = [];
  for (const key of ordered) {
    stringifyNested(key, obj[key], 0, 0, out);
  }
  return out.length > 0 ? `${out.join('\n')}\n` : '';
}

/**
 * Split optional YAML Frontmatter from Markdown body without modifying disk files.
 */
export function splitFrontmatter(markdown: string): {
  rawFrontmatter: string | null;
  frontmatter: Record<string, unknown> | null;
  body: string;
} {
  const normalized = markdown.replace(/\r\n/g, '\n');
  if (!normalized.startsWith('---\n') && normalized !== '---') {
    return { rawFrontmatter: null, frontmatter: null, body: normalized };
  }
  const endIdx = normalized.indexOf('\n---', 3);
  if (endIdx === -1) {
    return { rawFrontmatter: null, frontmatter: null, body: normalized };
  }
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose !== '' && !afterClose.startsWith('\n')) {
    return { rawFrontmatter: null, frontmatter: null, body: normalized };
  }
  const rawFrontmatter = normalized.slice(4, endIdx);
  const body = afterClose.startsWith('\n') ? afterClose.slice(1) : afterClose;
  const frontmatter = parsePcosYaml(rawFrontmatter);
  return { rawFrontmatter, frontmatter, body };
}

/**
 * Render Core Frontmatter + Markdown body with LF line endings.
 */
export function formatMarkdownDocument(frontmatter: Record<string, unknown>, body: string): string {
  const yaml = stringifyPcosYaml(frontmatter, { frontmatterOrder: true });
  const normalizedBody = body.replace(/\r\n/g, '\n').replace(/^\n+/, '');
  return normalizedBody ? `---\n${yaml}---\n\n${normalizedBody}` : `---\n${yaml}---\n`;
}
