import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { runInNewContext } from 'node:vm';
import { buildBrowserBundle } from '../scripts/build-browser.mjs';

const html = await readFile(new URL('../docs/index.html', import.meta.url), 'utf8');
const bundle = await readFile(new URL('../docs/app.bundle.js', import.meta.url), 'utf8');

function createPage() {
  const ids = new Set([...html.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
  const elements = new Map();
  const urls = new Map();
  const windowEvents = new Map();
  let download;
  let nextUrl = 0;
  const values = {
    'format-select': 'image/jpeg', 'batch-format': 'image/jpeg',
    'target-kb': '', 'batch-target': '', 'resize-preset': 'orig', 'batch-resize': 'orig',
    'quality-range': '85', 'batch-quality': '85',
  };
  const context = { drawImage() {}, clearRect() {} };
  class Element {
    constructor(id = '') {
      this.id = id;
      this.value = values[id] ?? '';
      this.children = [];
      this.events = new Map();
      this.classList = { add() {}, remove() {}, toggle() {} };
    }
    addEventListener(type, handler) { this.events.set(type, handler); }
    setAttribute() {}
    getContext() { return context; }
    toBlob(callback, mime) {
      queueMicrotask(() => callback(new Blob([new Uint8Array([1, 2, 3])], { type: mime })));
    }
    reportValidity() { return true; }
    replaceChildren() { this.children = []; }
    append(...children) { this.children.push(...children); }
    click() {
      if (this.download) download = { name: this.download, blob: urls.get(this.href) };
    }
    async dispatch(type, event = {}) { await this.events.get(type)?.(event); }
  }
  const document = {
    getElementById(id) {
      assert.ok(ids.has(id), 'Missing element ' + id);
      if (!elements.has(id)) elements.set(id, new Element(id));
      return elements.get(id);
    },
    createElement() { return new Element(); },
    querySelectorAll() { return []; },
  };
  const objectUrls = {
    createObjectURL(blob) {
      const url = 'blob:local/' + ++nextUrl;
      urls.set(url, blob);
      return url;
    },
    revokeObjectURL(url) { urls.delete(url); },
  };
  class Image {
    naturalWidth = 100;
    naturalHeight = 80;
    set src(url) {
      queueMicrotask(() => {
        if (urls.get(url)?.name === 'broken.jpg') this.onerror();
        else this.onload();
      });
    }
  }
  runInNewContext(bundle, {
    document, window: { addEventListener(type, handler) { windowEvents.set(type, handler); } }, URL: objectUrls, Image,
    Blob, Uint8Array, DataView, TextEncoder, setTimeout() {}, queueMicrotask,
  });
  return {
    element: (id) => document.getElementById(id),
    getDownload: () => download,
    dispatchWindow: (type, event) => windowEvents.get(type)?.(event),
  };
}

function photo(name) {
  return new File([new Uint8Array([4, 5, 6, 7])], name, { type: 'image/jpeg' });
}

describe('browser entry and batch event flow', () => {
  it('ships a current classic bundle and a visible native file input', async () => {
    assert.equal(bundle.replace(/\r\n/g, '\n'), await buildBrowserBundle());
    assert.match(html, /<script defer src="app\.bundle\.js"><\/script>/);
    assert.match(html, /<input id="file-input" class="file-picker"[^>]*multiple/);
  });

  for (const source of ['picker', 'drop']) {
    it('processes multiple photos from ' + source + ' and creates a ZIP', async () => {
      const page = createPage();
      const files = [photo('first.jpg'), photo('second.jpg')];
      if (source === 'picker') {
        const input = page.element('file-input');
        input.files = files;
        await input.dispatch('change');
      } else {
        let prevented = false;
        await page.element('dropzone').dispatch('drop', {
          preventDefault() { prevented = true; }, dataTransfer: { files },
        });
        assert.equal(prevented, true);
      }
      assert.equal(page.element('batch').hidden, false);
      assert.equal(page.element('batch-list').children.length, 2);
      page.element('batch-target').value = '50';
      await page.element('batch-process').dispatch('click');
      assert.equal(page.element('batch-download').disabled, false);
      assert.match(page.element('batch-list').children[0].children[1].textContent, /Original:.*Cleaned:/);
      await page.element('batch-download').dispatch('click');
      const download = page.getDownload();
      assert.equal(download.name, 'cleanpic-images.zip');
      const bytes = new Uint8Array(await download.blob.arrayBuffer());
      const view = new DataView(bytes.buffer);
      assert.equal(view.getUint32(0, true), 0x04034b50);
      assert.equal(view.getUint16(bytes.length - 12, true), 2);
    });
  }

  it('handles files dropped outside the drop zone without navigating away', () => {
    const page = createPage();
    let prevented = false;
    page.dispatchWindow('drop', {
      defaultPrevented: false,
      preventDefault() { prevented = true; },
      dataTransfer: { files: [photo('first.jpg'), photo('second.jpg')] },
    });
    assert.equal(prevented, true);
    assert.equal(page.element('batch').hidden, false);
    assert.equal(page.element('app-load-status').hidden, true);
  });

  it('keeps ZIP disabled when a photo cannot be decoded', async () => {
    const page = createPage();
    await page.element('dropzone').dispatch('drop', {
      preventDefault() {}, dataTransfer: { files: [photo('good.jpg'), photo('broken.jpg')] },
    });
    await page.element('batch-process').dispatch('click');
    assert.equal(page.element('batch-download').disabled, true);
    assert.match(page.element('batch-list').children[1].children[1].textContent, /Could not decode/);
  });
});
