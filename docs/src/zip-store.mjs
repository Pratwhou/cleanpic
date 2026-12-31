/** Build an uncompressed ZIP32 archive from named byte arrays, entirely in memory. */

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, index) => {
  let value = index;
  for (let bit = 0; bit < 8; bit++) {
    value = (value & 1) ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  }
  return value >>> 0;
});

export function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

export function makeUniqueCleanName(originalName, extension, usedNames) {
  const base = (originalName || 'photo').split(/[\\/]/).pop().replace(/\.[^.]*$/, '') || 'photo';
  let name = base + '-clean.' + extension;
  for (let suffix = 2; usedNames.has(name.toLowerCase()); suffix++) {
    name = base + '-clean-' + suffix + '.' + extension;
  }
  usedNames.add(name.toLowerCase());
  return name;
}

function header(size, signature) {
  const bytes = new Uint8Array(size);
  const view = new DataView(bytes.buffer);
  view.setUint32(0, signature, true);
  return { bytes, view };
}

export function createStoredZip(entries) {
  if (entries.length > 0xffff) throw new RangeError('Too many files for a ZIP32 archive.');
  const encoder = new TextEncoder();
  const localParts = [];
  const centralParts = [];
  const names = new Set();
  let offset = 0;
  let centralSize = 0;

  for (const { name, data } of entries) {
    if (typeof name !== 'string' || !name || /[\\/\0]/.test(name) || names.has(name)) {
      throw new Error('ZIP entries must have unique file names without path separators.');
    }
    if (!(data instanceof Uint8Array)) throw new TypeError('ZIP entry data must be a Uint8Array.');
    names.add(name);
    const nameBytes = encoder.encode(name);
    const size = data.byteLength;
    if (nameBytes.length > 0xffff || size > 0xffffffff ||
        offset + 30 + nameBytes.length + size > 0xffffffff) {
      throw new RangeError('Archive exceeds ZIP32 limits.');
    }
    const checksum = crc32(data);
    const local = header(30, 0x04034b50);
    local.view.setUint16(4, 20, true);
    local.view.setUint16(6, 0x0800, true);
    local.view.setUint16(12, 0x0021, true);
    local.view.setUint32(14, checksum, true);
    local.view.setUint32(18, size, true);
    local.view.setUint32(22, size, true);
    local.view.setUint16(26, nameBytes.length, true);

    const central = header(46, 0x02014b50);
    central.view.setUint16(4, 20, true);
    central.view.setUint16(6, 20, true);
    central.view.setUint16(8, 0x0800, true);
    central.view.setUint16(14, 0x0021, true);
    central.view.setUint32(16, checksum, true);
    central.view.setUint32(20, size, true);
    central.view.setUint32(24, size, true);
    central.view.setUint16(28, nameBytes.length, true);
    central.view.setUint32(42, offset, true);

    localParts.push(local.bytes, nameBytes, data);
    centralParts.push(central.bytes, nameBytes);
    offset += 30 + nameBytes.length + size;
    centralSize += 46 + nameBytes.length;
  }

  if (offset + centralSize + 22 > 0xffffffff) throw new RangeError('Archive exceeds ZIP32 limits.');
  const end = header(22, 0x06054b50);
  end.view.setUint16(8, entries.length, true);
  end.view.setUint16(10, entries.length, true);
  end.view.setUint32(12, centralSize, true);
  end.view.setUint32(16, offset, true);
  return new Blob([...localParts, ...centralParts, end.bytes], { type: 'application/zip' });
}
