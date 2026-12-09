import type { AvatarLandmarks, PixelBounds, RigPart } from '../types/rig';

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to load part image'));
    img.src = src;
  });
}

function createCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  return [c, ctx];
}

/**
 * Clean up trace alpha noise (< 16, per official Nano Banana 3 docs) and remove
 * accidental uniform solid / magenta (#FF00FF) / green chroma backgrounds with color despill.
 */
export function cleanAndDespillCanvas(canvas: HTMLCanvasElement): void {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, W, H);
  const d = imgData.data;

  // Check border transparency
  let transparentBorder = 0;
  const samples = 40;
  for (let i = 0; i < samples; i++) {
    const x = Math.floor((i / samples) * (W - 1));
    if (d[x * 4 + 3] < 24) transparentBorder++;
    if (d[((H - 1) * W + x) * 4 + 3] < 24) transparentBorder++;
  }

  if (transparentBorder >= samples * 1.3) {
    // Already RGBA transparent: threshold trace alpha noise (< 16) cleanly
    for (let i = 0; i < d.length; i += 4) {
      const a = d[i + 3];
      if (a < 16) {
        d[i] = 0;
        d[i + 1] = 0;
        d[i + 2] = 0;
        d[i + 3] = 0;
      }
    }
    ctx.putImageData(imgData, 0, 0);
    return;
  }

  // Uniform solid / magenta / chroma fallback flood-fill from borders
  const corners = [
    [2, 2],
    [W - 3, 2],
    [2, H - 3],
    [W - 3, H - 3],
  ];
  let bgR = 0;
  let bgG = 0;
  let bgB = 0;
  for (const [cx, cy] of corners) {
    const idx = (cy * W + cx) * 4;
    bgR += d[idx];
    bgG += d[idx + 1];
    bgB += d[idx + 2];
  }
  bgR /= 4;
  bgG /= 4;
  bgB /= 4;

  const isMagenta = bgR > 180 && bgB > 180 && bgG < 90;
  const isGreen = bgG > bgR + 40 && bgG > bgB + 40;
  const isUniform = corners.every(([cx, cy]) => {
    const idx = (cy * W + cx) * 4;
    return Math.hypot(d[idx] - bgR, d[idx + 1] - bgG, d[idx + 2] - bgB) < 55;
  });
  if (!isUniform) return;

  const visited = new Uint8Array(W * H);
  const isBg = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  let head = 0;
  let tail = 0;

  const seed = (x: number, y: number) => {
    const p = y * W + x;
    if (visited[p]) return;
    const idx = p * 4;
    const dist = Math.hypot(d[idx] - bgR, d[idx + 1] - bgG, d[idx + 2] - bgB);
    if (dist < (isMagenta ? 95 : 58)) {
      visited[p] = 1;
      isBg[p] = 1;
      queue[tail++] = p;
    }
  };
  for (let x = 0; x < W; x++) {
    seed(x, 0);
    seed(x, H - 1);
  }
  for (let y = 0; y < H; y++) {
    seed(0, y);
    seed(W - 1, y);
  }

  const dirs = [-1, 1, -W, W];
  const thresh = isMagenta ? 88 : 54;
  while (head < tail) {
    const p = queue[head++];
    const px = p % W;
    for (const off of dirs) {
      const np = p + off;
      if (np < 0 || np >= W * H || visited[np]) continue;
      if (off === -1 && px === 0) continue;
      if (off === 1 && px === W - 1) continue;
      const idx = np * 4;
      const dist = Math.hypot(d[idx] - bgR, d[idx + 1] - bgG, d[idx + 2] - bgB);
      if (dist < thresh) {
        visited[np] = 1;
        isBg[np] = 1;
        queue[tail++] = np;
      }
    }
  }

  for (let p = 0; p < W * H; p++) {
    const idx = p * 4;
    if (isBg[p]) {
      d[idx + 3] = 0;
    } else if (isMagenta) {
      // Soft magenta despill on semi-transparent fringe
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const excess = Math.min(r, b) - g;
      if (excess > 35) {
        const spill = Math.min(1, (excess - 35) / 140);
        d[idx] = Math.round(r - spill * (r - g) * 0.72);
        d[idx + 2] = Math.round(b - spill * (b - g) * 0.72);
        if (excess > 110) {
          d[idx + 3] = Math.round(d[idx + 3] * (1 - spill * 0.65));
        }
      }
    } else if (isGreen) {
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      if (g > Math.max(r, b) + 18) {
        d[idx + 1] = Math.round(Math.max(r, b) * 1.02);
      }
    }
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Compute tight alpha bounding box (alpha >= 16) with small anti-alias padding.
 */
export function computeTightBounds(canvas: HTMLCanvasElement, pad = 4): PixelBounds | null {
  const W = canvas.width;
  const H = canvas.height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, W, H).data;

  let minX = W;
  let minY = H;
  let maxX = -1;
  let maxY = -1;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (d[(y * W + x) * 4 + 3] >= 16) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;
  const x0 = Math.max(0, minX - pad);
  const y0 = Math.max(0, minY - pad);
  const x1 = Math.min(W - 1, maxX + pad);
  const y1 = Math.min(H - 1, maxY + pad);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

function cropCanvas(src: HTMLCanvasElement, bounds: PixelBounds): HTMLCanvasElement {
  const [out, ctx] = createCanvas(bounds.w, bounds.h);
  ctx.drawImage(src, bounds.x, bounds.y, bounds.w, bounds.h, 0, 0, bounds.w, bounds.h);
  return out;
}

/**
 * Full-resolution local RGB L1 alignment in [-maxShift, +maxShift].
 * Prevents thin eye/brow parts from snapping onto nearby high-contrast lashes
 * while cleanly removing genuine 1-4px AI translation drift.
 */
function estimateRgbLocalOffset(
  srcData: Uint8ClampedArray,
  partCanvas: HTMLCanvasElement,
  W: number,
  H: number,
  maxShift = 4
): { dx: number; dy: number } {
  const ctx = partCanvas.getContext('2d', { willReadFrequently: true })!;
  const pData = ctx.getImageData(0, 0, W, H).data;

  const pts: Array<{ x: number; y: number; r: number; g: number; b: number }> = [];
  for (let y = 0; y < H; y += 2) {
    for (let x = 0; x < W; x += 2) {
      const idx = (y * W + x) * 4;
      if (pData[idx + 3] >= 120) {
        pts.push({ x, y, r: pData[idx], g: pData[idx + 1], b: pData[idx + 2] });
      }
    }
  }
  if (pts.length < 40) return { dx: 0, dy: 0 };
  const stride = Math.max(1, Math.floor(pts.length / 1800));

  const lossAt = (dx: number, dy: number): number => {
    let sum = 0;
    let count = 0;
    for (let i = 0; i < pts.length; i += stride) {
      const pt = pts[i];
      const sx = pt.x + dx;
      const sy = pt.y + dy;
      if (sx < 0 || sx >= W || sy < 0 || sy >= H) continue;
      const sIdx = (sy * W + sx) * 4;
      const aPen = srcData[sIdx + 3] < 40 ? 140 : 0;
      const dRgb =
        (Math.abs(pt.r - srcData[sIdx]) +
          Math.abs(pt.g - srcData[sIdx + 1]) +
          Math.abs(pt.b - srcData[sIdx + 2])) /
        3;
      sum += dRgb + aPen;
      count++;
    }
    return count < 30 ? 1e9 : sum / count;
  };

  const zeroLoss = lossAt(0, 0);
  let bestDx = 0;
  let bestDy = 0;
  let bestLoss = zeroLoss;

  for (let dy = -maxShift; dy <= maxShift; dy++) {
    for (let dx = -maxShift; dx <= maxShift; dx++) {
      if (dx === 0 && dy === 0) continue;
      const l = lossAt(dx, dy);
      if (l < bestLoss) {
        bestLoss = l;
        bestDx = dx;
        bestDy = dy;
      }
    }
  }

  return bestLoss < zeroLoss * 0.86 ? { dx: bestDx, dy: bestDy } : { dx: 0, dy: 0 };
}

/**
 * Fast separable box erosion / dilation on a single-channel Uint8 mask (radius r).
 */
function morphMask(mask: Uint8Array, W: number, H: number, radius: number, mode: 'min' | 'max'): Uint8Array {
  const tmp = new Uint8Array(W * H);
  const out = new Uint8Array(W * H);
  const isMin = mode === 'min';

  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      let best = isMin ? 255 : 0;
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(W - 1, x + radius);
      for (let kx = x0; kx <= x1; kx++) {
        const v = mask[row + kx];
        if (isMin ? v < best : v > best) best = v;
      }
      tmp[row + x] = best;
    }
  }

  for (let y = 0; y < H; y++) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(H - 1, y + radius);
    for (let x = 0; x < W; x++) {
      let best = isMin ? 255 : 0;
      for (let ky = y0; ky <= y1; ky++) {
        const v = tmp[ky * W + x];
        if (isMin ? v < best : v > best) best = v;
      }
      out[y * W + x] = best;
    }
  }
  return out;
}

/**
 * Fast separable box blur on a Float32 mask [0..1] (radius r).
 */
function boxBlurFloat(src: Float32Array, W: number, H: number, radius: number): Float32Array {
  const tmp = new Float32Array(W * H);
  const out = new Float32Array(W * H);

  for (let y = 0; y < H; y++) {
    const row = y * W;
    let sum = 0;
    let count = 0;
    for (let kx = 0; kx <= Math.min(W - 1, radius); kx++) {
      sum += src[row + kx];
      count++;
    }
    for (let x = 0; x < W; x++) {
      tmp[row + x] = sum / Math.max(1, count);
      const addX = x + radius + 1;
      const remX = x - radius;
      if (addX < W) {
        sum += src[row + addX];
        count++;
      }
      if (remX >= 0) {
        sum -= src[row + remX];
        count--;
      }
    }
  }

  for (let x = 0; x < W; x++) {
    let sum = 0;
    let count = 0;
    for (let ky = 0; ky <= Math.min(H - 1, radius); ky++) {
      sum += tmp[ky * W + x];
      count++;
    }
    for (let y = 0; y < H; y++) {
      out[y * W + x] = sum / Math.max(1, count);
      const addY = y + radius + 1;
      const remY = y - radius;
      if (addY < H) {
        sum += tmp[addY * W + x];
        count++;
      }
      if (remY >= 0) {
        sum -= tmp[remY * W + x];
        count--;
      }
    }
  }
  return out;
}

/**
 * Original-Pixel Fidelity Transfer:
 * Where a visible foreground part matches the original painting in color/luminance,
 * transfer the EXACT original painterly RGB brushwork using the part's crisp alpha matte.
 * Occluded/inpainted regions (where original differs strongly) keep NB3's generated fill.
 */
function preserveOriginalPixelsCanvas(
  partCanvas: HTMLCanvasElement,
  srcData: Uint8ClampedArray,
  W: number,
  H: number,
  colorTol = 68,
  blendStrength = 0.88
): void {
  const ctx = partCanvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, W, H);
  const p = imgData.data;

  for (let i = 0; i < p.length; i += 4) {
    if (p[i + 3] < 16 || srcData[i + 3] < 180) continue;
    const diff =
      (Math.abs(p[i] - srcData[i]) +
        Math.abs(p[i + 1] - srcData[i + 1]) +
        Math.abs(p[i + 2] - srcData[i + 2])) /
      3;
    if (diff >= colorTol) continue;
    const w = Math.min(1, Math.max(0, (colorTol - diff) / (colorTol * 0.55))) * blendStrength;
    p[i] = Math.round(p[i] * (1 - w) + srcData[i] * w);
    p[i + 1] = Math.round(p[i + 1] * (1 - w) + srcData[i + 1] * w);
    p[i + 2] = Math.round(p[i + 2] * (1 - w) + srcData[i + 2] * w);
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Keep original painting's exact warm painterly skin tone & peach cheek blush on `head_base`:
 * 1) Match NB3 head_base skin RGB mean/std to unoccluded cheek/chin skin in source.
 * 2) Transfer exact unoccluded cheek blush & shading outside dilated facial-feature/bangs masks.
 */
function preserveFacePainterlySkinCanvas(
  headCanvas: HTMLCanvasElement,
  srcData: Uint8ClampedArray,
  featureCanvases: HTMLCanvasElement[],
  W: number,
  H: number
): void {
  const ctx = headCanvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, W, H);
  const hb = imgData.data;

  const occl = new Uint8Array(W * H);
  for (const fc of featureCanvases) {
    const fd = fc.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data;
    for (let p = 0; p < W * H; p++) {
      if (fd[p * 4 + 3] >= 18) occl[p] = 255;
    }
  }

  const dilated = morphMask(occl, W, H, 6, 'max');
  const occlFloat = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) occlFloat[p] = dilated[p] / 255;
  const occlSmooth = boxBlurFloat(occlFloat, W, H, 4);

  // Collect RGB mean & std of clean unoccluded skin pixels
  let count = 0;
  const hbSum = [0, 0, 0];
  const srcSum = [0, 0, 0];
  for (let p = 0; p < W * H; p++) {
    const idx = p * 4;
    if (hb[idx + 3] < 220 || srcData[idx + 3] < 220 || occlSmooth[p] >= 0.08) continue;
    const lum = srcData[idx] * 0.299 + srcData[idx + 1] * 0.587 + srcData[idx + 2] * 0.114;
    if (lum <= 150) continue;
    for (let ch = 0; ch < 3; ch++) {
      hbSum[ch] += hb[idx + ch];
      srcSum[ch] += srcData[idx + ch];
    }
    count++;
  }

  if (count > 350) {
    const hbMean = hbSum.map((s) => s / count);
    const srcMean = srcSum.map((s) => s / count);
    const hbVar = [0, 0, 0];
    const srcVar = [0, 0, 0];

    for (let p = 0; p < W * H; p++) {
      const idx = p * 4;
      if (hb[idx + 3] < 220 || srcData[idx + 3] < 220 || occlSmooth[p] >= 0.08) continue;
      const lum = srcData[idx] * 0.299 + srcData[idx + 1] * 0.587 + srcData[idx + 2] * 0.114;
      if (lum <= 150) continue;
      for (let ch = 0; ch < 3; ch++) {
        const dh = hb[idx + ch] - hbMean[ch];
        const ds = srcData[idx + ch] - srcMean[ch];
        hbVar[ch] += dh * dh;
        srcVar[ch] += ds * ds;
      }
    }

    const ratio = [0, 1, 2].map((ch) =>
      Math.min(1.25, Math.sqrt(srcVar[ch] / count) / Math.max(4, Math.sqrt(hbVar[ch] / count)))
    );

    for (let p = 0; p < W * H; p++) {
      const idx = p * 4;
      if (hb[idx + 3] < 16) continue;
      for (let ch = 0; ch < 3; ch++) {
        const matched = (hb[idx + ch] - hbMean[ch]) * ratio[ch] + srcMean[ch];
        hb[idx + ch] = Math.max(0, Math.min(255, Math.round(matched)));
      }
    }
  }

  // Blend original painterly cheek blush & jaw shading where unoccluded
  for (let p = 0; p < W * H; p++) {
    const idx = p * 4;
    if (hb[idx + 3] < 180 || srcData[idx + 3] < 180) continue;
    const unoccl = Math.max(0, 1 - occlSmooth[p]);
    if (unoccl <= 0.01) continue;
    const diff =
      (Math.abs(hb[idx] - srcData[idx]) +
        Math.abs(hb[idx + 1] - srcData[idx + 1]) +
        Math.abs(hb[idx + 2] - srcData[idx + 2])) /
      3;
    const sim = Math.max(0, Math.min(1, (68 - diff) / 36));
    const w = unoccl * sim;
    if (w <= 0.005) continue;
    hb[idx] = Math.round(hb[idx] * (1 - w) + srcData[idx] * w);
    hb[idx + 1] = Math.round(hb[idx + 1] * (1 - w) + srcData[idx + 1] * w);
    hb[idx + 2] = Math.round(hb[idx + 2] * (1 - w) + srcData[idx + 2] * w);
  }

  ctx.putImageData(imgData, 0, 0);
}

/**
 * Guarantee eye sclera fully spans the iris vertically within the sclera's horizontal span
 * so the Stencil clip never cuts off the top/bottom of the iris flat.
 */
function ensureGenerousScleraCanvas(
  scleraCanvas: HTMLCanvasElement,
  irisCanvas: HTMLCanvasElement,
  W: number,
  H: number
): void {
  const sCtx = scleraCanvas.getContext('2d', { willReadFrequently: true })!;
  const sImg = sCtx.getImageData(0, 0, W, H);
  const s = sImg.data;
  const ir = irisCanvas.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, W, H).data;

  let minX = W;
  let maxX = -1;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (s[(y * W + x) * 4 + 3] >= 24) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
    }
  }
  if (maxX < minX) return;

  const x0 = Math.max(0, minX - 2);
  const x1 = Math.min(W - 1, maxX + 2);
  for (let y = 0; y < H; y++) {
    for (let x = x0; x <= x1; x++) {
      const idx = (y * W + x) * 4;
      const irA = ir[idx + 3];
      if (irA >= 32 && irA > s[idx + 3]) {
        s[idx] = 236;
        s[idx + 1] = 240;
        s[idx + 2] = 248;
        s[idx + 3] = irA;
      }
    }
  }
  sCtx.putImageData(sImg, 0, 0);
}

function maskBackHairToSourceSilhouette(
  backHairCanvas: HTMLCanvasElement,
  srcData: Uint8ClampedArray,
  W: number,
  H: number,
  landmarks: AvatarLandmarks
): void {
  const ctx = backHairCanvas.getContext('2d', { willReadFrequently: true })!;
  const imgData = ctx.getImageData(0, 0, W, H);
  const d = imgData.data;

  // Inner-erode source silhouette by 1px to guarantee zero outer dark halo
  const srcMask = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) srcMask[p] = srcData[p * 4 + 3];
  const erodedSrc = morphMask(srcMask, W, H, 1, 'min');

  const headOnly = landmarks.hasLongBackHair === false;
  const cutoffY = landmarks.headPivot.y * H + 18;
  const headCx = landmarks.headCenter.x * W;
  const headRx = Math.max(75, landmarks.faceRadius.rx * W * 1.45);

  for (let y = 0; y < H; y++) {
    const yFade = headOnly ? Math.max(0, Math.min(1, (cutoffY + 18 - y) / 28)) : 1;
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const idx = p * 4;
      if (d[idx + 3] < 16) continue;
      const sa = erodedSrc[p];
      if (sa < 24 || yFade <= 0.005) {
        d[idx + 3] = 0;
        continue;
      }
      const xFade = headOnly ? Math.max(0, Math.min(1, (headRx + 18 - Math.abs(x - headCx)) / 24)) : 1;
      d[idx + 3] = Math.round((d[idx + 3] * (sa / 255)) * yFade * xFade);
    }
  }
  ctx.putImageData(imgData, 0, 0);
}

/**
 * Split bright glossy eye specular highlights off an iris canvas into independent
 * `highlight_main` and `highlight_sub` layers for authentic Live2D Eye Jelly physics.
 */
function splitIrisHighlights(
  irisCanvas: HTMLCanvasElement
): { cleanIris: HTMLCanvasElement; mainHi: HTMLCanvasElement | null; subHi: HTMLCanvasElement | null } {
  const W = irisCanvas.width;
  const H = irisCanvas.height;
  const [cleanC, cleanCtx] = createCanvas(W, H);
  const [mainC, mainCtx] = createCanvas(W, H);
  const [subC, subCtx] = createCanvas(W, H);

  cleanCtx.drawImage(irisCanvas, 0, 0);
  const srcData = cleanCtx.getImageData(0, 0, W, H);
  const s = srcData.data;
  const mainImg = mainCtx.createImageData(W, H);
  const subImg = subCtx.createImageData(W, H);

  let mainCount = 0;
  let subCount = 0;

  for (let y = 0; y < H; y++) {
    const vNorm = y / Math.max(1, H - 1);
    for (let x = 0; x < W; x++) {
      const idx = (y * W + x) * 4;
      const a = s[idx + 3];
      if (a < 30) continue;
      const r = s[idx];
      const g = s[idx + 1];
      const b = s[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, Math.max(r, g, b));

      // Specular main highlight: high brightness + low saturation in upper/mid iris
      if (lum > 224 && sat < 0.26 && vNorm < 0.72) {
        mainImg.data[idx] = r;
        mainImg.data[idx + 1] = g;
        mainImg.data[idx + 2] = b;
        mainImg.data[idx + 3] = a;
        mainCount++;
      } else if (lum > 188 && vNorm >= 0.55) {
        // Lower luminous crescent highlight
        subImg.data[idx] = r;
        subImg.data[idx + 1] = g;
        subImg.data[idx + 2] = b;
        subImg.data[idx + 3] = Math.round(a * 0.85);
        subCount++;
      }
    }
  }

  mainCtx.putImageData(mainImg, 0, 0);
  subCtx.putImageData(subImg, 0, 0);

  return {
    cleanIris: cleanC,
    mainHi: mainCount > 8 ? mainC : null,
    subHi: subCount > 6 ? subC : null,
  };
}

/**
 * Split a composite open anime mouth into `mouth_cavity`, `mouth_teeth`, `mouth_tongue`,
 * and `mouth_lip_open` (smooth continuous outer lip perimeter — zero jagged black chunks!).
 */
function splitOpenMouthComposite(mouthCanvas: HTMLCanvasElement): {
  cavity: HTMLCanvasElement;
  teeth: HTMLCanvasElement | null;
  tongue: HTMLCanvasElement | null;
  lipOpen: HTMLCanvasElement | null;
} {
  const W = mouthCanvas.width;
  const H = mouthCanvas.height;
  const ctx = mouthCanvas.getContext('2d', { willReadFrequently: true })!;
  const d = ctx.getImageData(0, 0, W, H).data;

  const [cavC, cavCtx] = createCanvas(W, H);
  const [teeC, teeCtx] = createCanvas(W, H);
  const [tonC, tonCtx] = createCanvas(W, H);
  const [lipC, lipCtx] = createCanvas(W, H);

  const cavImg = cavCtx.createImageData(W, H);
  const teeImg = teeCtx.createImageData(W, H);
  const tonImg = tonCtx.createImageData(W, H);
  const lipImg = lipCtx.createImageData(W, H);

  const validMask = new Uint8Array(W * H);
  for (let p = 0; p < W * H; p++) {
    if (d[p * 4 + 3] >= 24) validMask[p] = 255;
  }
  const innerMask = morphMask(validMask, W, H, 1, 'min');
  const ringInner = morphMask(validMask, W, H, 3, 'min');
  const ringFloat = new Float32Array(W * H);
  for (let p = 0; p < W * H; p++) ringFloat[p] = ringInner[p] / 255;
  const ringSmooth = boxBlurFloat(ringFloat, W, H, 1);

  let teethCount = 0;
  let tongueCount = 0;
  let lipCount = 0;

  for (let y = 0; y < H; y++) {
    const vNorm = y / Math.max(1, H - 1);
    for (let x = 0; x < W; x++) {
      const p = y * W + x;
      const idx = p * 4;
      const a = d[idx + 3];
      if (a < 24) continue;
      const r = d[idx];
      const g = d[idx + 1];
      const b = d[idx + 2];
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      const sat = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(1, Math.max(r, g, b));

      // Upper pearly white teeth strip (evaluate directly on `validMask` so top edge isn't eroded away!)
      const isTeeth = lum > 165 && sat < 0.38 && vNorm < 0.45;
      if (isTeeth) {
        teeImg.data[idx] = r;
        teeImg.data[idx + 1] = g;
        teeImg.data[idx + 2] = b;
        teeImg.data[idx + 3] = a;
        teethCount++;
      }

      if (innerMask[p] >= 128 || isTeeth) {
        // Inset deep warm-rose oral cavity base (also spans teeth so Stencil clip never cuts off top teeth!)
        cavImg.data[idx] = Math.min(r, 112);
        cavImg.data[idx + 1] = Math.min(g, 46);
        cavImg.data[idx + 2] = Math.min(b, 58);
        cavImg.data[idx + 3] = a;

        if (!isTeeth && r > g + 18 && lum > 92 && vNorm > 0.38) {
          // Warm pink tongue in lower cavity
          tonImg.data[idx] = r;
          tonImg.data[idx + 1] = g;
          tonImg.data[idx + 2] = b;
          tonImg.data[idx + 3] = a;
          tongueCount++;
        }
      }

      // Soft continuous outer coral-peach lip rim (outer 3-4px perimeter around cavity, excluding bright white teeth!)
      if (!isTeeth) {
        const ringW = Math.max(0, Math.min(1, 1 - ringSmooth[p]));
        const lipA = Math.round(a * ringW);
        if (lipA >= 16) {
          lipImg.data[idx] = r;
          lipImg.data[idx + 1] = g;
          lipImg.data[idx + 2] = b;
          lipImg.data[idx + 3] = lipA;
          lipCount++;
        }
      }
    }
  }

  cavCtx.putImageData(cavImg, 0, 0);
  teeCtx.putImageData(teeImg, 0, 0);
  tonCtx.putImageData(tonImg, 0, 0);
  lipCtx.putImageData(lipImg, 0, 0);

  return {
    cavity: cavC,
    teeth: teethCount > 10 ? teeC : null,
    tongue: tongueCount > 12 ? tonC : null,
    lipOpen: lipCount > 16 ? lipC : null,
  };
}

/**
 * Synthesize a smooth dynamic chin-to-neck shadow asset clipped inside `body`.
 */
export function buildDynamicNeckShadowPart(
  landmarks: AvatarLandmarks,
  canvasW: number,
  canvasH: number
): RigPart {
  const w = Math.max(40, Math.round(canvasW * landmarks.faceRadius.rx * 0.65));
  const h = Math.max(24, Math.round(canvasH * landmarks.faceRadius.ry * 0.34));
  const [c, ctx] = createCanvas(w, h);
  const grad = ctx.createRadialGradient(w * 0.5, h * 0.15, w * 0.05, w * 0.5, h * 0.35, w * 0.55);
  grad.addColorStop(0, 'rgba(64, 48, 86, 0.42)');
  grad.addColorStop(0.65, 'rgba(72, 56, 94, 0.22)');
  grad.addColorStop(1, 'rgba(72, 56, 94, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const cx = Math.round(landmarks.headPivot.x * canvasW - w * 0.5);
  const cy = Math.round(landmarks.headPivot.y * canvasH - h * 0.15);

  return {
    id: 'neck_shadow',
    name: '动态下颌颈影（蒙版）',
    role: 'neck_shadow',
    group: 'body',
    imageUrl: c.toDataURL('image/png'),
    zIndex: 22,
    visible: true,
    opacity: 0.9,
    depth: -0.06,
    pivot: landmarks.headPivot,
    bounds: { x: Math.max(0, cx), y: Math.max(0, cy), w, h },
    meshCols: 6,
    meshRows: 4,
    physicsWeight: 0,
    followHead: 0.45,
    clipBy: 'body',
    fullCanvas: false,
    source: 'micro-split',
  };
}

/**
 * Full post-processing pipeline applied after Nano Banana 3 returns raw full-canvas layers:
 * 1) Alpha noise cleanup + magenta/solid chroma fallback despill
 * 2) Sobel edge NCC sub-pixel registration against source illustration
 * 3) Tight alpha bounding box cropping (concentrating 100% of mesh vertices on real pixels)
 * 4) Automatic facial micro-splitting (eye highlights -> Eye Jelly, open mouth -> cavity+teeth+tongue+lip, dynamic neck shadow)
 */
export async function postProcessDecomposedParts(
  sourceImageUrl: string,
  rawParts: RigPart[],
  landmarks: AvatarLandmarks,
  targetW: number,
  targetH: number
): Promise<RigPart[]> {
  let srcData: Uint8ClampedArray | null = null;

  try {
    const srcImg = await loadImage(sourceImageUrl);
    const [srcCanvas, srcCtx] = createCanvas(targetW, targetH);
    srcCtx.drawImage(srcImg, 0, 0, targetW, targetH);
    cleanAndDespillCanvas(srcCanvas);
    srcData = srcCtx.getImageData(0, 0, targetW, targetH).data;
  } catch {
    // proceed without registration if source unavailable
  }

  const finalParts: RigPart[] = [];
  const skipRegRoles = new Set([
    'eye_r_closed',
    'eye_l_closed',
    'mouth_cavity',
    'mouth_pout',
    'eye_r_sclera',
    'eye_l_sclera',
    'head_base',
    'back_hair',
    'neck_shadow',
  ]);
  const hasScleraR = rawParts.some((p) => p.role === 'eye_r_sclera');
  const hasScleraL = rawParts.some((p) => p.role === 'eye_l_sclera');

  const foregroundFidelityRoles = new Set([
    'front_hair',
    'hair_side_r',
    'hair_side_l',
    'twin_tail_r',
    'twin_tail_l',
    'ahoge',
    'body',
    'eye_r_iris',
    'eye_l_iris',
    'eye_r_lashes_upper',
    'eye_l_lashes_upper',
    'eye_r_lashes_lower',
    'eye_l_lashes_lower',
    'brow_r',
    'brow_l',
    'mouth_closed',
  ]);

  // Pass 1: load, despilled clean, align, and collect full-canvas aligned layers for cross-layer fidelity
  const alignedEntries: Array<{ part: RigPart; canvas: HTMLCanvasElement }> = [];
  const byRole = new Map<string, HTMLCanvasElement>();

  for (const part of rawParts) {
    try {
      const img = await loadImage(part.imageUrl);
      const [fullC, fullCtx] = createCanvas(targetW, targetH);
      if (part.fullCanvas === false && part.bounds.w < targetW * 0.98) {
        fullCtx.drawImage(img, part.bounds.x, part.bounds.y, part.bounds.w, part.bounds.h);
      } else {
        fullCtx.drawImage(img, 0, 0, targetW, targetH);
      }

      cleanAndDespillCanvas(fullC);

      if (part.role === 'back_hair' && landmarks.hasLongBackHair === false) {
        // Non-long-hair / twin-tail characters skip back_hair completely so turning head never leaks behind shoulders
        continue;
      }

      // Full-res local RGB L1 alignment snap against source illustration
      let dx = 0;
      let dy = 0;
      if (srcData && !skipRegRoles.has(part.role)) {
        const shift = estimateRgbLocalOffset(srcData, fullC, targetW, targetH, 4);
        dx = shift.dx;
        dy = shift.dy;
      }

      let alignedC = fullC;
      if (dx !== 0 || dy !== 0) {
        const [shiftedC, shiftedCtx] = createCanvas(targetW, targetH);
        shiftedCtx.drawImage(fullC, dx, dy);
        alignedC = shiftedC;
      }

      // Spatial ROI sanity guard for tiny facial features (prevents stray eyelashes/brows floating on torso!)
      const roiMap: Partial<Record<string, { cx: number; cy: number; rx: number; ry: number }>> = {
        eye_r_sclera: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH, rx: Math.max(60, landmarks.eyeR.w * targetW * 1.4), ry: Math.max(52, landmarks.eyeR.h * targetH * 1.6) },
        eye_r_iris: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH, rx: Math.max(58, landmarks.eyeR.w * targetW * 1.3), ry: Math.max(52, landmarks.eyeR.h * targetH * 1.5) },
        eye_r_lashes_upper: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH, rx: Math.max(72, landmarks.eyeR.w * targetW * 1.6), ry: Math.max(60, landmarks.eyeR.h * targetH * 1.7) },
        eye_r_lashes_lower: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH + 10, rx: Math.max(72, landmarks.eyeR.w * targetW * 1.6), ry: Math.max(55, landmarks.eyeR.h * targetH * 1.6) },
        eye_r_crease: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH - 8, rx: Math.max(72, landmarks.eyeR.w * targetW * 1.6), ry: Math.max(55, landmarks.eyeR.h * targetH * 1.6) },
        eye_r_closed: { cx: landmarks.eyeR.x * targetW, cy: landmarks.eyeR.y * targetH, rx: Math.max(72, landmarks.eyeR.w * targetW * 1.6), ry: Math.max(60, landmarks.eyeR.h * targetH * 1.7) },
        eye_l_sclera: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH, rx: Math.max(60, landmarks.eyeL.w * targetW * 1.4), ry: Math.max(52, landmarks.eyeL.h * targetH * 1.6) },
        eye_l_iris: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH, rx: Math.max(58, landmarks.eyeL.w * targetW * 1.3), ry: Math.max(52, landmarks.eyeL.h * targetH * 1.5) },
        eye_l_lashes_upper: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH, rx: Math.max(72, landmarks.eyeL.w * targetW * 1.6), ry: Math.max(60, landmarks.eyeL.h * targetH * 1.7) },
        eye_l_lashes_lower: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH + 10, rx: Math.max(72, landmarks.eyeL.w * targetW * 1.6), ry: Math.max(55, landmarks.eyeL.h * targetH * 1.6) },
        eye_l_crease: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH - 8, rx: Math.max(72, landmarks.eyeL.w * targetW * 1.6), ry: Math.max(55, landmarks.eyeL.h * targetH * 1.6) },
        eye_l_closed: { cx: landmarks.eyeL.x * targetW, cy: landmarks.eyeL.y * targetH, rx: Math.max(72, landmarks.eyeL.w * targetW * 1.6), ry: Math.max(60, landmarks.eyeL.h * targetH * 1.7) },
        brow_r: { cx: landmarks.browR.x * targetW, cy: landmarks.browR.y * targetH, rx: Math.max(76, landmarks.browR.w * targetW * 1.5), ry: 48 },
        brow_l: { cx: landmarks.browL.x * targetW, cy: landmarks.browL.y * targetH, rx: Math.max(76, landmarks.browL.w * targetW * 1.5), ry: 48 },
        mouth_closed: { cx: landmarks.mouth.x * targetW, cy: landmarks.mouth.y * targetH, rx: Math.max(65, landmarks.mouth.w * targetW * 1.6), ry: Math.max(48, landmarks.mouth.h * targetH * 1.8) },
        mouth_cavity: { cx: landmarks.mouth.x * targetW, cy: landmarks.mouth.y * targetH, rx: Math.max(68, landmarks.mouth.w * targetW * 1.8), ry: Math.max(58, landmarks.mouth.h * targetH * 2.2) },
        mouth_pout: { cx: landmarks.mouth.x * targetW, cy: landmarks.mouth.y * targetH, rx: Math.max(60, landmarks.mouth.w * targetW * 1.6), ry: Math.max(52, landmarks.mouth.h * targetH * 2.0) },
      };
      const roi = roiMap[part.role];
      if (roi) {
        const rCtx = alignedC.getContext('2d', { willReadFrequently: true })!;
        const rImg = rCtx.getImageData(0, 0, targetW, targetH);
        const rd = rImg.data;
        for (let y = 0; y < targetH; y++) {
          const dyN = (y - roi.cy) / roi.ry;
          for (let x = 0; x < targetW; x++) {
            const idx = (y * targetW + x) * 4;
            if (rd[idx + 3] < 16) continue;
            const dxN = (x - roi.cx) / roi.rx;
            if (dxN * dxN + dyN * dyN > 1.0) {
              rd[idx] = 0;
              rd[idx + 1] = 0;
              rd[idx + 2] = 0;
              rd[idx + 3] = 0;
            }
          }
        }
        rCtx.putImageData(rImg, 0, 0);
      }

      // Original-Pixel Fidelity Transfer on foreground parts
      if (srcData && foregroundFidelityRoles.has(part.role)) {
        const tol = part.role === 'eye_r_lashes_upper' || part.role === 'eye_l_lashes_upper' ? 120 : 72;
        preserveOriginalPixelsCanvas(alignedC, srcData, targetW, targetH, tol, 0.90);
      }

      // Strip accidental opaque cheek patch around nose
      if (part.role === 'nose') {
        const nCtx = alignedC.getContext('2d', { willReadFrequently: true })!;
        const nImg = nCtx.getImageData(0, 0, targetW, targetH);
        const nd = nImg.data;
        const cxN = landmarks.nose.x * targetW;
        const cyN = landmarks.nose.y * targetH;
        for (let y = 0; y < targetH; y++) {
          for (let x = 0; x < targetW; x++) {
            const idx = (y * targetW + x) * 4;
            if (nd[idx + 3] < 16) continue;
            const rad = Math.hypot((x - cxN) / 14, (y - cyN) / 16);
            const fade = Math.max(0, Math.min(1, 1.4 - rad));
            nd[idx + 3] = Math.round(nd[idx + 3] * fade);
          }
        }
        nCtx.putImageData(nImg, 0, 0);
      }

      alignedEntries.push({ part, canvas: alignedC });
      byRole.set(part.role, alignedC);
    } catch (err) {
      console.warn(`[PostProcess] Skipping broken part ${part.id}:`, err);
    }
  }

  // Pass 2: cross-layer harmony (prevent front_hair/hair_side double stacking & ghosting, guarantee generous sclera, match painterly face skin)
  const frontHairC = byRole.get('front_hair');
  if (frontHairC) {
    const fhData = frontHairC.getContext('2d', { willReadFrequently: true })!.getImageData(0, 0, targetW, targetH).data;
    for (const sideRole of ['hair_side_r', 'hair_side_l']) {
      const sideC = byRole.get(sideRole);
      if (!sideC) continue;
      const sCtx = sideC.getContext('2d', { willReadFrequently: true })!;
      const sImg = sCtx.getImageData(0, 0, targetW, targetH);
      const sd = sImg.data;
      for (let i = 0; i < sd.length; i += 4) {
        if (sd[i + 3] >= 16 && fhData[i + 3] >= 16) {
          const nextA = Math.round(sd[i + 3] * Math.max(0, 1 - (fhData[i + 3] / 255) * 1.25));
          sd[i + 3] = nextA < 42 ? 0 : nextA;
        }
      }
      sCtx.putImageData(sImg, 0, 0);
    }
  }

  if (byRole.has('eye_r_sclera') && byRole.has('eye_r_iris')) {
    ensureGenerousScleraCanvas(byRole.get('eye_r_sclera')!, byRole.get('eye_r_iris')!, targetW, targetH);
  }
  if (byRole.has('eye_l_sclera') && byRole.has('eye_l_iris')) {
    ensureGenerousScleraCanvas(byRole.get('eye_l_sclera')!, byRole.get('eye_l_iris')!, targetW, targetH);
  }

  const headBaseC = byRole.get('head_base');
  if (headBaseC && srcData) {
    const featureRoles = [
      'front_hair',
      'hair_side_r',
      'hair_side_l',
      'eye_r_sclera',
      'eye_l_sclera',
      'eye_r_iris',
      'eye_l_iris',
      'eye_r_lashes_upper',
      'eye_l_lashes_upper',
      'eye_r_lashes_lower',
      'eye_l_lashes_lower',
      'eye_r_crease',
      'eye_l_crease',
      'brow_r',
      'brow_l',
      'mouth_closed',
      'nose',
    ];
    const featureCanvases = featureRoles
      .map((r) => byRole.get(r))
      .filter((c): c is HTMLCanvasElement => Boolean(c));
    preserveFacePainterlySkinCanvas(headBaseC, srcData, featureCanvases, targetW, targetH);
  }

/**
 * Connected-component surgical splitter for eye lashes:
 * If NB3 accidentally included lower eyelashes inside `eye_r/l_lashes_upper`
 * (disconnected stroke whose vertical centroid lies below the sclera midline),
 * split it into an independent stationary `eye_r/l_lashes_lower` canvas so blinking
 * NEVER drags the lower eyelashes downward!
 */
function splitLowerLashesFromUpper(
  upperCanvas: HTMLCanvasElement,
  scleraSplitY: number,
  scleraMinY: number
): { cleanUpper: HTMLCanvasElement; lowerLash: HTMLCanvasElement | null } {
  const W = upperCanvas.width;
  const H = upperCanvas.height;
  const srcCtx = upperCanvas.getContext('2d', { willReadFrequently: true })!;
  const srcImg = srcCtx.getImageData(0, 0, W, H);
  const d = srcImg.data;

  const [upC, upCtx] = createCanvas(W, H);
  const [loC, loCtx] = createCanvas(W, H);
  const upImg = upCtx.createImageData(W, H);
  const loImg = loCtx.createImageData(W, H);

  const visited = new Uint8Array(W * H);
  const queue = new Int32Array(W * H);
  const dirs = [-W - 1, -W, -W + 1, -1, 1, W - 1, W, W + 1];
  let lowerCount = 0;

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const start = y * W + x;
      if (visited[start] || d[start * 4 + 3] < 16) continue;

      let head = 0;
      let tail = 0;
      visited[start] = 1;
      queue[tail++] = start;
      let sumY = 0;
      let minY = H;

      while (head < tail) {
        const p = queue[head++];
        const py = Math.floor(p / W);
        const px = p - py * W;
        sumY += py;
        if (py < minY) minY = py;
        for (const off of dirs) {
          const np = p + off;
          if (np < 0 || np >= W * H || visited[np]) continue;
          const npy = Math.floor(np / W);
          const npx = np - npy * W;
          if (Math.abs(npx - px) > 1 || Math.abs(npy - py) > 1) continue;
          if (d[np * 4 + 3] >= 16) {
            visited[np] = 1;
            queue[tail++] = np;
          }
        }
      }

      const meanY = sumY / Math.max(1, tail);
      const isLower = meanY > scleraSplitY && minY > scleraMinY;
      const targetData = isLower ? loImg.data : upImg.data;
      if (isLower) lowerCount += tail;
      for (let i = 0; i < tail; i++) {
        const idx = queue[i] * 4;
        targetData[idx] = d[idx];
        targetData[idx + 1] = d[idx + 1];
        targetData[idx + 2] = d[idx + 2];
        targetData[idx + 3] = d[idx + 3];
      }
    }
  }

  upCtx.putImageData(upImg, 0, 0);
  loCtx.putImageData(loImg, 0, 0);
  return { cleanUpper: upC, lowerLash: lowerCount >= 12 ? loC : null };
}

  // Pass 3: tight bounds crop + eye highlight, lower-lash & open-mouth micro-splitting
  for (const { part, canvas: alignedC } of alignedEntries) {
    try {
      const tight = computeTightBounds(alignedC, 4);
      if (!tight || tight.w < 4 || tight.h < 4) continue;

      const cropped = cropCanvas(alignedC, tight);

      // Auto-split disconnected lower eyelashes out of upper lashes so lower lashes stay rock-steady during blink!
      if (
        (part.role === 'eye_r_lashes_upper' || part.role === 'eye_l_lashes_upper') &&
        !rawParts.some((p) => p.role === (part.role === 'eye_l_lashes_upper' ? 'eye_l_lashes_lower' : 'eye_r_lashes_lower'))
      ) {
        const isL = part.role === 'eye_l_lashes_upper';
        const eyeLm = isL ? landmarks.eyeL : landmarks.eyeR;
        const scleraC = byRole.get(isL ? 'eye_l_sclera' : 'eye_r_sclera');
        const scleraBounds = scleraC ? computeTightBounds(scleraC, 0) : null;
        const splitY = scleraBounds
          ? scleraBounds.y + scleraBounds.h * 0.56
          : eyeLm.y * targetH + eyeLm.h * targetH * 0.08;
        const minY = scleraBounds
          ? scleraBounds.y + scleraBounds.h * 0.35
          : eyeLm.y * targetH - eyeLm.h * targetH * 0.1;

        const { cleanUpper, lowerLash } = splitLowerLashesFromUpper(alignedC, splitY, minY);
        const upTight = computeTightBounds(cleanUpper, 4);
        if (upTight && upTight.w >= 4 && upTight.h >= 4) {
          finalParts.push({
            ...part,
            imageUrl: cropCanvas(cleanUpper, upTight).toDataURL('image/png'),
            bounds: upTight,
            fullCanvas: false,
          });
        }
        if (lowerLash) {
          const loTight = computeTightBounds(lowerLash, 4);
          if (loTight && loTight.w >= 4 && loTight.h >= 4) {
            finalParts.push({
              id: isL ? 'eye_l_lashes_lower' : 'eye_r_lashes_lower',
              name: isL ? '左眼下睫毛（自动分离）' : '右眼下睫毛（自动分离）',
              role: isL ? 'eye_l_lashes_lower' : 'eye_r_lashes_lower',
              group: 'face',
              imageUrl: cropCanvas(lowerLash, loTight).toDataURL('image/png'),
              zIndex: isL ? 53 : 52,
              visible: true,
              opacity: 1,
              depth: 0.72,
              pivot: part.pivot,
              bounds: loTight,
              meshCols: 8,
              meshRows: 4,
              physicsWeight: 0,
              followHead: 1.0,
              fullCanvas: false,
              source: 'micro-split',
            });
          }
        }
        continue;
      }

      // Micro-split iris specular highlights for jelly eye physics
      if (part.role === 'eye_r_iris' || part.role === 'eye_l_iris') {
        const isL = part.role === 'eye_l_iris';
        const hasSclera = isL ? hasScleraL : hasScleraR;
        const { cleanIris, mainHi, subHi } = splitIrisHighlights(cropped);

        finalParts.push({
          ...part,
          imageUrl: cleanIris.toDataURL('image/png'),
          bounds: tight,
          fullCanvas: false,
          clipBy: hasSclera ? (isL ? 'eye_l_sclera' : 'eye_r_sclera') : undefined,
        });

        if (mainHi) {
          finalParts.push({
            id: isL ? 'eye_l_highlight_main' : 'eye_r_highlight_main',
            name: isL ? '左眼果冻主高光（蒙版）' : '右眼果冻主高光（蒙版）',
            role: isL ? 'eye_l_highlight_main' : 'eye_r_highlight_main',
            group: 'face',
            imageUrl: mainHi.toDataURL('image/png'),
            zIndex: isL ? 49 : 48,
            visible: true,
            opacity: 1,
            depth: 0.76,
            pivot: part.pivot,
            bounds: tight,
            meshCols: 4,
            meshRows: 4,
            physicsWeight: 0,
            followHead: 1.0,
            clipBy: hasSclera ? (isL ? 'eye_l_sclera' : 'eye_r_sclera') : undefined,
            fullCanvas: false,
            source: 'micro-split',
          });
        }

        if (subHi) {
          finalParts.push({
            id: isL ? 'eye_l_highlight_sub' : 'eye_r_highlight_sub',
            name: isL ? '左眼次高光（蒙版）' : '右眼次高光（蒙版）',
            role: isL ? 'eye_l_highlight_sub' : 'eye_r_highlight_sub',
            group: 'face',
            imageUrl: subHi.toDataURL('image/png'),
            zIndex: isL ? 47 : 46,
            visible: true,
            opacity: 1,
            depth: 0.75,
            pivot: part.pivot,
            bounds: tight,
            meshCols: 4,
            meshRows: 4,
            physicsWeight: 0,
            followHead: 1.0,
            clipBy: hasSclera ? (isL ? 'eye_l_sclera' : 'eye_r_sclera') : undefined,
            fullCanvas: false,
            source: 'micro-split',
          });
        }
        continue;
      }

      // Micro-split composite open mouth into cavity + teeth (clipped) + tongue (clipped) + lip outline
      if (part.role === 'mouth_cavity' && !rawParts.some((p) => p.role === 'mouth_teeth')) {
        const { cavity, teeth, tongue, lipOpen } = splitOpenMouthComposite(cropped);
        finalParts.push({
          ...part,
          name: '口腔内壁（蒙版基体）',
          imageUrl: cavity.toDataURL('image/png'),
          bounds: tight,
          fullCanvas: false,
        });
        if (tongue) {
          finalParts.push({
            id: 'mouth_tongue',
            name: '舌头（口腔蒙版）',
            role: 'mouth_tongue',
            group: 'face',
            imageUrl: tongue.toDataURL('image/png'),
            zIndex: 61,
            visible: true,
            opacity: 1,
            depth: 0.76,
            pivot: part.pivot,
            bounds: tight,
            meshCols: 6,
            meshRows: 4,
            physicsWeight: 0,
            followHead: 1.0,
            clipBy: 'mouth_cavity',
            fullCanvas: false,
            source: 'micro-split',
          });
        }
        if (teeth) {
          finalParts.push({
            id: 'mouth_teeth',
            name: '上排牙齿（口腔蒙版）',
            role: 'mouth_teeth',
            group: 'face',
            imageUrl: teeth.toDataURL('image/png'),
            zIndex: 62,
            visible: true,
            opacity: 1,
            depth: 0.76,
            pivot: part.pivot,
            bounds: tight,
            meshCols: 6,
            meshRows: 2,
            physicsWeight: 0,
            followHead: 1.0,
            clipBy: 'mouth_cavity',
            fullCanvas: false,
            source: 'micro-split',
          });
        }
        if (lipOpen) {
          finalParts.push({
            id: 'mouth_lip_open',
            name: '张口唇线',
            role: 'mouth_lip_open',
            group: 'face',
            imageUrl: lipOpen.toDataURL('image/png'),
            zIndex: 63,
            visible: true,
            opacity: 1,
            depth: 0.76,
            pivot: part.pivot,
            bounds: tight,
            meshCols: 8,
            meshRows: 6,
            physicsWeight: 0,
            followHead: 1.0,
            fullCanvas: false,
            source: 'micro-split',
          });
        }
        continue;
      }

      finalParts.push({
        ...part,
        imageUrl: cropped.toDataURL('image/png'),
        bounds: tight,
        fullCanvas: false,
      });
    } catch (err) {
      console.warn(`[PostProcess] Skipping broken part ${part.id}:`, err);
    }
  }

  // Add dynamic chin neck shadow if body exists and neck_shadow wasn't already supplied
  if (
    finalParts.some((p) => p.role === 'body') &&
    !finalParts.some((p) => p.role === 'neck_shadow')
  ) {
    finalParts.push(buildDynamicNeckShadowPart(landmarks, targetW, targetH));
  }

  finalParts.sort((a, b) => a.zIndex - b.zIndex);
  return finalParts;
}
