import zlib from 'node:zlib';

const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const MAX_UNCOMPRESSED_BYTES = 32 * 1024 * 1024;

function buildCrcTable() {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
}

const CRC_TABLE = buildCrcTable();

export function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    crc = (crc >>> 8) ^ (CRC_TABLE[(crc ^ buf[i]) & 0xff] ?? 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function isOle2CompoundDocument(buf) {
  if (buf.length < 8) return false;
  for (let i = 0; i < 8; i += 1) {
    if (buf[i] !== OLE2_MAGIC[i]) return false;
  }
  return true;
}

export function buildInMemoryZip(files) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;
  for (const file of files) {
    const raw = Buffer.isBuffer(file.content) ? file.content : Buffer.from(String(file.content), 'utf8');
    const sum = crc32(raw);
    const comp = zlib.deflateRawSync(raw);
    const nameBytes = Buffer.from(file.name.replace(/\\/g, '/'), 'utf8');
    const bit3 = file.useBit3Descriptor === true;
    const flag = bit3 ? 0x0008 : 0x0000;

    const lfh = Buffer.alloc(30 + nameBytes.length);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(flag, 6);
    lfh.writeUInt16LE(8, 8);
    lfh.writeUInt32LE(bit3 ? 0 : sum, 14);
    lfh.writeUInt32LE(bit3 ? 0 : comp.length, 18);
    lfh.writeUInt32LE(bit3 ? 0 : raw.length, 22);
    lfh.writeUInt16LE(nameBytes.length, 26);
    nameBytes.copy(lfh, 30);

    let blockLen = lfh.length + comp.length;
    localChunks.push(lfh, comp);
    if (bit3) {
      const dd = Buffer.alloc(16);
      dd.writeUInt32LE(0x08074b50, 0);
      dd.writeUInt32LE(sum, 4);
      dd.writeUInt32LE(comp.length, 8);
      dd.writeUInt32LE(raw.length, 12);
      localChunks.push(dd);
      blockLen += 16;
    }

    const cdh = Buffer.alloc(46 + nameBytes.length);
    cdh.writeUInt32LE(0x02014b50, 0);
    cdh.writeUInt16LE(20, 4);
    cdh.writeUInt16LE(20, 6);
    cdh.writeUInt16LE(flag, 8);
    cdh.writeUInt16LE(8, 10);
    cdh.writeUInt32LE(sum, 16);
    cdh.writeUInt32LE(comp.length, 20);
    cdh.writeUInt32LE(raw.length, 24);
    cdh.writeUInt16LE(nameBytes.length, 28);
    cdh.writeUInt32LE(offset, 42);
    nameBytes.copy(cdh, 46);
    centralChunks.push(cdh);
    offset += blockLen;
  }

  const cdBuf = Buffer.concat(centralChunks);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...localChunks, cdBuf, eocd]);
}

function findEocdOffset(buf) {
  const minPos = Math.max(0, buf.length - 65_557);
  for (let pos = buf.length - 22; pos >= minPos; pos -= 1) {
    if (buf.readUInt32LE(pos) === 0x06054b50) {
      const commentLen = buf.readUInt16LE(pos + 20);
      if (pos + 22 + commentLen === buf.length) return pos;
    }
  }
  return -1;
}

function isZip64Archive(buf, eocdOffset) {
  return (
    buf.readUInt16LE(eocdOffset + 4) === 0xffff ||
    buf.readUInt16LE(eocdOffset + 6) === 0xffff ||
    buf.readUInt16LE(eocdOffset + 8) === 0xffff ||
    buf.readUInt16LE(eocdOffset + 10) === 0xffff ||
    buf.readUInt32LE(eocdOffset + 12) === 0xffffffff ||
    buf.readUInt32LE(eocdOffset + 16) === 0xffffffff ||
    (eocdOffset >= 20 && buf.readUInt32LE(eocdOffset - 20) === 0x07064b50) ||
    (eocdOffset >= 56 && buf.readUInt32LE(eocdOffset - 56) === 0x06064b50)
  );
}

function makeSizeDefect(location, limit) {
  return {
    code: 'ERR_ARCHIVE_TOO_LARGE',
    severity: 'error',
    location,
    message: `Cumulative uncompressed archive size exceeded safe limit of ${limit} bytes.`,
  };
}

function parseCentralDirectory(buf, cdOffset, cdSize, maxBytes) {
  const entries = new Map();
  let pos = cdOffset;
  const end = cdOffset + cdSize;
  let declaredTotal = 0;
  while (pos + 46 <= end && buf.readUInt32LE(pos) === 0x02014b50) {
    const fileNameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const rawName = buf.subarray(pos + 46, pos + 46 + fileNameLen).toString('utf8');
    const fileName = rawName.replace(/\\/g, '/').replace(/^\/+/, '');
    const uncompressedSize = buf.readUInt32LE(pos + 24);
    declaredTotal += uncompressedSize;
    if (declaredTotal > maxBytes) return { defect: makeSizeDefect(fileName, maxBytes) };
    entries.set(fileName, {
      fileName,
      compressionMethod: buf.readUInt16LE(pos + 10),
      compressedSize: buf.readUInt32LE(pos + 20),
      uncompressedSize,
      localHeaderOffset: buf.readUInt32LE(pos + 42),
    });
    pos += 46 + fileNameLen + extraLen + commentLen;
  }
  return { entries };
}

export function readZipEntries(buf, maxUncompressedBytes = MAX_UNCOMPRESSED_BYTES) {
  if (isOle2CompoundDocument(buf)) {
    return {
      defect: {
        code: 'UNSUPPORTED_LEGACY_OLE2',
        severity: 'error',
        location: 'archive',
        message: 'Legacy binary OLE2 format (.xls/.doc/.ppt) is unsupported. Convert to OOXML (.xlsx/.docx/.pptx).',
      },
    };
  }
  const eocdOff = findEocdOffset(buf);
  if (eocdOff === -1) {
    return { defect: { code: 'ERR_ARCHIVE_CORRUPTED', severity: 'error', location: 'archive', message: 'Missing EOCD.' } };
  }
  if (isZip64Archive(buf, eocdOff)) {
    return { defect: { code: 'ERR_ARCHIVE_TOO_LARGE', severity: 'error', location: 'archive', message: 'ZIP64 unsupported.' } };
  }
  const cdSize = buf.readUInt32LE(eocdOff + 12);
  const cdOff = buf.readUInt32LE(eocdOff + 16);
  if (cdOff + cdSize > buf.length) {
    return { defect: { code: 'ERR_ARCHIVE_CORRUPTED', severity: 'error', location: 'archive', message: 'Truncated CD.' } };
  }
  const parsed = parseCentralDirectory(buf, cdOff, cdSize, maxUncompressedBytes);
  if (parsed.defect) return { defect: parsed.defect };

  const entries = parsed.entries;
  let actualTotal = 0;
  let archiveDefect;
  const readEntry = (fileName) => {
    const norm = fileName.replace(/\\/g, '/').replace(/^\/+/, '');
    const entry = entries.get(norm);
    if (!entry) return null;
    if (entry.data) return entry.data;
    const budget = maxUncompressedBytes - actualTotal;
    if (budget <= 0) {
      archiveDefect = makeSizeDefect(norm, maxUncompressedBytes);
      return null;
    }
    const lOff = entry.localHeaderOffset;
    if (lOff + 30 > buf.length || buf.readUInt32LE(lOff) !== 0x04034b50) return null;
    const start = lOff + 30 + buf.readUInt16LE(lOff + 26) + buf.readUInt16LE(lOff + 28);
    const end = start + entry.compressedSize;
    if (end > buf.length) return null;
    const slice = buf.subarray(start, end);
    try {
      const data =
        entry.compressionMethod === 0
          ? (slice.length > budget ? null : Buffer.from(slice))
          : entry.compressionMethod === 8
            ? zlib.inflateRawSync(slice, { maxOutputLength: Math.max(1, budget) })
            : null;
      if (!data) {
        if (entry.compressionMethod === 0 && slice.length > budget) archiveDefect = makeSizeDefect(norm, maxUncompressedBytes);
        return null;
      }
      actualTotal += data.length;
      if (actualTotal > maxUncompressedBytes) {
        archiveDefect = makeSizeDefect(norm, maxUncompressedBytes);
        return null;
      }
      entry.data = data;
      return data;
    } catch {
      archiveDefect = makeSizeDefect(norm, maxUncompressedBytes);
      return null;
    }
  };
  return {
    archive: {
      entries,
      readEntry,
      readEntryText: (f) => readEntry(f)?.toString('utf8') ?? null,
      get defect() {
        return archiveDefect;
      },
    },
  };
}
