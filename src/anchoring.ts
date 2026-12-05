// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Anchoring a mark to the printed text of a page.
 *
 * An agent reads the photo and says which printed words a mark touches ("the 'Why' in box 2").
 * Its reading of the print may be slightly off, and the words may occur more than once on the
 * page. This module finds the one passage meant and describes it so any renderer finds exactly
 * that passage again:
 *
 * 1. Find candidates for the quote in the page's canonical text (pdf.ts): exact after folding
 *    (whitespace, typographic quotes and dashes), then ignoring spaces (letter-spaced headings
 *    come out of PDFs as "T I T L E"), then approximately (approx-string-match).
 * 2. Choose between several: by the given prefix/suffix, then the `near` hint (printed text
 *    just before the mark, such as a heading), then a given occurrence, then the box read from
 *    the photo, then a position hint. If nothing decides, say so and list the candidates: a
 *    guess here is a wrong highlight later.
 * 3. Describe the chosen passage with every key a renderer may need: the printed `exact`
 *    (from the page, not the agent's reading), W3C `prefix`/`suffix` (32 characters, more if
 *    needed to be unique), the `occurrence` index, the `position`, the shortest window of whole
 *    words that occurs once on the page (`unique`), and boxes to draw. The result is verified
 *    by re-finding it with the anchoring core before it is returned.
 *
 * This combines the two schools: W3C/Hypothesis store fixed context and re-anchor fuzzily; the
 * shortest-unique-context rule gives a key a person can read and check. See
 * docs/research/anchoring-and-schema.md.
 */
import search from 'approx-string-match';
import { findQuote } from './vendor/annoquest-anchor';
import { boxesOf, unionBox, type Box, type PageText } from './pdf';
import type { Quote, Target, TargetInput } from './schema';

const CONTEXT = 32;
const FOLD: Record<string, string> = {
  '‘': "'", '’': "'", '‚': "'", 'ʼ': "'", '′': "'",
  '“': '"', '”': '"', '„': '"', '″': '"',
  '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-',
  'ﬁ': 'fi', 'ﬂ': 'fl', 'ﬀ': 'ff', 'ﬃ': 'ffi', 'ﬄ': 'ffl',
};
const isSpace = (c: string) => /\s/u.test(c);

/** Folded text and, for each folded char, the index in the original it came from. */
export interface Folded {
  text: string;
  origin: number[];
}

/** Fold like annoquest's normalizeText (and expand ligatures), remembering where each char came from. */
export function fold(s: string, { spaces = true }: { spaces?: boolean } = {}): Folded {
  let text = '';
  const origin: number[] = [];
  let prevSpace = true;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]!;
    if (isSpace(ch)) {
      if (prevSpace || !spaces) continue;
      text += ' ';
      origin.push(i);
      prevSpace = true;
    } else {
      const f = FOLD[ch] ?? ch;
      for (const c of f) {
        text += c;
        origin.push(i);
      }
      prevSpace = false;
    }
  }
  if (text.endsWith(' ')) {
    text = text.slice(0, -1);
    origin.pop();
  }
  return { text, origin };
}

export interface Candidate {
  /** Offsets into the page text (not folded). */
  start: number;
  end: number;
  how: 'exact' | 'spaceless' | 'fuzzy';
  /** 1 for exact, else similarity. */
  quality: number;
}

const allIndexes = (hay: string, needle: string): number[] => {
  const out: number[] = [];
  for (let i = hay.indexOf(needle); i !== -1; i = hay.indexOf(needle, i + 1)) out.push(i);
  return out;
};

/** Every place the quote could be on the page, best kind of match first. */
export function candidates(page: PageText, exact: string, { minQuality = 0.75 } = {}): Candidate[] {
  const P = fold(page.text);
  const q = fold(exact).text;
  if (!q) return [];
  const toOrig = (f: Folded, a: number, b: number) => ({ start: f.origin[a]!, end: f.origin[b - 1]! + 1 });
  const exactHits = allIndexes(P.text, q);
  if (exactHits.length) return exactHits.map((h) => ({ ...toOrig(P, h, h + q.length), how: 'exact', quality: 1 }));
  const S = fold(page.text, { spaces: false });
  const qs = fold(exact, { spaces: false }).text;
  const spaceless = allIndexes(S.text, qs);
  if (spaceless.length) return spaceless.map((h) => ({ ...toOrig(S, h, h + qs.length), how: 'spaceless', quality: 1 }));
  const maxErrors = Math.min(64, Math.floor(q.length * (1 - minQuality)));
  const found = search(P.text, q, maxErrors);
  // approx-string-match reports overlapping matches; keep the best per start region.
  const best = new Map<number, Candidate>();
  for (const m of found) {
    const quality = 1 - m.errors / q.length;
    if (quality < minQuality || m.end <= m.start) continue;
    const c: Candidate = { ...toOrig(P, m.start, m.end), how: 'fuzzy', quality };
    const key = Math.round(m.end / Math.max(4, q.length / 2));
    const prev = best.get(key);
    if (!prev || prev.quality < c.quality) best.set(key, c);
  }
  return [...best.values()].sort((a, b) => b.quality - a.quality || a.start - b.start);
}

/** Similarity of two strings, 0 to 1, by edit distance of `b` within `a`. */
const similarity = (a: string, b: string): number => {
  if (!b.length) return 0;
  const m = search(a, b, b.length);
  return m.length ? 1 - Math.min(...m.map((x) => x.errors)) / b.length : 0;
};

export type Resolution =
  | { ok: true; target: Target; how: Candidate['how']; quality: number; decidedBy?: string }
  | { ok: false; reason: 'not-found' | 'ambiguous' | 'no-page'; message: string; candidates?: { start: number; context: string }[] };

const contextAround = (text: string, start: number, end: number, n = 30) =>
  `${start > n ? '…' : ''}${text.slice(Math.max(0, start - n), start)}[${text.slice(start, end)}]${text.slice(end, end + n)}${end + n < text.length ? '…' : ''}`.replace(/\s+/g, ' ');

const center = (b: Box) => [b.x + b.w / 2, b.y + b.h / 2] as const;

/** Pick one candidate, or explain why not. */
function choose(page: PageText, cands: Candidate[], input: TargetInput): { pick?: Candidate; decidedBy?: string } {
  if (cands.length === 1) return { pick: cands[0] };
  const text = page.text;
  const q = typeof input.quote === 'object' ? input.quote : undefined;
  const top = (scored: { c: Candidate; s: number }[], margin: number) => {
    scored.sort((a, b) => b.s - a.s);
    return scored.length > 1 && scored[0]!.s - scored[1]!.s > margin ? scored[0]!.c : undefined;
  };
  // 1. The quote's own context.
  if (q?.prefix || q?.suffix) {
    const scored = cands.map((c) => {
      let s = 0;
      if (q.prefix) s += similarity(fold(text.slice(Math.max(0, c.start - q.prefix.length - 8), c.start)).text, fold(q.prefix).text);
      if (q.suffix) s += similarity(fold(text.slice(c.end, c.end + q.suffix.length + 8)).text, fold(q.suffix).text);
      return { c, s };
    });
    const pick = top(scored, 0.05);
    if (pick) return { pick, decidedBy: 'context' };
  }
  // 2. The `near` hint: the candidate closest after a place where the hint text is.
  if (input.near) {
    const hints = candidates(page, input.near).map((h) => h.end);
    if (hints.length) {
      const dist = (c: Candidate) => Math.min(...hints.map((h) => (c.start >= h ? c.start - h : 4 * (h - c.start) + 1e6)));
      const pick = top(cands.map((c) => ({ c, s: -dist(c) })), 0);
      if (pick) return { pick, decidedBy: 'near' };
    }
  }
  // 3. A recorded occurrence.
  if (q?.occurrence && cands.every((c) => c.how === 'exact') && cands[q.occurrence - 1]) {
    return { pick: cands[q.occurrence - 1], decidedBy: 'occurrence' };
  }
  // 4. Where the mark is on the photo.
  if (input.box) {
    const [bx, by] = center(input.box);
    const scored = cands.map((c) => {
      const u = unionBox(boxesOf(page, c.start, c.end));
      if (!u) return { c, s: -Infinity };
      const [cx, cy] = center(u);
      return { c, s: -Math.hypot(cx - bx, cy - by) };
    });
    const pick = top(scored, 0.02);
    if (pick) return { pick, decidedBy: 'box' };
  }
  // 5. A position hint.
  if (input.position) {
    const p = input.position.start;
    const pick = top(cands.map((c) => ({ c, s: -Math.abs(c.start - p) })), 0);
    if (pick) return { pick, decidedBy: 'position' };
  }
  // Fuzzy matches of different quality: the clearly best one.
  if (cands[0]!.how === 'fuzzy') {
    const pick = top(cands.map((c) => ({ c, s: c.quality })), 0.05);
    if (pick) return { pick, decidedBy: 'quality' };
  }
  return {};
}

const words = (s: string) => s.split(' ').filter(Boolean);

/**
 * The shortest window of whole words around `[start, end)` that occurs exactly once on the page
 * (after folding). Grows by one word at a time, right side first on ties (the words after a
 * phrase usually say which one it is), and stops at `maxWords` extra words.
 */
export function uniqueWindow(page: PageText, start: number, end: number, { maxWords = 12 } = {}): string | undefined {
  const P = fold(page.text).text;
  const count = (s: string) => allIndexes(P, s).length;
  const exact = fold(page.text.slice(start, end)).text;
  if (count(exact) === 1) return exact;
  const left = words(fold(page.text.slice(0, start)).text);
  const right = words(fold(page.text.slice(end)).text);
  // Keep a partial word glued to the quote (a quote may start or end mid-word).
  const glueL = start > 0 && !isSpace(page.text[start - 1]!) ? left.pop() ?? '' : '';
  const glueR = end < page.text.length && !isSpace(page.text[end]!) ? right.shift() ?? '' : '';
  const core = glueL + exact + glueR;
  for (let total = 0; total <= maxWords; total++) {
    for (let r = total; r >= 0; r--) {
      const l = total - r;
      if (l > left.length || r > right.length) continue;
      const win = [...left.slice(left.length - l), core, ...right.slice(0, r)].join(' ');
      if (count(win) === 1) return win;
    }
  }
  return undefined;
}

/** A W3C quote for `[start, end)`: the printed text, 32 chars of context (more if needed to be unique), the occurrence. */
export function describe(page: PageText, start: number, end: number): Quote {
  const text = page.text;
  const exact = text.slice(start, end);
  const F = fold(text);
  const fExact = fold(exact).text;
  const fStart = F.origin.findIndex((o) => o >= start);
  const occurrence = allIndexes(F.text, fExact).filter((i) => i <= fStart).length || 1;
  for (let n = CONTEXT; ; n *= 2) {
    const quote: Quote = { exact, prefix: text.slice(Math.max(0, start - n), start), suffix: text.slice(end, end + n), occurrence };
    if (!quote.prefix) delete quote.prefix;
    if (!quote.suffix) delete quote.suffix;
    const r = findQuote(text, quote);
    if ((r.ok && r.match.start === start) || n > 512) return quote;
  }
}

/** Resolve one target the agent wrote into a fully anchored target. */
export function resolveTarget(pages: PageText[], input: TargetInput, { minQuality = 0.75 } = {}): Resolution {
  const page = pages.find((p) => p.n === input.page);
  if (!page) return { ok: false, reason: 'no-page', message: `page ${input.page} is not in the document (it has ${pages.length})` };
  if (input.quote === undefined) {
    // A region with no text: keep the box the agent read from the photo.
    return { ok: true, target: { page: page.n, box: input.box!, ...(input.role ? { role: input.role } : {}) }, how: 'exact', quality: 1, decidedBy: 'box-only' };
  }
  const exactIn = typeof input.quote === 'string' ? input.quote : input.quote.exact;
  const cands = candidates(page, exactIn, { minQuality });
  if (!cands.length) {
    return { ok: false, reason: 'not-found', message: `"${exactIn}" is not on page ${page.n}, even approximately; check the reading of the printed text` };
  }
  const { pick, decidedBy } = choose(page, cands, input);
  if (!pick) {
    return {
      ok: false,
      reason: 'ambiguous',
      message: `"${exactIn}" occurs ${cands.length} times on page ${page.n}; add \`near\` (printed text just before the mark), a longer quote, or a box`,
      candidates: cands.map((c) => ({ start: c.start, context: contextAround(page.text, c.start, c.end) })),
    };
  }
  const quote = describe(page, pick.start, pick.end);
  const rects = boxesOf(page, pick.start, pick.end);
  const box = unionBox(rects);
  const unique = uniqueWindow(page, pick.start, pick.end);
  const target: Target = {
    page: page.n,
    ...(input.role ? { role: input.role } : {}),
    quote,
    position: { start: pick.start, end: pick.end },
    ...(box ? { box: round(box) } : input.box ? { box: input.box } : {}),
    ...(rects.length ? { rects: rects.map(round) } : {}),
    ...(unique ? { unique } : {}),
  };
  return { ok: true, target, how: pick.how, quality: pick.quality, ...(decidedBy ? { decidedBy } : {}) };
}

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const round = (b: Box): Box => ({ x: r4(b.x), y: r4(b.y), w: r4(b.w), h: r4(b.h) });

/** Find an anchored target's passage again on a page (a check, and re-anchoring after the page changed). */
export function reanchor(page: PageText, target: Target): { start: number; end: number; how: 'exact' | 'fuzzy' } | undefined {
  if (!target.quote) return undefined;
  // The position first: if the text there is still the quote, nothing moved.
  const p = target.position;
  if (p && fold(page.text.slice(p.start, p.end)).text === fold(target.quote.exact).text) return { start: p.start, end: p.end, how: 'exact' };
  const r = findQuote(page.text, target.quote);
  if (r.ok) return { start: r.match.start, end: r.match.end, how: 'exact' };
  const res = resolveTarget([page], { page: page.n, quote: target.quote, ...(target.position ? { position: target.position } : {}), ...(target.box ? { box: target.box } : {}) });
  return res.ok && res.target.position ? { ...res.target.position, how: 'fuzzy' } : undefined;
}
