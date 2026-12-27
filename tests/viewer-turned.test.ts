// @vitest-environment jsdom
/** The replica's page script on a turned page: a mark is drawn on its words, whatever boxes an older set stored. */
import { readFileSync } from 'node:fs';
import { degrees, PDFDocument, StandardFonts } from 'pdf-lib';
import { expect, it, vi } from 'vitest';
import { AnnotationSet } from '../src/schema';

it('draws a mark on the words of a turned page', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage([600, 800]);
  page.setRotation(degrees(90));
  // shown on a page of 800 by 600, level, its baseline starting 200 from the left and 300 from the top
  page.drawText('Name an owner', { x: 300, y: 200, size: 20, font: await doc.embedFont(StandardFonts.Helvetica), rotate: degrees(90) });
  const stored = { x: 0.9, y: 0.9, w: 0.05, h: 0.05 };
  const set = AnnotationSet.parse({
    id: 's', source: { title: 'T' },
    annotations: [{ id: 'A1', title: 'One', targets: [{ page: 1, quote: { exact: 'Name' }, position: { start: 0, end: 4 }, box: stored, rects: [stored] }] }],
  });
  const html = readFileSync('src/viewer/template.html', 'utf8');
  document.body.innerHTML = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)![1]!.replace('/*DATA*/', () => JSON.stringify(set)).replace('/*PDF*/', await doc.saveAsBase64());
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('min-width'), addEventListener() {} }));
  window.matchMedia = globalThis.matchMedia;
  vi.stubGlobal('CSS', { escape: (s: string) => s });
  // The marks are drawn before the page's picture, which jsdom cannot paint: stop there.
  const { getContext } = HTMLCanvasElement.prototype;
  HTMLCanvasElement.prototype.getContext = (() => { throw new Error('no canvas here'); }) as never;
  const stopped: unknown[] = [];
  const stop = (e: unknown) => { stopped.push(e); };
  process.on('unhandledRejection', stop);
  try {
    await import('../src/viewer/main');
    const mark = await vi.waitFor(() => {
      const el = document.querySelector<HTMLElement>('.hl[data-id="A1"]');
      if (!el) throw new Error(`no mark yet: ${document.getElementById('pages')!.textContent}`);
      return el;
    }, 5000);
    await vi.waitFor(() => expect(stopped.map(String)).toEqual(['Error: no canvas here']));
    // drawn with a hair of padding
    expect(Math.abs(parseFloat(mark.style.left) - (100 * 200) / 800)).toBeLessThan(0.5);
    expect(Math.abs(parseFloat(mark.style.top) - (100 * (300 - 0.78 * 20)) / 600)).toBeLessThan(0.5);
  } finally {
    process.off('unhandledRejection', stop);
    HTMLCanvasElement.prototype.getContext = getContext;
    vi.unstubAllGlobals();
  }
}, 15_000);
