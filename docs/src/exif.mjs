/**
 * Zero-dependency binary JPEG APP1 EXIF/TIFF metadata parser.
 * Reads both little-endian (II) and big-endian (MM) TIFF headers and converts
 * GPS DMS rationals + hemisphere references into signed decimal degrees.
 */

function readU16(view, offset, littleEndian) {
  return view.getUint16(offset, littleEndian);
}

function readU32(view, offset, littleEndian) {
  return view.getUint32(offset, littleEndian);
}

function readAscii(bytes, offset, length) {
  let out = '';
  const end = Math.min(bytes.length, offset + length);
  for (let i = offset; i < end; i++) {
    const ch = bytes[i];
    if (ch === 0) break;
    out += String.fromCharCode(ch);
  }
  return out.trim();
}

function readRational(view, offset, littleEndian) {
  const num = readU32(view, offset, littleEndian);
  const den = readU32(view, offset + 4, littleEndian);
  if (den === 0) return 0;
  return num / den;
}

function readIfdEntries(view, bytes, tiffStart, ifdOffset, littleEndian) {
  const abs = tiffStart + ifdOffset;
  if (abs + 2 > view.byteLength) return [];
  const count = readU16(view, abs, littleEndian);
  const entries = [];
  for (let i = 0; i < count; i++) {
    const entryOff = abs + 2 + i * 12;
    if (entryOff + 12 > view.byteLength) break;
    const tag = readU16(view, entryOff, littleEndian);
    const type = readU16(view, entryOff + 2, littleEndian);
    const numValues = readU32(view, entryOff + 4, littleEndian);
    const valueFieldOff = entryOff + 8;
    entries.push({ tag, type, numValues, valueFieldOff });
  }
  return entries;
}

function readTagString(view, bytes, tiffStart, entry, littleEndian) {
  if (entry.numValues <= 4) {
    return readAscii(bytes, entry.valueFieldOff, entry.numValues);
  }
  const relOff = readU32(view, entry.valueFieldOff, littleEndian);
  return readAscii(bytes, tiffStart + relOff, entry.numValues);
}

function readTagRationals3(view, tiffStart, entry, littleEndian) {
  const relOff = readU32(view, entry.valueFieldOff, littleEndian);
  const base = tiffStart + relOff;
  if (base + 24 > view.byteLength) return null;
  return [
    readRational(view, base, littleEndian),
    readRational(view, base + 8, littleEndian),
    readRational(view, base + 16, littleEndian),
  ];
}

function dmsToDecimal(dms, ref) {
  if (!dms) return null;
  const dec = dms[0] + dms[1] / 60 + dms[2] / 3600;
  const upper = (ref || '').toUpperCase();
  if (upper === 'S' || upper === 'W') return -dec;
  return dec;
}

/**
 * Inspect a JPEG (or any image buffer) for EXIF and GPS tags.
 * Returns { format, hasExif, make, model, software, dateTime, orientation, gps: { lat, lon } | null, tagCount }
 */
export function parseExif(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input);
  const result = {
    format: 'unknown',
    hasExif: false,
    make: null,
    model: null,
    software: null,
    dateTime: null,
    orientation: null,
    gps: null,
    tagCount: 0,
  };

  if (bytes.length < 4) return result;
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    result.format = 'PNG';
    return result;
  }
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46) {
    result.format = 'WebP';
    return result;
  }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) {
    return result;
  }
  result.format = 'JPEG';

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 2;

  while (offset + 4 <= bytes.length) {
    if (bytes[offset] !== 0xff) break;
    const marker = bytes[offset + 1];
    offset += 2;

    if (marker === 0xda || marker === 0xd9) break; // SOS / EOI
    if (marker >= 0xd0 && marker <= 0xd7) continue; // RST markers have no length

    const segLen = readU16(view, offset, false);
    if (segLen < 2 || offset + segLen > bytes.length) break;

    if (marker === 0xe1 && segLen >= 16) {
      // APP1 Exif\0\0
      const header = readAscii(bytes, offset + 2, 6);
      if (header === 'Exif' && bytes[offset + 6] === 0 && bytes[offset + 7] === 0) {
        const tiffStart = offset + 8;
        const endianMark = readAscii(bytes, tiffStart, 2);
        const littleEndian = endianMark === 'II';
        if (endianMark !== 'II' && endianMark !== 'MM') {
          break;
        }
        const magic = readU16(view, tiffStart + 2, littleEndian);
        if (magic !== 42) break;

        result.hasExif = true;
        const ifd0Offset = readU32(view, tiffStart + 4, littleEndian);
        const ifd0 = readIfdEntries(view, bytes, tiffStart, ifd0Offset, littleEndian);
        result.tagCount += ifd0.length;

        let exifSubOffset = null;
        let gpsOffset = null;

        for (const entry of ifd0) {
          if (entry.tag === 0x010f) result.make = readTagString(view, bytes, tiffStart, entry, littleEndian);
          else if (entry.tag === 0x0110) result.model = readTagString(view, bytes, tiffStart, entry, littleEndian);
          else if (entry.tag === 0x0131) result.software = readTagString(view, bytes, tiffStart, entry, littleEndian);
          else if (entry.tag === 0x0132 && !result.dateTime) {
            result.dateTime = readTagString(view, bytes, tiffStart, entry, littleEndian);
          } else if (entry.tag === 0x0112) {
            result.orientation = readU16(view, entry.valueFieldOff, littleEndian);
          } else if (entry.tag === 0x8769) {
            exifSubOffset = readU32(view, entry.valueFieldOff, littleEndian);
          } else if (entry.tag === 0x8825) {
            gpsOffset = readU32(view, entry.valueFieldOff, littleEndian);
          }
        }

        if (exifSubOffset !== null) {
          const sub = readIfdEntries(view, bytes, tiffStart, exifSubOffset, littleEndian);
          result.tagCount += sub.length;
          for (const entry of sub) {
            if (entry.tag === 0x9003) {
              result.dateTime = readTagString(view, bytes, tiffStart, entry, littleEndian);
            }
          }
        }

        if (gpsOffset !== null) {
          const gpsEntries = readIfdEntries(view, bytes, tiffStart, gpsOffset, littleEndian);
          result.tagCount += gpsEntries.length;
          let latRef = null;
          let lonRef = null;
          let latDms = null;
          let lonDms = null;
          for (const entry of gpsEntries) {
            if (entry.tag === 0x0001) latRef = readTagString(view, bytes, tiffStart, entry, littleEndian);
            else if (entry.tag === 0x0002) latDms = readTagRationals3(view, tiffStart, entry, littleEndian);
            else if (entry.tag === 0x0003) lonRef = readTagString(view, bytes, tiffStart, entry, littleEndian);
            else if (entry.tag === 0x0004) lonDms = readTagRationals3(view, tiffStart, entry, littleEndian);
          }
          const lat = dmsToDecimal(latDms, latRef);
          const lon = dmsToDecimal(lonDms, lonRef);
          if (lat !== null && lon !== null && Number.isFinite(lat) && Number.isFinite(lon)) {
            result.gps = { lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6)) };
          }
        }
        break;
      }
    }

    offset += segLen;
  }

  return result;
}
