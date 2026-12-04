const PLACEHOLDER_PATTERNS = [
  /\b(?:TODO|FIXME|TBD|XXX)\b/,
  /\{\{\s*[A-Za-z0-9_.-]+\s*\}\}/,
  /\[INSERT\s+[^\]]+\]/i,
  /<placeholder[^>]*>/i,
];

export function decodeXmlEntities(str) {
  return str.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|lt|gt|quot|apos|amp);/g, (match, entity) => {
    if (entity === 'amp') return '&';
    if (entity === 'lt') return '<';
    if (entity === 'gt') return '>';
    if (entity === 'quot') return '"';
    if (entity === 'apos') return "'";
    const code = entity.startsWith('#x')
      ? Number.parseInt(entity.slice(2), 16)
      : Number.parseInt(entity.slice(1), 10);
    if (code === 0) return '';
    if (Number.isFinite(code) && code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff)) {
      return String.fromCodePoint(code);
    }
    return match;
  });
}

export function colLettersToIndex(letters) {
  let index = 0;
  const upper = letters.toUpperCase();
  for (let i = 0; i < upper.length; i += 1) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

export function indexToColLetters(index) {
  let col = '';
  let temp = index + 1;
  while (temp > 0) {
    const rem = (temp - 1) % 26;
    col = String.fromCharCode(65 + rem) + col;
    temp = Math.floor((temp - 1) / 26);
  }
  return col;
}

export function findPlaceholderLeaks(text, location) {
  const defects = [];
  const lines = text.split(/\r?\n/);
  for (let idx = 0; idx < lines.length; idx += 1) {
    const line = lines[idx] ?? '';
    for (const pattern of PLACEHOLDER_PATTERNS) {
      const match = line.match(pattern);
      if (match) {
        defects.push({
          code: 'PLACEHOLDER_LEAK',
          severity: 'warning',
          location: `${location}:${idx + 1}`,
          message: `Unresolved placeholder leak detected: "${match[0]}"`,
        });
        break;
      }
    }
  }
  return defects;
}

export function truncateUtf8Safe(text, maxChars, maxBytes) {
  let truncated = false;
  let result = text;
  if (result.length > maxChars) {
    result = result.slice(0, maxChars);
    truncated = true;
  }
  if (Buffer.byteLength(result, 'utf8') > maxBytes) {
    truncated = true;
    let low = 0;
    let high = result.length;
    while (low < high) {
      const mid = (low + high + 1) >> 1;
      if (Buffer.byteLength(result.slice(0, mid), 'utf8') <= maxBytes) low = mid;
      else high = mid - 1;
    }
    result = result.slice(0, low);
  }
  return { text: result, truncated };
}
