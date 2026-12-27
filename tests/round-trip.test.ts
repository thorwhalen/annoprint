/** What an export says about a set, and what reading it back gives: pages, status, and the fields other tools have no word for. */
import { expect, it } from 'vitest';
import { fromMarkdown, toMarkdown } from '../src/markdown';
import { AnnotationSet, type Annotation } from '../src/schema';
import { toW3C } from '../src/w3c';

const setOf = (...annotations: object[]) => AnnotationSet.parse({ id: 's', source: { title: 'T', uri: 'file:t.pdf' }, annotations });
const back = (...annotations: object[]) => fromMarkdown(toMarkdown(setOf(...annotations)));
const quote = (exact: string) => ({ exact });

it('keeps each target on its page through Markdown', () => {
  const [a, b, c] = back(
    { id: 'A1', status: 'confirmed', targets: [{ page: 3, quote: quote('goals') }] },
    { id: 'A2', mark: 'arrow', status: 'confirmed', targets: [{ page: 2, quote: quote('from here'), unique: 'start from here now' }, { page: 12, quote: quote('to there') }] },
    { id: 'A3', status: 'confirmed', targets: [{ page: 4, quote: quote('5" nails') , unique: 'use 5" nails' }, { page: 5, quote: quote('glue') }] },
  );
  // the page is not a hint about printed words, so it is no `near`
  expect(a!.targets).toEqual([{ page: 3, quote: 'goals' }]);
  expect(b!.targets).toEqual([{ page: 2, quote: { exact: 'from here', prefix: 'start ', suffix: ' now' } }, { page: 12, quote: 'to there' }]);
  expect(c!.targets.map((t) => t.page)).toEqual([4, 5]); // a quote mark in the printed words does not move the next target
});

it('reads a page written by hand in the Anchor line, over the Page line, over the default', () => {
  const pages = (anchor: string, more = '') => fromMarkdown(`### B1 — t\n${more}**Anchor:** ${anchor}`, { page: 9 })[0]!.targets;
  expect(pages('Page 3, Steps list, "**x**".')).toEqual([{ page: 3, quote: 'x', near: 'Steps list' }]);
  expect(pages('p. 4 "x y"')).toEqual([{ page: 4, quote: 'x y' }]);
  expect(pages('page 2, "**a** then"; and "**b**"').map((t) => t.page)).toEqual([2, 2]);
  expect(pages('page 2, "**a**"', '**Page:** 7\n')[0]!.page).toBe(2);
  expect(pages('Steps list, "**a**"', '**Page:** 7\n')[0]).toEqual({ page: 7, quote: 'a', near: 'Steps list' });
  // words that only mention a page, or are printed on it, name none
  expect(pages('the box under Page 2, "**a**"')[0]!.page).toBe(9);
  expect(pages('"see it; page 2, **a** below"')[0]!.page).toBe(9);
  expect(pages('Page 2: Overview, "**a**"')[0]).toEqual({ page: 9, quote: 'a', near: 'Page 2: Overview' });
  expect(pages('page 0, "**a**"')[0]!.page).toBe(9);
});

it('never takes the page from printed words', () => {
  const targets = [
    { page: 1, quote: quote('goal'), unique: 'see (a); page 3, goal' },
    { page: 2, quote: quote('goal'), unique: 'the \u201cx\u201d; page 7 "goal' },
    { page: 4, quote: quote('(a); page 5, b') },
    { page: 6, quote: quote('last') },
  ];
  expect(back({ id: 'A1', status: 'confirmed', targets })[0]!.targets).toEqual(targets.map((t) => ({ page: t.page, quote: t.quote.exact })));
});

it('reads bold words as printed ones, and keeps the words around them', () => {
  expect(fromMarkdown('### B1 — t\n**Anchor:** page 2, "**(a); page 5, b**" and "**c**"')[0]!.targets).toEqual([{ page: 2, quote: '(a); page 5, b' }, { page: 2, quote: 'c' }]);
  const target = { page: 1, quote: quote('(a); page 5, b'), unique: 'first (a); page 5, b here' };
  expect(back({ id: 'A1', status: 'confirmed', targets: [target] })[0]!.targets).toEqual([{ page: 1, quote: { exact: '(a); page 5, b', prefix: 'first ', suffix: ' here' } }]);
});

it('reads an Anchor line that holds a page and nothing else, and writes a set with no status', () => {
  expect(fromMarkdown('### B2 — \n**Anchor:** page 1,')[0]!.targets[0]!.quote).toBeTruthy();
  const set = setOf({ id: 'A1', targets: [{ page: 1, quote: quote('x') }] });
  const bare = { ...set, annotations: set.annotations.map(({ status: _status, ...a }) => a) } as unknown as AnnotationSet;
  expect(toMarkdown(bare)).not.toContain('Status');
});

it('keeps the status through Markdown, whatever the commentary says', () => {
  const targets = [{ page: 1, quote: quote('x') }];
  const cases: [Annotation['status'], string | undefined][] = [
    ['draft', undefined], ['draft', 'mine (to confirm)'], ['to-confirm', undefined], ['to-confirm', 'mine (to confirm)'], ['confirmed', undefined], ['confirmed', 'nothing left to confirm'],
  ];
  const round = back(...cases.map(([status, commentary], i) => ({ id: `A${i}`, status, targets, ...(commentary ? { commentary } : {}) })));
  expect(round.map((a) => [a.status, a.commentary])).toEqual(cases);
});

it('takes a Status line for the status only when it names one, and keeps it as text otherwise', () => {
  const read = (body: string) => fromMarkdown(`### B1 — t\n**Anchor:** "**x**"\n${body}`)[0]!;
  expect(read('**Status:** Draft')).toMatchObject({ status: 'draft' });
  expect(read('**Status:** to confirm\n**Commentary:** c')).toMatchObject({ status: 'to-confirm', commentary: 'c' });
  expect(read('**Status:** draft\nand a line after')).toMatchObject({ status: 'draft', commentary: 'and a line after' });
  const inText = read('**Commentary:** The table says:\n**Status:** draft\n**Reply (by Sam; at 2026-12-01):** it says\n**Status:** draft\nand more\n**Questions:**\n- one?\n**Status:** draft\n- two?');
  expect(inText).toMatchObject({ status: 'confirmed', commentary: 'The table says:\n**Status:** draft', replies: [{ text: 'it says\n**Status:** draft\nand more' }] });
  expect(inText.questions).toContain('two?');
  // each kind of free text by itself
  expect(read('**Reply (by Sam; at 2026-12-01):** it says\n**Status:** draft')).toMatchObject({ status: 'confirmed', replies: [{ text: 'it says\n**Status:** draft' }] });
  expect(read('**Questions:**\n- one?\n**Status:** draft\n- two?').status).toBe('confirmed');
  // once another field or a quoted answer has ended the text, it is the status again
  expect(read('**Commentary:** c\n**Category:** q\n**Status:** draft')).toMatchObject({ status: 'draft', category: 'q', commentary: 'c' });
  expect(read('**Reply (by Sam; at 2026-12-01):**\n> yes\n**Status:** draft')).toMatchObject({ status: 'draft', replies: [{ text: 'yes' }] });
  expect(fromMarkdown('### B1 — t\n**Commentary:** c\n**Anchor:** "**x**"\n**Status:** draft')[0]).toMatchObject({ status: 'draft', targets: [{ quote: 'x' }] });
  expect(read('**Commentary:** c\n**Status:** waiting for Sam')).toMatchObject({ status: 'confirmed', commentary: 'c\n**Status:** waiting for Sam' });
  const commentary = 'c\n**Status:** draft';
  expect(back({ id: 'A1', status: 'confirmed', targets: [{ page: 1, quote: quote('x') }], commentary })[0]).toMatchObject({ status: 'confirmed', commentary });
});

it('exports every field of a set to W3C JSON-LD, under an annoprint: key where the model has no term', () => {
  const box = { x: 0.1, y: 0.2, w: 0.3, h: 0.1 };
  const set = AnnotationSet.parse({
    id: 's', title: 'Mine', source: { title: 'T', uri: 'file:t.pdf' },
    capture: { method: 'photo+voice', by: 'reader' }, labels: { agentNote: 'Notes by the tool' }, frontMatter: { text: 'Read *this* first' },
    categories: [{ id: 'q', label: 'Question', color: '#123456' }], shapes: [{ id: 'k', label: 'Kind', shape: 'diamond' }],
    future: 'set',
    annotations: [{
      id: 'A1', order: 2, mark: 'arrow', status: 'draft', title: 't', commentary: 'c', category: 'q', shape: 'k',
      agentNote: 'found on page 4', see: ['A2'], followup: 'ask Sam', future: 'annotation',
      ocr: { raw: 'r', text: 'rr', confidence: 'low', by: 'model-x', verified: 'voice', future: 'ocr' },
      related: [{ label: 'L', doc: 'doc:1', url: 'https://example.org/1', note: 'why', future: 'related' }],
      replies: [{ by: 'Sam', at: '2026-12-01', text: 'yes', future: 'reply' }],
      targets: [
        { page: 1, role: 'from', note: 'the box, not the line', unique: 'an x here', rects: [box], box, position: { start: 1, end: 2 }, quote: { exact: 'x', occurrence: 2, future: 'quote' }, future: 'target' },
        { page: 1, role: 'to', near: 'Review', box, position: { start: 3, end: 4 } },
      ],
    }],
  });
  const w = toW3C(set) as any;
  const [a, reply] = w.first.items;
  expect(a).toMatchObject({ 'annoprint:agentNote': 'found on page 4', 'annoprint:see': ['A2'], 'annoprint:followup': 'ask Sam', 'annoprint:category': 'q', 'annoprint:shape-id': 'k' });
  expect(a.target[0]).toMatchObject({ 'annoprint:role': 'from', 'annoprint:note': 'the box, not the line', 'annoprint:unique': 'an x here', 'annoprint:rects': [box] });
  expect(a.target[1]).toMatchObject({ 'annoprint:role': 'to', 'annoprint:near': 'Review', 'annoprint:position': { start: 3, end: 4 } });
  const ocr = a.body.find((b: any) => b.purpose === 'annoprint:transcribing');
  expect(ocr).toMatchObject({ 'annoprint:raw': 'r', 'annoprint:confidence': 'low', 'annoprint:by': 'model-x', 'annoprint:verified': 'voice' });
  expect(a.body.find((b: any) => b.purpose === 'linking')).toMatchObject({ source: 'https://example.org/1', 'annoprint:doc': 'doc:1', 'annoprint:note': 'why' });
  expect(w).toMatchObject({ 'annoprint:capture': set.capture, 'annoprint:labels': set.labels, 'annoprint:frontMatter': set.frontMatter, 'annoprint:categories': set.categories, 'annoprint:shapes': set.shapes });
  // a key the schema does not know is kept at every level, as a rewrite of the set keeps it
  expect([w, a, a.target[0], ocr, a.body.find((b: any) => b.purpose === 'linking'), reply].map((o) => o['annoprint:future'])).toEqual(['set', 'annotation', 'target', 'ocr', 'related', 'reply']);
  expect(a.target[0].selector.refinedBy[0]['annoprint:future']).toBe('quote');
  expect(JSON.stringify(w)).not.toContain('undefined');
});

it('exports a related document beside an empty link, and the quote\'s occurrence over a key of that name', () => {
  const set = setOf({ id: 'A1', related: [{ label: 'L', doc: 'doc:1', url: '' }], targets: [{ page: 1, quote: { exact: 'x', occurrence: 2 }, occurrence: 'mine' }] });
  const [a] = (toW3C(set) as any).first.items;
  expect(a.body).toMatchObject({ purpose: 'linking', 'annoprint:doc': 'doc:1' });
  expect(a.target['annoprint:occurrence']).toBe(2);
});
