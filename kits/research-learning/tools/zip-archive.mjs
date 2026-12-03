import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const DEFAULT_MAX_ENTRIES = 2000;
const DEFAULT_MAX_BYTES = 32 * 1024 * 1024;

function buildCrc32Table() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
}

const CRC32_TABLE = buildCrc32Table();

export function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c = (CRC32_TABLE[(c ^ buf[i]) & 0xff] ?? 0) ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function findEocdOffset(buf) {
  const minOff = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOff; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  return -1;
}

function decompressEntry(buf, localOff, method, compSize, name, maxOutputLength) {
  if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== LFH_SIG) {
    throw new Error(`Invalid ZIP local header for "${name}"`);
  }
  const nameLen = buf.readUInt16LE(localOff + 26);
  const extraLen = buf.readUInt16LE(localOff + 28);
  const dataStart = localOff + 30 + nameLen + extraLen;
  const dataEnd = dataStart + compSize;
  if (dataEnd > buf.length) throw new Error(`Truncated ZIP entry "${name}"`);
  const slice = buf.subarray(dataStart, dataEnd);
  if (method === 0) {
    if (slice.length > maxOutputLength) throw new Error(`ZIP uncompressed payload exceeds ${maxOutputLength} bytes`);
    return Buffer.from(slice);
  }
  if (method === 8) return zlib.inflateRawSync(slice, { maxOutputLength });
  throw new Error(`Unsupported ZIP compression method ${method} for "${name}"`);
}

export function readZipEntries(buf, opts = {}) {
  const maxEntries = opts.maxEntries ?? DEFAULT_MAX_ENTRIES;
  const maxUncompressedBytes = opts.maxUncompressedBytes ?? DEFAULT_MAX_BYTES;
  const eocdOff = findEocdOffset(buf);
  if (eocdOff === -1) throw new Error('Not a valid ZIP/OOXML archive (missing EOCD)');

  const totalEntries = buf.readUInt16LE(eocdOff + 10);
  if (totalEntries > maxEntries) throw new Error(`ZIP entry count ${totalEntries} exceeds limit ${maxEntries}`);
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOffset = buf.readUInt32LE(eocdOff + 16);
  if (cdOffset + cdSize > buf.length) throw new Error('Truncated ZIP central directory');

  const entries = new Map();
  let cursor = cdOffset;
  let actualTotal = 0;

  for (let i = 0; i < totalEntries; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CD_SIG) {
      throw new Error('Corrupt ZIP central directory entry');
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compSize = buf.readUInt32LE(cursor + 20);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOff = buf.readUInt32LE(cursor + 42);
    const name = buf.subarray(cursor + 46, cursor + 46 + nameLen).toString('utf8');
    cursor += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    const remaining = Math.max(1, maxUncompressedBytes - actualTotal);
    const data = decompressEntry(buf, localOff, method, compSize, name, remaining);
    actualTotal += data.length;
    if (actualTotal > maxUncompressedBytes) {
      throw new Error(`ZIP uncompressed payload exceeds ${maxUncompressedBytes} bytes`);
    }
    entries.set(name, data);
  }
  return entries;
}

export function buildZipBuffer(entries) {
  const localParts = [];
  const cdParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8');
    const dataBuf = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8');
    const crc = crc32(dataBuf);

    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(LFH_SIG, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt32LE(crc, 14);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    localParts.push(lfh, nameBuf, dataBuf);

    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(CD_SIG, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt32LE(crc, 16);
    cd.writeUInt32LE(dataBuf.length, 20);
    cd.writeUInt32LE(dataBuf.length, 24);
    cd.writeUInt16LE(nameBuf.length, 28);
    cd.writeUInt32LE(offset, 42);
    cdParts.push(cd, nameBuf);

    offset += 30 + nameBuf.length + dataBuf.length;
  }

  const cdBuf = Buffer.concat(cdParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(EOCD_SIG, 0);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localParts, cdBuf, eocd]);
}
