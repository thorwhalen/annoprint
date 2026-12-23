import { readFileSync } from 'node:fs';
import { beforeAll, describe as group, expect, it } from 'vitest';
import { readPdf } from '../src/node-io';
import { candidates, describe, resolveTarget, uniqueWindow, reanchor } from '../src/anchoring';
import { findQuote } from '../src/vendor/annoquest-anchor';
import { boxesOf, pageFromItems, type PageText, type PdfText } from '../src/pdf';
import type { Quote } from '../src/schema';
import type { Quote as VendoredQuote } from '../src/vendor/annoquest-anchor';

// Type-level: a stored quote is always something the vendored anchoring core accepts.
const _quoteFits = (q: Quote): VendoredQuote => q;
void _quoteFits;

let pdf: PdfText;
let page: PageText;
beforeAll(async () => {
  pdf = await readPdf(new Uint8Array(readFileSync(new URL('./fixtures/sample.pdf', import.meta.url))));
  page = pdf.pages[0]!;
});

const at = (p: PageText, s: string, nth = 1) => {
  let i = -1;
  for (let k = 0; k < nth; k++) i = p.text.indexOf(s, i + 1);
  return i;
};

group('the page model', () => {
  it('reads the page text in canonical order with a box per character', () => {
    expect(page.n).toBe(1);
    expect(page.text.startsWith('F I E L D N O T E S The Weekly Plan')).toBe(true);
    expect(page.boxes.length).toBe(4 * page.text.length);
    expect(pdf.fingerprint).toMatch(/^[0-9a-f]+$/);
  });

  it('places boxes where the text is (top-left fractions)', () => {
    // "The Weekly Plan" is drawn at x=40, baseline y=770 on an 842-high page.
    const i = at(page, 'The Weekly Plan');
    const x0 = page.boxes[4 * i]!;
    const y1 = page.boxes[4 * i + 3]!;
    expect(x0).toBeCloseTo(40 / 595.28, 2);
    expect(y1).toBeGreaterThan(1 - 770 / 841.89 - 0.01);
    expect(y1).toBeLessThan(1 - 770 / 841.89 + 0.02);
  });
});

group('characters outside the basic plane', () => {
  // Three runs on one line of a 600 x 100 page: a math italic letter, plain text, an emoji.
  const run = (str: string, x: number, width: number) => ({ str, hasEOL: false, transform: [10, 0, 0, 10, x, 50], width, height: 10 });
  const math = pageFromItems(1, 600, 100, [run('\u{1d465}\u{1d466} ', 60, 30), run('equals four', 120, 60), run('\u{1f600}', 300, 12)]);
  const plain = pageFromItems(1, 600, 100, [run('xy ', 60, 30), run('equals four', 120, 60), run('z', 300, 12)]);

  it('have a box for each code unit of the text', () => {
    expect(math.text.length).toBe(plain.text.length + 3);
    expect(math.boxes.length).toBe(4 * math.text.length);
  });

  it('do not shift the boxes of the words after them', () => {
    const box = (p: PageText) => {
      const r = resolveTarget([p], { page: 1, quote: 'equals four' });
      return r.ok ? r.target.rects : undefined;
    };
    expect(box(math)).toEqual([expect.objectContaining({ x: 0.2, w: 0.1 })]);
    expect(box(math)).toEqual(box(plain));
  });

  it('are found and drawn themselves, the last character of the page included', () => {
    const r = resolveTarget([math], { page: 1, quote: '\u{1f600}' });
    expect(r.ok && r.target.rects).toEqual([expect.objectContaining({ x: 0.5, w: 0.02 })]);
    expect(boxesOf(math, 0, 4)).toHaveLength(1);
  });
});

group('what was written on a target', () => {
  it('is kept when the target is anchored, and what is computed is replaced', () => {
    const r = resolveTarget(pdf.pages, {
      page: 1,
      quote: { exact: 'share it before nine', prefix: 'stale', checkedBy: 'Sam' },
      role: 'to',
      note: 'the line, not the heading',
      pen: 'green',
      unique: 'stale',
      rects: [{ x: 0, y: 0, w: 1, h: 1 }],
      position: { start: 0, end: 3 },
    });
    if (!r.ok) throw new Error(r.message);
    expect(r.target).toMatchObject({ role: 'to', note: 'the line, not the heading', pen: 'green', unique: 'share it before nine' });
    expect(r.target.quote).toMatchObject({ checkedBy: 'Sam', exact: 'share it before nine' });
    expect(r.target.quote!.prefix).not.toBe('stale');
    expect(r.target.position!.start).toBe(at(page, 'share it before nine'));
    expect(r.target.rects![0]!.w).toBeLessThan(1);
  });

  it('is kept on a region with no text', () => {
    const written = { page: 1, box: { x: 0.7, y: 0.4, w: 0.2, h: 0.05 }, role: 'from' as const, note: 'the empty corner', pen: 'red' };
    const r = resolveTarget(pdf.pages, written);
    expect(r.ok && r.target).toEqual(written);
    // Once anchored to words, now a region: the old words' place must not be drawn instead of the new box.
    const was = { ...written, rects: [{ x: 0, y: 0, w: 1, h: 0.1 }], unique: 'old words', position: { start: 0, end: 3 } };
    const again = resolveTarget(pdf.pages, was);
    expect(again.ok && again.target).toEqual(written);
  });
});

group('finding a quote', () => {
  it('finds a unique quote and says so', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'share it before nine' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.how).toBe('exact');
    expect(r.target.quote!.exact).toBe('share it before nine');
    expect(r.target.quote!.occurrence).toBe(1);
    expect(r.target.unique).toBe('share it before nine');
    expect(r.target.rects!.length).toBe(1);
    expect(r.target.box!.x).toBeCloseTo(40 / 595.28, 2);
  });

  it('refuses to guess between repeats, and lists them', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'Why it' });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.reason).toBe('ambiguous');
    expect(r.candidates!.length).toBe(2);
    expect(r.candidates![1]!.context).toContain('[Why it] moved');
  });

  it('decides between repeats with a `near` hint (printed text just before)', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'Why it', near: 'Review' });
    expect(r.ok && r.decidedBy).toBe('near');
    if (!r.ok) return;
    expect(r.target.position!.start).toBe(at(page, 'Why it', 2));
    expect(r.target.quote!.occurrence).toBe(2);
    // The shortest unique window of whole words: the owner's "context as the key".
    expect(r.target.unique).toBe('Why it moved');
  });

  it('decides with the quote\'s own context, then with an occurrence, then with the photo box', () => {
    const ctx = resolveTarget(pdf.pages, { page: 1, quote: { exact: 'Why it', suffix: ' matters' } });
    expect(ctx.ok && ctx.decidedBy).toBe('context');
    const occ = resolveTarget(pdf.pages, { page: 1, quote: { exact: 'Why it', occurrence: 2 } });
    expect(occ.ok && occ.target.position!.start).toBe(at(page, 'Why it', 2));
    // The right column starts at x=320/595 ≈ 0.54; a mark read there picks the second one.
    const box = resolveTarget(pdf.pages, { page: 1, quote: 'Why it', box: { x: 0.55, y: 0.18, w: 0.1, h: 0.02 } });
    expect(box.ok && box.decidedBy).toBe('box');
    expect(box.ok && box.target.position!.start).toBe(at(page, 'Why it', 2));
  });

  it('matches letter-spaced headings by ignoring spaces', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'FIELD NOTES' });
    expect(r.ok && r.how).toBe('spaceless');
    expect(r.ok && r.target.quote!.exact).toBe('F I E L D N O T E S');
  });

  it('finds a quote through a ligature, with offsets in the unfolded page text', () => {
    const lig: PageText = { n: 1, text: 'The \ufb01nal \ufb01le is here', chars: [] } as unknown as PageText;
    const [c] = candidates(lig, 'final file');
    expect(c).toMatchObject({ how: 'exact', quality: 1 });
    expect(lig.text.slice(c!.start, c!.end)).toBe('\ufb01nal \ufb01le');
    const d = describe(lig, c!.start, c!.end);
    expect(d.exact).toBe('\ufb01nal \ufb01le');
  });

  it('matches an imperfect reading of the print approximately, and stores the printed text', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'Flag anythng blocked and who can unblok it' });
    expect(r.ok && r.how).toBe('fuzzy');
    expect(r.ok && r.target.quote!.exact).toBe('Flag anything blocked and who can unblock it');
  });

  it('folds typographic quotes', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: '"Done" means' });
    expect(r.ok && r.target.quote!.exact).toBe('“Done” means');
  });

  it('says plainly when the text is not on the page', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'quarterly revenue forecast' });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.reason).toBe('not-found');
    expect(resolveTarget(pdf.pages, { page: 3, quote: 'x' })).toMatchObject({ ok: false, reason: 'no-page' });
  });

  it('keeps a region with no text as a box', () => {
    const r = resolveTarget(pdf.pages, { page: 1, box: { x: 0.7, y: 0.4, w: 0.2, h: 0.05 } });
    expect(r.ok && r.target).toEqual({ page: 1, box: { x: 0.7, y: 0.4, w: 0.2, h: 0.05 } });
  });
});

group('describing an anchor', () => {
  it('stores 32 chars of context and the anchoring core finds exactly that passage', () => {
    const s = at(page, 'owner', 2);
    const q = describe(page, s, s + 5);
    expect(q.prefix!.length).toBe(32);
    expect(q.suffix!.length).toBe(32);
    const r = findQuote(page.text, q);
    expect(r.ok && r.match.start).toBe(s);
  });

  it('finds the shortest unique window, right side first', () => {
    const s = at(page, 'goal', 1);
    const w = uniqueWindow(page, s, s + 4)!;
    expect(page.text.split(w).length - 1).toBe(1);
    expect(w.split(' ').length).toBeLessThanOrEqual(4);
  });

  it('re-anchors after the page changed, and reports it as approximate', () => {
    const r = resolveTarget(pdf.pages, { page: 1, quote: 'Name an owner for every goal' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const edited: PageText = { ...page, text: page.text.replace('Name an owner for every goal', 'Name one owner for every goal') };
    expect(reanchor(page, r.target)?.how).toBe('exact');
    expect(reanchor(edited, r.target)?.how).toBe('fuzzy');
  });

  it('lists every candidate of a repeated word (case-sensitive: "Owners" is not "owner")', () => {
    expect(candidates(page, 'owner').length).toBe(3);
  });
});
