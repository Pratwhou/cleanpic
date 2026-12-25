import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseExif } from '../docs/src/exif.mjs';
import {
  binarySearchQuality,
  clampRedactionBox,
  computeResizedDimensions,
  formatBytes,
} from '../docs/src/sizing.mjs';

function buildSyntheticExifJpeg({ littleEndian = true, make, model, dateTime, latDms, latRef, lonDms, lonRef }) {
  const buf = new ArrayBuffer(512);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };
  const setEntry = (base, idx, tag, type, count, valOrOff) => {
    const o = base + 2 + idx * 12;
    view.setUint16(o, tag, littleEndian);
    view.setUint16(o + 2, type, littleEndian);
    view.setUint32(o + 4, count, littleEndian);
    view.setUint32(o + 8, valOrOff, littleEndian);
  };

  // SOI + APP1
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe1;
  writeStr(6, 'Exif\0\0');
  const t = 12;
  writeStr(t, littleEndian ? 'II' : 'MM');
  view.setUint16(t + 2, 42, littleEndian);
  view.setUint32(t + 4, 8, littleEndian);

  const ifd0 = t + 8;
  view.setUint16(ifd0, 4, littleEndian);
  let cursor = 68;
  const makeStr = make + '\0';
  const modelStr = model + '\0';
  const dtStr = dateTime + '\0';
  const makeOff = cursor;
  writeStr(t + makeOff, makeStr);
  cursor += makeStr.length + 2;
  const modelOff = cursor;
  writeStr(t + modelOff, modelStr);
  cursor += modelStr.length + 2;
  const dtOff = cursor;
  writeStr(t + dtOff, dtStr);
  cursor += dtStr.length + 4;
  const gpsIfdOff = 180;

  setEntry(ifd0, 0, 0x010f, 2, makeStr.length, makeOff);
  setEntry(ifd0, 1, 0x0110, 2, modelStr.length, modelOff);
  setEntry(ifd0, 2, 0x0132, 2, dtStr.length, dtOff);
  setEntry(ifd0, 3, 0x8825, 4, 1, gpsIfdOff);
  view.setUint32(ifd0 + 2 + 4 * 12, 0, littleEndian);

  const gps = t + gpsIfdOff;
  view.setUint16(gps, 4, littleEndian);
  const latOff = 250;
  const lonOff = 274;
  const encodeRef = (ch) => {
    const tmp = new Uint8Array(4);
    tmp[0] = ch.charCodeAt(0);
    return new DataView(tmp.buffer).getUint32(0, littleEndian);
  };
  setEntry(gps, 0, 0x0001, 2, 2, encodeRef(latRef));
  setEntry(gps, 1, 0x0002, 5, 3, latOff);
  setEntry(gps, 2, 0x0003, 2, 2, encodeRef(lonRef));
  setEntry(gps, 3, 0x0004, 5, 3, lonOff);
  view.setUint32(gps + 2 + 4 * 12, 0, littleEndian);

  for (let i = 0; i < 3; i++) {
    view.setUint32(t + latOff + i * 8, latDms[i][0], littleEndian);
    view.setUint32(t + latOff + i * 8 + 4, latDms[i][1], littleEndian);
    view.setUint32(t + lonOff + i * 8, lonDms[i][0], littleEndian);
    view.setUint32(t + lonOff + i * 8 + 4, lonDms[i][1], littleEndian);
  }

  const app1End = 330;
  view.setUint16(4, app1End - 4, false);
  // EOI
  bytes[app1End] = 0xff;
  bytes[app1End + 1] = 0xd9;
  return bytes.slice(0, app1End + 2);
}

describe('parseExif', () => {
  it('parses little-endian JPEG EXIF and positive N/E GPS coordinates', () => {
    const jpg = buildSyntheticExifJpeg({
      littleEndian: true,
      make: 'Canon',
      model: 'EOS R8',
      dateTime: '2026:12:25 10:15:00',
      latDms: [[19, 1], [4, 1], [336, 10]],
      latRef: 'N',
      lonDms: [[72, 1], [52, 1], [397, 10]],
      lonRef: 'E',
    });
    const info = parseExif(jpg);
    assert.equal(info.format, 'JPEG');
    assert.equal(info.hasExif, true);
    assert.equal(info.make, 'Canon');
    assert.equal(info.model, 'EOS R8');
    assert.equal(info.dateTime, '2026:12:25 10:15:00');
    assert.ok(info.gps !== null);
    assert.ok(Math.abs(info.gps.lat - 19.076) < 0.001);
    assert.ok(Math.abs(info.gps.lon - 72.8777) < 0.001);
  });

  it('parses big-endian JPEG EXIF and negative S/W GPS coordinates', () => {
    const jpg = buildSyntheticExifJpeg({
      littleEndian: false,
      make: 'Nikon',
      model: 'Z6 III',
      dateTime: '2026:08:01 09:00:00',
      latDms: [[33, 1], [52, 1], [80, 10]],
      latRef: 'S',
      lonDms: [[122, 1], [25, 1], [0, 1]],
      lonRef: 'W',
    });
    const info = parseExif(jpg);
    assert.equal(info.make, 'Nikon');
    assert.ok(info.gps.lat < -33.86 && info.gps.lat > -33.88);
    assert.ok(info.gps.lon < -122.41 && info.gps.lon > -122.42);
  });

  it('handles PNG, WebP, and empty buffers gracefully', () => {
    assert.equal(parseExif(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])).format, 'PNG');
    assert.equal(parseExif(new Uint8Array([0x52, 0x49, 0x46, 0x46, 0x00, 0x00])).format, 'WebP');
    assert.equal(parseExif(new Uint8Array([])).format, 'unknown');
    assert.equal(parseExif(new Uint8Array([0xff, 0xd8, 0xff, 0xd9])).hasExif, false);
  });
});

describe('sizing helpers', () => {
  it('formats byte sizes cleanly', () => {
    assert.equal(formatBytes(512), '512 B');
    assert.equal(formatBytes(2048), '2.0 KB');
    assert.equal(formatBytes(150 * 1024), '150 KB');
    assert.equal(formatBytes(1.5 * 1024 * 1024), '1.50 MB');
  });

  it('resizes while preserving aspect ratio without upscaling', () => {
    assert.deepEqual(computeResizedDimensions(4000, 2000, 1000, 1000), { width: 1000, height: 500 });
    assert.deepEqual(computeResizedDimensions(600, 400, 1280, 1280), { width: 600, height: 400 });
    assert.deepEqual(computeResizedDimensions(800, 400, 500, 500, false), { width: 500, height: 500 });
  });

  it('normalizes and clamps reversed redaction boxes inside canvas bounds', () => {
    const box = clampRedactionBox({ x: 120, y: 80, w: -140, h: -90, mode: 'solid' }, 100, 100);
    assert.deepEqual(box, { x: 0, y: 0, w: 100, h: 80, mode: 'solid' });
  });

  it('binarySearchQuality converges to highest quality at or under target bytes', async () => {
    const encode = async (q) => ({ size: Math.round(50000 + q * 200000), q });
    const res = await binarySearchQuality(encode, 150000);
    assert.equal(res.underTarget, true);
    assert.ok(res.bytes <= 150000);
    assert.ok(res.quality >= 0.48 && res.quality <= 0.51);

    const impossible = await binarySearchQuality(encode, 10000);
    assert.equal(impossible.underTarget, false);

    const easy = await binarySearchQuality(encode, 500000);
    assert.equal(easy.underTarget, true);
    assert.equal(easy.quality, 0.95);
  });
});
