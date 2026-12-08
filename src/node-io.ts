// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The Node side of annoprint: reading PDFs with pdf.js's standard-font data found on disk, and
 * building a replica from the template shipped in dist/. Everything here is a thin wrapper over
 * a runtime-neutral function (`readPdf` in read.ts, `fillReplica` in replica.ts).
 */
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { dirname, join, sep } from 'node:path';
import { readPdf as readPdfWith } from './read';
import { fillReplica, type ReplicaOptions } from './replica';
import type { PdfText } from './pdf';

/**
 * Where pdf.js keeps the 14 standard fonts' metrics. Without it pdf.js warns once per document
 * (text extraction is unaffected). Resolved through package.json, which works under Node, tsx and
 * vitest alike.
 */
function standardFontDataUrl(): string | undefined {
  try {
    return join(dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')), 'standard_fonts') + sep;
  } catch {
    return undefined;
  }
}

/** Read every page's text and character boxes from PDF bytes (Node). */
export const readPdf = (data: Uint8Array, options: Parameters<typeof readPdfWith>[1] = {}): Promise<PdfText> => {
  const fonts = standardFontDataUrl();
  return readPdfWith(data, { ...(fonts ? { standardFontDataUrl: fonts } : {}), ...options });
};

/** The replica template built into dist/ (next to this module, or in dist/ when run from src/). */
export async function replicaTemplate(): Promise<string> {
  for (const rel of ['./replica-template.html', '../dist/replica-template.html']) {
    try {
      return await readFile(new URL(rel, import.meta.url), 'utf8');
    } catch {
      /* try the next place */
    }
  }
  throw new Error('replica-template.html not found: run `npm run build` first');
}

/** Build the replica page for an anchored set and its PDF. */
export async function buildReplica(set: unknown, pdf: Uint8Array, { template, ...options }: ReplicaOptions & { template?: string } = {}): Promise<string> {
  return fillReplica(template ?? (await replicaTemplate()), set, pdf, options);
}
