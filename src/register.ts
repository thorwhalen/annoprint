// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `registerPhoto`: map a photo of a printed page onto the rendered page (features, then a robust
 * homography), check the warped photo against the page tile by tile, and say how well it fits, so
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
 * same header, or an edited version of the page fits only in places, which the tile check refuses.
 * A page that differs in a few characters (the same form filled with other numbers) passes: `ok`
 * says where things are, not that this is the version that was printed.
 *
 * On a form or a table most print is rules, which look alike from row to row. So the first features
 * found may all be in the heading: they are matched again in the photo laid straight, each only with
 * those near it. And the page's text is checked apart from its rules, which another page may share.
 */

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
  /** The share of the page's printed tiles, among those in the photo, that the warped photo matches in place; of those with text alone when that is less. */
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

const RATIO = 0.8;
/** The photo is shrunk towards the page's size: features then match across a similar scale, and it is much faster. */
const PHOTO_SCALE = 1.25;

/** The tiles that refine and check the fit: this many across the page's width, and how far (page pixels) each is looked for. */
const TILES_ACROSS = 8;
const SEARCH = 12;
/** A tile this far off, or less, is in place. */
const MAX_SHIFT = 4;
const MIN_CORRELATION = 0.5;
/** The same for rules, which what is written over them hides more easily. */
const MIN_RULES = 0.3;
/** A place that scores this much below the best is not as good: a rule alone scores the same all along itself. */
const AS_GOOD = 0.05;
/** Print whose grey levels, with the paper just around it, vary less than this is not compared. */
const MIN_INK = 20;
/** Fewer pixels than this to compare is no evidence. */
const MIN_MASK = 100;
const MIN_TILES = 3;
/** The paper around the print that is compared with it, in page pixels. */
const MARGIN = 3;
/** How far (page pixels) from where the fit puts it a feature is matched again: far while that helps, then near. */
const [FAR, NEAR] = [48, 16];
/** Rounds of matching again, at most. Each reaches further from where the first features were. */
const ROUNDS = 5;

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

/** A square of the page that holds print, and which of its pixels to compare. */
interface Tile {
  x: number;
  y: number;
  /** Whether it is compared on its text (its rules left out), which fits in one place only. */
  text: boolean;
  print: any;
  mask: any;
}

/**
 * The page's tiles that hold print. Rules (long straight lines) are told apart from text: a form or
 * a table is mostly rules, which look alike from row to row and from page to page.
 */
function tilesOf(cv: any, keep: Keep, page: any): { side: number; tiles: Tile[] } {
  const side = Math.max(16, Math.floor(page.cols / TILES_ACROSS));
  const [text, rules] = scoped((own) => {
    const ink = own(new cv.Mat());
    cv.adaptiveThreshold(page, ink, 255, cv.ADAPTIVE_THRESH_MEAN_C, cv.THRESH_BINARY_INV, 2 * Math.floor(side / 4) + 1, 15);
    const lines = keep(new cv.Mat(page.rows, page.cols, cv.CV_8UC1, new cv.Scalar(0)));
    for (const [w, h] of [[Math.floor(side / 2), 1], [1, Math.floor(side / 2)]]) {
      const found = own(new cv.Mat());
      cv.morphologyEx(ink, found, cv.MORPH_OPEN, own(cv.Mat.ones(h!, w!, cv.CV_8U)));
      cv.bitwise_or(lines, found, lines);
    }
    const around = (m: any, by: number) => {
      const out = keep(new cv.Mat());
      cv.dilate(m, out, own(cv.Mat.ones(2 * by + 1, 2 * by + 1, cv.CV_8U)));
      return out;
    };
    const wide = around(lines, 1);
    const rest = own(new cv.Mat());
    cv.subtract(ink, wide, rest);
    const near = around(rest, MARGIN);
    cv.subtract(near, wide, near);
    return [near, around(lines, MARGIN)];
  });
  const tiles: Tile[] = [];
  // To the very edge (the last ones overlap): a line at the foot may be all that tells two pages apart.
  const starts = (length: number) => Array.from({ length: Math.ceil(length / side) }, (_, i) => Math.max(0, Math.min(i * side, length - side)));
  for (const y of starts(page.rows)) {
    for (const x of starts(page.cols)) {
      const square = new cv.Rect(x, y, side, side);
      const print = keep(page.roi(square));
      for (const [mask, isText] of [[keep(text.roi(square)), true], [keep(rules.roi(square)), false]] as const) {
        const spread = scoped((own) => {
          const [mean, deviation] = [own(new cv.Mat()), own(new cv.Mat())];
          cv.meanStdDev(print, mean, deviation, mask);
          return deviation.data64F[0];
        });
        if (cv.countNonZero(mask) < MIN_MASK || spread < MIN_INK) continue;
        tiles.push({ x, y, text: isText, print, mask });
        break;
      }
    }
  }
  return { side, tiles };
}

/** How well a tile's print matches the warped photo: at the best place, and at the best one within `MAX_SHIFT` of its own. */
function locate(cv: any, tile: Tile, side: number, warped: any, seen: any): { best: number; inPlace: number } | undefined {
  return scoped((own) => {
    const covered = own(seen.roi(new cv.Rect(tile.x, tile.y, side, side)));
    if (cv.countNonZero(covered) < 0.95 * side * side) return undefined;
    const [left, top] = [Math.max(0, tile.x - SEARCH), Math.max(0, tile.y - SEARCH)];
    const right = Math.min(warped.cols, tile.x + side + SEARCH);
    const bottom = Math.min(warped.rows, tile.y + side + SEARCH);
    const around = own(warped.roi(new cv.Rect(left, top, right - left, bottom - top)));
    const scores = own(new cv.Mat());
    cv.matchTemplate(around, tile.print, scores, cv.TM_CCOEFF_NORMED, tile.mask);
    let [best, inPlace] = [-1, -1];
    for (let j = 0; j < scores.rows; j++) {
      for (let i = 0; i < scores.cols; i++) {
        const score = scores.data32F[j * scores.cols + i];
        if (!(score <= 1.001)) continue; // a flat patch divides by zero
        best = Math.max(best, score);
        if (Math.hypot(left + i - tile.x, top + j - tile.y) <= MAX_SHIFT) inPlace = Math.max(inPlace, score);
      }
    }
    return { best, inPlace };
  });
}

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

    const { side, tiles } = tilesOf(cv, keep, paper);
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
    /** Each tile that the photo covers, and whether its print is where the fit puts it. */
    const look = (homography: Homography) =>
      scoped((own) => {
        const { warped, seen } = layOut(own, homography);
        return tiles.flatMap((tile) => {
          const at = locate(cv, tile, side, warped, seen);
          return at ? [{ text: tile.text, agrees: at.inPlace >= (tile.text ? MIN_CORRELATION : MIN_RULES) && at.inPlace >= at.best - AS_GOOD }] : [];
        });
      });
    /** The features matched again in the photo laid straight, each only with those near it. */
    const refit = (homography: Homography, reach: number) =>
      scoped((own) => {
        const back = own(new cv.Mat());
        cv.invert(own(cv.matFromArray(3, 3, cv.CV_64F, homography)), back, cv.DECOMP_LU);
        const straight = plain(detect(layOut(own, homography).warped, own));
        const pairs = matchesNear(straight, printed, reach);
        const inPhoto = Array.from(back.data64F as Float64Array);
        return fit(cv, pairs.flatMap(([i]) => applyHomography(inPhoto, straight.points[2 * i]!, straight.points[2 * i + 1]!)), pairs.flatMap(([, j]) => printed.points.slice(2 * j, 2 * j + 2)));
      });

    type Look = ReturnType<typeof look>;
    const count = (l: Look) => l.filter((t) => t.agrees).length;
    let [best, seenBy] = [first, look(first.homography)];
    // The features may all be in one part of the page (a form's heading: its rows look alike), and
    // the fit is then off elsewhere. In the photo it lays straight, each has few rivals nearby.
    let reach = FAR;
    for (let round = 0; round < ROUNDS && count(seenBy) < seenBy.length; round++) {
      const next = refit(best.homography, reach);
      const seenNow = next && !flaw(next) ? look(next.homography) : [];
      const gain = count(seenNow) - count(seenBy);
      if (next && gain >= 0) [best, seenBy] = [next, seenNow];
      if (gain > 0) continue;
      if (reach === NEAR) break;
      reach = NEAR;
    }
    const share = (l: Look) => (l.length ? count(l) / l.length : 0);
    const texts = seenBy.filter((t) => t.text);
    // Both: rules alone do not tell one page from another, and text alone does not say its rows are ruled the same.
    const agreement = Math.min(share(seenBy), share(texts));
    const checked = { ...best, agreement };
    if (texts.length < MIN_TILES) return fail('too little of the printed text is in the photo to check the fit', checked);
    if (agreement < minAgreement)
      return fail(`only ${Math.round(agreement * 100)}% of the printed page is where the fit puts it: another page or version, or a curled page`, checked);
    return { ok: true, ...checked };
  });
}
