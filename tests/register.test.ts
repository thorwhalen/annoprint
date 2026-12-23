import { describe, expect, it } from 'vitest';
import { applyHomography, photoBoxToPage, registerPhoto, type Homography, type RasterImage } from '../src/register';

// Synthetic only: a "page" of random word-like blocks, and a "photo" made by warping it with a known homography.
const W = 600;
const H = 800;

function random(seed: number) {
  return () => ((seed = (seed * 48271) % 2147483647) / 2147483647);
}

function page(seed: number): RasterImage {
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
function invert([a, b, c, d, e, f, g, h, i]: number[]): number[] {
  const A = e! * i! - f! * h!;
  const B = f! * g! - d! * i!;
  const C = d! * h! - e! * g!;
  const det = a! * A + b! * B + c! * C;
  return [A, c! * h! - b! * i!, b! * f! - c! * e!, B, a! * i! - c! * g!, c! * d! - a! * f!, C, b! * g! - a! * h!, a! * e! - b! * d!].map((v) => v / det);
}

// Page pixels to photo pixels: turned a little, seen at an angle, larger, off centre.
const TRUE: number[] = [1.5, 0.12, 130, -0.1, 1.5, 180, 0.00006, 0.00004, 1];
const PHOTO = { width: 1200, height: 1600 };

function photograph(source: RasterImage, h: Homography = TRUE): RasterImage {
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

const rgba = ({ data, width, height }: RasterImage): RasterImage => {
  const out = new Uint8Array(data.length * 4).fill(255);
  data.forEach((v, i) => out.fill(v, i * 4, i * 4 + 3));
  return { data: out, width, height };
};

describe('registerPhoto', () => {
  const original = page(3);
  const shot = photograph(original);

  it('maps the photo back onto the page within two pixels, and says how well it fits', async () => {
    const r = await registerPhoto(rgba(shot), original);
    expect(r.ok, r.reason).toBe(true);
    expect(r.residual!.median).toBeLessThan(2);
    for (const [u, v] of [[0, 0], [W, 0], [W, H], [0, H], [W / 2, H / 2]] as const) {
      const [x, y] = applyHomography(TRUE, u, v);
      const [bu, bv] = applyHomography(r.homography!, x, y);
      expect(Math.hypot(bu - u, bv - v)).toBeLessThan(2);
    }
  });

  it('refuses a photo of another page, and a blank one', async () => {
    const other = await registerPhoto(shot, page(11));
    expect(other.ok).toBe(false);
    expect(other.reason).toBeTruthy();
    const blank = await registerPhoto({ data: new Uint8Array(W * H).fill(200), width: W, height: H }, original);
    expect(blank).toMatchObject({ ok: false, inliers: 0 });
  });

  /** `source` with the rows from `from` down replaced by those of `other`, or moved down by `shift`. */
  const edited = (source: RasterImage, from: number, other?: RasterImage, shift = 0): RasterImage => {
    const data = Uint8Array.from(source.data);
    for (let y = from; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = other ? other.data[y * W + x]! : y - shift < from ? 245 : source.data[(y - shift) * W + x]!;
    return { data, width: W, height: H };
  };

  it('refuses a page with the same header and another body, and a version with lines inserted', async () => {
    for (const wrong of [edited(original, 240, page(11)), edited(original, 400, undefined, 42)]) {
      const r = await registerPhoto(shot, wrong);
      expect(r.ok, `agreement ${r.agreement}`).toBe(false);
    }
  });

  it('refuses a curled page', async () => {
    const data = Uint8Array.from(original.data);
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) data[y * W + x] = original.data[Math.max(0, Math.min(H - 1, Math.round(y - 20 * Math.sin((Math.PI * x) / W)))) * W + x]!;
    const r = await registerPhoto(photograph({ data, width: W, height: H }), original);
    expect(r.ok, `agreement ${r.agreement}`).toBe(false);
  });

  it('takes an upside-down photo, and one of part of the page', async () => {
    const turned = { ...shot, data: Uint8Array.from(shot.data).reverse() };
    expect((await registerPhoto(turned, original)).ok).toBe(true);
    const half = { width: PHOTO.width, height: 900, data: shot.data.slice(0, PHOTO.width * 900) };
    const part = await registerPhoto(half, original);
    expect(part.ok, part.reason).toBe(true);
  });

  it('refuses a fit whose residual is above the bar', async () => {
    const r = await registerPhoto(shot, original, { maxResidual: 0.0001 });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/residual/);
  });

  it('refuses an image whose bytes do not match its size', async () => {
    await expect(registerPhoto({ data: new Uint8Array(10), width: 4, height: 4 }, original)).rejects.toThrow(/1 or 4 bytes/);
  });
});

/** A heading, then rows to fill in: a short label and a line to write on. The heading and the labels each from their own seed. */
function form(heading: number, labels: number, pitch = 36): RasterImage {
  const data = new Uint8Array(W * H).fill(245);
  const words = (r: () => number, x: number, y: number, right: number) => {
    while (x < right - 30) {
      for (let l = 2 + Math.floor(r() * 7); l > 0; l--, x += 6) for (let i = 0; i < 5; i++) for (let j = 0; j < 7; j++) if (r() < 0.5) data[(y + j) * W + x + i] = 20;
      x += 8;
    }
  };
  const [h, l] = [random(heading), random(labels)];
  for (let y = 40; y < 96; y += 14) words(h, 40, y, W - 40);
  for (let y = 140; y < H - 40; y += pitch) {
    words(l, 40, y - 9, 40 + 60 + Math.floor(l() * 80));
    for (let x = 40; x < W - 40; x++) data[y * W + x] = 60;
  }
  return { data, width: W, height: H };
}

/** Pen strokes over the lines. */
function filled(source: RasterImage, seed: number): RasterImage {
  const data = Uint8Array.from(source.data);
  const r = random(seed);
  for (let n = 0; n < 12; n++) {
    const [x, y] = [200 + Math.floor(r() * 160), 130 + 36 * Math.floor(r() * 17)];
    for (let t = 0; t < 900; t++) {
      const [u, v] = [x + Math.floor(t / 6), y + Math.round(7 * Math.sin(t / 25) * Math.cos(t / 61))];
      for (const d of [0, 1]) data[(v + d) * W + u] = 40;
    }
  }
  return { ...source, data };
}

describe('registerPhoto, on a form that is mostly ruled lines', () => {
  const original = form(3, 5);

  it('takes the right one, blank or written on', async () => {
    for (const source of [original, filled(original, 9)]) {
      const r = await registerPhoto(photograph(source), original);
      expect(r.ok, r.reason).toBe(true);
      for (const [u, v] of [[0, 0], [W, 0], [W, H], [0, H], [W / 2, H / 2]] as const) {
        const [bu, bv] = applyHomography(r.homography!, ...applyHomography(TRUE, u, v));
        expect(Math.hypot(bu - u, bv - v)).toBeLessThan(4);
      }
    }
  });

  it('refuses another one ruled the same: other labels under the same heading, or other words everywhere', async () => {
    const shot = photograph(original);
    for (const wrong of [form(3, 8), form(4, 8)]) {
      const r = await registerPhoto(shot, wrong);
      expect(r.ok, `agreement ${r.agreement}`).toBe(false);
    }
  });

  it('refuses one that differs only in the line at its foot', async () => {
    const sheet = (foot: number): RasterImage => {
      const data = Uint8Array.from(form(3, 5).data);
      data.fill(245, 100 * W, H * W);
      for (let y = 140; y < H - 60; y += 26) data.fill(60, y * W + 40, y * W + W - 40);
      const words = page(foot).data; // its lines from 740 down
      data.set(words.subarray(740 * W), 740 * W);
      return { data, width: W, height: H };
    };
    const r = await registerPhoto(photograph(sheet(21)), sheet(22));
    expect(r.ok, `agreement ${r.agreement}`).toBe(false);
  });

  it('refuses a version whose rows are one further down', async () => {
    const data = Uint8Array.from(original.data);
    for (let y = 300; y < H; y++) for (let x = 0; x < W; x++) data[y * W + x] = y < 336 ? 245 : original.data[(y - 36) * W + x]!;
    const r = await registerPhoto(photograph(original), { ...original, data });
    expect(r.ok, `agreement ${r.agreement}`).toBe(false);
  });
});

it('turns a box in photo pixels into page fractions', () => {
  const half: Homography = [0.5, 0, 0, 0, 0.5, 0, 0, 0, 1];
  expect(photoBoxToPage(half, { x: 100, y: 200, w: 200, h: 100 }, { width: 500, height: 1000 })).toEqual({ x: 0.1, y: 0.1, w: 0.2, h: 0.05 });
});
