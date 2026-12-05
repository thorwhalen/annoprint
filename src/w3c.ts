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
 * the model has no term for are kept under `annoprint:` keys so nothing is lost.
 */
import type { Annotation, AnnotationSet, Target } from './schema';

const pct = (v: number) => Math.round(v * 10000) / 100;

function selector(sourceId: string, t: Target) {
  const refinements: object[] = [];
  if (t.quote) {
    refinements.push({ type: 'TextQuoteSelector', exact: t.quote.exact, ...(t.quote.prefix ? { prefix: t.quote.prefix } : {}), ...(t.quote.suffix ? { suffix: t.quote.suffix } : {}) });
    if (t.position) refinements.push({ type: 'TextPositionSelector', start: t.position.start, end: t.position.end });
  } else if (t.box) {
    refinements.push({ type: 'FragmentSelector', conformsTo: 'http://www.w3.org/TR/media-frags/', value: `xywh=percent:${pct(t.box.x)},${pct(t.box.y)},${pct(t.box.w)},${pct(t.box.h)}` });
  }
  const page = { type: 'FragmentSelector', conformsTo: 'http://tools.ietf.org/rfc/rfc8118', value: `page=${t.page}` };
  return {
    source: sourceId,
    selector: refinements.length === 1 ? { ...page, refinedBy: refinements[0] } : refinements.length ? { ...page, refinedBy: refinements } : page,
    ...(t.quote?.occurrence ? { 'annoprint:occurrence': t.quote.occurrence } : {}),
    ...(t.box ? { 'annoprint:box': t.box } : {}),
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
  if (a.ocr) body.push({ type: 'TextualBody', purpose: 'annoprint:transcribing', value: a.ocr.text ?? a.ocr.raw, 'annoprint:raw': a.ocr.raw, ...(a.ocr.confidence ? { 'annoprint:confidence': a.ocr.confidence } : {}) });
  for (const r of a.related ?? []) body.push({ type: 'SpecificResource', purpose: 'linking', source: r.url ?? r.doc ?? r.label, ...(r.selector ? { selector: r.selector } : {}), 'annoprint:label': r.label });
  const motivation = a.questions?.length ? 'questioning' : a.commentary || a.ocr ? 'commenting' : (MOTIVATION[a.mark] ?? 'commenting');
  return {
    id: `${sourceId}#annotation-${encodeURIComponent(a.id)}`,
    type: 'Annotation',
    motivation,
    body: body.length === 1 ? body[0] : body,
    target: a.targets.length === 1 ? selector(sourceId, a.targets[0]!) : a.targets.map((t) => selector(sourceId, t)),
    'annoprint:id': a.id,
    'annoprint:mark': a.mark,
    'annoprint:status': a.status,
    ...(a.order !== undefined ? { 'annoprint:order': a.order } : {}),
  };
}

/** The set as a W3C AnnotationCollection. */
export function toW3C(set: AnnotationSet) {
  const sourceId = set.source.uri ?? `urn:annoprint:${set.id}`;
  return {
    '@context': ['http://www.w3.org/ns/anno.jsonld', { annoprint: 'https://github.com/thorwhalen/annoprint#' }],
    id: `urn:annoprint:${set.id}`,
    type: 'AnnotationCollection',
    label: set.title ?? `Annotations on ${set.source.title}`,
    total: set.annotations.length,
    first: {
      type: 'AnnotationPage',
      partOf: `urn:annoprint:${set.id}`,
      items: set.annotations.map((a) => toW3CAnnotation(set, a)),
    },
    'annoprint:source': { ...set.source, id: sourceId },
  };
}
