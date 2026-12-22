// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `registerPhoto`: map a photo of a printed page onto the rendered page (features, then a robust
 * homography), and say how well it fits, so a poor registration is never trusted silently. With
 * it, a mark seen in the photo becomes a box in page fractions, the form `TargetInput.box` takes.
 *
 * OpenCV does the work (opencv.js, an optional peer dependency; the `cv` seam takes any build with
 * ORB and `findHomography`), so the same code runs in a browser and in Node. Images are plain
 * `{data, width, height}` (RGBA, as a canvas `ImageData`, or one grey byte per pixel): decoding
 * files and rendering the PDF are the caller's job.
 *
 * A homography models a flat page seen at an angle. A curled or folded page fits badly, which
 * shows in the residual.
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
  /** Feature matches that passed the ratio test, and those the homography explains. */
  matches: number;
  inliers: number;
  /** Distance, in page pixels, between each inlier's mapped point and its match. */
  residual?: { median: number; p90: number };
}

export interface RegisterOptions {
  /** An initialised opencv.js module; default: `@techstark/opencv-js`, loaded on first use. */
  cv?: any;
  /** Fewer inliers than this is not a registration (default 25). */
  minInliers?: number;
  /** A median residual above this, in page pixels, is not trusted (default 2.5: about a quarter of the x-height of 10 pt text at 150 dpi). */
  maxResidual?: number;
  /** ORB features to detect in each image (default 6000). */
  features?: number;
}

let loading: Promise<{ cv: any }> | undefined;

/** The default opencv.js, initialised. Wrapped in an object: the module has a `then`, which `await` would follow. */
function loadOpenCv(): Promise<{ cv: any }> {
  return (loading ??= (async () => {
    let mod: any;
    try {
      mod = await import('@techstark/opencv-js');
    } catch {
      throw new Error('registerPhoto needs opencv.js: `npm install @techstark/opencv-js`, or pass `cv`');
    }
    let cv = mod.default ?? mod;
    if (cv instanceof Promise) cv = await cv;
    else if (!cv.Mat) await new Promise<void>((resolve) => (cv.onRuntimeInitialized = resolve));
    return { cv };
  })());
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

/** Map `photo` onto `page` (the page rendered at a known resolution, 150 dpi or so). */
export async function registerPhoto(photo: RasterImage, page: RasterImage, options: RegisterOptions = {}): Promise<Registration> {
  const { minInliers = 25, maxResidual = 2.5, features = 6000 } = options;
  const channelsOf = [channels(photo), channels(page)];
  const cv = options.cv ?? (await loadOpenCv()).cv;
  const owned: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(m: T): T => (owned.push(m), m);
  try {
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
    const detect = (image: any) => {
      const points = keep(new cv.KeyPointVector());
      const descriptors = keep(new cv.Mat());
      orb.detectAndCompute(image, none, points, descriptors);
      return { points, descriptors };
    };
    const a = detect(shot);
    const b = detect(gray(page, channelsOf[1]!));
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
    const matches = from.length / 2;
    const fail = (reason: string, extra: Partial<Registration> = {}): Registration => ({ ok: false, reason, matches, inliers: 0, ...extra });
    if (matches < 4) return fail('too few matching features: is this the right page, in focus?');

    const src = keep(cv.matFromArray(matches, 1, cv.CV_32FC2, from));
    const dst = keep(cv.matFromArray(matches, 1, cv.CV_32FC2, to));
    const mask = keep(new cv.Mat());
    const found = keep(cv.findHomography(src, dst, cv.USAC_MAGSAC, 3, mask));
    if (found.empty()) return fail('no homography fits the matches');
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
    const residual = inliers ? { median: at(0.5), p90: at(0.9) } : undefined;
    const rest = { homography, inliers, ...(residual ? { residual } : {}) };
    if (inliers < minInliers) return fail(`only ${inliers} features agree on one homography (${minInliers} needed): is this the right page?`, rest);
    if (!residual || residual.median > maxResidual) return fail(`the page does not fit flat: median residual ${residual?.median.toFixed(1)} px (at most ${maxResidual})`, rest);
    if (!keepsShape(homography, photo)) return fail('the fitted mapping folds or mirrors the photo', rest);
    return { ok: true, matches, ...rest };
  } finally {
    for (const m of owned) m.delete();
  }
}
