/**
 * Pure math helpers for resizing, redaction clamping, byte formatting, and
 * binary-searching encoder quality to stay at or under an exact target byte budget.
 */

export function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function computeResizedDimensions(origW, origH, maxW, maxH, keepAspect = true) {
  if (origW <= 0 || origH <= 0) {
    throw new Error('Original image dimensions must be positive.');
  }
  const limitW = maxW && maxW > 0 ? maxW : origW;
  const limitH = maxH && maxH > 0 ? maxH : origH;

  if (!keepAspect) {
    return { width: Math.max(1, Math.round(limitW)), height: Math.max(1, Math.round(limitH)) };
  }

  if (origW <= limitW && origH <= limitH) {
    return { width: Math.round(origW), height: Math.round(origH) };
  }

  const ratio = Math.min(limitW / origW, limitH / origH);
  return {
    width: Math.max(1, Math.round(origW * ratio)),
    height: Math.max(1, Math.round(origH * ratio)),
  };
}

export function clampRedactionBox(box, width, height) {
  const x1 = Math.max(0, Math.min(width, Math.min(box.x, box.x + box.w)));
  const y1 = Math.max(0, Math.min(height, Math.min(box.y, box.y + box.h)));
  const x2 = Math.max(0, Math.min(width, Math.max(box.x, box.x + box.w)));
  const y2 = Math.max(0, Math.min(height, Math.max(box.y, box.y + box.h)));
  return {
    x: Math.round(x1),
    y: Math.round(y1),
    w: Math.round(x2 - x1),
    h: Math.round(y2 - y1),
    mode: box.mode === 'solid' ? 'solid' : 'pixelate',
  };
}

/**
 * Deterministic binary search over encoder quality [minQ, maxQ] to find the
 * highest quality whose encoded byte length is <= targetBytes.
 * Returns { quality, bytes, underTarget, result }.
 */
export async function binarySearchQuality(encodeAtQuality, targetBytes, options = {}) {
  const minQ = options.minQ ?? 0.08;
  const maxQ = options.maxQ ?? 0.95;
  const steps = options.steps ?? 8;

  // First try maxQ; if it already fits, avoid unnecessary extra encodes.
  const hiTest = await encodeAtQuality(maxQ);
  if (hiTest.size <= targetBytes) {
    return { quality: maxQ, bytes: hiTest.size, underTarget: true, result: hiTest };
  }

  // Test minQ; if even lowest quality exceeds target, return it so caller can downscale.
  const loTest = await encodeAtQuality(minQ);
  if (loTest.size > targetBytes) {
    return { quality: minQ, bytes: loTest.size, underTarget: false, result: loTest };
  }

  let lo = minQ;
  let hi = maxQ;
  let best = { quality: minQ, bytes: loTest.size, underTarget: true, result: loTest };

  for (let i = 0; i < steps; i++) {
    const mid = (lo + hi) / 2;
    const candidate = await encodeAtQuality(mid);
    if (candidate.size <= targetBytes) {
      best = { quality: mid, bytes: candidate.size, underTarget: true, result: candidate };
      lo = mid;
    } else {
      hi = mid;
    }
  }

  return best;
}
