// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Read a PDF's pages into annoprint's page model, with pdf.js (the legacy build: Node 20+ and
 * browsers, no canvas needed for text). pdf.js is imported only when this is first called.
 */
import { pageFromItems, type Item, type PageText, type PdfText } from './pdf';

type PdfJs = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfjsPromise: Promise<PdfJs> | undefined;
const loadPdfJs = () => (pdfjsPromise ??= import('pdfjs-dist/legacy/build/pdf.mjs'));

/** Read every page's text and character boxes from PDF bytes. */
export async function readPdf(
  data: Uint8Array,
  { pdfjs, standardFontDataUrl }: { pdfjs?: PdfJs; standardFontDataUrl?: string } = {},
): Promise<PdfText> {
  const lib = pdfjs ?? (await loadPdfJs());
  // pdf.js takes ownership of the buffer it is given: pass a copy. `standardFontDataUrl`: where
  // pdf.js finds the 14 standard fonts' metrics (the Node entry fills it in; a browser passes a URL).
  const task = lib.getDocument({ data: data.slice(), useSystemFonts: false, ...(standardFontDataUrl ? { standardFontDataUrl } : {}) });
  const doc = await task.promise;
  try {
    const pages: PageText[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const vp = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const items = (tc.items as unknown[]).filter((i): i is Item => typeof (i as Item).str === 'string');
      pages.push(pageFromItems(n, vp.width, vp.height, items, { transform: vp.transform }));
    }
    const fingerprint = doc.fingerprints?.[0] ?? undefined;
    return { pages, ...(fingerprint ? { fingerprint } : {}) };
  } finally {
    await task.destroy();
  }
}
