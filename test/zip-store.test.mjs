import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { crc32, createStoredZip, makeUniqueCleanName } from '../docs/src/zip-store.mjs';

describe('ZIP store helper', () => {
  it('calculates the standard CRC-32 checksum', () => {
    assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  });

  it('writes stored files, UTF-8 names, central records and the end record', async () => {
    const entries = [
      { name: 'café.jpg', data: new Uint8Array([1, 2, 3]) },
      { name: 'empty.png', data: new Uint8Array() },
    ];
    const archive = createStoredZip(entries);
    assert.equal(archive.type, 'application/zip');
    const bytes = new Uint8Array(await archive.arrayBuffer());
    const view = new DataView(bytes.buffer);
    const end = bytes.length - 22;
    assert.equal(view.getUint32(end, true), 0x06054b50);
    assert.equal(view.getUint16(end + 10, true), 2);
    let central = view.getUint32(end + 16, true);
    for (const entry of entries) {
      assert.equal(view.getUint32(central, true), 0x02014b50);
      assert.equal(view.getUint16(central + 8, true), 0x0800);
      assert.equal(view.getUint16(central + 10, true), 0);
      const local = view.getUint32(central + 42, true);
      assert.equal(view.getUint32(local, true), 0x04034b50);
      assert.equal(view.getUint32(local + 14, true), crc32(entry.data));
      assert.equal(view.getUint32(local + 18, true), entry.data.length);
      const nameLength = view.getUint16(local + 26, true);
      assert.equal(new TextDecoder().decode(bytes.slice(local + 30, local + 30 + nameLength)), entry.name);
      assert.deepEqual(bytes.slice(local + 30 + nameLength, local + 30 + nameLength + entry.data.length), entry.data);
      central += 46 + view.getUint16(central + 28, true);
    }
    assert.equal(central, end);
  });

  it('handles empty archives and rejects invalid entries', async () => {
    assert.equal((await createStoredZip([]).arrayBuffer()).byteLength, 22);
    assert.throws(() => createStoredZip([{ name: '../a', data: new Uint8Array() }]));
    assert.throws(() => createStoredZip([{ name: 'a', data: 'text' }]), TypeError);
    assert.throws(() => createStoredZip([
      { name: 'a', data: new Uint8Array() },
      { name: 'a', data: new Uint8Array() },
    ]));
  });

  it('generates distinct cleaned names for repeated names and case variants', () => {
    const used = new Set();
    assert.equal(makeUniqueCleanName('Photo.jpg', 'jpg', used), 'Photo-clean.jpg');
    assert.equal(makeUniqueCleanName('photo.png', 'jpg', used), 'photo-clean-2.jpg');
    assert.equal(makeUniqueCleanName('photo.webp', 'jpg', used), 'photo-clean-3.jpg');
  });
});
