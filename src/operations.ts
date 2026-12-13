// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * annoprint's operations: the single list every surface dispatches over (the CLI today; an MCP
 * server or an HTTP route would map onto the same functions). Bytes and JSON in, JSON or text
 * out; no files, no argv: reading and writing files is the surface's job.
 */
import { z } from 'zod';
import { candidates, resolveTarget } from './anchoring';
import { anchorSet, checkSet, sha256 } from './capture';
import { fromMarkdown, toMarkdown } from './markdown';
import { buildReplica, readPdf } from './node-io';
import { restatus as restatusSet } from './restatus';
import { AnnotationSet, AnnotationSetInput } from './schema';
import { toW3C } from './w3c';

/** The page text in canonical order: what quotes are matched against. */
export async function pdfPages(pdf: Uint8Array, { page }: { page?: number } = {}) {
  const doc = await readPdf(pdf);
  return { pages: doc.pages.filter((x) => !page || x.n === page).map(({ n, width, height, text }) => ({ n, width, height, text })) };
}

/** Where a phrase is on each page: how many times, and how it would anchor (with `near`). */
export async function findPhrase(pdf: Uint8Array, text: string, { page, near }: { page?: number; near?: string } = {}) {
  const doc = await readPdf(pdf);
  return doc.pages
    .filter((x) => !page || x.n === page)
    .map((pg) => ({ page: pg.n, matches: candidates(pg, text).length, resolved: resolveTarget([pg], { page: pg.n, quote: text, ...(near ? { near } : {}) }) }))
    .filter((x) => x.matches);
}

/** Anchor a draft set on its PDF, recording the PDF's hash in `source`. */
export async function anchorPdf(draft: unknown, pdf: Uint8Array, { minQuality }: { minQuality?: number } = {}) {
  const input = AnnotationSetInput.parse(draft);
  input.source = { ...input.source, sha256: await sha256(pdf) };
  return anchorSet(input, await readPdf(pdf), minQuality === undefined ? {} : { minQuality });
}

/** Check an anchored set, against its PDF when given. */
export async function checkPdf(set: unknown, pdf?: Uint8Array) {
  return checkSet(set, pdf ? await readPdf(pdf) : undefined);
}

/** The replica page (HTML) for an anchored set and its PDF. */
export const replicaOf = (set: unknown, pdf: Uint8Array, options: Parameters<typeof buildReplica>[2] = {}) => buildReplica(set, pdf, options);

/**
 * Annotations written in Markdown to a set: anchored when the PDF is given (with problems and
 * notes, as `anchorPdf`), else a draft.
 */
export async function importMarkdown(
  md: string,
  { pdf, title, uri, id = 'annotations', page }: { pdf?: Uint8Array; title?: string; uri?: string; id?: string; page?: number } = {},
) {
  const draft = AnnotationSetInput.parse({
    id,
    ...(title ? { title } : {}),
    source: { title: title ?? 'Document', ...(uri ? { uri } : {}) },
    annotations: fromMarkdown(md, page ? { page } : {}),
  });
  return pdf ? anchorPdf(draft, pdf) : { draft, problems: [], notes: [] };
}

export const EXPORT_FORMATS = ['md', 'w3c', 'json'] as const;
export type ExportFormat = (typeof EXPORT_FORMATS)[number];

/** A set as Markdown (one section per annotation), W3C Web Annotation JSON-LD, or the set. */
export function exportSet(set: unknown, format: ExportFormat = 'md') {
  const parsed = AnnotationSet.parse(set);
  if (format === 'md') return toMarkdown(parsed);
  if (format === 'w3c') return toW3C(parsed);
  if (format === 'json') return parsed;
  throw new Error(`unknown format ${String(format)}: ${EXPORT_FORMATS.join(', ')}`);
}

/** A set with new statuses, answers and a list of what is left, from a mapping `{id: {status, reply, followup?}}`. */
export const restatus = restatusSet;

/** The JSON Schema of a set, or of a draft (`input`). */
export const jsonSchema = ({ input = false }: { input?: boolean } = {}) =>
  z.toJSONSchema(input ? AnnotationSetInput : AnnotationSet, { io: 'input', unrepresentable: 'any' });

/** Every operation, by the name the CLI uses for it. */
export const operations = {
  pages: pdfPages,
  find: findPhrase,
  anchor: anchorPdf,
  check: checkPdf,
  replica: replicaOf,
  import: importMarkdown,
  export: exportSet,
  restatus,
  schema: jsonSchema,
} as const;
