// oksjonikeskus pads every photo to 362x272 (and 1280x960) with white or black
// bars baked into the file. Find the real picture so the app can crop to it.

/** Returns the picture area as fractions [x0, y0, x1, y1], or null when unpadded. */
export function contentBox(px: ArrayLike<number>, w: number, h: number, ch = 4): [number, number, number, number] | null {
  // A bar column/row is (nearly) one flat colour: all white or all black.
  const flat = (get: (i: number) => number, n: number): boolean => {
    let lo = 255, hi = 0;
    for (let i = 0; i < n; i += 3) {
      const o = get(i);
      const v = ch >= 3 ? (px[o] + px[o + 1] + px[o + 2]) / 3 : px[o];
      if (v < lo) lo = v;
      if (v > hi) hi = v;
      if (hi - lo > 18) return false;
    }
    return lo > 235 || hi < 20;
  };
  const col = (x: number) => flat((y) => (y * w + x) * ch, h);
  const row = (y: number) => flat((x) => (y * w + x) * ch, w);
  let x0 = 0, x1 = w - 1, y0 = 0, y1 = h - 1;
  while (x0 < x1 && col(x0)) x0++;
  while (x1 > x0 && col(x1)) x1--;
  while (y0 < y1 && row(y0)) y0++;
  while (y1 > y0 && row(y1)) y1--;
  // Ignore tiny trims (JPEG edge noise) and degenerate results (blank images).
  if (x0 < 4 && y0 < 4 && w - 1 - x1 < 4 && h - 1 - y1 < 4) return null;
  if (x1 - x0 < w * 0.2 || y1 - y0 < h * 0.2) return null;
  const r = (n: number) => Math.round(n * 1000) / 1000;
  return [r(x0 / w), r(y0 / h), r((x1 + 1) / w), r((y1 + 1) / h)];
}

/** Decoded pixels of a JPEG or PNG (sniffed from the bytes, not the file name). */
export interface Pixels { data: ArrayLike<number>; width: number; height: number; channels: number }
export function isPng(b: Uint8Array) { return b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47; }
export function isJpeg(b: Uint8Array) { return b[0] === 0xff && b[1] === 0xd8; }
