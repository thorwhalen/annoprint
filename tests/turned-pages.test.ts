/** Where the words of a turned or cropped page are: as the page is shown, which is how a box is stored and drawn. */
import { readFileSync } from 'node:fs';
import { degrees, PDFDocument, PDFName, PDFNumber, StandardFonts, type PDFPage } from 'pdf-lib';
import { expect, it } from 'vitest';
import { anchorSet, checkSet } from '../src/capture';
import { readPdf } from '../src/node-io';
import { boxesOf, pageFromItems, unionBox } from '../src/pdf';
import { AnnotationSet } from '../src/schema';

const WORDS = 'Name an owner for every goal';
const SIZE = 20;

/** A page of 600 by 800 points with WORDS drawn from (x, y), turned `turn` degrees counter-clockwise. */
async function made({ x, y, turn = 0, set }: { x: number; y: number; turn?: number; set?: (page: PDFPage) => void }) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  page.drawText(WORDS, { x, y, size: SIZE, font, rotate: degrees(turn) });
  set?.(page);
  const pdf = await readPdf(await doc.save());
  return { pdf, page: pdf.pages[0]!, length: font.widthOfTextAtSize(WORDS, SIZE) };
}

const cases = {
  // [how the page is made, its size as shown, the start of the baseline as shown (from the top left)]
  'plain': [{ x: 50, y: 700 }, [600, 800], [50, 100]],
  'cropped': [{ x: 150, y: 500, set: (p: PDFPage) => p.setCropBox(100, 50, 400, 600) }, [400, 600], [50, 150]],
  'turned by a quarter': [{ x: 300, y: 200, turn: 90, set: (p: PDFPage) => p.setRotation(degrees(90)) }, [800, 600], [200, 300]],
  'turned by a half': [{ x: 500, y: 700, turn: 180, set: (p: PDFPage) => p.setRotation(degrees(180)) }, [600, 800], [100, 700]],
  'turned by three quarters': [{ x: 200, y: 700, turn: 270, set: (p: PDFPage) => p.setRotation(degrees(270)) }, [800, 600], [100, 400]],
  'turned and cropped': [{ x: 300, y: 200, turn: 90, set: (p: PDFPage) => { p.setRotation(degrees(90)); p.setCropBox(100, 50, 400, 600); } }, [600, 400], [150, 200]],
  'in another unit': [{ x: 50, y: 700, set: (p: PDFPage) => p.node.set(PDFName.of('UserUnit'), PDFNumber.of(2)) }, undefined, [50, 100]],
} as const;

for (const [name, [how, size, [left, baseline]]] of Object.entries(cases)) {
  it(`gives the words of a page that is ${name} one box, where they are shown`, async () => {
    const { page, length } = await made(how);
    if (size) expect([page.width, page.height]).toEqual(size);
    const [W, H] = size ?? [600, 800];
    expect(page.text.trim()).toBe(WORDS);
    const boxes = boxesOf(page, 0, WORDS.length);
    expect(boxes).toHaveLength(1);
    const { x, y, w, h } = boxes[0]!;
    expect(x * W).toBeCloseTo(left, 1);
    expect((y + h) * H).toBeCloseTo(baseline + 0.22 * SIZE, 1);
    expect(Math.abs(w * W - length)).toBeLessThan(2); // the two libraries do not kern alike
    expect(h * H).toBeCloseTo(SIZE, 1);
    // the characters run along the words
    const owner = unionBox(boxesOf(page, WORDS.indexOf('owner'), WORDS.indexOf('owner') + 5))!;
    expect(owner.x).toBeGreaterThan(x);
    expect(owner.x + owner.w).toBeLessThan(x + w);
  });
}

it('gives words that run up the margin one tall box', async () => {
  const { page, length } = await made({ x: 40, y: 100, turn: 90 });
  const [box, ...more] = boxesOf(page, 0, WORDS.length);
  expect(more).toEqual([]);
  expect(Math.abs(box!.h * 800 - length)).toBeLessThan(2);
  expect(box!.w * 600).toBeCloseTo(SIZE, 1);
  expect((box!.y + box!.h) * 800).toBeCloseTo(700, 1);
});

/** Two lines at normal leading, going `turn` degrees counter-clockwise on a plain page; the second is the next one for its reader. */
async function twoLines(turn: number) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  const t = (turn * Math.PI) / 180;
  const [x, y] = [300, 400];
  page.drawText('alpha beta gamma', { x, y, size: SIZE, font, rotate: degrees(turn) });
  page.drawText('delta epsilon', { x: x + 24 * Math.sin(t), y: y - 24 * Math.cos(t), size: SIZE, font, rotate: degrees(turn) });
  return (await readPdf(await doc.save())).pages[0]!;
}

it.each([0, 90, 180, 270])('gives a quote over two lines one box a line, for text turned by %i degrees', async (turn) => {
  const page = await twoLines(turn);
  const boxes = boxesOf(page, page.text.indexOf('beta'), page.text.indexOf('epsilon') + 7);
  expect(boxes).toHaveLength(2);
  // each is one letter high across its line
  for (const { w, h } of boxes) expect(turn % 180 ? w * 600 : h * 800).toBeCloseTo(SIZE, 1);
  expect(boxesOf(page, 0, 16)).toHaveLength(1);
});

it.each([-1, -0.5, 0.5, 1, 20])('keeps the lines apart of text at a slant of %d degrees', async (turn) => {
  const page = await twoLines(turn);
  const boxes = boxesOf(page, page.text.indexOf('beta'), page.text.indexOf('epsilon') + 7);
  expect(boxes).toHaveLength(2);
  for (const { h } of boxes) expect(h * 800).toBeCloseTo(SIZE, 1);
});

it('keeps the box of upright text whose font turns a flipped matrix back, as bitmap fonts do', () => {
  const [box] = boxesOf(pageFromItems(1, 600, 800, [{ str: 'Name', hasEOL: false, width: 50, height: 20, transform: [20, 0, 0, -20, 300, 400] }]), 0, 4);
  expect(box!.y * 800).toBeCloseTo(400 - 0.78 * 20, 3);
});

it('keeps the text, the positions and the check of a set made before', async () => {
  const { pdf } = await made(cases['turned by a quarter'][0]);
  const draft = { id: 's', source: { title: 'T' }, annotations: [{ id: 'A1', title: 't', targets: [{ page: 1, quote: 'owner' }] }] };
  const { set } = anchorSet(draft, pdf);
  const target = set.annotations[0]!.targets[0]!;
  // what an earlier version stored: the same words and position, other boxes
  const wrong = { x: 0.375, y: 0.6, w: 0.07, h: 0.03 };
  const before = { ...set, annotations: [{ ...set.annotations[0]!, targets: [{ ...target, box: wrong, rects: [wrong] }] }] };
  expect(checkSet(before, pdf)).toMatchObject({ ok: true, problems: [], warnings: [] });
  expect(anchorSet(before, pdf).set).toEqual(set); // anchoring again mends the boxes, and moves nothing else
});

/** A page turned by a quarter with 'goal' on it twice, and the set the first box model made of the second one. */
async function madeBefore() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  page.setRotation(degrees(90));
  page.drawText('first goal here', { x: 210, y: 320, size: SIZE, font, rotate: degrees(90) });
  page.drawText('second goal there', { x: 550, y: 290, size: SIZE, font, rotate: degrees(90) });
  const pdf = await readPdf(await doc.save());
  const { set } = anchorSet({ id: 's', source: { title: 'T' }, annotations: [{ id: 'A1', title: 't', targets: [{ page: 1, quote: 'second goal' }] }] }, pdf);
  const old = { x: 0.6875, y: 0.4907, w: 0.1348, h: 0.0333 };
  /** The old set, with its one target changed. */
  const before = (change: object = {}) => ({
    ...set,
    source: { ...set.source, boxModel: 'helvetica-estimate/1' },
    annotations: [{ ...set.annotations[0]!, targets: [{ ...set.annotations[0]!.targets[0]!, box: old, rects: [old], ...change }] }],
  });
  return { pdf, set, before, old };
}

it('names the new measure, and still opens a set that names the old one', async () => {
  const { pdf, set, before } = await madeBefore();
  expect(set.source.boxModel).toBe('helvetica-estimate/2');
  expect(AnnotationSet.parse(before())).toEqual(before());
  expect(checkSet(before(), pdf)).toEqual({ ok: true, problems: [], warnings: [] });
  expect(anchorSet(before(), pdf).set).toEqual(set);
});

it('measures the box of an old set again before it settles a repeat with it', async () => {
  const { pdf, before } = await madeBefore();
  const { set, notes } = anchorSet(before({ quote: 'goal' }), pdf);
  expect(notes[0]!.decidedBy).toBe('box');
  expect(set.annotations[0]!.targets[0]!.position).toEqual({ start: 23, end: 27 });
});

it('keeps no box of the old measure on a target it cannot anchor', async () => {
  const { pdf, set, before } = await madeBefore();
  const { set: kept, problems } = anchorSet(before({ quote: 'nowhere to be found' }), pdf);
  expect(problems[0]!.reason).toBe('not-found');
  expect(kept.annotations[0]!.targets[0]!.box).toEqual(set.annotations[0]!.targets[0]!.box);
});

/** Where the one target of a set lands, or its box when it has no quote. */
const landed = (input: unknown, pdf: Parameters<typeof anchorSet>[1]) => anchorSet(input, pdf).set.annotations[0]!.targets[0]!;

it('takes a box written since as it is, even one moved by a thousandth of the page', async () => {
  const { pdf, before, old } = await madeBefore();
  const [first] = boxesOf(pdf.pages[0]!, 6, 10);
  expect(landed(before({ quote: 'goal', box: first }), pdf).position!.start).toBe(6);
  for (const side of ['x', 'y', 'w', 'h'] as const) {
    const nudged = { ...old, [side]: old[side] + 0.001 };
    expect(landed(before({ quote: 'nowhere to be found', box: nudged }), pdf).box).toEqual(nudged);
  }
});

it('keeps the box of a mark made into a region, which has no quote', async () => {
  const { pdf, before } = await madeBefore();
  const region = { x: 0.6, y: 0.1, w: 0.2, h: 0.1 };
  expect(landed(before({ quote: undefined, box: region, rects: [region] }), pdf).box).toEqual(region);
});

it('keeps the box when the position is no longer that of the passage', async () => {
  const { pdf, before, old } = await madeBefore();
  expect(landed(before({ quote: 'nowhere to be found', position: { start: 0, end: 5 } }), pdf).box).toEqual(old);
});

it('keeps the box when the position was moved to another place with the same words', async () => {
  const { pdf, before, old } = await madeBefore();
  // the set was made of the second 'goal'; the position now says the first
  const goal = { unique: 'goal there', position: { start: 6, end: 10 } };
  expect(landed(before({ quote: 'nowhere to be found', ...goal }), pdf).box).toEqual(old);
  expect(landed(before({ quote: 'nowhere to be found', ...goal, position: { start: 23, end: 27 } }), pdf).box).not.toEqual(old);
});

it.each([
  ['its `unique` taken out', { unique: undefined }],
  ['an empty position', { unique: undefined, position: { start: 6, end: 6 } }],
  ['a position on a space', { unique: undefined, position: { start: 5, end: 6 } }],
  ['a position far past the end', { unique: undefined, position: { start: 1e9, end: 1e12 } }],
])('keeps the box of a target with %s', async (_, change) => {
  const { pdf, before, old } = await madeBefore();
  expect(landed(before({ quote: 'nowhere to be found', ...change }), pdf).box).toEqual(old);
});

it('measures only what is on the page when the position ends past it', async () => {
  const { pdf, set, before } = await madeBefore();
  const { box } = landed(before({ quote: 'nowhere to be found', unique: 'second goal there', position: { start: 16, end: 1e12 } }), pdf);
  expect(box!.x).toBe(set.annotations[0]!.targets[0]!.box!.x);
  expect(box!.w).toBeGreaterThan(set.annotations[0]!.targets[0]!.box!.w);
});

it('measures again the box of a phrase that no words around it make unique', async () => {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([600, 800]);
  page.setRotation(degrees(90));
  for (let row = 0; row < 9; row++) page.drawText('name date amount signed', { x: 60 + 60 * row, y: 100, size: SIZE, font, rotate: degrees(90) });
  const pdf = await readPdf(await doc.save());
  // the first box model took PDF coordinates for places on the page as shown: here, the row is told by x
  for (let occurrence = 1; occurrence <= 9; occurrence++) {
    const { set } = anchorSet({ id: 's', source: { title: 'T' }, annotations: [{ id: 'A1', title: 't', targets: [{ page: 1, quote: { exact: 'amount', occurrence } }] }] }, pdf);
    const target = set.annotations[0]!.targets[0]!;
    if (occurrence === 5) expect(target.unique).toBeUndefined();
    const x = 60 + 60 * (occurrence - 1);
    const old = { x: x / 800, y: 0.5, w: 0.08, h: 0.0333 };
    const before = { ...set, source: { ...set.source, boxModel: 'helvetica-estimate/1' }, annotations: [{ ...set.annotations[0]!, targets: [{ ...target, quote: 'amount', box: old, rects: [old] }] }] };
    expect(landed(before, pdf).position).toEqual(target.position);
  }
});

it('measures again only under the first box model, and only when the words of the page are the same', async () => {
  const { pdf, before, old } = await madeBefore();
  const lost = before({ quote: 'nowhere to be found' });
  const from = (source: object) => landed({ ...lost, source: { ...lost.source, ...source } }, pdf).box;
  expect(from({})).not.toEqual(old);
  expect(from({ boxModel: undefined })).toEqual(old);
  expect(from({ boxModel: 'helvetica-estimate/2' })).toEqual(old);
  expect(from({ boxModel: 'glyphs/3' })).toEqual(old);
  expect(from({ pages: undefined })).toEqual(old);
  expect(from({ textModel: 'some-other/2' })).toEqual(old);
  expect(from({ pages: [{ ...lost.source.pages![0]!, textHash: 'other' }] })).toEqual(old);
});

it.each([['junk'], [{ length: 2 }], [[null]], [[]], [undefined]])('anchors a target whose rects are %j', async (rects) => {
  const { pdf, set, before } = await madeBefore();
  expect(landed(before({ rects }), pdf)).toEqual(set.annotations[0]!.targets[0]);
});

it('measures a plain page as before', async () => {
  const pdf = await readPdf(new Uint8Array(readFileSync(new URL('./fixtures/sample.pdf', import.meta.url))));
  const page = pdf.pages[0]!;
  const start = page.text.indexOf('share it before nine');
  expect(boxesOf(page, start, start + 20).map((b) => Object.values(b).map((v) => Math.round(v * 1e4) / 1e4))).toMatchInlineSnapshot(`
    [
      [
        0.0672,
        0.1821,
        0.1582,
        0.0131,
      ],
    ]
  `);
});
