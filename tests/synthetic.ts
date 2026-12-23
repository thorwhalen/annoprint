/** Invented pages and photos of them for the registration and ink tests. No font, no file: words are random blocks. */
import { applyHomography, type Homography, type RasterImage } from '../src/register';

export const W = 600;
export const H = 800;

export function random(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}

export function page(seed: number): RasterImage {
  const r = random(seed);
  const data = new Uint8Array(W * H).fill(245);
  for (let y = 40; y < H - 40; y += 14) {
    for (let x = 40; x < W - 60; ) {
      const letters = 2 + Math.floor(r() * 8);
      for (let l = 0; l < letters && x < W - 45; l++, x += 6) {
        for (let i = 0; i < 5; i++) for (let j = 0; j < 7; j++) if (r() < 0.5) data[(y + j) * W + x + i] = 20;
      }
      x += 8;
    }
  }
  return { data, width: W, height: H };
}

/** The inverse of a 3x3. */
export function invert([a, b, c, d, e, f, g, h, i]: number[]): number[] {
  const A = e! * i! - f! * h!;
  const B = f! * g! - d! * i!;
  const C = d! * h! - e! * g!;
  const det = a! * A + b! * B + c! * C;
  return [A, c! * h! - b! * i!, b! * f! - c! * e!, B, a! * i! - c! * g!, c! * d! - a! * f!, C, b! * g! - a! * h!, a! * e! - b! * d!].map((v) => v / det);
}

// Page pixels to photo pixels: turned a little, seen at an angle, larger, off centre.
export const TRUE: number[] = [1.5, 0.12, 130, -0.1, 1.5, 180, 0.00006, 0.00004, 1];
export const PHOTO = { width: 1200, height: 1600 };

export function photograph(source: RasterImage, h: Homography = TRUE): RasterImage {
  const back = invert([...h]);
  const data = new Uint8Array(PHOTO.width * PHOTO.height);
  const r = random(7);
  for (let y = 0; y < PHOTO.height; y++) {
    for (let x = 0; x < PHOTO.width; x++) {
      const [u, v] = applyHomography(back, x, y);
      let value = 90; // the table
      if (u >= 0 && v >= 0 && u < W - 1 && v < H - 1) {
        const [i, j] = [Math.floor(u), Math.floor(v)];
        const [fu, fv] = [u - i, v - j];
        const at = (du: number, dv: number) => source.data[(j + dv) * W + i + du]!;
        value = at(0, 0) * (1 - fu) * (1 - fv) + at(1, 0) * fu * (1 - fv) + at(0, 1) * (1 - fu) * fv + at(1, 1) * fu * fv;
      }
      data[y * PHOTO.width + x] = Math.max(0, Math.min(255, value * (0.75 + (0.25 * x) / PHOTO.width) + (r() - 0.5) * 10));
    }
  }
  return { data, ...PHOTO };
}
