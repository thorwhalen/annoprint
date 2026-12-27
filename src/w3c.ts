// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Export to the W3C Web Annotation Data Model (JSON-LD): an AnnotationCollection with one
 * AnnotationPage.
 *
 * Each target is the source document refined to its page by a FragmentSelector (RFC 8118,
 * `page=N`), refined in turn by the TextQuoteSelector and TextPositionSelector of the marked
 * text, or by a Media Fragments `xywh=percent:` region when the mark is on no text. Bodies are
 * TextualBody items with a `purpose`: the title describes, the commentary comments, each
 * question questions, the category tags, the raw reading is kept as a transcription. Fields
 * the model has no term for, and keys the schema does not know, are kept under `annoprint:` keys so
 * nothing is lost. Replies follow the annotation they answer, as annotations with motivation `replying`.
 */
import type { Annotation, AnnotationSet, Target } from './schema';

/** Every field of `o` that the export has not said in the model's own terms, as `annoprint:<field>`. */
const rest = (o: object, said: string[]) => Object.fromEntries(Object.entries(o).filter(([k, v]) => v !== undefined && !said.includes(k)).map(([k, v]) => [`annoprint:${k}`, v]));

const pct = (v: number) => Math.round(v * 10000) / 100;

function selector(sourceId: string, t: Target) {
  const refinements: object[] = [];
  if (t.quote) {
    refinements.push({ type: 'TextQuoteSelector', exact: t.quote.exact, ...(t.quote.prefix ? { prefix: t.quote.prefix } : {}), ...(t.quote.suffix ? { suffix: t.quote.suffix } : {}), ...rest(t.quote, ['exact', 'prefix', 'suffix', 'occurrence']) });
    if (t.position) refinements.push({ type: 'TextPositionSelector', start: t.position.start, end: t.position.end });
  } else if (t.box) {
    refinements.push({ type: 'FragmentSelector', conformsTo: 'http://www.w3.org/TR/media-frags/', value: `xywh=percent:${pct(t.box.x)},${pct(t.box.y)},${pct(t.box.w)},${pct(t.box.h)}` });
  }
  const page = { type: 'FragmentSelector', conformsTo: 'http://tools.ietf.org/rfc/rfc8118', value: `page=${t.page}` };
  return {
    source: sourceId,
    selector: refinements.length === 1 ? { ...page, refinedBy: refinements[0] } : refinements.length ? { ...page, refinedBy: refinements } : page,
    ...rest(t, ['page', 'quote', ...(t.quote ? ['position'] : [])]),
    ...(t.quote?.occurrence ? { 'annoprint:occurrence': t.quote.occurrence } : {}),
  };
}

const MOTIVATION: Partial<Record<Annotation['mark'], string>> = { highlight: 'highlighting', underline: 'highlighting', circle: 'highlighting', box: 'highlighting', arrow: 'linking', connector: 'linking', 'question-mark': 'questioning' };

function toW3CAnnotation(set: AnnotationSet, a: Annotation) {
  const sourceId = set.source.uri ?? `urn:annoprint:${set.id}`;
  const body: object[] = [];
  if (a.title) body.push({ type: 'TextualBody', purpose: 'describing', value: a.title, format: 'text/plain' });
  if (a.commentary) body.push({ type: 'TextualBody', purpose: 'commenting', value: a.commentary, format: 'text/markdown' });
  for (const q of a.questions ?? []) body.push({ type: 'TextualBody', purpose: 'questioning', value: q, format: 'text/plain' });
  if (a.category) body.push({ type: 'TextualBody', purpose: 'tagging', value: set.categories?.find((c) => c.id === a.category)?.label ?? a.category });
  if (a.shape) {
    // The second key: a tag like the category, told apart by the glyph it is drawn as.
    const key = set.shapes?.find((k) => k.id === a.shape);
    body.push({ type: 'TextualBody', purpose: 'tagging', value: key?.label ?? a.shape, ...(key ? { 'annoprint:shape': key.shape } : { 'annoprint:shape-id': a.shape }) });
  }
  if (a.ocr) body.push({ type: 'TextualBody', purpose: 'annoprint:transcribing', value: a.ocr.text ?? a.ocr.raw, ...rest(a.ocr, ['text']) });
  for (const r of a.related ?? []) body.push({ type: 'SpecificResource', purpose: 'linking', source: r.url ?? r.doc ?? r.label, ...(r.selector ? { selector: r.selector } : {}), ...rest(r, ['url', 'selector', ...(r.url === undefined ? ['doc'] : [])]) });
  const motivation = a.questions?.length ? 'questioning' : a.commentary || a.ocr ? 'commenting' : (MOTIVATION[a.mark] ?? 'commenting');
  return {
    id: `${sourceId}#annotation-${encodeURIComponent(a.id)}`,
    type: 'Annotation',
    motivation,
    body: body.length === 1 ? body[0] : body,
    target: a.targets.length === 1 ? selector(sourceId, a.targets[0]!) : a.targets.map((t) => selector(sourceId, t)),
    ...(a.shape ? { 'annoprint:shape-id': a.shape } : {}),
    ...rest(a, ['title', 'commentary', 'questions', 'shape', 'ocr', 'related', 'targets', 'replies']),
  };
}

/** Each reply is an annotation of its own whose target is the annotation it answers. */
function toW3CReplies(a: Annotation, parentId: string) {
  return (a.replies ?? []).map((r, i) => ({
    // `/` is always percent-encoded in an annotation's own id, so a reply id can never equal one.
    id: `${parentId}/reply/${i + 1}`,
    type: 'Annotation',
    motivation: 'replying',
    creator: { type: 'Person', name: r.by },
    // `created` must be a date-time; a bare date is kept as written rather than given an invented time.
    ...(/^\d{4}-\d\d-\d\dT/.test(r.at) ? { created: r.at } : { 'annoprint:at': r.at }),
    body: { type: 'TextualBody', value: r.text, format: 'text/markdown' },
    target: parentId,
    ...rest(r, ['by', 'at', 'text']),
  }));
}

/** The set as a W3C AnnotationCollection. */
export function toW3C(set: AnnotationSet) {
  const sourceId = set.source.uri ?? `urn:annoprint:${set.id}`;
  const items = set.annotations.flatMap((a) => {
    const item = toW3CAnnotation(set, a);
    return [item, ...toW3CReplies(a, item.id)];
  });
  return {
    '@context': ['http://www.w3.org/ns/anno.jsonld', { annoprint: 'https://github.com/thorwhalen/annoprint#' }],
    id: `urn:annoprint:${set.id}`,
    type: 'AnnotationCollection',
    label: set.title ?? `Annotations on ${set.source.title}`,
    total: items.length,
    first: {
      type: 'AnnotationPage',
      partOf: `urn:annoprint:${set.id}`,
      items,
    },
    ...rest(set, ['id', 'title', 'source', 'annotations']),
    'annoprint:source': { ...set.source, id: sourceId },
  };
}
