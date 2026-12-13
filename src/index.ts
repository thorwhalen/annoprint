// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * annoprint: annotations on print, captured.
 *
 * This entry runs anywhere (Node, browsers, workers): plain functions, JSON in and JSON out.
 *   readPdf(bytes) -> pages with text in canonical order and character boxes (imports pdf.js on first use)
 *   anchorSet(draft, pdf) -> an anchored annotation set, problems to fix, notes
 *   checkSet(set, pdf) -> is every anchor still found
 *   fillReplica(template, set, bytes) -> one self-contained HTML page
 *   toW3C(set), toMarkdown(set), fromMarkdown(md)
 * From Node, `annoprint/node` adds readPdf with pdf.js's font data, buildReplica with the shipped
 * template, and the operations the CLI dispatches over.
 */
export * from './schema';
export { pageFromItems, boxesOf, unionBox, TEXT_MODEL, BOX_MODEL, type PageText, type PdfText, type Box as PageBox } from './pdf';
export { readPdf } from './read';
export { candidates, describe, fold, resolveTarget, reanchor, uniqueWindow, type Resolution, type Candidate } from './anchoring';
export { anchorSet, checkSet, pageInfo, sha256, textHash, type Problem, type Note } from './capture';
export { toW3C } from './w3c';
export { fromMarkdown, toMarkdown } from './markdown';
export { fillReplica, type ReplicaOptions } from './replica';
export { restatus, Answer, Answers, type RestatusOptions, type RestatusResult } from './restatus';
