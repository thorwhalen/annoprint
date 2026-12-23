// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `inkMask`: which pixels of the page a coloured pen (or a highlighter) has marked, from a photo that
 * `registerPhoto` has mapped onto the page.
 *
 * It goes by colour, so it keeps what is written over the print, which a difference with the page
 * loses. A black, grey or navy pen is not seen at all, nor a highlighter over half of the page. What is coloured on the page itself
 * is left out, and with it a pen of the same colour there. A lens that shifts red against blue by a
 * whole page pixel or so leaves false ink along the print.
 *
 * It needs no OpenCV: images are the plain `{data, width, height}` that `registerPhoto` takes.
 */
import { applyHomography, invertHomography, type RasterImage, type Registration } from './register';

export interface InkOptions {
  /** The pen's colour, `[r, g, b]`: only ink of about that hue is kept. By default, ink of any colour. */
  pen?: readonly [number, number, number];
  /** How coloured a pixel must be, 0 to 255, once the paper is made white (default 28). Higher when grey print comes out coloured. */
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
/** How far, in degrees, ink may be from the hue of the pen that was asked for. */
const PEN_HUE = 24;
/** Of the light a pixel absorbs, the difference between colours must be at least this share: what is left of black print is dark, not coloured. A dark blue ballpoint, in the haze of a lens, has a quarter. */
const MIN_SHARE = 0.18;
/** Page pixels around coloured print where its colour is expected: the fit is that much off at worst. */
const REACH = 4;
/** A lens gives the edges of black print a coloured fringe, red on one side and blue on the other. It evens out over this many page pixels around; a pen's colour does not, and is at least `FRINGE_CHROMA` there. So does the noise of a dark photo, on blank paper too: there `NOISE_CHROMA` is enough. */
const [FRINGE, FRINGE_CHROMA, NOISE_CHROMA] = [3, 15, 8];
/** By print, where the paper is hard to tell from the edges of letters, ink must be this many times as coloured as elsewhere. */
const BY_PRINT = 1.6;
/** Colour on the page counts when this share of it is left over the pixels around: that of text drawn for a screen's subpixels evens out. */
const LASTING = 0.12;
/** The light is measured in squares of this many page pixels. */
const SQUARE = 48;
/** Two squares side by side are in the same light when no colour of it differs by more than this share. */
const SAME_LIGHT = 0.06;
/** Ink only takes light away: a square with this many times the light of those around it, in any colour, is under a reflection. */
const REFLECTED = 1.08;
/** A page pixel this near the background's colour is paper; less light than `DARK` of it is print. */
const [PAPER, DARK] = [24, 0.5];
/** The page's background must be lighter than this to see ink on it. */
const LIGHT = 120;
/** Ink is followed across print this wide, in page pixels: a letter's stroke hides the pen's colour. */
const GAP = 3;

type Colour = [number, number, number];

/** The hue of a colour in degrees, and how far it is from grey. */
function hueOf(r: number, g: number, b: number): { hue: number; chroma: number } {
  const max = Math.max(r, g, b);
  const chroma = max - Math.min(r, g, b);
  if (!chroma) return { hue: 0, chroma };
  const sixth = max === r ? ((g - b) / chroma + 6) % 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4;
  return { hue: 60 * sixth, chroma };
}
const stepOf = (hue: number): number => Math.floor((hue * HUES) / 360) % HUES;

/** The set, as bits, of the hues that count as the same as `hue`. */
function near(hue: number): number {
  let bits = 0;
  for (let d = -SAME_HUE; d <= SAME_HUE; d++) bits |= 1 << ((stepOf(hue) + d + HUES) % HUES);
  return bits;
}

/** A set of hues with those between them, the short way round: where two colours touch, a camera sees their mixtures. */
function withMixtures(bits: number): number {
  const on = Array.from({ length: HUES }, (_, i) => i).filter((i) => bits & (1 << i));
  let out = bits;
  for (const a of on) for (const b of on) for (let k = 1, d = (b - a + HUES) % HUES; d < HUES / 2 && k < d; k++) out |= 1 << ((a + k) % HUES);
  return out;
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

/** The colour of the page's paper: the most common one, among the light ones. */
function backgroundOf(colour: Float32Array, size: number): Colour | undefined {
  const step = 8;
  const found = new Map<number, number>();
  for (let i = 0; i < size; i++) {
    const [r, g, b] = [colour[3 * i]!, colour[3 * i + 1]!, colour[3 * i + 2]!];
    if (Math.min(r, g, b) < LIGHT) continue;
    const key = Math.floor(r / step) * 1024 + Math.floor(g / step) * 32 + Math.floor(b / step);
    found.set(key, (found.get(key) ?? 0) + 1);
  }
  let [most, count] = [-1, 0];
  for (const [key, n] of found) if (n > count) [most, count] = [key, n];
  if (count < size / 50) return undefined;
  const of = (v: number) => Math.min(255, v * step + step / 2);
  return [of(Math.floor(most / 1024)), of(Math.floor(most / 32) % 32), of(most % 32)];
}

/** What blank paper looks like in the photo, square by square. */
interface Light {
  across: number;
  down: number;
  /** The colour of blank paper in the middle of each square. */
  paper: Colour[];
  /** Whether it was seen there; else it is that of the squares around, since the square itself is written over. */
  known: boolean[];
}

/**
 * A highlighter over a paragraph and a coloured light look the same in one place. They are told apart by the empty
 * parts of the page, which are seldom highlighted: what is there is the light, and so is what differs little
 * from it from one square to the next.
 */
function lightOf(colour: Float32Array, seen: Uint8Array, blank: Uint8Array, width: number, height: number): Light | undefined {
  const [across, down] = [Math.ceil(width / SQUARE), Math.ceil(height / SQUARE)];
  const total = (p: readonly number[]) => p[0]! + p[1]! + p[2]!;
  const own: (Colour | undefined)[] = [];
  const known: boolean[] = [];
  for (let v = 0; v < down; v++)
    for (let u = 0; u < across; u++) {
      const at: number[] = [];
      let all = 0;
      for (let y = v * SQUARE; y < Math.min(height, (v + 1) * SQUARE); y++)
        for (let x = u * SQUARE; x < Math.min(width, (u + 1) * SQUARE); x++) {
          const i = y * width + x;
          if (!seen[i]) continue;
          all++;
          if (blank[i]) at.push(i);
        }
      const brightness = (i: number) => colour[3 * i]! + colour[3 * i + 1]! + colour[3 * i + 2]!;
      at.sort((a, b) => brightness(a) - brightness(b));
      const best = at.slice(Math.floor(at.length * 0.6), Math.ceil(at.length * 0.95)); // what is written on is darker
      own.push(best.length < 20 ? undefined : ([0, 1, 2].map((c) => Math.max(1, best.reduce((sum, i) => sum + colour[3 * i + c]!, 0) / best.length)) as Colour));
      known.push(best.length >= 20 && at.length > 0.98 * all);
    }
  const tints = own.map((p) => p && (p.map((v) => v / total(p)) as Colour));
  const alike = (a: Colour, b: Colour) => a.every((v, c) => Math.abs(v / b[c]! - 1) <= SAME_LIGHT);
  const measured = tints.flatMap((t, i) => (t ? [i] : []));
  if (!measured.length) return undefined;
  if (!known.some(Boolean)) {
    // Print all over: the light is the most common tint.
    const like = (i: number) => measured.filter((j) => alike(tints[j]!, tints[i]!));
    for (const i of measured.map(like).reduce((a, b) => (b.length > a.length ? b : a))) known[i] = true;
  }
  const reached = known.flatMap((k, i) => (k ? [i] : []));
  for (let n = 0; n < reached.length; n++) {
    const i = reached[n]!;
    const [u, v] = [i % across, Math.floor(i / across)];
    for (const [a, b] of [[u - 1, v], [u + 1, v], [u, v - 1], [u, v + 1]] as const) {
      const j = b * across + a;
      if (a < 0 || b < 0 || a >= across || b >= down || known[j] || !tints[j] || !alike(tints[j]!, tints[i]!)) continue;
      known[j] = true;
      reached.push(j);
    }
  }
  const typical = own.filter((_, i) => known[i]).map((p) => total(p!)).sort((a, b) => a - b)[reached.length >> 1]!;
  const paper = own.map((p, i): Colour => {
    if (known[i]) return p!;
    const [sums, lit]: [number[], number[]] = [[0, 0, 0], [0, 0, 0]];
    let weights = 0;
    for (const j of reached) {
      const near = 1 / ((((j % across) - (i % across)) ** 2 + (Math.floor(j / across) - Math.floor(i / across)) ** 2) ** 2);
      weights += near;
      for (const c of [0, 1, 2]) (sums[c]! += near * tints[j]![c]!), (lit[c]! += near * own[j]![c]!);
    }
    if (p?.some((v, c) => v * weights > REFLECTED * lit[c]!)) return p;
    const tint = sums.map((v) => v / total(sums)) as Colour;
    // Ink only darkens: the colour it takes the least from says how bright the light is.
    const bright = p ? Math.max(...tint.map((t, c) => p[c]! / t)) : typical;
    return tint.map((t) => t * bright) as Colour;
  });
  return { across, down, paper, known };
}

/** Blank paper at a pixel: between the middles of the squares, a blend of the four nearest. */
function paperAt({ across, down, paper }: Light, x: number, y: number): Colour {
  const [u, v] = [Math.max(0, Math.min(across - 1, x / SQUARE - 0.5)), Math.max(0, Math.min(down - 1, y / SQUARE - 0.5))];
  const [i, j] = [Math.min(Math.max(0, across - 2), Math.floor(u)), Math.min(Math.max(0, down - 2), Math.floor(v))];
  const [fu, fv] = [u - i, v - j];
  const at = (a: number, b: number) => paper[Math.min(down - 1, b) * across + Math.min(across - 1, a)]!;
  const [p, q, r, s] = [at(i, j), at(i + 1, j), at(i, j + 1), at(i + 1, j + 1)];
  return [0, 1, 2].map((c) => (p[c]! * (1 - fu) + q[c]! * fu) * (1 - fv) + (r[c]! * (1 - fu) + s[c]! * fu) * fv) as Colour;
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
  const { pen, minChroma = 28, minArea = 12 } = options;
  const { ok, reason, homography } = registration;
  if (!ok || !homography) throw new Error(`inkMask: the photo is not registered on the page${reason ? ` (${reason})` : ''}`);
  if (photo.data.length !== 4 * photo.width * photo.height) throw new Error('inkMask: the photo must be in colour, 4 bytes per pixel');
  const { width, height } = page;
  const bytes = page.data.length / (width * height);
  if (bytes !== 1 && bytes !== 4) throw new Error(`inkMask: the page is {data, width, height} with 1 or 4 bytes per pixel, not ${page.data.length} bytes for ${width}x${height}`);
  const wanted = pen && hueOf(...pen);
  if (wanted && wanted.chroma < minChroma) throw new Error(`inkMask: a pen of colour ${pen!.join(', ')} is too close to grey to be told from the print`);

  const size = width * height;
  const printed = new Float32Array(3 * size);
  for (let i = 0; i < size; i++) for (let c = 0; c < 3; c++) printed[3 * i + c] = page.data[bytes === 1 ? i : 4 * i + c]!;
  const background = backgroundOf(printed, size);
  if (!background) throw new Error('inkMask: the page has no light background to see ink on');
  const every = new Uint8Array(size).fill(1);
  const lasting = smooth(printed, every, width, height, 2);
  const blank = new Uint8Array(size);
  const dark = new Uint8Array(size);
  const print = new Int32Array(size);
  const hues = new Int32Array(size);
  /** A colour of the page, on white. */
  const onWhite = (from: Float32Array, i: number) => hueOf(...(background.map((v, c) => (255 * from[3 * i + c]!) / v) as Colour));
  for (let i = 0; i < size; i++) {
    const own = [0, 1, 2].map((c) => printed[3 * i + c]!);
    blank[i] = own.every((v, c) => Math.abs(v - background[c]!) <= PAPER) ? 1 : 0;
    dark[i] = own.every((v, c) => v < DARK * background[c]!) ? 1 : 0;
    print[i] = dark[i]!;
    const { hue, chroma } = onWhite(printed, i);
    if (blank[i] || chroma < minChroma / 2) continue; // paler than the pen's, since a printer or a camera can deepen it
    const left = onWhite(lasting, i);
    if (left.chroma >= LASTING * chroma && near(hue) & (1 << stepOf(left.hue))) hues[i] = 1 << stepOf(hue);
  }
  const mixed = new Map<number, number>();
  const expected = spread(hues, width, height, REACH).map((bits) => {
    if (!mixed.has(bits)) mixed.set(bits, withMixtures(bits));
    return mixed.get(bits)!;
  });
  const byPrint = spread(print, width, height, FRINGE);

  // The photo laid on the page: each page pixel is the mean of nine places in the photo.
  const back = invertHomography(homography);
  /** Beyond the horizon the mapping comes back from behind the camera: there this has the other sign. */
  const depth = (x: number, y: number) => back[6]! * x + back[7]! * y + back[8]!;
  const inFront = Math.sign(depth(...applyHomography(homography, photo.width / 2, photo.height / 2)));
  const colour = new Float32Array(3 * size);
  const seen = new Uint8Array(size);
  // Not at the very edge, where the table may show when the fit is a little off.
  for (let y = REACH; y < height - REACH; y++)
    for (let x = REACH; x < width - REACH; x++) {
      const i = y * width + x;
      if (Math.sign(depth(x, y)) !== inFront) continue;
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
  const light = lightOf(colour, seen, blank, width, height);
  if (!light) return { mask, width, height, covered };
  const around = smooth(colour, seen, width, height, FRINGE);
  /** The hues of the ink at a pixel, in the light of a paper of that colour; `undefined` when it is not coloured enough. */
  const inkAt = (i: number, paper: Colour): { hue: number; same: number } | undefined => {
    const white = (from: Float32Array) => paper.map((v, c) => (255 * from[3 * i + c]!) / v) as Colour;
    const own = white(colour);
    const { hue, chroma } = hueOf(...own);
    if (chroma < minChroma * (byPrint[i] ? BY_PRINT : 1) || chroma < MIN_SHARE * (255 - Math.min(...own))) return undefined;
    const same = near(hue);
    // Not by what is coloured on the page, whose colour is what is left of it all.
    if (byPrint[i] || !expected[i]) {
      const mean = hueOf(...white(around));
      if (mean.chroma < (byPrint[i] ? FRINGE_CHROMA : NOISE_CHROMA) || !(same & (1 << stepOf(mean.hue)))) return undefined;
    }
    return { hue, same };
  };
  const { across, down, paper, known } = light;
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      if (!seen[i]) continue;
      const here = paperAt(light, x, y);
      const ink = inkAt(i, here);
      if (!ink || expected[i]! & ink.same) continue;
      if (wanted && Math.abs(((ink.hue - wanted.hue + 540) % 360) - 180) > PEN_HUE) continue;
      // Beside the edge of a shadow or a reflection there are two lights: ink is coloured in both.
      const [u, v] = [Math.floor(x / SQUARE), Math.floor(y / SQUARE)];
      const bright = here[0] + here[1] + here[2];
      let inAll = true;
      for (let b = Math.max(0, v - 1); inAll && b <= Math.min(down - 1, v + 1); b++)
        for (let a = Math.max(0, u - 1); inAll && a <= Math.min(across - 1, u + 1); a++) {
          const other = paper[b * across + a]!;
          if (known[b * across + a]) inAll = inkAt(i, other.map((w) => (w * bright) / (other[0] + other[1] + other[2])) as Colour) !== undefined;
        }
      if (inAll) mask[i] = 1;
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
