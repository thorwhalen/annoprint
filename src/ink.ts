// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `inkMask`: which pixels of the page a coloured pen (or a highlighter) has marked, from a photo that
 * `registerPhoto` has mapped onto the page.
 *
 * It goes by colour, so it keeps what is written over the print, which a difference with the page
 * loses. A black or grey pen on black print is not seen at all. What is coloured on the page itself
 * is left out, and with it a pen of the same colour there. A lens that shifts red against blue by a
 * whole page pixel or so leaves false ink along the print.
 *
 * It needs no OpenCV: images are the plain `{data, width, height}` that `registerPhoto` takes.
 */
import { applyHomography, invertHomography, type RasterImage, type Registration } from './register';

export interface InkOptions {
  /** The pen's colour, `[r, g, b]`: only ink of about that hue is kept. By default, ink of any colour. */
  pen?: readonly [number, number, number];
  /** How coloured a pixel must be, 0 to 255, once the paper is made white (default 45). Lower for a pale highlighter, higher when grey print comes out coloured. */
  minChroma?: number;
  /** Marks of fewer page pixels than this are dropped as specks (default 12, about a full stop at 150 dpi). */
  minArea?: number;
}

export interface InkMask {
  /** One byte per page pixel: 1 where there is ink, else 0. */
  mask: Uint8Array;
  /** The size of the page image. */
  width: number;
  height: number;
  /** The share of the page that the photo shows: elsewhere the mask says nothing. */
  covered: number;
}

/** Hues are compared in steps of 15 degrees; two that are at most this many steps apart are the same colour. */
const [HUES, SAME_HUE] = [24, 2];
/** Page pixels around coloured print where its colour is expected: the fit is that much off at worst. */
const REACH = 4;
/** A lens gives the edges of black print a coloured fringe, red on one side and blue on the other. It evens out over this many page pixels around; a pen's colour does not. */
const FRINGE = 3;
/** The light is measured in squares of this many page pixels, and its colour over this many squares around. */
const [SQUARE, AROUND] = [48, 2];
/** Page pixels lighter than this are paper, darker than `DARK` print. */
const [PAPER, DARK] = [225, 128];
/** Ink is followed across print this wide, in page pixels: a letter's stroke hides the pen's colour. */
const GAP = 3;

/** The hue of a colour in steps, and how far it is from grey. */
function hueOf(r: number, g: number, b: number): { hue: number; chroma: number } {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (!chroma) return { hue: 0, chroma };
  const sixth = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return { hue: Math.floor((sixth * HUES) / 6) % HUES, chroma };
}

/** The set, as bits, of the hues that count as the same as `hue`. */
function near(hue: number): number {
  let bits = 0;
  for (let d = -SAME_HUE; d <= SAME_HUE; d++) bits |= 1 << ((hue + d + HUES) % HUES);
  return bits;
}

/** Each pixel becomes the union of the bits within `reach` of it. */
function spread(bits: Int32Array, width: number, height: number, reach: number): Int32Array {
  const pass = (from: Int32Array, step: number, along: number, lines: number, next: number) => {
    const to = new Int32Array(from.length);
    for (let l = 0; l < lines; l++)
      for (let i = 0; i < along; i++) {
        const v = from[l * next + i * step]!;
        if (v) for (let k = Math.max(0, i - reach); k <= Math.min(along - 1, i + reach); k++) to[l * next + k * step]! |= v;
      }
    return to;
  };
  return pass(pass(bits, 1, width, height, width), width, height, width, 1);
}

/** The mean of each pixel's surroundings, `reach` pixels each way, for the pixels that are `on`. */
function smooth(colour: Float32Array, on: Uint8Array, width: number, height: number, reach: number): Float32Array {
  const out = new Float32Array(colour.length);
  for (let c = 0; c < 3; c++) {
    // Sums over all the pixels above and to the left of each, so that a window costs four look-ups.
    const sums = new Float64Array((width + 1) * (height + 1));
    const counts = new Int32Array(sums.length);
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [i, k] = [y * width + x, (y + 1) * (width + 1) + x + 1];
        sums[k] = (on[i] ? colour[3 * i + c]! : 0) + sums[k - 1]! + sums[k - width - 1]! - sums[k - width - 2]!;
        counts[k] = on[i]! + counts[k - 1]! + counts[k - width - 1]! - counts[k - width - 2]!;
      }
    for (let y = 0; y < height; y++)
      for (let x = 0; x < width; x++) {
        const [l, t, r, b] = [Math.max(0, x - reach), Math.max(0, y - reach) * (width + 1), Math.min(width, x + reach + 1), Math.min(height, y + reach + 1) * (width + 1)];
        const n = counts[b + r]! - counts[t + r]! - counts[b + l]! + counts[t + l]!;
        out[3 * (y * width + x) + c] = n ? (sums[b + r]! - sums[t + r]! - sums[b + l]! + sums[t + l]!) / n : 0;
      }
  }
  return out;
}

const median = (values: number[]): number => values.sort((a, b) => a - b)[values.length >> 1]!;

/** The colour of blank paper in the photo, square by square: brightness from the square, tint from those around it, so a highlighted paragraph is not taken for yellow light. */
function paperOf(seen: Uint8Array, colour: Float32Array, blank: Uint8Array, width: number, height: number) {
  const [across, down] = [Math.ceil(width / SQUARE), Math.ceil(height / SQUARE)];
  const own: ([number, number, number] | undefined)[] = [];
  for (let v = 0; v < down; v++)
    for (let u = 0; u < across; u++) {
      const at: number[] = [];
      for (let y = v * SQUARE; y < Math.min(height, (v + 1) * SQUARE); y++) for (let x = u * SQUARE; x < Math.min(width, (u + 1) * SQUARE); x++) if (seen[y * width + x] && blank[y * width + x]) at.push(y * width + x);
      const light = (i: number) => colour[3 * i]! + colour[3 * i + 1]! + colour[3 * i + 2]!;
      at.sort((a, b) => light(a) - light(b));
      const best = at.slice(Math.floor(at.length * 0.6), Math.ceil(at.length * 0.95)); // what is written on is darker
      own.push(best.length < 20 ? undefined : ([0, 1, 2].map((c) => best.reduce((sum, i) => sum + colour[3 * i + c]!, 0) / best.length) as [number, number, number]));
    }
  const known = own.filter((p) => p !== undefined);
  if (!known.length) return undefined;
  const total = (p: readonly number[]) => p[0]! + p[1]! + p[2]!;
  const typical = median(known.map(total));
  const squares = own.map((p, i) => {
    const [u, v] = [i % across, Math.floor(i / across)];
    const close = own.filter((q, j) => q && Math.abs((j % across) - u) <= AROUND && Math.abs(Math.floor(j / across) - v) <= AROUND) as [number, number, number][];
    const from = close.length ? close : known;
    const light = p ? total(p) : close.length ? median(close.map(total)) : typical;
    return [0, 1, 2].map((c) => light * median(from.map((q) => q[c]! / total(q))));
  });
  /** Between the middles of the squares, a blend of the four nearest. */
  return (x: number, y: number, c: number): number => {
    const [u, v] = [Math.max(0, Math.min(across - 1, x / SQUARE - 0.5)), Math.max(0, Math.min(down - 1, y / SQUARE - 0.5))];
    const [i, j] = [Math.min(Math.max(0, across - 2), Math.floor(u)), Math.min(Math.max(0, down - 2), Math.floor(v))];
    const [fu, fv] = [u - i, v - j];
    const at = (a: number, b: number) => squares[Math.min(down - 1, b) * across + Math.min(across - 1, a)]![c]!;
    return (at(i, j) * (1 - fu) + at(i + 1, j) * fu) * (1 - fv) + (at(i, j + 1) * (1 - fu) + at(i + 1, j + 1) * fu) * fv;
  };
}

/** Drop the connected pieces (corners touch) of fewer than `least` pixels. */
function dropSpecks(mask: Uint8Array, width: number, height: number, least: number): void {
  const done = new Uint8Array(mask.length);
  for (let start = 0; start < mask.length; start++) {
    if (!mask[start] || done[start]) continue;
    const piece = [start];
    done[start] = 1;
    for (let n = 0; n < piece.length; n++) {
      const [x, y] = [piece[n]! % width, Math.floor(piece[n]! / width)];
      for (let v = Math.max(0, y - 1); v <= Math.min(height - 1, y + 1); v++)
        for (let u = Math.max(0, x - 1); u <= Math.min(width - 1, x + 1); u++) {
          const i = v * width + u;
          if (mask[i] && !done[i]) (done[i] = 1), piece.push(i);
        }
    }
    if (piece.length < least) for (const i of piece) mask[i] = 0;
  }
}

/** Where a coloured pen marked the page. `registration` is what `registerPhoto` said of these two images; one that is not `ok` is refused. */
export function inkMask(photo: RasterImage, page: RasterImage, registration: Pick<Registration, 'ok' | 'reason' | 'homography'>, options: InkOptions = {}): InkMask {
  const { pen, minChroma = 45, minArea = 12 } = options;
  const { ok, reason, homography } = registration;
  if (!ok || !homography) throw new Error(`inkMask: the photo is not registered on the page${reason ? ` (${reason})` : ''}`);
  if (photo.data.length !== 4 * photo.width * photo.height) throw new Error('inkMask: the photo must be in colour, 4 bytes per pixel');
  const { width, height } = page;
  const bytes = page.data.length / (width * height);
  if (bytes !== 1 && bytes !== 4) throw new Error(`inkMask: the page is {data, width, height} with 1 or 4 bytes per pixel, not ${page.data.length} bytes for ${width}x${height}`);
  const wanted = pen && hueOf(...pen);
  if (wanted && wanted.chroma < minChroma) throw new Error(`inkMask: a pen of colour ${pen!.join(', ')} is too close to grey to be told from the print`);

  const size = width * height;
  const printed = (i: number): [number, number, number] => (bytes === 1 ? [page.data[i]!, page.data[i]!, page.data[i]!] : [page.data[4 * i]!, page.data[4 * i + 1]!, page.data[4 * i + 2]!]);
  const blank = new Uint8Array(size);
  const dark = new Uint8Array(size);
  const print = new Int32Array(size);
  const hues = new Int32Array(size);
  for (let i = 0; i < size; i++) {
    const [r, g, b] = printed(i);
    blank[i] = Math.min(r, g, b) > PAPER ? 1 : 0;
    dark[i] = Math.max(r, g, b) < DARK ? 1 : 0;
    print[i] = dark[i]!;
    const { hue, chroma } = hueOf(r, g, b);
    if (chroma >= minChroma / 2) hues[i] = 1 << hue; // paler than the pen's, since a printer or a camera can deepen it
  }
  const expected = spread(hues, width, height, REACH);
  const byPrint = spread(print, width, height, FRINGE);

  // The photo laid on the page: each page pixel is the mean of nine places in the photo.
  const back = invertHomography(homography);
  const colour = new Float32Array(3 * size);
  const seen = new Uint8Array(size);
  // Not at the very edge, where the table may show when the fit is a little off.
  for (let y = REACH; y < height - REACH; y++)
    for (let x = REACH; x < width - REACH; x++) {
      const i = y * width + x;
      let n = 0;
      for (const dy of [-1, 0, 1])
        for (const dx of [-1, 0, 1]) {
          const [u, v] = applyHomography(back, x + dx / 2, y + dy / 2);
          const [a, b] = [Math.round(u), Math.round(v)];
          if (!(a >= 0 && b >= 0 && a < photo.width && b < photo.height)) continue;
          for (let c = 0; c < 3; c++) colour[3 * i + c]! += photo.data[4 * (b * photo.width + a) + c]!;
          n++;
        }
      if (n < 9) continue;
      seen[i] = 1;
      for (let c = 0; c < 3; c++) colour[3 * i + c]! /= n;
    }

  const mask = new Uint8Array(size);
  const covered = seen.reduce((sum, v) => sum + v, 0) / size;
  const paper = paperOf(seen, colour, blank, width, height);
  if (!paper) return { mask, width, height, covered };
  const around = smooth(colour, seen, width, height, FRINGE);
  /** The colour at a pixel, once the paper is made white. */
  const whitened = (from: Float32Array, x: number, y: number) => hueOf(...([0, 1, 2].map((c) => (255 * from[3 * (y * width + x) + c]!) / Math.max(1, paper(x, y, c))) as [number, number, number]));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!seen[i]) continue;
      const { hue, chroma } = whitened(colour, x, y);
      if (chroma < minChroma) continue;
      const same = near(hue);
      if (byPrint[i]) {
        const mean = whitened(around, x, y);
        if (mean.chroma < minChroma / 3 || !(same & (1 << mean.hue))) continue;
      }
      if (expected[i]! & same || (wanted && !(same & (1 << wanted.hue)))) continue;
      mask[i] = 1;
    }
  // Under a letter's stroke the pen's colour hardly shows: ink on both sides of it goes on across it.
  const found = Uint8Array.from(mask);
  for (let y = GAP; y < height - GAP; y++)
    for (let x = GAP; x < width - GAP; x++) {
      const i = y * width + x;
      if (found[i] || !dark[i]) continue;
      const meets = (step: number) => {
        let [before, after] = [false, false];
        for (let k = 1; k <= GAP; k++) [before, after] = [before || !!found[i - k * step], after || !!found[i + k * step]];
        return before && after;
      };
      if ([1, width, width + 1, width - 1].some(meets)) mask[i] = 1;
    }
  dropSpecks(mask, width, height, minArea);
  return { mask, width, height, covered };
}
