// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Whole-set operations: anchor a draft the agent wrote, check an anchored set against its PDF.
 *
 * Plain functions, JSON in and JSON out, so the CLI, an MCP server or a page can call them alike.
 */
import { fold, resolveTarget, reanchor, storedBox, uniqueWindow, withoutComputed } from './anchoring';
import { parseDroppingOptional } from './lenient';
import { BOX_MODEL, boxesOf, TEXT_MODEL, unionBox } from './pdf';
import type { PdfText, PageText } from './pdf';
import { AnnotationSet, AnnotationSetInput, SCHEMA_ID, Target, type Annotation, type AnnotationSetInput as SetInput, type TargetInput } from './schema';

export interface Problem {
  annotation: string;
  target: number;
  reason: string;
  message: string;
  candidates?: { start: number; context: string }[];
}

export interface Note {
  annotation: string;
  target: number;
  how: string;
  quality: number;
  decidedBy?: string;
}

/** FNV-1a over a string: a cheap fingerprint of a page's text. */
export function textHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

/** SHA-256 of bytes, hex (Web Crypto: Node 20+ and browsers). */
export async function sha256(data: Uint8Array): Promise<string> {
  const d = await globalThis.crypto.subtle.digest('SHA-256', data as BufferSource);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** Source facts derived from the PDF: page sizes and text hashes. */
export function pageInfo(pdf: PdfText) {
  return pdf.pages.map((p) => ({ n: p.n, width: round2(p.width), height: round2(p.height), textHash: textHash(p.text) }));
}
const round2 = (v: number) => Math.round(v * 100) / 100;

/** The box model that missed how a page is turned, cropped or scaled. */
const UNTURNED_BOX_MODEL = 'helvetica-estimate/1';
const Computed = Target.pick({ rects: true, unique: true });

/**
 * A target of a set made under the first box model, with the box that model gave its passage measured
 * again, since it can settle a repeat. Only a box known to be computed is touched: the target still has
 * a quote, the page its text, the position its passage (it gives the same `unique`), and the box is that of the
 * `rects`. Any other may be somebody's, and stays as written.
 */
function remeasured(t: TargetInput, { source }: SetInput, pages: PageText[]): TargetInput {
  if (source.boxModel !== UNTURNED_BOX_MODEL || source.textModel !== TEXT_MODEL) return t;
  const { quote, box, position } = t;
  const { rects, unique } = Computed.safeParse(t).data ?? {};
  const page = pages.find((p) => p.n === t.page);
  const known = source.pages?.find((p) => p.n === t.page)?.textHash;
  if (!quote || !box || !position || !rects || !page || known !== textHash(page.text)) return t;
  const passage = fold(page.text.slice(position.start, position.end)).text;
  if (!passage || unique !== uniqueWindow(page, position.start, position.end)) return t;
  const stored = unionBox(rects);
  // each number was rounded on its own
  if (!stored || (['x', 'y', 'w', 'h'] as const).some((k) => Math.abs(box[k] - stored[k]) > 3e-4)) return t;
  const now = unionBox(boxesOf(page, position.start, Math.min(position.end, page.text.length)));
  return now ? { ...t, box: storedBox(now) } : t;
}

/**
 * Anchor every target of a draft set against the PDF's pages.
 *
 * Returns the anchored set (targets that could not be anchored are kept as written, so nothing
 * the person said is lost), the problems to fix (not found, ambiguous with the candidates), and
 * a note per anchored target saying how it was matched (exact, ignoring spaces, approximately)
 * and what decided between repeats. Annotations are numbered in `order` when they have none.
 */
export function anchorSet(input: unknown, pdf: PdfText, { minQuality = 0.75 } = {}): { set: AnnotationSet; problems: Problem[]; notes: Note[] } {
  const draft: SetInput = AnnotationSetInput.parse(input);
  const problems: Problem[] = [];
  const notes: Note[] = [];
  const annotations: Annotation[] = draft.annotations.map((a, i) => {
    const targets: Target[] = a.targets.map((given, j) => {
      const t = remeasured(given, draft, pdf.pages);
      const r = resolveTarget(pdf.pages, t, { minQuality });
      if (r.ok) {
        notes.push({ annotation: a.id, target: j, how: r.how, quality: Math.round(r.quality * 100) / 100, ...(r.decidedBy ? { decidedBy: r.decidedBy } : {}) });
        return r.target;
      }
      problems.push({ annotation: a.id, target: j, reason: r.reason, message: r.message, ...(r.candidates ? { candidates: r.candidates } : {}) });
      // Keep all that was written, with the quote in the anchored shape so the set stays valid.
      const { quote, ...written } = withoutComputed(t);
      return { ...written, ...(quote === undefined ? {} : { quote: typeof quote === 'string' ? { exact: quote } : quote }) };
    });
    return { ...a, order: a.order ?? i + 1, targets };
  });
  const set = AnnotationSet.parse({
    ...draft,
    schema: SCHEMA_ID,
    source: { ...draft.source, pages: pageInfo(pdf), textModel: TEXT_MODEL, boxModel: BOX_MODEL, ...(pdf.fingerprint ? { fingerprint: pdf.fingerprint } : {}) },
    annotations,
  });
  return { set, problems, notes };
}

/**
 * Check an anchored set against a PDF: every quote found again on its page (exactly, or only
 * approximately because the page changed), every annotation complete enough to show.
 */
export function checkSet(input: unknown, pdf?: PdfText): { ok: boolean; problems: Problem[]; warnings: Problem[] } {
  const { set, dropped } = parseDroppingOptional(input);
  const problems: Problem[] = dropped.map((d) => ({ annotation: '*', target: -1, reason: 'bad-field', message: `${d.field} is not the right shape, so a replica leaves it out: ${d.why}` }));
  const warnings: Problem[] = [];
  const ids = new Set<string>();
  for (const a of set.annotations) {
    if (ids.has(a.id)) problems.push({ annotation: a.id, target: -1, reason: 'duplicate-id', message: `id ${a.id} is used twice` });
    ids.add(a.id);
    // The replica reads `#q=...` as a link to a passage, so such a note could never be opened.
    if (a.id.startsWith('q=')) problems.push({ annotation: a.id, target: -1, reason: 'bad-id', message: `id ${a.id} starts with "q=", which a replica reads as a passage link` });
    // The static notes link to `#note-<id>`, so an id `note-<other id>` would open in its place.
    if (a.id.startsWith('note-') && set.annotations.some((b) => b.id === a.id.slice(5))) problems.push({ annotation: a.id, target: -1, reason: 'bad-id', message: `id ${a.id} is the notes' link to ${a.id.slice(5)}, so that link would open this note instead` });
    if (!a.title) warnings.push({ annotation: a.id, target: -1, reason: 'no-title', message: 'no title: the replica will show the handwriting instead' });
    for (const s of a.see ?? []) if (!set.annotations.some((b) => b.id === s)) warnings.push({ annotation: a.id, target: -1, reason: 'bad-see', message: `see: ${s} is not in this set` });
    if (a.category && !set.categories?.some((c) => c.id === a.category)) warnings.push({ annotation: a.id, target: -1, reason: 'bad-category', message: `category ${a.category} is not in categories` });
    if (a.shape && !set.shapes?.some((k) => k.id === a.shape)) warnings.push({ annotation: a.id, target: -1, reason: 'bad-shape', message: `shape ${a.shape} is not in shapes` });
    a.targets.forEach((t, j) => {
      if (!t.quote && !t.box) problems.push({ annotation: a.id, target: j, reason: 'empty-target', message: 'a target needs a quote or a box' });
      if (!pdf || !t.quote) return;
      const page: PageText | undefined = pdf.pages.find((p) => p.n === t.page);
      if (!page) return void problems.push({ annotation: a.id, target: j, reason: 'no-page', message: `page ${t.page} is not in the PDF` });
      const r = reanchor(page, t);
      if (!r) problems.push({ annotation: a.id, target: j, reason: 'orphan', message: `"${t.quote.exact}" is no longer on page ${t.page}` });
      else if (r.how === 'fuzzy') warnings.push({ annotation: a.id, target: j, reason: 'moved', message: `"${t.quote.exact}" only matches approximately: the page changed; run anchor again` });
      else if (t.position && (r.start !== t.position.start || r.end !== t.position.end)) warnings.push({ annotation: a.id, target: j, reason: 'shifted', message: 'the quote is found, at another offset: run anchor again to refresh positions and boxes' });
    });
  }
  if (pdf && set.source.textModel && set.source.textModel !== TEXT_MODEL)
    warnings.push({ annotation: '*', target: -1, reason: 'text-model-changed', message: `positions were computed under ${set.source.textModel}, this annoprint reads text as ${TEXT_MODEL}: run anchor again before trusting positions or "shifted" warnings` });
  if (pdf && set.source.pages) {
    for (const p of set.source.pages) {
      const page = pdf.pages.find((x) => x.n === p.n);
      if (page && p.textHash && p.textHash !== textHash(page.text)) warnings.push({ annotation: '*', target: -1, reason: 'page-changed', message: `page ${p.n}'s text differs from the one annotated` });
    }
  }
  return { ok: problems.length === 0, problems, warnings };
}
