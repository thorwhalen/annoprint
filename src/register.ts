// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `registerPhoto`: map a photo of a printed page onto the rendered page (features, then a robust
 * homography), check the warped photo against the page word by word, and say how well it fits, so
 * a poor registration is never trusted silently. With it, a mark seen in the photo becomes a box
 * in page fractions, the form `TargetInput.box` takes.
 *
 * OpenCV does the work (opencv.js, an optional peer dependency; the `cv` seam takes any build with
 * ORB and `findHomography`), so the same code runs in a browser and in Node. In Node it is loaded
 * by itself; in a browser the caller loads it and passes it, because a bundled `import()` of a
 * module that has a `then` hangs. Images are plain
 * `{data, width, height}` (RGBA, as a canvas `ImageData`, or one grey byte per pixel): decoding
 * files and rendering the PDF are the caller's job.
 *
 * A homography models a flat page seen at an angle. A curled or folded page, another page with the
 * same header, or an edited version of the page fits only in places, which the check of the words refuses.
 * A page that differs in a few words (the same form filled with other numbers) passes: `ok`
 * says where things are, not that this is the version that was printed.
 *
 * On a form or a table most print is rules, which look alike from row to row. So the first features
 * found may all be in the heading: they are matched again in the photo laid straight, each only with
 * those near it. And what is checked is what fits in one place only: each word (one that comes back
 * all over the page counts once), then the ends of the rules, which another page may share. A word
 * written over may be another one, so only a few may be.
 */

export { inkMask, type InkMask, type InkOptions } from './ink';

export interface RasterImage {
  data: Uint8Array | Uint8ClampedArray;
  width: number;
  height: number;
}

/** Row-major 3x3, mapping photo pixels to page pixels. */
export type Homography = readonly number[];

export interface Registration {
  /** False when the fit must not be used; `reason` says why. */
  ok: boolean;
  reason?: string;
  /** Absent when no homography could be fitted at all. */
  homography?: Homography;
  /** Feature matches that passed the ratio test, and those the homography explains (the last time they were matched). */
  matches: number;
  inliers: number;
  /** Distance, in page pixels, between each inlier's mapped point and its match. */
  residual?: { median: number; p90: number };
  /** The share of the page's words, among those in the photo and not written over, that the warped photo has in place; of the ends of its rules when that is less. */
  agreement?: number;
}

export interface RegisterOptions {
  /** An initialised opencv.js module. Needed in a browser; in Node the default is `@techstark/opencv-js`. */
  cv?: any;
  /** Fewer inliers than this is not a registration (default 15). */
  minInliers?: number;
  /** A median residual above this, in page pixels, is not trusted (default 2.5: about a quarter of the x-height of 10 pt text at 150 dpi). */
  maxResidual?: number;
  /** A lower `agreement` than this is not trusted (default 0.85; marks over the print lower it a little). */
  minAgreement?: number;
  /** ORB features to detect in each image (default 6000). */
  features?: number;
}

let loading: Promise<{ cv: any }> | undefined;

/**
 * The default opencv.js, initialised, in Node. Required rather than imported (no bundler follows
 * it), and wrapped in an object: the module has a `then`, which `await` would follow.
 */
function loadOpenCv(): Promise<{ cv: any }> {
  loading ??= (async () => {
    const node = (globalThis as any).process?.getBuiltinModule?.('node:module');
    if (!node) throw new Error('registerPhoto: pass `cv`, an initialised opencv.js (only Node loads it by itself, from 20.16 on)');
    let cv: any;
    try {
      cv = node.createRequire(import.meta.url)('@techstark/opencv-js');
    } catch (cause) {
      throw new Error('registerPhoto needs opencv.js: `npm install @techstark/opencv-js`, or pass `cv`', { cause });
    }
    if (!cv.Mat) await new Promise<void>((resolve) => (cv.onRuntimeInitialized = () => resolve()));
    return { cv };
  })();
  // A failure is not remembered: the next call tries again.
  loading.catch(() => (loading = undefined));
  return loading;
}

const channels = ({ data, width, height }: RasterImage): number => {
  const n = data.length / (width * height);
  if (!(width > 0 && height > 0) || (n !== 1 && n !== 4)) throw new Error(`an image is {data, width, height} with 1 or 4 bytes per pixel, not ${data.length} bytes for ${width}x${height}`);
  return n;
};

/** Where a homography sends a point. */
export function applyHomography(h: Homography, x: number, y: number): [number, number] {
  const w = h[6]! * x + h[7]! * y + h[8]!;
  return [(h[0]! * x + h[1]! * y + h[2]!) / w, (h[3]! * x + h[4]! * y + h[5]!) / w];
}

/** The inverse mapping: from page pixels to photo pixels, of a homography from photo to page. */
export function invertHomography([a, b, c, d, e, f, g, h, i]: Homography): Homography {
  const [A, B, C] = [e! * i! - f! * h!, f! * g! - d! * i!, d! * h! - e! * g!];
  const det = a! * A + b! * B + c! * C;
  if (!det || !Number.isFinite(det)) throw new Error('a homography that flattens the page has no inverse');
  return [A, c! * h! - b! * i!, b! * f! - c! * e!, B, a! * i! - c! * g!, c! * d! - a! * f!, C, b! * g! - a! * h!, a! * e! - b! * d!].map((v) => v / det);
}

/**
 * A box in photo pixels as a box in page fractions (the bounding box of its mapped corners),
 * ready for `TargetInput.box`.
 */
export function photoBoxToPage(h: Homography, box: { x: number; y: number; w: number; h: number }, page: { width: number; height: number }) {
  const corners = [[box.x, box.y], [box.x + box.w, box.y], [box.x + box.w, box.y + box.h], [box.x, box.y + box.h]].map(([x, y]) => applyHomography(h, x!, y!));
  const xs = corners.map((c) => c[0]);
  const ys = corners.map((c) => c[1]);
  const x = Math.min(...xs);
  const y = Math.min(...ys);
  return { x: x / page.width, y: y / page.height, w: (Math.max(...xs) - x) / page.width, h: (Math.max(...ys) - y) / page.height };
}

/** Whether the image's outline, mapped, is still a convex quadrilateral with the same turning direction. */
function keepsShape(h: Homography, { width, height }: RasterImage): boolean {
  const q = [[0, 0], [width, 0], [width, height], [0, height]].map(([x, y]) => applyHomography(h, x!, y!));
  return q.every((p, i) => {
    const a = q[(i + 1) % 4]!;
    const b = q[(i + 2) % 4]!;
    return (a[0] - p[0]) * (b[1] - a[1]) - (a[1] - p[1]) * (b[0] - a[0]) > 0;
  });
}

/** An image narrower or lower than this has no features to match. */
const SMALLEST = 32;
const RATIO = 0.8;
/** The photo is shrunk towards the page's size: features then match across a similar scale, and it is much faster. */
const PHOTO_SCALE = 1.25;

/** A word this far (page pixels) from where the fit puts it, or less, is in place. */
const MAX_SHIFT = 4;
/** How far a rule's end is looked for: it is in place when no place further off suits it better. */
const SEARCH = 12;
/** The page is blurred by each of these (sigma, in page pixels) and compared as the one most like the photo. */
const BLURS = [0, 0.6, 0.9, 1.3, 1.8, 2.5];
/** A word is there when it matches this well, as a share of how well the photo's better words do. Another word of the same length reaches 0.85. */
const SAME_WORD = 0.9;
/** The same for the end of a rule, which what is written on it hides more easily. */
const MIN_RULE = 0.3;
/** A place that scores this much below the best is not as good. */
const AS_GOOD = 0.05;
/** Two pieces of print that match each other this well are the same thing. */
const SAME_PRINT = 0.95;
/** The small picture of a piece of print (across, along the line, is where words differ), and how alike two must be to be worth a closer look. */
const [THUMB, MAY_BE_SAME] = [[24, 2], 0.75] as const;
/** A word whose ink is there to this share, but does not match, may be written over: it does not count in the agreement. */
const HIDDEN = 0.9;
/** More of the words than this written over, and the page cannot be told: a blurred word covers a shorter one too. */
const MAX_HIDDEN = 0.2;
/** Ink that is there is at least this dark, as a share of how dark the page's own is in the photo. */
const INK_THERE = 0.4;
/** A word, or the end of a rule, whose grey levels, with the paper just around it, vary less than this is not compared. */
const [MIN_WORD_INK, MIN_RULE_INK] = [8, 20];
/** Fewer pixels than this to compare is no evidence. */
const MIN_MASK = 60;
/** Fewer different words than this in place do not tell one page from another. */
const MIN_WORDS = 5;
/** Of a word and those nearest to it, this many in all, at most `MAX_ODD` may be other words. One written over, which may be another or not, counts as `MAYBE_ODD`. */
const [NEAREST, MAX_ODD, MAYBE_ODD] = [5, 2, 0.5];
/** The page is cut in cells, this many across, to see that every part of it was checked: one with print must have evidence within `REACH` cells. */
const [CELLS_ACROSS, REACH] = [8, 3];
/** The paper around the print that is compared with it, in page pixels. */
const MARGIN = 3;
/** How far (page pixels) from where the fit puts it a feature is matched again: far while that helps, then near. */
const [FAR, NEAR] = [48, 16];
/** Rounds of matching again, at most. Each reaches further from where the first features were. */
const ROUNDS = 8;

type Keep = <T extends { delete(): void }>(m: T) => T;

/** Run `work` with a `keep` that frees, at the end, every OpenCV object given to it. */
function scoped<T>(work: (keep: Keep) => T): T {
  const owned: { delete(): void }[] = [];
  try {
    return work((m) => (owned.push(m), m));
  } finally {
    for (const m of owned) m.delete();
  }
}

/** A piece of the page's print that fits in one place only, and which of its pixels to compare. */
interface Mark {
  x: number;
  y: number;
  width: number;
  height: number;
  /** A word (or a piece of a line of text, a logo), or the end of a rule. */
  word: boolean;
  /** Those that look the same share a number. */
  kind: number;
  mask: any;
  /** Its ink alone, without the paper around it. */
  ink: any;
}

interface Print {
  /** The page, blurred by each of `BLURS`. */
  soft: any[];
  marks: Mark[];
  /** The side of a cell, and the middle of each one that holds print. */
  side: number;
  cells: [number, number][];
}

const centre = (m: { x: number; y: number; width: number; height: number }): [number, number] => [m.x + m.width / 2, m.y + m.height / 2];

/** Of a map of scores, the best, and the best within `near` of a place. */
function bestOf(scores: any, near = Infinity, x = 0, y = 0): { best: number; inPlace: number } {
  let [best, inPlace] = [-1, -1];
  for (let j = 0; j < scores.rows; j++) {
    for (let i = 0; i < scores.cols; i++) {
      const score = scores.data32F[j * scores.cols + i];
      if (!(score <= 1.001)) continue; // a flat patch divides by zero
      best = Math.max(best, score);
      if (Math.hypot(i - x, j - y) <= near) inPlace = Math.max(inPlace, score);
    }
  }
  return { best, inPlace };
}

/**
 * The page's print, in pieces that each fit in one place only. Rules (long straight lines) are told
 * apart from text: a form or a table is mostly rules, which look alike from row to row and from page
 * to page, and all along themselves. Only their ends are looked at.
 */
function printOf(cv: any, keep: Keep, page: any): Print {
  const side = Math.max(16, Math.floor(page.cols / CELLS_ACROSS));
  const inside = (x: number, y: number, right: number, bottom: number) => {
    const [l, t] = [Math.max(0, Math.round(x)), Math.max(0, Math.round(y))];
    return { x: l, y: t, width: Math.min(page.cols, Math.round(right)) - l, height: Math.min(page.rows, Math.round(bottom)) - t };
  };
  const rect = (m: { x: number; y: number; width: number; height: number }) => new cv.Rect(m.x, m.y, m.width, m.height);
  const soft = BLURS.map((sigma) => {
    const out = keep(new cv.Mat());
    if (sigma) cv.GaussianBlur(page, out, new cv.Size(0, 0), sigma);
    else page.copyTo(out);
    return out;
  });
  const marks: Mark[] = [];
  const cells: [number, number][] = [];
  scoped((own) => {
    const ink = own(new cv.Mat());
    cv.adaptiveThreshold(page, ink, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 2 * Math.floor(side / 4) + 1, 15);
    const wider = (m: any, across: number, down = across, held = own) => {
      const out = held(new cv.Mat());
      cv.dilate(m, out, own(cv.Mat.ones(2 * down + 1, 2 * across + 1, cv.CV_8U)));
      return out;
    };
    /** The box around each connected piece of a mask. */
    const pieces = (m: any) => {
      const [labels, stats, centres] = [own(new cv.Mat()), own(new cv.Mat()), own(new cv.Mat())];
      const n = cv.connectedComponentsWithStats(m, labels, stats, centres);
      return Array.from({ length: n - 1 }, (_, i) => ({ x: stats.intAt(i + 1, 0), y: stats.intAt(i + 1, 1), width: stats.intAt(i + 1, 2), height: stats.intAt(i + 1, 3) }));
    };
    const lines = keep(new cv.Mat(page.rows, page.cols, cv.CV_8UC1, new cv.Scalar(0)));
    const ends: [number, number][] = [];
    for (const [w, h] of [[Math.floor(side / 2), 1], [1, Math.floor(side / 2)]] as const) {
      const found = own(new cv.Mat());
      cv.morphologyEx(ink, found, cv.MORPH_OPEN, own(cv.Mat.ones(h, w, cv.CV_8U)));
      cv.bitwise_or(lines, found, lines);
      for (const m of pieces(found)) ends.push(...(h === 1 ? ([[m.x, m.y + m.height / 2], [m.x + m.width, m.y + m.height / 2]] as [number, number][]) : ([[m.x + m.width / 2, m.y], [m.x + m.width / 2, m.y + m.height]] as [number, number][])));
    }
    const wide = wider(lines, 1);
    const text = keep(new cv.Mat());
    cv.subtract(ink, wide, text);
    const aroundText = wider(text, MARGIN, MARGIN, keep);
    cv.subtract(aroundText, wide, aroundText);
    const nearRules = wider(lines, 2 * MARGIN, 2 * MARGIN, keep);
    cv.subtract(nearRules, wider(text, 1), nearRules);

    const add = (box: { x: number; y: number; width: number; height: number }, word: boolean) => {
      if (box.width < 3 || box.height < 3) return;
      const mask = keep((word ? aroundText : nearRules).roi(rect(box)));
      if (cv.countNonZero(mask) < MIN_MASK) return;
      const spread = scoped((free) => {
        const [mean, deviation] = [free(new cv.Mat()), free(new cv.Mat())];
        cv.meanStdDev(free(page.roi(rect(box))), mean, deviation, mask);
        return deviation.data64F[0];
      });
      if (spread >= (word ? MIN_WORD_INK : MIN_RULE_INK)) marks.push({ ...box, word, kind: marks.length, mask, ink: keep((word ? text : lines).roi(rect(box))) });
    };
    // Words, as one piece each; what is larger (a line of close words, a drawing) in pieces of a cell at most.
    for (const m of pieces(wider(text, 4, 2))) {
      const [across, down] = [Math.ceil(m.width / side), Math.ceil(m.height / side)];
      for (let i = 0; i < across; i++) for (let j = 0; j < down; j++) add(inside(m.x + (i * m.width) / across, m.y + (j * m.height) / down, m.x + ((i + 1) * m.width) / across, m.y + ((j + 1) * m.height) / down), true);
    }
    const half = Math.max(12, Math.floor(side / 6));
    // A rule that runs off the page has no end there.
    for (const [x, y] of ends) if (x > 3 && y > 3 && x < page.cols - 3 && y < page.rows - 3) add(inside(x - half, y - half, x + half, y + half), false);

    for (let y = 0; y < page.rows; y += side) for (let x = 0; x < page.cols; x += side) {
      const cell = inside(x, y, x + side, y + side);
      if (cv.countNonZero(own(ink.roi(rect(cell)))) >= MIN_MASK) cells.push(centre(cell));
    }
  });
  // What looks the same all over the page (boxes to tick, dots, a column of "Yes") is one thing.
  const kinds: { mark: Mark; small: number[] }[] = [];
  for (const mark of marks) {
    const small = thumbnail(cv, soft[2], mark);
    const like = kinds.find(
      ({ mark: k, small: other }) =>
        k.word === mark.word && Math.abs(k.width - mark.width) <= 2 && Math.abs(k.height - mark.height) <= 2 && small.reduce((sum, v, i) => sum + v * other[i]!, 0) >= MAY_BE_SAME && looksLike(cv, soft[2], k, mark),
    );
    if (like) mark.kind = like.mark.kind;
    else kinds.push({ mark, small });
  }
  return { soft, marks, side, cells };
}

/** The print in a box as a few grey levels, so that the sum of the products of two is their correlation. */
function thumbnail(cv: any, page: any, { x, y, width, height }: Mark): number[] {
  return scoped((own) => {
    const small = own(new cv.Mat());
    cv.resize(own(page.roi(new cv.Rect(x, y, width, height))), small, new cv.Size(...THUMB), 0, 0, cv.INTER_AREA);
    const greys = Array.from(small.data as Uint8Array);
    const mean = greys.reduce((a, b) => a + b, 0) / greys.length;
    const length = Math.hypot(...greys.map((v) => v - mean)) || 1;
    return greys.map((v) => (v - mean) / length);
  });
}

/** Whether the print in two boxes of about the same size is the same. */
function looksLike(cv: any, page: any, a: Mark, b: Mark): boolean {
  return scoped((own) => {
    const at = { x: Math.max(0, b.x - 2), y: Math.max(0, b.y - 2) };
    const [right, bottom] = [Math.min(page.cols, b.x + b.width + 4), Math.min(page.rows, b.y + b.height + 4)];
    if (right - at.x < a.width || bottom - at.y < a.height) return false;
    const scores = own(new cv.Mat());
    cv.matchTemplate(own(page.roi(new cv.Rect(at.x, at.y, right - at.x, bottom - at.y))), own(page.roi(new cv.Rect(a.x, a.y, a.width, a.height))), scores, cv.TM_CCOEFF_NORMED, a.mask);
    return bestOf(scores).best >= SAME_PRINT;
  });
}

/** How well a mark matches the warped photo in its place, and at best near it; `undefined` when the photo does not cover it. */
function locate(cv: any, mark: Mark, page: any, warped: any, seen: any): { best: number; inPlace: number } | undefined {
  return scoped((own) => {
    const { x, y, width, height } = mark;
    if (cv.countNonZero(own(seen.roi(new cv.Rect(x, y, width, height)))) < 0.95 * width * height) return undefined;
    const reach = mark.word ? MAX_SHIFT : SEARCH;
    const [left, top] = [Math.max(0, x - reach), Math.max(0, y - reach)];
    const [right, bottom] = [Math.min(warped.cols, x + width + reach), Math.min(warped.rows, y + height + reach)];
    const scores = own(new cv.Mat());
    cv.matchTemplate(own(warped.roi(new cv.Rect(left, top, right - left, bottom - top))), own(page.roi(new cv.Rect(x, y, width, height))), scores, cv.TM_CCOEFF_NORMED, mark.mask);
    return bestOf(scores, MAX_SHIFT, x - left, y - top);
  });
}

/** How dark the ink of a mark is in the warped photo against the paper around it, and the share of it at least `least` darker. */
function inkOf(cv: any, mark: Mark, warped: any, least = 0): { darkness: number; there: number } {
  return scoped((own) => {
    const box = new cv.Rect(mark.x, mark.y, mark.width, mark.height);
    /** The pixels of a region on their own: `clone` keeps those around it. */
    const pixels = (region: any) => {
      const out = own(new cv.Mat());
      region.copyTo(out);
      return out;
    };
    const [grey, ink, mask] = [pixels(own(warped.roi(box))), pixels(mark.ink), pixels(mark.mask)];
    const [paper, print]: [number[], number[]] = [[], []];
    for (let i = 0; i < grey.data.length; i++) {
      if (ink.data[i]) print.push(grey.data[i]);
      else if (mask.data[i]) paper.push(grey.data[i]);
    }
    if (!print.length || !paper.length) return { darkness: 0, there: 0 };
    paper.sort((a, b) => b - a);
    const white = paper[Math.floor(paper.length / 5)]!; // the lighter of it: some is written on
    const drops = print.map((v) => white - v);
    return { darkness: drops.reduce((a, b) => a + b, 0) / drops.length, there: drops.filter((d) => d >= least).length / drops.length };
  });
}

const quantile = (values: number[], q: number): number => (values.length ? [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(q * values.length))]! : 0);

interface Features {
  /** x and y of each, in turn. */
  points: number[];
  /** ORB descriptors, 32 bytes each, one after the other. */
  descriptors: Uint8Array;
}

const BITS = Uint8Array.from({ length: 256 }, (_, i) => i.toString(2).replaceAll('0', '').length);

/**
 * Pairs (index in `a`, index in `b`) of features that look alike, each of `a` compared only with
 * those of `b` within `reach` of it, and taken when it beats its best rival there clearly.
 */
function matchesNear(a: Features, b: Features, reach: number): [number, number][] {
  const cell = (v: number) => Math.floor(v / reach);
  const cells = new Map<string, number[]>();
  for (let j = 0; 2 * j < b.points.length; j++) {
    const key = `${cell(b.points[2 * j]!)},${cell(b.points[2 * j + 1]!)}`;
    const held = cells.get(key);
    if (held) held.push(j);
    else cells.set(key, [j]);
  }
  const pairs: [number, number][] = [];
  for (let i = 0; 2 * i < a.points.length; i++) {
    const [x, y] = [a.points[2 * i]!, a.points[2 * i + 1]!];
    let [best, next, found] = [Infinity, Infinity, -1];
    for (let u = cell(x) - 1; u <= cell(x) + 1; u++) {
      for (let v = cell(y) - 1; v <= cell(y) + 1; v++) {
        for (const j of cells.get(`${u},${v}`) ?? []) {
          if (Math.hypot(b.points[2 * j]! - x, b.points[2 * j + 1]! - y) > reach) continue;
          let distance = 0;
          for (let k = 0; k < 32 && distance < next; k++) distance += BITS[a.descriptors[32 * i + k]! ^ b.descriptors[32 * j + k]!]!;
          if (distance < best) [best, next, found] = [distance, best, j];
          else if (distance < next) next = distance;
        }
      }
    }
    if (next < Infinity && best < RATIO * next) pairs.push([i, found]);
  }
  return pairs;
}

/** A homography from photo to page, with the evidence for it. */
interface Fit extends Pick<Registration, 'matches' | 'inliers' | 'residual'> {
  homography: number[];
}

/** The homography most of the pairs of points agree on (x and y in turn, in photo and in page pixels). */
function fit(cv: any, from: number[], to: number[]): Fit | undefined {
  const matches = from.length / 2;
  if (matches < 4) return undefined;
  return scoped((own) => {
    const mask = own(new cv.Mat());
    const found = own(cv.findHomography(own(cv.matFromArray(matches, 1, cv.CV_32FC2, from)), own(cv.matFromArray(matches, 1, cv.CV_32FC2, to)), cv.USAC_MAGSAC, 3, mask));
    if (found.empty()) return undefined;
    const homography: number[] = Array.from(found.data64F as Float64Array);
    const errors: number[] = [];
    for (let i = 0; i < matches; i++) {
      if (!mask.data[i]) continue;
      const [x, y] = applyHomography(homography, from[2 * i]!, from[2 * i + 1]!);
      errors.push(Math.hypot(x - to[2 * i]!, y - to[2 * i + 1]!));
    }
    errors.sort((x, y) => x - y);
    const inliers = errors.length;
    const at = (q: number) => errors[Math.min(inliers - 1, Math.floor(q * inliers))]!;
    return { homography, matches, inliers, ...(inliers ? { residual: { median: at(0.5), p90: at(0.9) } } : {}) };
  });
}

/** Map `photo` onto `page` (the page rendered at a known resolution, 150 dpi or so). */
export async function registerPhoto(photo: RasterImage, page: RasterImage, options: RegisterOptions = {}): Promise<Registration> {
  const { minInliers = 15, maxResidual = 2.5, minAgreement = 0.85, features = 6000 } = options;
  const channelsOf = [channels(photo), channels(page)];
  if (Math.min(photo.width, photo.height, page.width, page.height) < SMALLEST) return { ok: false, reason: `an image is less than ${SMALLEST} pixels across`, matches: 0, inliers: 0 };
  const cv = options.cv ?? (await loadOpenCv()).cv;
  return scoped((keep) => {
    const gray = (image: RasterImage, n: number) => {
      const source = keep(new cv.Mat(image.height, image.width, n === 4 ? cv.CV_8UC4 : cv.CV_8UC1));
      source.data.set(image.data);
      if (n === 1) return source;
      const out = keep(new cv.Mat());
      cv.cvtColor(source, out, cv.COLOR_RGBA2GRAY);
      return out;
    };
    let shot = gray(photo, channelsOf[0]!);
    const scale = Math.min(1, (PHOTO_SCALE * Math.max(page.width, page.height)) / Math.max(photo.width, photo.height));
    if (scale < 1) {
      const small = keep(new cv.Mat());
      cv.resize(shot, small, new cv.Size(Math.round(photo.width * scale), Math.round(photo.height * scale)), 0, 0, cv.INTER_AREA);
      shot = small;
    }
    const [sx, sy] = [shot.cols / photo.width, shot.rows / photo.height];

    const orb = keep(new cv.ORB(features));
    const none = keep(new cv.Mat());
    const detect = (image: any, own = keep) => {
      const points = own(new cv.KeyPointVector());
      const descriptors = own(new cv.Mat());
      orb.detectAndCompute(image, none, points, descriptors);
      return { points, descriptors };
    };
    const plain = ({ points, descriptors }: ReturnType<typeof detect>): Features => ({
      points: Array.from({ length: points.size() }, (_, i) => points.get(i).pt).flatMap(({ x, y }) => [x, y]),
      descriptors: Uint8Array.from(descriptors.data),
    });
    const a = detect(shot);
    const paper = gray(page, channelsOf[1]!);
    const b = detect(paper);
    const printed = plain(b);
    const from: number[] = [];
    const to: number[] = [];
    if (a.descriptors.rows >= 2 && b.descriptors.rows >= 2) {
      const matcher = keep(new cv.BFMatcher(cv.NORM_HAMMING, false));
      const pairs = keep(new cv.DMatchVectorVector());
      matcher.knnMatch(a.descriptors, b.descriptors, pairs, 2);
      for (let i = 0; i < pairs.size(); i++) {
        const pair = keep(pairs.get(i));
        if (pair.size() < 2) continue;
        const [best, next] = [pair.get(0), pair.get(1)];
        if (best.distance >= RATIO * next.distance) continue;
        const p = a.points.get(best.queryIdx).pt;
        const q = b.points.get(best.trainIdx).pt;
        from.push(p.x / sx, p.y / sy);
        to.push(q.x, q.y);
      }
    }
    const fail = (reason: string, known: Partial<Registration> = {}): Registration => ({ ok: false, reason, matches: from.length / 2, inliers: 0, ...known });
    if (from.length < 8) return fail('too few matching features: is this the right page, in focus?');
    const first = fit(cv, from, to);
    if (!first) return fail('no homography fits the matches');
    /** Why a fit cannot be right, whatever is printed on the page. */
    const flaw = ({ homography, inliers, residual }: Fit): string | undefined => {
      if (inliers < minInliers) return `only ${inliers} features agree on one homography (${minInliers} needed): is this the right page?`;
      if (!residual || residual.median > maxResidual) return `the page does not fit flat: median residual ${residual?.median.toFixed(1)} px (at most ${maxResidual})`;
      return keepsShape(homography, photo) ? undefined : 'the fitted mapping folds or mirrors the photo';
    };
    const wrong = flaw(first);
    if (wrong) return fail(wrong, first);

    const print = printOf(cv, keep, paper);
    const all = keep(new cv.Mat(shot.rows, shot.cols, cv.CV_8UC1, new cv.Scalar(255)));
    /** The photo as `homography` lays it on the page, and what of the page it covers. */
    const layOut = (own: Keep, homography: Homography) => {
      // The same mapping, from the shrunk photo's pixels.
      const toPage = own(cv.matFromArray(3, 3, cv.CV_64F, homography.map((v, i) => (i % 3 === 0 ? v / sx : i % 3 === 1 ? v / sy : v))));
      const size = new cv.Size(page.width, page.height);
      const [warped, seen] = [own(new cv.Mat()), own(new cv.Mat())];
      cv.warpPerspective(shot, warped, toPage, size);
      cv.warpPerspective(all, seen, toPage, size, cv.INTER_NEAREST);
      return { warped, seen };
    };
    /** The blur that makes the page's words most like the photo's: a photo is less sharp than a rendered page. */
    let blurred: any;
    const blurOf = (warped: any, seen: any) => {
      const words = print.marks.filter((m) => m.word);
      const some = words.filter((_, i) => i % Math.ceil(words.length / 60) === 0);
      const fits = print.soft.map((page) => quantile(some.flatMap((m) => locate(cv, m, page, warped, seen)?.inPlace ?? []), 0.75));
      return print.soft[fits.indexOf(Math.max(...fits))];
    };
    /** Each mark that the photo covers: in place, written over (it cannot be told), or neither. */
    const look = (homography: Homography) =>
      scoped((own) => {
        const { warped, seen } = layOut(own, homography);
        blurred ??= blurOf(warped, seen);
        const found = print.marks.flatMap((mark) => {
          const at = locate(cv, mark, blurred, warped, seen);
          return at ? [{ mark, ...at }] : [];
        });
        const bar = SAME_WORD * quantile(found.flatMap((f) => (f.mark.word ? [f.inPlace] : [])), 0.75);
        const agrees = (f: (typeof found)[number]) => (f.mark.word ? f.inPlace >= bar && f.inPlace > 0 : f.inPlace >= MIN_RULE && f.inPlace >= f.best - AS_GOOD);
        const dark = quantile(found.flatMap((f) => (f.mark.word && agrees(f) ? [inkOf(cv, f.mark, warped).darkness] : [])), 0.5);
        return found.map((f) => {
          const there = agrees(f);
          return { mark: f.mark, agrees: there, hidden: !there && f.mark.word && inkOf(cv, f.mark, warped, INK_THERE * dark).there >= HIDDEN };
        });
      });
    /** The inverse mapping, from page to photo. */
    const toPhoto = (homography: Homography): number[] =>
      scoped((own) => {
        const back = own(new cv.Mat());
        cv.invert(own(cv.matFromArray(3, 3, cv.CV_64F, homography)), back, cv.DECOMP_LU);
        return Array.from(back.data64F as Float64Array);
      });
    /** The features matched again in the photo laid straight, each only with those near it. */
    const refit = (homography: Homography, reach: number) =>
      scoped((own) => {
        const straight = plain(detect(layOut(own, homography).warped, own));
        const pairs = matchesNear(straight, printed, reach);
        const inPhoto = toPhoto(homography);
        return fit(cv, pairs.flatMap(([i]) => applyHomography(inPhoto, straight.points[2 * i]!, straight.points[2 * i + 1]!)), pairs.flatMap(([, j]) => printed.points.slice(2 * j, 2 * j + 2)));
      });

    type Look = ReturnType<typeof look>;
    const count = (l: Look) => l.filter((t) => t.agrees).length;
    let [best, seenBy] = [first, look(first.homography)];
    // The ends of rules do not say which fit is better: one that is a whole row off has them in place too.
    const words = (l: Look) => count(l.filter((t) => t.mark.word));
    let reach = count(seenBy) < seenBy.length ? FAR : NEAR;
    for (let round = 0; round < ROUNDS; round++) {
      const next = refit(best.homography, reach);
      const seenNow = next && !flaw(next) ? look(next.homography) : [];
      const gain = words(seenNow) - words(seenBy);
      const better = gain > 0 || (gain === 0 && next !== undefined && next.inliers > best.inliers);
      if (next && better) [best, seenBy] = [next, seenNow];
      if (better && count(seenBy) < seenBy.length) continue;
      if (reach === NEAR) break;
      reach = NEAR;
    }
    const told = seenBy.filter((t) => !t.hidden);
    const texts = told.filter((t) => t.mark.word);
    /** What looks the same all over the page counts once. */
    const byKind = new Map<number, Look>();
    for (const t of texts) byKind.set(t.mark.kind, [...(byKind.get(t.mark.kind) ?? []), t]);
    const share = (l: Look) => (l.length ? count(l) / l.length : 1);
    const ofWords = [...byKind.values()].reduce((sum, l) => sum + share(l), 0) / Math.max(1, byKind.size);
    const agreement = Math.min(ofWords, share(told.filter((t) => !t.mark.word)));
    const checked = { ...best, agreement };
    const inPlace = told.filter((t) => t.agrees);
    const written = seenBy.filter((t) => t.mark.word);
    if (written.length - texts.length > MAX_HIDDEN * written.length) return fail('too much of the printed text is written over, or blurred, to check the fit', checked);
    if (byKind.size < MIN_WORDS) return fail('too little of the printed text is in the photo to check the fit', checked);
    if (agreement < minAgreement)
      return fail(`only ${Math.round(agreement * 100)}% of the printed page is where the fit puts it: another page or version, or a curled page`, checked);
    const apart = (a: [number, number], b: [number, number]) => Math.hypot(a[0] - b[0], a[1] - b[1]);
    // A few other words here and there are the same form filled otherwise; together, they are another version.
    for (const t of written) {
      if (t.agrees) continue;
      const at = centre(t.mark);
      const near = [...written].sort((a, b) => apart(centre(a.mark), at) - apart(centre(b.mark), at));
      const some = near.filter((a, i) => near.findIndex((b) => b.mark.kind === a.mark.kind) === i).slice(0, NEAREST);
      if (some.reduce((odd, a) => odd + (a.agrees ? 0 : a.hidden ? MAYBE_ODD : 1), 0) > MAX_ODD) return fail(`the words around (${Math.round(at[0])}, ${Math.round(at[1])}) on the page are not those in the photo: another version?`, checked);
    }
    const covered = print.cells.filter(([x, y]) => {
      const [u, v] = applyHomography(toPhoto(best.homography), x, y);
      return u >= 0 && v >= 0 && u < photo.width && v < photo.height;
    });
    const unsure = covered.find((c) => !inPlace.some((t) => apart(centre(t.mark), c) <= REACH * print.side));
    if (unsure) return fail(`nothing printed near (${Math.round(unsure[0])}, ${Math.round(unsure[1])}) on the page can be checked against the photo`, checked);
    return { ok: true, ...checked };
  });
}
