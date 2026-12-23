import { describe, expect, it } from 'vitest';
import { applyHomography, inkMask, invertHomography, registerPhoto, type InkOptions, type RasterImage } from '../src/register';
import { H, PHOTO, TRUE, W, page, random } from './synthetic';

// Synthetic only: a page of word-like blocks, pen strokes drawn on it in colour, and a colour "photo" of that.
type Colour = readonly [number, number, number];
const [BLUE, RED, GREEN, BLACK]: [Colour, Colour, Colour, Colour] = [[35, 60, 190], [200, 40, 45], [30, 140, 60], [30, 30, 32]];

const coloured = (grey: RasterImage): RasterImage => {
  const data = new Uint8Array(4 * W * H).fill(255);
  grey.data.forEach((v, i) => data.fill(v, 4 * i, 4 * i + 3));
  return { data, width: W, height: H };
};

/** Strokes 2 to 3 pixels wide through the given points; also which pixels they cover. */
function draw(sheet: RasterImage, lines: [number, number][][], colour: Colour, thick = 3) {
  const data = Uint8Array.from(sheet.data);
  const drawn = new Uint8Array(W * H);
  for (const line of lines)
    for (let n = 1; n < line.length; n++) {
      const [[a, b], [c, d]] = [line[n - 1]!, line[n]!];
      const steps = 2 * Math.ceil(Math.hypot(c - a, d - b));
      for (let s = 0; s <= steps; s++)
        for (let v = 0; v < thick; v++)
          for (let u = 0; u < thick; u++) {
            const i = Math.round(b + ((d - b) * s) / steps + v) * W + Math.round(a + ((c - a) * s) / steps + u);
            drawn[i] = 1;
          }
    }
  drawn.forEach((v, i) => v && [0, 1, 2].forEach((c) => (data[4 * i + c] = Math.min(data[4 * i + c]!, colour[c]!))));
  return { sheet: { ...sheet, data }, drawn };
}

/** A photo in colour, under light of a colour, with a shadow over one side (its edge a little soft, as shadows have) and noise. */
function shoot(source: RasterImage, { light = [1, 1, 1] as Colour, noise = 10 } = {}): RasterImage {
  const back = invertHomography(TRUE);
  const data = new Uint8Array(4 * PHOTO.width * PHOTO.height).fill(255);
  const r = random(7);
  for (let y = 0; y < PHOTO.height; y++)
    for (let x = 0; x < PHOTO.width; x++) {
      const [u, v] = applyHomography(back, x, y);
      const on = u >= 0 && v >= 0 && u < W - 1 && v < H - 1;
      const [i, j] = [Math.floor(u), Math.floor(v)];
      const [fu, fv] = [u - i, v - j];
      const shade = (0.95 - (0.25 * x) / PHOTO.width) * (1 - 0.4 * Math.max(0, Math.min(1, (x + y / 2 - 1490) / 20)));
      for (let c = 0; c < 3; c++) {
        const at = (du: number, dv: number) => source.data[4 * ((j + dv) * W + i + du) + c]!;
        const value = on ? at(0, 0) * (1 - fu) * (1 - fv) + at(1, 0) * fu * (1 - fv) + at(0, 1) * (1 - fu) * fv + at(1, 1) * fu * fv : [120, 85, 60][c]!;
        data[4 * (y * PHOTO.width + x) + c] = Math.max(0, Math.min(255, value * shade * light[c]! + (r() - 0.5) * noise));
      }
    }
  return { data, ...PHOTO };
}

const known = { ok: true, homography: invertHomography(TRUE) };
/** A fit that is that many page pixels off, each way. */
const off = (by: number) => {
  const [g, h, i] = known.homography.slice(6) as [number, number, number];
  return { ok: true, homography: known.homography.map((v, n) => (n < 6 ? v + by * [g, h, i][n % 3]! : v)) };
};
const plain = coloured(page(3));
/** An underline, a strike through words, a circle and a tick in the margin. */
const MARKS: [number, number][][] = [
  [[60, 91], [240, 93]],
  [[300, 200], [460, 203]],
  Array.from({ length: 41 }, (_, n) => [200 + 60 * Math.cos((n * Math.PI) / 20), 400 + 22 * Math.sin((n * Math.PI) / 20)]),
  [[14, 600], [20, 612], [32, 585]],
];

/** The share of the ink found, and the share of what was found that is ink, each within two pixels. */
function score(mask: Uint8Array, drawn: Uint8Array) {
  const close = (m: Uint8Array, i: number) => {
    for (let v = -2; v <= 2; v++) for (let u = -2; u <= 2; u++) if (m[i + v * W + u]) return true;
    return false;
  };
  const share = (a: Uint8Array, b: Uint8Array) => {
    let [all, met] = [0, 0];
    a.forEach((v, i) => v && (all++, close(b, i) && met++));
    return all ? met / all : 1;
  };
  return { found: share(drawn, mask), right: share(mask, drawn) };
}
const count = (m: Uint8Array) => m.reduce((sum, v) => sum + v, 0);

/** Red shifted by half a photo pixel to one side, blue to the other, as a lens does. */
const fringed = (photo: RasterImage): RasterImage => {
  const data = Uint8Array.from(photo.data);
  for (let i = 4; i < data.length - 4; i += 4) (data[i] = (photo.data[i]! + photo.data[i + 4]!) / 2), (data[i + 2] = (photo.data[i + 2]! + photo.data[i - 2]!) / 2);
  return { ...photo, data };
};

/** The page with blocks `[x, y, width, height]` of a colour, over which its print stays. */
const blocks = (colour: Colour, areas: number[][]): RasterImage => {
  const data = Uint8Array.from(plain.data);
  for (const [a, b, w, h] of areas as [number, number, number, number][])
    for (let y = b; y < b + h; y++) for (let x = a; x < a + w; x++) for (let c = 0; c < 3; c++) data[4 * (y * W + x) + c] = Math.min(data[4 * (y * W + x) + c]!, colour[c]!);
  return { ...plain, data };
};

describe('inkMask', { timeout: 30_000 }, () => {
  it.each([['blue', BLUE], ['red', RED], ['green', GREEN]] as const)('finds what a %s pen drew, over the print too, in warm light and shadow', (_, colour) => {
    const { sheet, drawn } = draw(plain, MARKS, colour);
    const r = inkMask(shoot(sheet, { light: [1, 0.9, 0.72] }), plain, known);
    const { found, right } = score(r.mask, drawn);
    expect(found).toBeGreaterThan(0.97);
    expect(right).toBeGreaterThan(0.97);
    expect(r).toMatchObject({ width: W, height: H });
    expect(r.covered).toBeGreaterThan(0.95);
  });

  it('finds a strike along its whole length, letters and all', () => {
    const { sheet } = draw(plain, [[[300, 200], [460, 203]]], BLUE);
    const { mask } = inkMask(shoot(sheet), plain, known);
    let columns = 0;
    for (let x = 302; x < 460; x++) if ([-1, 0, 1, 2, 3, 4, 5].some((d) => mask[(200 + d) * W + x])) columns++;
    expect(columns / 158).toBeGreaterThan(0.97);
  });

  it('finds nothing on a page nobody wrote on, nor a black pen', () => {
    expect(count(inkMask(shoot(plain, { noise: 30 }), plain, known).mask)).toBe(0);
    expect(count(inkMask(shoot(draw(plain, MARKS, BLACK).sheet), plain, known).mask)).toBe(0);
  });

  it.each([['bright', 0.35], ['pale', 0.6]])('takes a %s highlighter over a whole paragraph for ink, not for yellow light', (_, left) => {
    const data = Uint8Array.from(plain.data);
    const drawn = new Uint8Array(W * H);
    for (let y = 250; y < 330; y++) for (let x = 60; x < 500; x++) (data[4 * (y * W + x) + 2]! *= left), (drawn[y * W + x] = 1);
    const r = inkMask(shoot({ ...plain, data }), plain, known);
    expect(score(r.mask, drawn).right).toBeGreaterThan(0.97);
    const paper = [...drawn.keys()].filter((i) => drawn[i] && plain.data[4 * i]! > 200);
    expect(paper.filter((i) => r.mask[i]).length / paper.length).toBeGreaterThan(0.95);
  });

  it('leaves out what is coloured on the page, and keeps a pen of another colour over it', () => {
    const band = { ...plain, data: Uint8Array.from(plain.data) };
    for (let y = 300; y < 330; y++) for (let x = 40; x < 560; x++) for (let c = 0; c < 3; c++) band.data[4 * (y * W + x) + c] = [120, 150, 225][c]!;
    expect(count(inkMask(shoot(band), band, known).mask)).toBe(0);
    const { sheet, drawn } = draw(band, [[[100, 290], [180, 340]]], RED);
    const { found, right } = score(inkMask(shoot(sheet), band, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.9);
  });

  it('keeps one pen of two when told its colour', () => {
    const first = draw(plain, MARKS.slice(0, 2), BLUE);
    const both = draw(first.sheet, MARKS.slice(2), RED);
    const of = (options: InkOptions) => inkMask(shoot(both.sheet), plain, known, options).mask;
    for (const [pen, drawn] of [[BLUE, first.drawn], [RED, both.drawn]] as const) {
      const { found, right } = score(of({ pen }), drawn);
      expect(Math.min(found, right)).toBeGreaterThan(0.97);
    }
    expect(count(of({}))).toBeGreaterThan(count(of({ pen: BLUE })) + 100);
  });

  it('works on tinted paper', () => {
    const cream = { ...plain, data: plain.data.map((v, i) => (i % 4 === 3 ? 255 : (v * [1, 0.95, 0.78, 1][i % 4]!))) };
    const { sheet, drawn } = draw(cream, MARKS, BLUE);
    const { found, right } = score(inkMask(shoot(sheet), cream, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.95);
    expect(count(inkMask(shoot(cream), cream, known).mask)).toBe(0);
  });

  it('finds a thin line of a dark blue pen', () => {
    const { sheet, drawn } = draw(plain, [MARKS[0]!, MARKS[3]!], [25, 35, 95], 2);
    const { found, right } = score(inkMask(shoot(sheet), plain, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.9);
  });

  it('keeps ink over text that is drawn for the subpixels of a screen, whose edges are coloured', () => {
    const screen = { ...plain, data: Uint8Array.from(plain.data) };
    for (let i = 4; i < screen.data.length - 4; i += 4) (screen.data[i] = (2 * plain.data[i]! + plain.data[i - 4]!) / 3), (screen.data[i + 2] = (2 * plain.data[i + 2]! + plain.data[i + 6]!) / 3);
    const { sheet, drawn } = draw(screen, MARKS, BLUE);
    const { found, right } = score(inkMask(shoot(sheet), screen, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.9);
  });

  it('does not take a shadow for ink, when the light in it is of another colour', () => {
    const photo = shoot(draw(plain, MARKS, RED).sheet);
    const { drawn } = draw(plain, MARKS, RED);
    for (let y = 0; y < PHOTO.height; y++) for (let x = 0; x < 600; x++) for (let c = 0; c < 3; c++) photo.data[4 * (y * PHOTO.width + x) + c]! *= 1 - [0.5, 0.42, 0.3][c]! * Math.min(1, (600 - x) / 20);
    const { found, right } = score(inkMask(photo, plain, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.95);
  });

  it('does not take a reflection for ink: it adds light, and ink only takes it away', () => {
    const photo = shoot(plain, { light: [1, 0.8, 0.5] });
    for (let y = 700; y < 1100; y++) for (let x = 400; x < 1000; x++) for (let c = 0, i = 4 * (y * PHOTO.width + x); c < 3; c++) photo.data[i + c] = Math.min(255, photo.data[i + c]! + 60);
    expect(count(inkMask(photo, plain, known).mask)).toBe(0);
  });

  it.each([
    ['a pale colour, printed stronger', [212, 222, 238], [180, 205, 238]],
    ['red, printed a little towards orange', [225, 120, 125], [225, 126, 119]],
  ])('leaves out what is coloured on the page: %s', (_, drawn, printed) => {
    const band = (colour: number[]): RasterImage => {
      const data = Uint8Array.from(plain.data);
      for (let y = 300; y < 330; y++) for (let x = 40; x < 560; x++) for (let c = 0; c < 3; c++) data[4 * (y * W + x) + c] = colour[c]!;
      return { ...plain, data };
    };
    expect(count(inkMask(shoot(band(printed)), band(drawn), known).mask)).toBe(0);
  });

  it('says how much of the page is in the photo, and nothing about the rest', () => {
    const { sheet } = draw(plain, MARKS, BLUE);
    const whole = shoot(sheet);
    const top = { ...whole, height: 700, data: whole.data.slice(0, 4 * PHOTO.width * 700) };
    const r = inkMask(top, plain, known);
    expect(r.covered).toBeGreaterThan(0.3);
    expect(r.covered).toBeLessThan(0.6);
    expect(count(r.mask.subarray(500 * W))).toBe(0);
    expect(count(r.mask.subarray(0, 300 * W))).toBeGreaterThan(300);
  });

  it('does not take the coloured fringe that a lens gives black print for ink', () => {
    expect(count(inkMask(fringed(shoot(plain)), plain, known).mask)).toBeLessThan(30);
    const { sheet, drawn } = draw(plain, MARKS, BLUE);
    const { found, right } = score(inkMask(fringed(shoot(sheet)), plain, known).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.95);
  });

  it('does not take the fringe of large bold type for ink', () => {
    // stems 6 pixels wide, as at 18 points
    const bold = blocks([10, 10, 10], Array.from({ length: 24 }, (_, n) => [60 + 16 * n, 300 + 40 * (n % 2), 6, 27]));
    expect(count(inkMask(fringed(shoot(bold)), bold, known).mask)).toBeLessThan(30);
  });

  it('leaves out a pale tint that is nearly the paper, printed a little stronger', () => {
    const rows = [100, 164, 228, 292].map((y) => [40, y, 520, 32]);
    expect(count(inkMask(shoot(blocks([241, 225, 208], rows)), blocks([243, 236, 226], rows), known).mask)).toBe(0);
  });

  it('leaves out the mixture of two printed colours where they touch', () => {
    const bars = (from: number) => Array.from({ length: 8 }, (_, n) => [100 + 48 * n + from, 300, 24, 120]);
    const chart = blocks([60, 90, 215], bars(0));
    const red = blocks([215, 60, 60], bars(24));
    chart.data.forEach((v, i) => (chart.data[i] = Math.min(v, red.data[i]!)));
    expect(count(inkMask(shoot(chart), chart, off(0.5)).mask)).toBe(0);
  });

  it('finds a highlighter on a page with print all over, without a blank margin', () => {
    const full = { ...plain, data: Uint8Array.from(plain.data) };
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) for (let c = 0; c < 3; c++) full.data[4 * (y * W + x) + c] = plain.data[4 * ((40 + (y % 700)) * W + 40 + (x % 490)) + c]!;
    const marked = { ...full, data: Uint8Array.from(full.data) };
    const paper: number[] = [];
    for (let y = 250; y < 330; y++) for (let x = 60; x < 500; x++) (marked.data[4 * (y * W + x) + 2]! *= 0.35), full.data[4 * (y * W + x)]! > 200 && paper.push(y * W + x);
    const { mask } = inkMask(shoot(marked), full, known);
    expect(paper.filter((i) => mask[i]).length / paper.length).toBeGreaterThan(0.95);
    expect(count(mask)).toBeLessThan(80 * 440 * 1.05);
  });

  it('does not take the table for ink when the fit is three pixels off', () => {
    expect(count(inkMask(shoot(plain), plain, off(3)).mask)).toBe(0);
  });

  it('drops specks', () => {
    const { sheet } = draw(plain, [[[20, 500], [21, 500]]], BLUE, 2);
    const photo = shoot(sheet);
    expect(count(inkMask(photo, plain, known).mask)).toBe(0);
    expect(count(inkMask(photo, plain, known, { minArea: 1 }).mask)).toBeGreaterThan(0);
  });

  it('takes a page in grey, and refuses what it cannot answer for', () => {
    const { sheet } = draw(plain, MARKS, BLUE);
    const photo = shoot(sheet);
    expect(inkMask(photo, page(3), known).mask).toEqual(inkMask(photo, plain, known).mask);
    expect(() => inkMask(photo, plain, { ok: false, reason: 'another page', homography: known.homography })).toThrow(/another page/);
    expect(() => inkMask(page(3), plain, known)).toThrow(/in colour/);
    expect(() => inkMask(photo, plain, known, { pen: BLACK })).toThrow(/grey/);
    for (const minChroma of [0, NaN, 300]) expect(() => inkMask(photo, plain, known, { minChroma })).toThrow(/minChroma/);
    expect(() => inkMask(photo, { data: new Uint8Array(5), width: 1, height: 1 }, known)).toThrow(/1 or 4 bytes/);
  });

  it('works on what registerPhoto finds', async () => {
    const { sheet, drawn } = draw(plain, MARKS, BLUE);
    const photo = shoot(sheet);
    const { found, right } = score(inkMask(photo, plain, await registerPhoto(photo, plain)).mask, drawn);
    expect(Math.min(found, right)).toBeGreaterThan(0.9);
  });
});
