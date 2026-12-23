// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The annotation set: the SSOT for annoprint's data (Zod). `annoprint schema` prints it as JSON Schema.
 *
 * Flat and agent-friendly on purpose; `toW3C` (w3c.ts) derives the W3C Web Annotation form
 * (an AnnotationCollection whose targets are FragmentSelector `page=N` refined by a
 * TextQuoteSelector and a TextPositionSelector, or by an `xywh=percent:` region).
 *
 * A target names a page and, when the mark touches printed text, the text: `quote` is the key
 * (W3C TextQuoteSelector plus `occurrence`, which match of `exact` on the page, from 1),
 * `position` is a hint into the page's canonical text (pdf.ts), `box`/`rects` are where it is
 * drawn, as fractions of the page. A mark on no text (a note in empty space) has only `box`.
 */
import { z } from 'zod';

export const SCHEMA_ID = 'annoprint/annotation-set/0.1';
/** Every 0.x set is read by this version; a 1.x would need a migration. */
export const SCHEMA_ID_PATTERN = /^annoprint\/annotation-set\/0\.\d+$/;

export const Box = z
  .object({
    x: z.number().min(-0.05).max(1.05),
    y: z.number().min(-0.05).max(1.05),
    w: z.number().min(0).max(1.1),
    h: z.number().min(0).max(1.1),
  })
  .describe('A box as fractions of the page width and height, origin at the top left (maps to CSS percentages and to W3C xywh=percent:).');

export const Quote = z
  .looseObject({
    exact: z.string().min(1).describe('The marked text, as printed (the page text, not a reading of the photo).'),
    prefix: z.string().optional().describe('Text just before `exact` on the page.'),
    suffix: z.string().optional().describe('Text just after `exact` on the page.'),
    occurrence: z.number().int().min(1).optional().describe('Which match of `exact` on the page this is, from 1, in canonical text order.'),
  })
  .describe('W3C TextQuoteSelector, plus the occurrence index.');

export const Position = z
  .object({ start: z.number().int().min(0), end: z.number().int().min(0) })
  .describe('W3C TextPositionSelector into the page text in canonical order. A hint: the quote wins when they disagree.');

export const Target = z
  .looseObject({
    page: z.number().int().min(1),
    quote: Quote.optional(),
    position: Position.optional(),
    box: Box.optional().describe('The whole target, for regions and for placing a note.'),
    rects: z.array(Box).optional().describe('One box per line of the quoted text, for drawing highlights.'),
    unique: z.string().optional().describe('The shortest window of whole words around `exact` that occurs once on the page: a human-readable key, verified unique when it was computed.'),
    role: z.enum(['from', 'to']).optional().describe('For an arrow or connector: which end this target is.'),
    near: z.string().optional().describe('Printed text close before the mark, as written: picks between repeated quotes. Kept only while the target is not anchored.'),
    note: z.string().optional().describe('A remark on where the mark is or what it covers, by the person who made it ("the box in the margin, not the heading").'),
  })
  .describe('Where an annotation points: a page, and the marked text or region on it.');

export const Mark = z
  .enum(['underline', 'circle', 'box', 'highlight', 'bracket', 'strike', 'arrow', 'connector', 'margin-note', 'question-mark', 'tick', 'other'])
  .describe('What the pen did. `margin-note` is writing with no other mark; an `arrow` points from its first target to its second when it has two.');

export const Ocr = z
  .looseObject({
    raw: z.string().describe('The first reading of the handwriting, kept as the record: never edited.'),
    text: z.string().optional().describe('The verified reading, after the person confirmed or corrected it.'),
    confidence: z.enum(['high', 'medium', 'low']).optional().describe('How sure the first reading was; drives what is read back for confirmation.'),
    by: z.string().optional().describe('What read it: the agent model, an OCR engine.'),
    verified: z
      .enum(['voice', 'screen', 'typed'])
      .optional()
      .describe('How the person confirmed `text`: read back aloud, checked on a screen, or typed by them. Absent: not yet confirmed.'),
  })
  .describe('The handwriting: raw reading, and the verified one.');

export const Related = z
  .looseObject({
    label: z.string(),
    doc: z.string().optional().describe('The other document: an id or URI.'),
    url: z.string().optional().describe('A link that opens it, ideally at the passage.'),
    note: z.string().optional(),
    selector: z
      .object({ type: z.literal('TextQuoteSelector').default('TextQuoteSelector'), exact: z.string(), prefix: z.string().optional(), suffix: z.string().optional() })
      .optional(),
  })
  .describe('A passage in another document this annotation relates to.');

export const Reply = z
  .looseObject({
    by: z.string().min(1).describe('Who answered.'),
    at: z.string().min(1).describe('When: an ISO 8601 date or date-time.'),
    text: z.string().min(1).describe('Markdown: the answer, in the words of whoever gave it.'),
    ref: z.string().optional().describe('Where the answer was given: a URL or an id (a message, a comment).'),
  })
  .describe('An answer to an annotation by someone else, kept apart from the annotator\'s commentary and the agent\'s note (W3C motivation `replying`).');

export const Annotation = z.looseObject({
  id: z.string().min(1).describe('Stable and human-readable, e.g. A7.'),
  order: z.number().optional().describe('Position in reading order on the paper: top to bottom, left to right.'),
  mark: Mark.default('other'),
  targets: z.array(Target).min(1).describe('targets[0] is the primary one.'),
  ocr: Ocr.optional(),
  title: z.string().optional().describe('A short, clean statement of the annotation.'),
  commentary: z.string().optional().describe('Markdown: the expandable detail, from the person explaining it.'),
  agentNote: z.string().optional().describe('Markdown written by an agent (findings, cross-references), kept apart from the person\'s commentary so it is never read as their words.'),
  status: z.enum(['draft', 'to-confirm', 'confirmed']).default('draft').describe('draft: read, not yet discussed; to-confirm: holds an interpretation the person has not confirmed; confirmed.'),
  category: z.string().optional().describe('An id from the set\'s `categories` (drives highlight colour).'),
  shape: z.string().optional().describe('An id from the set\'s `shapes` (drives the shape drawn in the chip): a second key beside the colour.'),
  followup: z.string().optional().describe('What is left to do about it (set by `restatus`); listed in the front matter.'),
  replies: z.array(Reply).optional().describe('Answers from others, oldest first.'),
  questions: z.array(z.string()).optional(),
  related: z.array(Related).optional(),
  see: z.array(z.string()).optional().describe('Ids of other annotations in this set.'),
});

export const Category = z.looseObject({ id: z.string(), label: z.string(), color: z.string().optional() });

export const SHAPES = ['circle', 'diamond', 'square', 'triangle'] as const;
export const ShapeName = z.enum(SHAPES);

export const ShapeKey = z.looseObject({
  id: z.string(),
  label: z.string(),
  shape: ShapeName.describe('The glyph drawn in the annotation\'s chip and in the legend.'),
}).describe('One value of the second key: what kind of note it is, drawn as a shape (the colour carries the category).');

export const PageInfo = z.looseObject({
  n: z.number().int().min(1),
  width: z.number().describe('PDF points.'),
  height: z.number().describe('PDF points.'),
  textHash: z.string().optional().describe('Hash of the page text in canonical order: a changed page fails it.'),
});

export const Source = z.looseObject({
  title: z.string(),
  uri: z.string().optional().describe('Where the document is: a file path, a URL, an archive id (annals:<id>).'),
  sha256: z.string().optional().describe('Of the PDF bytes.'),
  fingerprint: z.string().optional().describe('The PDF\'s /ID.'),
  pages: z.array(PageInfo).optional(),
  textModel: z.string().optional().describe('How page text and offsets were produced (e.g. pdfjs-runs/1): positions are only comparable under the same model.'),
  boxModel: z.string().optional().describe('How the stored `box` and `rects` were measured (e.g. helvetica-estimate/1). They are a cache: a viewer recomputes them from `position` when it can.'),
});

export const Capture = z.looseObject({
  method: z.string().optional().describe('e.g. photo+voice.'),
  photos: z.array(z.looseObject({ page: z.number().int().min(1), file: z.string() })).optional(),
  by: z.string().optional(),
  at: z.string().optional(),
});

export const FrontMatter = z
  .looseObject({
    text: z.string().optional().describe('Markdown: an introduction.'),
    groups: z
      .array(z.looseObject({ title: z.string(), plain: z.string().optional().describe('Plain text, shown as written.'), text: z.string().optional().describe('Markdown.'), ids: z.array(z.string()).optional().describe('Ids of annotations in this set, shown as links.') }))
      .optional()
      .describe('Named lists of annotations ("review these first", a theme).'),
  })
  .describe('What the replica shows above the pages, with a legend of the categories.');

export const Labels = z
  .looseObject({ agentNote: z.string().trim().min(1).optional(), questions: z.string().trim().min(1).optional() })
  .describe("This set's own headings for the agent's note and the questions (the agent's name, \"Ask Sam\").");

export const AnnotationSet = z.looseObject({
  schema: z
    .string()
    .regex(SCHEMA_ID_PATTERN, `a schema id of the form ${SCHEMA_ID.replace(/\d+$/, 'N')}`)
    .default(SCHEMA_ID)
    .describe('Any 0.x is read; files keep their id until rewritten. Unknown keys are kept on rewrite.'),
  id: z.string().min(1),
  title: z.string().optional(),
  source: Source,
  capture: Capture.optional(),
  categories: z.array(Category).optional(),
  shapes: z.array(ShapeKey).optional().describe('A second key, drawn as a shape beside the colour of `categories`: kind of note, say, where the colour is where it stands. Absent: no shapes.'),
  frontMatter: FrontMatter.optional(),
  labels: Labels.optional(),
  annotations: z.array(Annotation),
});

// ---- Input: what an agent writes before anchoring ----

export const TargetInput = z
  .looseObject({
    page: z.number().int().min(1),
    quote: z.union([z.string().min(1), Quote]).optional().describe('The marked printed text, as read: a string, or a quote with context.'),
    near: z.string().optional().describe('Printed text close before the mark (a heading, a box title): picks between repeated quotes.'),
    position: Position.optional(),
    box: Box.optional().describe('Where the mark is, read from the photo; required when there is no quote.'),
    role: z.enum(['from', 'to']).optional(),
    note: Target.shape.note,
  })
  .refine((t) => t.quote !== undefined || t.box !== undefined, { message: 'a target needs a quote or a box' });

export const AnnotationInput = Annotation.extend({ targets: z.array(TargetInput).min(1) });

export const AnnotationSetInput = AnnotationSet.extend({ annotations: z.array(AnnotationInput) });

export type Box = z.infer<typeof Box>;
export type Quote = z.infer<typeof Quote>;
export type Target = z.infer<typeof Target>;
export type Annotation = z.infer<typeof Annotation>;
export type AnnotationSet = z.infer<typeof AnnotationSet>;
export type TargetInput = z.infer<typeof TargetInput>;
export type AnnotationInput = z.infer<typeof AnnotationInput>;
export type AnnotationSetInput = z.infer<typeof AnnotationSetInput>;
export type Related = z.infer<typeof Related>;
export type Reply = z.infer<typeof Reply>;
export type Category = z.infer<typeof Category>;
export type ShapeKey = z.infer<typeof ShapeKey>;
