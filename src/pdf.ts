// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The page model: each page's text in one canonical linear order, with a box for every character.
 *
 * The order is pdf.js's: text runs in content-stream order, a single space where a run ends a
 * line. It is the order a reader of the PDF's text layer gets, it is deterministic for a given
 * file, and it is the order every offset in annoprint refers to (a `position` selector, an
 * `occurrence`). It is not guaranteed to be visual reading order on multi-column pages; that is
 * why the quote, not the offset, is the key of an anchor.
 *
 * pdf.js reports runs, not characters, so a character's box is estimated: the run's measured
 * width is shared among its characters in proportion to Helvetica's advance widths. On
 * proportional sans and serif fonts the error is a fraction of a character, which is enough to
 * draw a highlight; exact glyph boxes can come later from the browser's text layer.
 *
 * Pure: no pdf.js import here, so the browser page can use it on text pdf.js already gave it.
 * Reading a PDF file is `readPdf` in read.ts.
 */
import { charWidth } from './metrics';

/** Names how page text and offsets are produced; bump it if `pageFromItems` changes what text it builds. */
export const TEXT_MODEL = 'pdfjs-runs/1';
/**
 * How character boxes are measured: Helvetica width ratios over each pdf.js run (an estimate; exact glyph boxes are a later model).
 * `/2` measures on the page as it is shown; `/1` missed the page's rotation, crop box, origin and unit, and the way of a turned run.
 */
export const BOX_MODEL = 'helvetica-estimate/2';

/** A box as fractions of the page's width and height, origin at the top left. */
export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface PageText {
  /** Page number, from 1. */
  n: number;
  /** Page size in PDF points. */
  width: number;
  height: number;
  /** The page's text in canonical order (not folded). */
  text: string;
  /** For each UTF-16 code unit of `text` (what `position` counts; both halves of an emoji or a math italic letter have the letter's box): its box as [x0, y0, x1, y1] fractions, top-left origin; a joining space gets a zero-width box at the end of the run before it. */
  boxes: Float32Array;
  /** For each code unit, the way its run goes on the page as shown: 0 right, 1 left, 2 down, 3 up. Absent: all to the right. */
  ways?: Uint8Array;
}

export interface PdfText {
  pages: PageText[];
  /** The PDF's first /ID entry, when it has one (a version fingerprint). */
  fingerprint?: string;
}

export interface Item {
  str: string;
  hasEOL: boolean;
  transform: number[];
  width: number;
  height: number;
}

/**
 * Build one page's text and boxes from pdf.js text items. `width` and `height` are the page's as it is
 * shown, and `transform` takes PDF coordinates to it (a pdf.js viewport's `transform` at scale 1): it
 * holds the page's rotation, crop box and unit. The default is a page with none of them.
 */
export function pageFromItems(n: number, width: number, height: number, items: Item[], { transform = [1, 0, 0, -1, 0, height] }: { transform?: number[] } = {}): PageText {
  const [ta, tb, tc, td, te, tf] = transform as [number, number, number, number, number, number];
  let text = '';
  const boxes: number[] = [];
  const ways: number[] = [];
  let way = 0;
  /** The box, on the page as shown, of what lies between two opposite corners in PDF coordinates. */
  const boxOf = (px: number, py: number, qx: number, qy: number): [number, number, number, number] => {
    const [x0, y0, x1, y1] = [ta * px + tc * py + te, tb * px + td * py + tf, ta * qx + tc * qy + te, tb * qx + td * qy + tf];
    return [Math.min(x0, x1) / width, Math.min(y0, y1) / height, Math.max(x0, x1) / width, Math.max(y0, y1) / height];
  };
  const pushChar = (ch: string, box: [number, number, number, number]) => {
    text += ch;
    // Offsets count code units, and a character outside the basic plane is two of them.
    for (let unit = 0; unit < ch.length; unit++) {
      boxes.push(...box);
      ways.push(way);
    }
  };
  let lastEnd: [number, number, number, number] = [0, 0, 0, 0];
  const space = () => {
    if (text.length && !text.endsWith(' ')) pushChar(' ', lastEnd);
  };
  for (const it of items) {
    const [a, b, , d, e, f] = it.transform as [number, number, number, number, number, number];
    // Font size from the text matrix; the run's baseline starts at (e, f) and goes along (ux, uy), the
    // right angle nearest its direction: a slant (a scan a little askew) is taken as level, so that the
    // boxes of one line never reach into the next. The letters' tops are taken to be on the run's
    // left: a transform that says otherwise is mirrored text, or a bitmap font whose own matrix turns it back.
    const size = Math.hypot(a, b) || Math.abs(d) || it.height;
    const [ux, uy] = Math.abs(a) >= Math.abs(b) ? [a < 0 ? -1 : 1, 0] : [0, b < 0 ? -1 : 1];
    const [dx, dy] = [ta * ux + tc * uy, tb * ux + td * uy];
    /** The box from `from` to `to` along the run, descender to ascender. */
    const span = (from: number, to: number) => {
      const [down, up] = [-0.22 * size, 0.78 * size];
      return boxOf(e + ux * from - uy * down, f + uy * from + ux * down, e + ux * to - uy * up, f + uy * to + ux * up);
    };
    const chars = Array.from(it.str);
    if (chars.length) {
      way = Math.abs(dx) >= Math.abs(dy) ? (dx >= 0 ? 0 : 1) : dy > 0 ? 2 : 3;
      const weights = chars.map(charWidth);
      const total = weights.reduce((s, w) => s + w, 0) || chars.length;
      let x = 0;
      chars.forEach((ch, i) => {
        const w = (it.width * weights[i]!) / total;
        pushChar(ch, span(x, x + w));
        x += w;
      });
      lastEnd = span(it.width, it.width);
    }
    if (it.hasEOL) space();
  }
  return { n, width, height, text, boxes: Float32Array.from(boxes), ways: Uint8Array.from(ways) };
}

/** A box as its run sees it: start and end along the run, then the two sides across it. */
function alongRun(way: number, x0: number, y0: number, x1: number, y1: number): [number, number, number, number] {
  if (way === 0) return [x0, x1, y0, y1];
  if (way === 1) return [-x1, -x0, y0, y1];
  return way === 2 ? [y0, y1, x0, x1] : [-y1, -y0, x0, x1];
}

/** The boxes of chars `[start, end)` on a page, one rectangle per line. */
export function boxesOf(page: PageText, start: number, end: number): Box[] {
  const lines: Box[] = [];
  let cur: [number, number, number, number] | undefined;
  let curWay = 0;
  const flush = () => {
    if (cur) lines.push({ x: cur[0], y: cur[1], w: cur[2] - cur[0], h: cur[3] - cur[1] });
    cur = undefined;
  };
  for (let i = start; i < end; i++) {
    const x0 = page.boxes[4 * i]!, y0 = page.boxes[4 * i + 1]!, x1 = page.boxes[4 * i + 2]!, y1 = page.boxes[4 * i + 3]!;
    if ((x1 <= x0 || y1 <= y0) && page.text[i] === ' ') continue; // a joining space has no ink
    // A new line when this char goes another way, starts before the current box (left of it, for text that
    // goes right), or does not overlap it across the line.
    const way = page.ways?.[i] ?? 0;
    if (cur) {
      const [start0, , near0, far0] = alongRun(way, ...cur);
      const [start1, , near1, far1] = alongRun(way, x0, y0, x1, y1);
      if (way !== curWay || start1 < start0 - 0.002 || near1 > far0 || far1 < near0) flush();
    }
    curWay = way;
    if (!cur) cur = [x0, y0, x1, y1];
    else cur = [Math.min(cur[0], x0), Math.min(cur[1], y0), Math.max(cur[2], x1), Math.max(cur[3], y1)];
  }
  flush();
  return lines;
}

/** One box around several. */
export function unionBox(boxes: Box[]): Box | undefined {
  if (!boxes.length) return undefined;
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}
