import { parseExif } from './src/exif.mjs';
import { createStoredZip, makeUniqueCleanName } from './src/zip-store.mjs';
import {
  binarySearchQuality,
  clampRedactionBox,
  computeResizedDimensions,
  formatBytes,
} from './src/sizing.mjs';

const elDropzone = document.getElementById('dropzone');
const elFileInput = document.getElementById('file-input');
const elStudio = document.getElementById('studio');
const elCanvas = document.getElementById('preview-canvas');
const ctx = elCanvas.getContext('2d');
const elFormat = document.getElementById('format-select');
const elTargetKb = document.getElementById('target-kb');
const elQualityWrap = document.getElementById('quality-wrap');
const elQualityRange = document.getElementById('quality-range');
const elQualityOut = document.getElementById('quality-out');
const elResizePreset = document.getElementById('resize-preset');
const elTargetWarn = document.getElementById('target-warning');
const elStatOrig = document.getElementById('stat-original');
const elStatOut = document.getElementById('stat-output');
const elStatSavings = document.getElementById('stat-savings');
const elPrivacyBadge = document.getElementById('privacy-badge');
const elPrivacySummary = document.getElementById('privacy-summary');
const elExifList = document.getElementById('exif-list');
const elLiveStatus = document.getElementById('live-status');
const elDownload = document.getElementById('btn-download');
const elUndo = document.getElementById('btn-undo');
const elClearRedactions = document.getElementById('btn-clear-redactions');
const elToolPixelate = document.getElementById('tool-pixelate');
const elToolSolid = document.getElementById('tool-solid');
const elBatch = document.getElementById('batch');
const elBatchFormat = document.getElementById('batch-format');
const elBatchTarget = document.getElementById('batch-target');
const elBatchResize = document.getElementById('batch-resize');
const elBatchQuality = document.getElementById('batch-quality');
const elBatchQualityWrap = document.getElementById('batch-quality-wrap');
const elBatchQualityOut = document.getElementById('batch-quality-out');
const elBatchList = document.getElementById('batch-list');
const elBatchStatus = document.getElementById('batch-status');
const elBatchProcess = document.getElementById('batch-process');
const elBatchDownload = document.getElementById('batch-download');

let sourceImage = null;
let originalBytes = 0;
let originalName = 'photo';
let redactionMode = 'pixelate';
let redactions = [];
let dragStart = null;
let dragCurrent = null;
let lastBlob = null;
let encodeVersion = 0;
let loadVersion = 0;
let batchVersion = 0;
let batchFiles = [];
let batchArchive = null;

function announce(text) {
  elLiveStatus.textContent = text;
}

function getResizeLimits() {
  const val = elResizePreset.value;
  if (val === 'orig') return { maxW: null, maxH: null };
  const [w, h] = val.split('x').map(Number);
  return { maxW: w, maxH: h };
}

function drawRedactedImage(targetCtx, width, height, image = sourceImage, boxes = redactions) {
  targetCtx.clearRect(0, 0, width, height);
  targetCtx.drawImage(image, 0, 0, width, height);

  const sx = width / image.naturalWidth;
  const sy = height / image.naturalHeight;

  for (const rawBox of boxes) {
    const b = clampRedactionBox(
      { x: rawBox.x * sx, y: rawBox.y * sy, w: rawBox.w * sx, h: rawBox.h * sy, mode: rawBox.mode },
      width,
      height,
    );
    if (b.w < 2 || b.h < 2) continue;

    if (b.mode === 'solid') {
      targetCtx.fillStyle = '#090b10';
      targetCtx.fillRect(b.x, b.y, b.w, b.h);
    } else {
      const block = Math.max(8, Math.round(Math.min(b.w, b.h) / 6));
      const smallW = Math.max(1, Math.ceil(b.w / block));
      const smallH = Math.max(1, Math.ceil(b.h / block));
      const off = document.createElement('canvas');
      off.width = smallW;
      off.height = smallH;
      const octx = off.getContext('2d');
      octx.imageSmoothingEnabled = true;
      octx.drawImage(image, rawBox.x, rawBox.y, rawBox.w, rawBox.h, 0, 0, smallW, smallH);
      targetCtx.imageSmoothingEnabled = false;
      targetCtx.drawImage(off, 0, 0, smallW, smallH, b.x, b.y, b.w, b.h);
      targetCtx.imageSmoothingEnabled = true;
    }
  }
}

function renderPreviewCanvas() {
  if (!sourceImage) return;
  const maxDispW = 900;
  const maxDispH = 620;
  const disp = computeResizedDimensions(sourceImage.naturalWidth, sourceImage.naturalHeight, maxDispW, maxDispH);
  elCanvas.width = disp.width;
  elCanvas.height = disp.height;
  drawRedactedImage(ctx, disp.width, disp.height);

  if (dragStart && dragCurrent) {
    const box = clampRedactionBox(
      {
        x: dragStart.x,
        y: dragStart.y,
        w: dragCurrent.x - dragStart.x,
        h: dragCurrent.y - dragStart.y,
        mode: redactionMode,
      },
      sourceImage.naturalWidth,
      sourceImage.naturalHeight,
    );
    const sx = disp.width / sourceImage.naturalWidth;
    const sy = disp.height / sourceImage.naturalHeight;
    ctx.save();
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 4]);
    ctx.strokeRect(box.x * sx, box.y * sy, box.w * sx, box.h * sy);
    ctx.restore();
  }

  elUndo.disabled = redactions.length === 0;
  elClearRedactions.disabled = redactions.length === 0;
}

function renderExifInfo(info) {
  elExifList.replaceChildren();
  const rows = [];
  if (info.format !== 'unknown') rows.push(['Format', info.format]);
  if (info.make || info.model) rows.push(['Camera / Device', [info.make, info.model].filter(Boolean).join(' ')]);
  if (info.software) rows.push(['Software', info.software]);
  if (info.dateTime) rows.push(['Captured', info.dateTime]);
  if (info.gps) rows.push(['GPS Coordinates', `${info.gps.lat}, ${info.gps.lon}`]);
  if (info.hasExif) rows.push(['Total EXIF tags', String(info.tagCount)]);

  if (info.gps) {
    elPrivacyBadge.className = 'badge badge-danger';
    elPrivacyBadge.textContent = 'GPS Found';
    elPrivacySummary.textContent = 'This photo reveals exact location coordinates. CleanPic removes them on export.';
  } else if (info.hasExif) {
    elPrivacyBadge.className = 'badge badge-warn';
    elPrivacyBadge.textContent = 'EXIF Found';
    elPrivacySummary.textContent = 'Hidden device or timestamp metadata detected. CleanPic strips it automatically.';
  } else {
    elPrivacyBadge.className = 'badge badge-ok';
    elPrivacyBadge.textContent = 'No EXIF Found';
    elPrivacySummary.textContent = 'No hidden JPEG EXIF/GPS tags detected; export still re-encodes cleanly.';
  }

  for (const [label, value] of rows) {
    const dt = document.createElement('dt');
    dt.textContent = label;
    const dd = document.createElement('dd');
    dd.textContent = value;
    elExifList.append(dt, dd);
  }
}

function canvasToBlob(canvas, mime, quality) {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Browser could not encode image.'));
      },
      mime,
      quality,
    );
  });
}

async function encodeImageOutput(image, settings, draw) {
  const { mime, maxW, maxH, targetKb, quality } = settings;
  const isLossy = mime !== 'image/png';
  const dims = computeResizedDimensions(image.naturalWidth, image.naturalHeight, maxW, maxH);
  const hasTarget = Number.isFinite(targetKb) && targetKb >= 5;
  const targetBytes = hasTarget ? Math.round(targetKb * 1024) : null;
  const off = document.createElement('canvas');
  const octx = off.getContext('2d');
  if (!octx) throw new Error('Canvas is unavailable.');

  let blob = null;
  let usedQuality = quality;
  if (hasTarget && isLossy) {
    let scale = 1;
    for (let attempt = 0; attempt < 24; attempt++) {
      off.width = Math.max(1, Math.round(dims.width * scale));
      off.height = Math.max(1, Math.round(dims.height * scale));
      draw(octx, off.width, off.height);
      const search = await binarySearchQuality((q) => canvasToBlob(off, mime, q), targetBytes, {
        minQ: 0.08, maxQ: 0.94, steps: 7,
      });
      blob = search.result;
      usedQuality = search.quality;
      if (search.underTarget || (off.width === 1 && off.height === 1)) break;
      scale *= 0.72;
    }
  } else {
    off.width = dims.width;
    off.height = dims.height;
    draw(octx, off.width, off.height);
    blob = await canvasToBlob(off, mime, isLossy ? quality : undefined);
  }
  return {
    blob, width: off.width, height: off.height, quality: usedQuality,
    overTarget: hasTarget && blob.size > targetBytes,
  };
}

async function encodeCleanOutput() {
  if (!sourceImage) return;
  const runId = ++encodeVersion;
  const image = sourceImage;
  const boxes = redactions.slice();
  const bytes = originalBytes;
  const mime = elFormat.value;
  const isLossy = mime !== 'image/png';
  const targetKb = elTargetKb.value.trim() === '' ? null : Number(elTargetKb.value);
  const hasTarget = Number.isFinite(targetKb) && targetKb >= 5;
  elQualityWrap.hidden = hasTarget || !isLossy;
  elTargetWarn.hidden = true;
  elDownload.disabled = true;
  try {
    const result = await encodeImageOutput(image, {
      mime, ...getResizeLimits(), targetKb, quality: Number(elQualityRange.value) / 100,
    }, (targetCtx, width, height) => drawRedactedImage(targetCtx, width, height, image, boxes));
    if (runId !== encodeVersion) return;
    if (result.overTarget) {
      elTargetWarn.textContent = isLossy
        ? 'Smallest clean output reached ' + formatBytes(result.blob.size) + '. Try a larger limit or smaller dimensions.'
        : 'PNG is lossless and ignores quality limits — switch to JPEG or WebP to hit a strict KB cap.';
      elTargetWarn.hidden = false;
    }
    lastBlob = result.blob;
    elDownload.disabled = false;
    elStatOrig.textContent = 'Original: ' + formatBytes(bytes) + ' (' + image.naturalWidth + '×' + image.naturalHeight + ')';
    elStatOut.textContent = 'Clean: ' + formatBytes(result.blob.size) + ' (' + result.width + '×' + result.height +
      (isLossy ? ', q=' + Math.round(result.quality * 100) + '%' : '') + ')';
    const diffPct = bytes > 0 ? Math.round(((bytes - result.blob.size) / bytes) * 100) : 0;
    elStatSavings.textContent = diffPct > 0 ? diffPct + '% smaller · metadata stripped' : 'Metadata stripped';
    announce('Ready: ' + formatBytes(result.blob.size));
  } catch {
    if (runId === encodeVersion) announce('Could not encode this image.');
  }
}

function loadFromArrayBuffer(buffer, fileName, version) {
  if (version !== loadVersion) return;
  const bytes = new Uint8Array(buffer);
  originalBytes = bytes.byteLength;
  originalName = fileName.replace(/\.[^.]+$/, '') || 'photo';
  const exif = parseExif(bytes);
  renderExifInfo(exif);

  const blob = new Blob([bytes]);
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.onload = () => {
    URL.revokeObjectURL(url);
    if (version !== loadVersion) return;
    sourceImage = img;
    redactions = [];
    elStudio.hidden = false;
    renderPreviewCanvas();
    encodeCleanOutput();
  };
  img.onerror = () => {
    URL.revokeObjectURL(url);
    if (version === loadVersion) announce('Could not decode that image file.');
  };
  img.src = url;
}

function enterSingleMode() {
  ++batchVersion;
  ++encodeVersion;
  batchFiles = [];
  batchArchive = null;
  elBatch.hidden = true;
  elStudio.hidden = true;
  elDownload.disabled = true;
  sourceImage = null;
  lastBlob = null;
  return ++loadVersion;
}

async function handleFile(file) {
  if (!file || !file.type.startsWith('image/')) {
    announce('Please choose a valid image file (JPEG, PNG, or WebP).');
    return;
  }
  const version = enterSingleMode();
  try {
    const buffer = await file.arrayBuffer();
    loadFromArrayBuffer(buffer, file.name || 'pasted-image', version);
  } catch {
    if (version === loadVersion) announce('Could not read that image file.');
  }
}

function renderBatchRows(results) {
  elBatchList.replaceChildren();
  for (const result of results) {
    const row = document.createElement('li');
    const name = document.createElement('strong');
    name.textContent = result.name;
    const detail = document.createElement('span');
    detail.textContent = 'Original: ' + formatBytes(result.originalSize) + ' · ' + result.status;
    row.append(name, detail);
    elBatchList.append(row);
  }
}

function resetBatchResults() {
  ++batchVersion;
  batchArchive = null;
  elBatchDownload.disabled = true;
  elBatchProcess.disabled = false;
  elBatchStatus.textContent = 'Ready to process ' + batchFiles.length + ' images.';
  renderBatchRows(batchFiles.map((file) => ({
    name: file.name, originalSize: file.size, status: 'Cleaned: pending',
  })));
}

function showBatch(files) {
  ++loadVersion;
  ++encodeVersion;
  sourceImage = null;
  lastBlob = null;
  elDownload.disabled = true;
  elStudio.hidden = true;
  batchFiles = files;
  elBatchFormat.value = elFormat.value;
  elBatchTarget.value = elTargetKb.value;
  elBatchResize.value = elResizePreset.value;
  elBatchQuality.value = elQualityRange.value;
  updateBatchQualityControls();
  elBatch.hidden = false;
  resetBatchResults();
  announce(files.length + ' images selected for batch export.');
}

function handleFiles(fileList) {
  const files = Array.from(fileList || []);
  if (!files.length) return;
  if (files.some((file) => !['image/jpeg', 'image/png', 'image/webp'].includes(file.type))) {
    announce('Choose only JPEG, PNG, or WebP images.');
    return;
  }
  if (files.length === 1) handleFile(files[0]);
  else showBatch(files);
}

async function decodeFile(file) {
  const url = URL.createObjectURL(file);
  try {
    return await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Could not decode image.'));
      image.src = url;
    });
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function processBatch() {
  if (!batchFiles.length || !elBatchTarget.reportValidity()) return;
  const targetKb = elBatchTarget.value.trim() === '' ? null : Number(elBatchTarget.value);
  const mime = elBatchFormat.value;
  const extensions = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
  const files = batchFiles.slice();
  const version = ++batchVersion;
  const results = files.map((file) => ({
    name: file.name, originalSize: file.size, status: 'Cleaned: pending',
  }));
  const entries = [];
  const usedNames = new Set();
  let failed = false;
  batchArchive = null;
  elBatchDownload.disabled = true;
  elBatchProcess.disabled = true;
  renderBatchRows(results);
  for (let i = 0; i < files.length; i++) {
    if (version !== batchVersion) return;
    elBatchStatus.textContent = 'Processing ' + (i + 1) + ' of ' + files.length + '…';
    try {
      const image = await decodeFile(files[i]);
      if (version !== batchVersion) return;
      const result = await encodeImageOutput(image, {
        mime, targetKb, ...getResizeLimits(), quality: Number(elQualityRange.value) / 100,
      }, (targetCtx, width, height) => targetCtx.drawImage(image, 0, 0, width, height));
      if (version !== batchVersion) return;
      results[i].status = 'Cleaned: ' + formatBytes(result.blob.size);
      if (result.blob.type !== mime) throw new Error('Output format is unavailable.');
      if (result.overTarget) {
        results[i].status += ' (over target)';
        failed = true;
      } else {
        const name = makeUniqueCleanName(files[i].name, extensions[mime], usedNames);
        entries.push({ name, data: new Uint8Array(await result.blob.arrayBuffer()) });
      }
    } catch (error) {
      if (version !== batchVersion) return;
      results[i].status = 'Could not process: ' + (error.message || 'Could not process image.');
      failed = true;
    }
    if (version !== batchVersion) return;
    renderBatchRows(results);
  }
  if (failed) {
    elBatchStatus.textContent = 'Some images could not meet the settings. Adjust the limit or format and retry.';
  } else {
    try {
      batchArchive = createStoredZip(entries);
      elBatchDownload.disabled = false;
      elBatchStatus.textContent = 'All images are ready to download.';
    } catch (error) {
      elBatchStatus.textContent = error.message || 'Could not create the ZIP archive.';
    }
  }
  elBatchProcess.disabled = false;
  announce(elBatchStatus.textContent);
}

// Synthetic sample generator with real little-endian EXIF + GPS APP1 header
function buildSampleExifApp1() {
  const make = 'DemoPhone\0';
  const model = 'SampleCam Pro\0';
  const dt = '2026:12:25 14:30:00\0';
  // Minimal valid little-endian TIFF containing IFD0 (Make, Model, DateTime, GPS IFD pointer) + GPS IFD
  const buf = new ArrayBuffer(256);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);
  const writeStr = (off, s) => {
    for (let i = 0; i < s.length; i++) bytes[off + i] = s.charCodeAt(i);
  };
  // APP1 marker + length placeholder
  bytes[0] = 0xff;
  bytes[1] = 0xe1;
  writeStr(4, 'Exif\0\0');
  const t = 10;
  writeStr(t, 'II');
  view.setUint16(t + 2, 42, true);
  view.setUint32(t + 4, 8, true); // IFD0 at t+8
  // IFD0: 4 entries
  const ifd0 = t + 8;
  view.setUint16(ifd0, 4, true);
  const setEntry = (base, idx, tag, type, count, valOrOff) => {
    const o = base + 2 + idx * 12;
    view.setUint16(o, tag, true);
    view.setUint16(o + 2, type, true);
    view.setUint32(o + 4, count, true);
    view.setUint32(o + 8, valOrOff, true);
  };
  const dataStart = 64;
  writeStr(t + dataStart, make);
  const modelOff = dataStart + 12;
  writeStr(t + modelOff, model);
  const dtOff = modelOff + 16;
  writeStr(t + dtOff, dt);
  const gpsIfdOff = 120;

  setEntry(ifd0, 0, 0x010f, 2, make.length, dataStart);
  setEntry(ifd0, 1, 0x0110, 2, model.length, modelOff);
  setEntry(ifd0, 2, 0x0132, 2, dt.length, dtOff);
  setEntry(ifd0, 3, 0x8825, 4, 1, gpsIfdOff);
  view.setUint32(ifd0 + 2 + 4 * 12, 0, true);

  // GPS IFD: 4 entries (LatRef, Lat, LonRef, Lon)
  const gps = t + gpsIfdOff;
  view.setUint16(gps, 4, true);
  const latDataOff = 180;
  const lonDataOff = 204;
  setEntry(gps, 0, 0x0001, 2, 2, 0x004e); // 'N\0'
  setEntry(gps, 1, 0x0002, 5, 3, latDataOff);
  setEntry(gps, 2, 0x0003, 2, 2, 0x0045); // 'E\0'
  setEntry(gps, 3, 0x0004, 5, 3, lonDataOff);
  view.setUint32(gps + 2 + 4 * 12, 0, true);

  // 19.0760° N, 72.8777° E (sample placeholder coordinates)
  const writeRat = (off, n, d) => {
    view.setUint32(off, n, true);
    view.setUint32(off + 4, d, true);
  };
  writeRat(t + latDataOff, 19, 1);
  writeRat(t + latDataOff + 8, 4, 1);
  writeRat(t + latDataOff + 16, 336, 10);
  writeRat(t + lonDataOff, 72, 1);
  writeRat(t + lonDataOff + 8, 52, 1);
  writeRat(t + lonDataOff + 16, 397, 10);

  const totalLen = 242;
  view.setUint16(2, totalLen - 2, false);
  return bytes.slice(0, totalLen);
}

async function loadSamplePhoto() {
  const version = enterSingleMode();
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = 960;
  sampleCanvas.height = 600;
  const sctx = sampleCanvas.getContext('2d');
  const grad = sctx.createLinearGradient(0, 0, 960, 600);
  grad.addColorStop(0, '#0f172a');
  grad.addColorStop(0.55, '#1d4ed8');
  grad.addColorStop(1, '#38bdf8');
  sctx.fillStyle = grad;
  sctx.fillRect(0, 0, 960, 600);

  // Soft geometric shapes & mock ID card to practice drag-to-redact
  sctx.fillStyle = 'rgba(255,255,255,0.14)';
  sctx.beginPath();
  sctx.arc(760, 150, 110, 0, Math.PI * 2);
  sctx.fill();

  sctx.fillStyle = '#f8fafc';
  sctx.fillRect(110, 165, 480, 270);
  sctx.fillStyle = '#0f172a';
  sctx.font = 'bold 28px system-ui, sans-serif';
  sctx.fillText('SAMPLE DELIVERY LABEL', 145, 225);
  sctx.font = '22px system-ui, sans-serif';
  sctx.fillStyle = '#334155';
  sctx.fillText('Name: Alex Sample', 145, 280);
  sctx.fillText('Phone: +1 555-019-2834', 145, 320);
  sctx.fillText('Plate: DEMO-4821', 145, 360);
  sctx.fillStyle = '#2563eb';
  sctx.font = 'bold 18px system-ui, sans-serif';
  sctx.fillText('Drag over the text above to pixelate or black out', 145, 408);

  const jpegBlob = await canvasToBlob(sampleCanvas, 'image/jpeg', 0.92);
  const jpegBytes = new Uint8Array(await jpegBlob.arrayBuffer());
  const app1 = buildSampleExifApp1();
  const combined = new Uint8Array(2 + app1.length + (jpegBytes.length - 2));
  combined.set(jpegBytes.slice(0, 2), 0);
  combined.set(app1, 2);
  combined.set(jpegBytes.slice(2), 2 + app1.length);

  loadFromArrayBuffer(combined.buffer, 'sample-photo.jpg', version);
}

function pointerToImageCoords(event) {
  const rect = elCanvas.getBoundingClientRect();
  const nx = (event.clientX - rect.left) / rect.width;
  const ny = (event.clientY - rect.top) / rect.height;
  return {
    x: Math.max(0, Math.min(sourceImage.naturalWidth, nx * sourceImage.naturalWidth)),
    y: Math.max(0, Math.min(sourceImage.naturalHeight, ny * sourceImage.naturalHeight)),
  };
}

// Pointer drag-to-redact (mouse & touch)
elCanvas.addEventListener('pointerdown', (e) => {
  if (!sourceImage) return;
  elCanvas.setPointerCapture(e.pointerId);
  dragStart = pointerToImageCoords(e);
  dragCurrent = dragStart;
});

elCanvas.addEventListener('pointermove', (e) => {
  if (!dragStart || !sourceImage) return;
  dragCurrent = pointerToImageCoords(e);
  renderPreviewCanvas();
});

elCanvas.addEventListener('pointerup', () => {
  if (!dragStart || !dragCurrent || !sourceImage) return;
  const box = clampRedactionBox(
    {
      x: dragStart.x,
      y: dragStart.y,
      w: dragCurrent.x - dragStart.x,
      h: dragCurrent.y - dragStart.y,
      mode: redactionMode,
    },
    sourceImage.naturalWidth,
    sourceImage.naturalHeight,
  );
  dragStart = null;
  dragCurrent = null;
  if (box.w >= 6 && box.h >= 6) {
    redactions.push(box);
    encodeCleanOutput();
  }
  renderPreviewCanvas();
});

// Controls
elFileInput.addEventListener('change', () => {
  handleFiles(elFileInput.files);
  elFileInput.value = '';
});

document.getElementById('btn-sample').addEventListener('click', loadSamplePhoto);

elDropzone.addEventListener('dragover', (e) => {
  e.preventDefault();
  elDropzone.classList.add('drag-over');
});
elDropzone.addEventListener('dragleave', () => elDropzone.classList.remove('drag-over'));
elDropzone.addEventListener('drop', (e) => {
  e.preventDefault();
  elDropzone.classList.remove('drag-over');
  handleFiles(e.dataTransfer?.files);
});

window.addEventListener('dragover', (e) => {
  if (Array.from(e.dataTransfer?.types || []).includes('Files')) e.preventDefault();
});
window.addEventListener('drop', (e) => {
  if (e.defaultPrevented || !e.dataTransfer?.files?.length) return;
  e.preventDefault();
  handleFiles(e.dataTransfer.files);
});

window.addEventListener('paste', (e) => {
  const files = Array.from(e.clipboardData?.items || [])
    .filter((item) => item.type.startsWith('image/'))
    .map((item) => item.getAsFile()).filter(Boolean);
  if (files.length) handleFiles(files);
});

function updateBatchQualityControls() {
  elBatchQualityWrap.hidden = elBatchFormat.value === 'image/png' || elBatchTarget.value.trim() !== '';
  elBatchQualityOut.textContent = elBatchQuality.value + '%';
}

function updateBatchSettings() {
  elFormat.value = elBatchFormat.value;
  elTargetKb.value = elBatchTarget.value;
  elResizePreset.value = elBatchResize.value;
  elQualityRange.value = elBatchQuality.value;
  elQualityOut.textContent = elQualityRange.value + '%';
  updateBatchQualityControls();
  resetBatchResults();
}
elBatchFormat.addEventListener('change', updateBatchSettings);
elBatchTarget.addEventListener('input', updateBatchSettings);
elBatchResize.addEventListener('change', updateBatchSettings);
elBatchQuality.addEventListener('input', updateBatchSettings);
elBatchProcess.addEventListener('click', processBatch);
elBatchDownload.addEventListener('click', () => {
  if (!batchArchive) return;
  const url = URL.createObjectURL(batchArchive);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'cleanpic-images.zip';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  announce('Downloaded cleanpic-images.zip');
});

elToolPixelate.addEventListener('click', () => {
  redactionMode = 'pixelate';
  elToolPixelate.classList.add('active-tool');
  elToolPixelate.setAttribute('aria-pressed', 'true');
  elToolSolid.classList.remove('active-tool');
  elToolSolid.setAttribute('aria-pressed', 'false');
});

elToolSolid.addEventListener('click', () => {
  redactionMode = 'solid';
  elToolSolid.classList.add('active-tool');
  elToolSolid.setAttribute('aria-pressed', 'true');
  elToolPixelate.classList.remove('active-tool');
  elToolPixelate.setAttribute('aria-pressed', 'false');
});

elUndo.addEventListener('click', () => {
  redactions.pop();
  renderPreviewCanvas();
  encodeCleanOutput();
});

elClearRedactions.addEventListener('click', () => {
  redactions = [];
  renderPreviewCanvas();
  encodeCleanOutput();
});

elFormat.addEventListener('change', encodeCleanOutput);
elResizePreset.addEventListener('change', encodeCleanOutput);
elTargetKb.addEventListener('input', () => {
  document.querySelectorAll('.chip-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.kb === elTargetKb.value.trim());
  });
  encodeCleanOutput();
});
elQualityRange.addEventListener('input', () => {
  elQualityOut.textContent = `${elQualityRange.value}%`;
  encodeCleanOutput();
});

document.querySelectorAll('.chip-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    elTargetKb.value = btn.dataset.kb;
    document.querySelectorAll('.chip-btn').forEach((b) => b.classList.toggle('active', b === btn));
    encodeCleanOutput();
  });
});

elDownload.addEventListener('click', () => {
  if (!lastBlob) return;
  const ext = elFormat.value === 'image/webp' ? 'webp' : elFormat.value === 'image/png' ? 'png' : 'jpg';
  const a = document.createElement('a');
  a.href = URL.createObjectURL(lastBlob);
  a.download = `${originalName}-clean.${ext}`;
  a.click();
  URL.revokeObjectURL(a.href);
  announce(`Downloaded ${originalName}-clean.${ext}`);
});

document.getElementById('app-load-status').hidden = true;
