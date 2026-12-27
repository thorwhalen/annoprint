// @vitest-environment jsdom
/** The replica's page script on a wide screen, with no PDF to draw: the list and its open note. */
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import { AnnotationSet } from '../src/schema';

const targets = [{ page: 1, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }];
const set = AnnotationSet.parse({
  id: 's', source: { title: 'T' }, categories: [{ id: 'q', label: 'Question' }],
  annotations: [
    { id: 'A1', order: 1, title: 'One', commentary: 'the first note', targets },
    { id: 'A2', order: 2, title: 'Two', commentary: 'the second note', category: 'q', targets },
  ],
});

it('keeps the open note filled when a layer is switched', async () => {
  const html = readFileSync('src/viewer/template.html', 'utf8');
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]!.replace('/*DATA*/', () => JSON.stringify(set)).replace('/*PDF*/', '');
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener() {} }));
  window.matchMedia = globalThis.matchMedia;
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  Element.prototype.scrollIntoView = () => {};
  await import('../src/viewer/main');

  const row = (id: string) => document.querySelector<HTMLElement>(`#list .row[data-id="${id}"]`);
  const note = (id: string) => row(id)!.nextElementSibling as HTMLElement;
  const toggle = (sel: string) => document.querySelector<HTMLInputElement>(`#layers-body ${sel}`)!.click();
  row('A2')!.click();
  expect(note('A2').textContent).toContain('the second note');
  document.getElementById('btn-layers')!.click();

  toggle('[data-layer="numbers"]');
  expect(note('A2').hidden).toBe(false);
  expect(note('A2').textContent).toContain('the second note');
  note('A2').querySelector<HTMLElement>('[data-go="A1"]')!.click(); // its buttons work too
  expect(note('A1').textContent).toContain('the first note');
  expect(note('A2').hidden).toBe(true);

  // a note whose layer is off and on again opens as it was
  row('A2')!.click();
  toggle('[data-cat="q"]');
  expect(row('A2')).toBeNull();
  toggle('[data-cat="q"]');
  expect(note('A2').textContent).toContain('the second note');
});
