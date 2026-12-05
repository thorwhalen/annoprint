// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Relative advance widths used to share a text run's measured width among its characters.
 *
 * Helvetica's widths (Adobe's core-14 font metrics, in 1/1000 em) for printable ASCII; any
 * other character counts as an average glyph. Only the ratios matter: the run's real width,
 * measured by pdf.js, is what gets shared.
 */
// ' ' (32) to '~' (126), in order.
const ASCII = [
  278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, // space to /
  556, 556, 556, 556, 556, 556, 556, 556, 556, 556, // 0-9
  278, 278, 584, 584, 584, 556, 1015, // : to @
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, // A-Z
  278, 278, 278, 469, 556, 333, // [ to `
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, // a-z
  334, 260, 334, 584, // { to ~
];
const AVERAGE = 556;

/** The relative advance width of one character. */
export function charWidth(ch: string): number {
  const c = ch.codePointAt(0) ?? 0;
  if (c >= 32 && c <= 126) return ASCII[c - 32]!;
  if (/\p{Lu}/u.test(ch)) return 700;
  return AVERAGE;
}
