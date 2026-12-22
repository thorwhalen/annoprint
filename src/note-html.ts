// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * One annotation as HTML, shared by the replica's script (the detail pane and sheet) and by the
 * static notes section `fillReplica` writes into the page, which needs no script and so survives
 * printing. Pure string functions; everything from the set is escaped.
 */
import type { Annotation, AnnotationSet, Target } from './schema';
import { esc, renderMarkdown } from './md-html';

const INK = '#1f47b8';
// Okabe-Ito-like hues, darkened so white text on a chip passes 4.5:1, none near the rust that marks
// the selection; each category also gets its own underline style, so colour is never the only cue.
const PALETTE = ['#0b62a8', '#6a4c9c', '#00785a', '#a3478a', '#856100', '#2b6c99'];
const STYLES = ['solid', 'dashed', 'dotted', 'double', 'solid', 'dashed'];

/** A set's own colour is used only when it is plainly a colour: it ends up inside a style attribute. */
const SAFE_COLOR = /^(#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})|(?!(?:inherit|initial|unset|revert|none)$)[a-z]+|(rgb|rgba|hsl|hsla|oklch|oklab|lab|lch)\([0-9a-z.,%/ +-]*\))$/i;

/** Colour, underline style and label of every category, and of an annotation. */
export function categoryLook(set: Pick<AnnotationSet, 'categories'>) {
  const categories = new Map(
    (set.categories ?? []).map((c, i) => [c.id, { ...c, color: c.color && SAFE_COLOR.test(c.color) ? c.color : PALETTE[i % PALETTE.length]!, style: STYLES[i % STYLES.length]! }]),
  );
  const of = (a: Annotation) => (a.category ? categories.get(a.category) : undefined);
  return { categories, of, colorOf: (a: Annotation) => of(a)?.color ?? INK, styleOf: (a: Annotation) => of(a)?.style ?? 'solid' };
}

/** The glyph of each shape: text, not a clipped box, so a chip's label is never cut. */
export const SHAPE_GLYPHS: Record<string, string> = { circle: '●', diamond: '◆', square: '■', triangle: '▲' };

/** Shape key of a set: each value with its glyph, and the glyph of an annotation. */
export function shapeLook(set: Pick<AnnotationSet, 'shapes'>) {
  const shapes = new Map((set.shapes ?? []).filter((k) => Object.hasOwn(SHAPE_GLYPHS, k.shape)).map((k) => [k.id, { ...k, glyph: SHAPE_GLYPHS[k.shape]! }]));
  const of = (a: Annotation) => (a.shape ? shapes.get(a.shape) : undefined);
  /** The glyph as a prefix for a chip ('' when the annotation has none). It is decoration: the label names it. */
  const glyphOf = (a: Annotation) => of(a)?.glyph ?? '';
  return { shapes, of, glyphOf };
}

/** `glyph` as the span a chip starts with (''  for none). */
export const glyphHtml = (glyph: string) => (glyph ? `<span class="shape" aria-hidden="true">${glyph}</span>` : '');

export const inReadingOrder = (annotations: Annotation[]) => [...annotations].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));

export const label = (a: Annotation) => a.title || a.ocr?.text || a.ocr?.raw || a.id;

/** Where a target is: the page and the quoted words (cut at `max` characters when given). */
export function quoteLine(t: Target, { max = Infinity }: { max?: number } = {}) {
  const note = t.note ? ` <span class="muted">(${esc(t.note)})</span>` : '';
  if (!t.quote) return `page ${t.page}, a mark in the margin${note}`;
  const ex = t.quote.exact.length > max ? t.quote.exact.slice(0, max - 3) + '…' : t.quote.exact;
  return `page ${t.page}: “${esc(ex)}”${note}`;
}

/** The handwriting, as read. */
export function handwritingHtml(a: Annotation, { icon = '' }: { icon?: string } = {}) {
  if (!a.ocr) return '';
  const first = a.ocr.text && a.ocr.text !== a.ocr.raw ? `<span class="muted"> (first read as “${esc(a.ocr.raw)}”)</span>` : '';
  return `<p class="hand-line">${icon}<span><span class="hand">${esc(a.ocr.text ?? a.ocr.raw)}</span>${first}</span></p>`;
}

/** A link to a related passage: the URL with a Text Fragment (where browsers support one). */
export function relatedHref(url: string, sel?: { exact: string }) {
  // A URL from a set must never run script; any other scheme (zotero:, doi:, …) stays a link.
  const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(url.replace(/[\u0000-\u001f]/g, ''))?.[1]?.toLowerCase();
  if (scheme && ['javascript', 'vbscript', 'data'].includes(scheme)) return undefined;
  if (!sel || url.includes('#')) return url;
  const enc = (s: string) => encodeURIComponent(s).replace(/-/g, '%2D');
  const words = sel.exact.split(/\s+/);
  const text = words.length > 8 ? `${enc(words.slice(0, 4).join(' '))},${enc(words.slice(-4).join(' '))}` : enc(sel.exact);
  return `${url}#:~:text=${text}`;
}

/**
 * Everything written about an annotation: commentary, replies, the agent's note, questions, related
 * passages and cross-references. `known` says which `see` ids exist; `linkLabel` renders a
 * related link's text (already escaped by the default).
 */
export function noteBodyHtml(
  a: Annotation,
  {
    known,
    linkLabel = esc,
    seeHref = (id) => `#${encodeURIComponent(id)}`,
    labels,
  }: { known: (id: string) => boolean; linkLabel?: (label: string) => string; seeHref?: (id: string) => string; labels?: AnnotationSet['labels'] },
) {
  const agentLabel = esc(labels?.agentNote ?? "Agent's note");
  const questionsLabel = esc(labels?.questions ?? 'Questions');
  const related = (a.related ?? [])
    .map((r) => {
      const href = r.url ? relatedHref(r.url, r.selector) : undefined;
      return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${linkLabel(r.label)}</a>` : esc(r.label)}${r.note ? `<span class="muted"> · ${esc(r.note)}</span>` : ''}</li>`;
    })
    .join('');
  const see = (a.see ?? []).filter(known).map((s) => `<a href="${seeHref(s)}">${esc(s)}</a>`).join(', ');
  return [
    a.commentary ? `<div class="commentary">${renderMarkdown(a.commentary)}</div>` : '',
    ...(a.replies ?? []).map((r) => {
      const href = r.ref && /^https?:/i.test(r.ref) ? r.ref : undefined;
      const when = `<time datetime="${esc(r.at)}">${esc(r.at.slice(0, 10))}</time>`;
      return `<section class="reply" aria-label="Reply from ${esc(r.by)}"><h3>${esc(r.by)} replied · ${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${when}</a>` : when}${r.ref && !href && relatedHref(r.ref) ? ` · ${esc(r.ref)}` : ''}</h3><div class="commentary">${renderMarkdown(r.text)}</div></section>`;
    }),
    a.agentNote ? `<section class="agent-note" aria-label="${agentLabel}"><h3>${agentLabel}</h3><div class="commentary">${renderMarkdown(a.agentNote)}</div></section>` : '',
    a.questions?.length ? `<h3>${questionsLabel}</h3><ul class="questions">${a.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : '',
    related ? `<h3>Possibly related</h3><ul class="related">${related}</ul>` : '',
    see ? `<p class="see">See also ${see}</p>` : '',
  ].join('');
}

/** The set's front matter and category legend, as the section above the pages ('' without any). */
export function frontMatterHtml(set: AnnotationSet): string {
  const front = set.frontMatter;
  if (!front) return '';
  const look = categoryLook(set);
  const byId = new Map(set.annotations.map((a) => [a.id, a]));
  // An id the set does not have stays visible as text: a list to review must not lose a line silently.
  const item = (id: string) => {
    const a = byId.get(id);
    if (!a) return `<li><span class="muted">${esc(id)} (not in this set)</span></li>`;
    // `#note-<id>` is an element of the written-out notes, so the link works printed and without script; the script reads it too.
    return `<li><a href="#note-${encodeURIComponent(id)}">${esc(id)}</a>${label(a) === id ? '' : ` ${esc(label(a))}`}</li>`;
  };
  const markdown = (md: string | undefined) => (md ? `<div class="commentary">${renderMarkdown(md)}</div>` : '');
  const groups = (front.groups ?? []).map((g) => `<h2>${esc(g.title)}</h2>${g.plain ? `<p>${esc(g.plain)}</p>` : ''}${markdown(g.text)}${g.ids?.length ? `<ul>${g.ids.map(item).join('')}</ul>` : ''}`);
  const legend = [...look.categories.values()].map((c) => `<li><span class="cat" style="--c:${c.color};--s:${c.style}">${esc(c.label)}</span></li>`).join('');
  const shapeLegend = [...shapeLook(set).shapes.values()].map((k) => `<li>${glyphHtml(k.glyph)} ${esc(k.label)}</li>`).join('');
  const keyed = legend && shapeLegend; // two keys: say which is which
  const body = [
    markdown(front.text),
    legend ? `<ul class="legend" aria-label="${keyed ? 'Colour' : 'Categories'}">${keyed ? '<li class="legend-key">Colour =</li>' : ''}${legend}</ul>` : '',
    shapeLegend ? `<ul class="legend" aria-label="Shape">${keyed ? '<li class="legend-key">Shape =</li>' : ''}${shapeLegend}</ul>` : '',
    ...groups,
  ].join('');
  return body ? `<section class="front" aria-label="About these notes">${body}</section>` : '';
}

/** Every annotation written out in full, in reading order: plain HTML that needs no script. */
export function staticNotesHtml(set: AnnotationSet): string {
  if (!set.annotations.length) return '';
  const look = categoryLook(set);
  const shapes = shapeLook(set);
  const ids = new Set(set.annotations.map((a) => a.id));
  const blocks = inReadingOrder(set.annotations)
    .map((a) => {
      const cat = look.of(a);
      const title = label(a) === a.id ? '' : ` <span>${esc(label(a))}</span>`;
      return `<article class="note" id="note-${esc(a.id)}" style="--c:${look.colorOf(a)}">
<h3 class="note-title"><a class="chip" href="#${encodeURIComponent(a.id)}">${glyphHtml(shapes.glyphOf(a))}${esc(a.id)}</a>${title}${a.status === 'to-confirm' ? ' <span class="badge">to confirm</span>' : ''}</h3>
<p class="where">${a.targets.map((t) => quoteLine(t)).join('<br>')}${cat ? ` · <span class="cat" style="--c:${cat.color};--s:${cat.style}">${esc(cat.label)}</span>` : ''}${shapes.of(a) ? ` · ${glyphHtml(shapes.of(a)!.glyph)} ${esc(shapes.of(a)!.label)}` : ''}</p>
${handwritingHtml(a)}${noteBodyHtml(a, { known: (id) => ids.has(id), seeHref: (id) => `#note-${encodeURIComponent(id)}`, labels: set.labels })}
</article>`;
    })
    .join('\n');
  return `<section class="notes" aria-labelledby="notes-title">\n<h2 id="notes-title">Notes</h2>\n${blocks}\n</section>`;
}
