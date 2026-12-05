// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The replica page: the embedded PDF rendered with pdf.js, the annotations drawn over it, and
 * the annotation list (a second pane on wide screens, a bottom sheet on phones).
 *
 * Everything is baked into the page by `buildReplica` (replica.ts): the set as JSON in
 * `#annoprint-data`, the PDF as base64 in `#annoprint-pdf`. No network, no storage.
 * Routes are hashes: `#A7` opens annotation A7; `#q=<base64url JSON {exact,prefix,suffix}>&p=<page>`
 * highlights a passage found in the page text in the browser (a link from another document).
 */
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import * as pdfWorker from 'pdfjs-dist/legacy/build/pdf.worker.mjs';
import ICONS from 'annoprint:icons';
import { boxesOf, pageFromItems, type PageText, type Box } from '../pdf';
import { fold, resolveTarget } from '../anchoring';
import type { Annotation, AnnotationSet, Target } from '../schema';
import { esc, renderMarkdown } from './md';

// Run pdf.js's worker code on the main thread: one file, no worker URL to serve.
(globalThis as { pdfjsWorker?: unknown }).pdfjsWorker = pdfWorker;

const INK = '#1f47b8';
// Okabe-Ito-like hues, darkened so white text on a chip passes 4.5:1, none near the rust that marks
// the selection; each category also gets its own underline style, so colour is never the only cue.
const PALETTE = ['#0b62a8', '#6a4c9c', '#00785a', '#a3478a', '#856100', '#2b6c99'];
const STYLES = ['solid', 'dashed', 'dotted', 'double', 'solid', 'dashed'];
const WIDE = window.matchMedia('(min-width: 840px)');

const $ = <T extends HTMLElement>(sel: string) => document.querySelector(sel) as T;
const icon = (name: keyof typeof ICONS) => ICONS[name];

const set: AnnotationSet = JSON.parse($('#annoprint-data').textContent!);
const pdfBytes = Uint8Array.from(atob($('#annoprint-pdf').textContent!.trim()), (c) => c.charCodeAt(0));
const annotations = [...set.annotations].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
const byId = new Map(annotations.map((a) => [a.id, a]));

const categories = new Map((set.categories ?? []).map((c, i) => [c.id, { ...c, color: c.color ?? PALETTE[i % PALETTE.length]!, style: STYLES[i % STYLES.length]! }]));
const colorOf = (a: Annotation) => (a.category && categories.get(a.category)?.color) || INK;
const styleOf = (a: Annotation) => (a.category && categories.get(a.category)?.style) || 'solid';
const label = (a: Annotation) => a.title || a.ocr?.text || a.ocr?.raw || a.id;

const layers = { highlights: true, numbers: true, arrows: true, toConfirm: false, hidden: new Set<string>() };
let selected: string | undefined;
const pageTexts = new Map<number, PageText>();

// ---------- static chrome ----------
document.title = `${set.title ?? set.source.title} · annotations`;
$('#title').textContent = set.source.title;
$('#kicker').textContent = set.title && set.title !== set.source.title ? set.title : 'Annotations';
$('#btn-list').insertAdjacentHTML('afterbegin', icon('list'));
$('#count').textContent = String(annotations.length);
$('#btn-layers').insertAdjacentHTML('afterbegin', icon('layers'));
for (const b of document.querySelectorAll<HTMLElement>('[data-icon]')) b.insertAdjacentHTML('afterbegin', icon(b.dataset.icon as keyof typeof ICONS));
const DARK = window.matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () => document.documentElement.classList.toggle('dark', DARK.matches);
applyTheme();
DARK.addEventListener('change', applyTheme);

// ---------- pages ----------
async function renderPages() {
  const host = $('#pages');
  let doc: pdfjs.PDFDocumentProxy;
  try {
    doc = await pdfjs.getDocument({ data: pdfBytes }).promise;
  } catch (e) {
    host.innerHTML = `<p class="error">The document could not be rendered (${esc(String((e as Error).message ?? e))}). The annotations are still listed.</p>`;
    return;
  }
  const frames: { el: HTMLElement; canvas: HTMLCanvasElement; page: pdfjs.PDFPageProxy }[] = [];
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    const el = document.createElement('div');
    el.className = 'page';
    el.dataset.page = String(n);
    el.style.aspectRatio = `${vp.width} / ${vp.height}`;
    el.innerHTML = `<canvas aria-hidden="true"></canvas><div class="overlay"></div><svg class="arrows" viewBox="0 0 1000 ${Math.round((1000 * vp.height) / vp.width)}" preserveAspectRatio="none" aria-hidden="true"></svg><span class="loading">Rendering page ${n}</span>`;
    el.setAttribute('aria-label', `Page ${n}`);
    host.append(el);
    frames.push({ el, canvas: el.querySelector('canvas')!, page });
    const tc = await page.getTextContent();
    pageTexts.set(n, pageFromItems(n, vp.width, vp.height, tc.items as never));
  }
  drawMarks();
  const paint = async () => {
    for (const f of frames) {
      const width = f.el.clientWidth;
      const vp1 = f.page.getViewport({ scale: 1 });
      const scale = (width / vp1.width) * Math.min(3, (window.devicePixelRatio || 1) * 1.5);
      const vp = f.page.getViewport({ scale });
      f.canvas.width = Math.round(vp.width);
      f.canvas.height = Math.round(vp.height);
      await f.page.render({ canvas: f.canvas, canvasContext: f.canvas.getContext('2d')!, viewport: vp }).promise;
      f.el.querySelector('.loading')?.remove();
    }
  };
  await paint();
  let t: number | undefined;
  let m: number | undefined;
  let lastWidth = frames[0]?.el.clientWidth ?? 0;
  let marksWidth = lastWidth;
  new ResizeObserver(() => {
    const w = frames[0]?.el.clientWidth ?? 0;
    // Chips and leaders are placed in pixels: redraw them on any width change; repaint the canvas only on large ones.
    if (w !== marksWidth) {
      marksWidth = w;
      clearTimeout(m);
      m = window.setTimeout(drawMarks, 120);
    }
    if (Math.abs(w - lastWidth) < 40) return;
    lastWidth = w;
    clearTimeout(t);
    t = window.setTimeout(paint, 250);
  }).observe($('#pages'));
  route();
}

const pct = (v: number) => `${(v * 100).toFixed(3)}%`;
const place = (el: HTMLElement, b: Box) => Object.assign(el.style, { left: pct(b.x), top: pct(b.y), width: pct(b.w), height: pct(b.h) });

const visible = (a: Annotation) => !(a.category && layers.hidden.has(a.category)) && !(layers.toConfirm && a.status === 'confirmed');

function drawMarks() {
  for (const ov of document.querySelectorAll('.overlay, .arrows')) ov.innerHTML = '';
  const chips: Chip[] = [];
  for (const a of annotations) {
    if (!visible(a)) continue;
    a.targets.forEach((t, j) => {
      const page = document.querySelector<HTMLElement>(`.page[data-page="${t.page}"]`);
      if (!page) return;
      const ov = page.querySelector<HTMLElement>('.overlay')!;
      const rects = liveRects(t) ?? (t.rects?.length ? t.rects : t.box ? [t.box] : []);
      for (const r of rects) {
        const hl = document.createElement('div');
        hl.className = `hl ${t.quote ? (a.mark === 'circle' ? 'text ring' : 'text') : 'region'}${layers.highlights ? '' : ' off'}`;
        hl.dataset.id = a.id;
        hl.style.setProperty('--c', colorOf(a));
        hl.style.setProperty('--s', styleOf(a));
        place(hl, pad(r, t.quote ? (a.mark === 'circle' ? 0.006 : 0.002) : 0));
        hl.addEventListener('click', () => open(a.id));
        for (const [ev, on] of [['mouseenter', true], ['mouseleave', false]] as const) hl.addEventListener(ev, () => hover(a.id, on));
        ov.append(hl);
      }
      const first = rects[0];
      if (first && j === 0 && layers.numbers) chips.push({ a, page, ov, box: unionOf(rects) });
    });
    if (layers.arrows) drawArrow(a);
  }
  placeChips(chips);
  mark();
}

/**
 * Boxes for a quote computed now, from this page's text and this viewer's box model, when the
 * stored position still holds the quoted text; the set's stored `rects` are a cache for when it
 * does not (another text model, a changed page).
 */
function liveRects(t: Target): Box[] | undefined {
  const page = t.quote && t.position ? pageTexts.get(t.page) : undefined;
  if (!page || !t.quote || !t.position) return undefined;
  const { start, end } = t.position;
  if (fold(page.text.slice(start, end)).text !== fold(t.quote.exact).text) return undefined;
  return boxesOf(page, start, end);
}

interface Chip {
  a: Annotation;
  page: HTMLElement;
  ov: HTMLElement;
  box: Box;
}

const unionOf = (bs: Box[]): Box => {
  const x0 = Math.min(...bs.map((b) => b.x));
  const y0 = Math.min(...bs.map((b) => b.y));
  return { x: x0, y: y0, w: Math.max(...bs.map((b) => b.x + b.w)) - x0, h: Math.max(...bs.map((b) => b.y + b.h)) - y0 };
};

/**
 * Number chips go in the page margin beside the mark, the way marginalia sit: the left margin for
 * a mark in the left half, the right margin otherwise. Chips that would touch are pushed down the
 * margin (never inwards, where they would cover printed words), and a thin leader joins a chip to
 * its mark when the annotation is selected or hovered, since a pushed or far chip can sit beside
 * other text.
 */
function placeChips(chips: Chip[]) {
  // One chip height plus a gap: a dense page keeps its chips beside their marks. Tap areas are
  // 44 px wide and as tall as this step, so neighbours never share one (styles.css, .num::before).
  const step = 29;
  const bySide = new Map<string, Chip[]>();
  for (const c of chips) {
    const side = c.box.x + c.box.w / 2 < 0.5 ? 'L' : 'R';
    const key = `${c.page.dataset.page}${side}`;
    (bySide.get(key) ?? bySide.set(key, []).get(key)!).push(c);
  }
  for (const [key, list] of bySide) {
    const right = key.endsWith('R');
    list.sort((p, q) => p.box.y - q.box.y || p.box.x - q.box.x);
    let floor = -Infinity;
    for (const c of list) {
      const W = c.page.clientWidth || 1000;
      const H = c.page.clientHeight || 1000;
      const markY = (c.box.y + Math.min(c.box.h, 0.02) / 2) * H;
      const y = Math.max(markY, floor + step);
      floor = y;
      const n = document.createElement('button');
      n.className = 'num';
      n.dataset.id = c.a.id;
      n.textContent = c.a.id;
      n.style.setProperty('--c', colorOf(c.a));
      n.setAttribute('aria-label', `${c.a.id}: ${label(c.a)}`);
      n.style.top = `${y}px`;
      n.style[right ? 'right' : 'left'] = 'var(--chip-out)';
      n.addEventListener('click', () => open(c.a.id));
      for (const [ev, on] of [['mouseenter', true], ['mouseleave', false]] as const) n.addEventListener(ev, () => hover(c.a.id, on));
      c.ov.append(n);
      // The leader: from the chip's inner edge to the near end of the mark, in the page's SVG units.
      const svg = c.page.querySelector<SVGSVGElement>('.arrows')!;
      const h = Number(svg.getAttribute('viewBox')!.split(' ')[3]);
      const chipX = right ? n.offsetLeft : n.offsetLeft + n.offsetWidth;
      const x1 = (chipX / W) * 1000;
      const x2 = (right ? c.box.x + c.box.w : c.box.x) * 1000 + (right ? 3 : -3);
      const y1 = (y / H) * h;
      const y2 = (markY / H) * h;
      if (Math.abs(x2 - x1) > 4 || Math.abs(y2 - y1) > 4)
        svg.insertAdjacentHTML('beforeend', `<line class="lead" data-id="${esc(c.a.id)}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${colorOf(c.a)}" />`);
    }
  }
}

/** Show an annotation's leader and marks while the pointer is on its chip or mark. */
function hover(id: string, on: boolean) {
  for (const el of document.querySelectorAll(`[data-id="${CSS.escape(id)}"]`)) el.classList.toggle('hover', on);
}

const pad = (b: Box, p: number): Box => ({ x: b.x - p, y: b.y - p, w: b.w + 2 * p, h: b.h + 2 * p });

function drawArrow(a: Annotation) {
  const from = a.targets.find((t) => t.role === 'from') ?? (a.mark === 'arrow' || a.mark === 'connector' ? a.targets[0] : undefined);
  const to = a.targets.find((t) => t.role === 'to') ?? (from && a.targets.length > 1 ? a.targets.find((t) => t !== from) : undefined);
  if (!from?.box || !to?.box || from.page !== to.page) return;
  const svg = document.querySelector<SVGSVGElement>(`.page[data-page="${from.page}"] .arrows`)!;
  const h = Number(svg.getAttribute('viewBox')!.split(' ')[3]);
  const f = from.box;
  const t = to.box;
  // Edge to edge: leave the side of `from` that faces `to`, arrive at the facing side of `to`.
  const horizontal = f.x + f.w <= t.x || t.x + t.w <= f.x;
  let x1: number, y1: number, x2: number, y2: number;
  if (horizontal) {
    const ltr = f.x + f.w <= t.x;
    [x1, y1] = [(ltr ? f.x + f.w : f.x) * 1000 + (ltr ? 4 : -4), (f.y + f.h / 2) * h];
    [x2, y2] = [(ltr ? t.x : t.x + t.w) * 1000 + (ltr ? -6 : 6), (t.y + t.h / 2) * h];
  } else {
    const down = f.y < t.y;
    [x1, y1] = [(f.x + f.w / 2) * 1000, (down ? f.y + f.h : f.y) * h + (down ? 4 : -4)];
    [x2, y2] = [(t.x + t.w / 2) * 1000, (down ? t.y : t.y + t.h) * h + (down ? -6 : 6)];
  }
  // A gentle curve, bowed away from the text lines it crosses.
  const mx = (x1 + x2) / 2 + (horizontal ? 0 : 40);
  const my = (y1 + y2) / 2 + (horizontal ? -Math.max(18, Math.abs(x2 - x1) * 0.08) : 0);
  const id = `ah-${a.id.replace(/[^A-Za-z0-9_-]/g, '')}`;
  svg.insertAdjacentHTML(
    'beforeend',
    `<defs><marker id="${id}" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="${colorOf(a)}"/></marker></defs>` +
      `<path data-id="${esc(a.id)}" d="M${x1},${y1} Q${mx},${my} ${x2},${y2}" fill="none" stroke="${colorOf(a)}" marker-end="url(#${id})" />`,
  );
}

/** The label with its last word and the external-link icon kept on one line. */
const keepIcon = (label: string) => {
  const i = label.trimEnd().lastIndexOf(' ');
  return `${esc(label.slice(0, i + 1))}<span class="nowrap">${esc(label.slice(i + 1))} ${icon('external-link')}</span>`;
};

// ---------- list and detail ----------
function renderList() {
  const items = annotations.filter(visible);
  $('#list').innerHTML = items.length
    ? items
        .map(
          (a) => `<li><button class="row" data-id="${esc(a.id)}" style="--c:${colorOf(a)}">
        <span class="chip">${esc(a.id)}</span>
        <span class="row-text"><span class="row-title">${esc(label(a))}</span>${a.ocr && a.title ? `<span class="hand">${esc(a.ocr.text ?? a.ocr.raw)}</span>` : ''}</span>
        ${a.status === 'to-confirm' ? '<span class="badge" title="Holds an interpretation not yet confirmed">to confirm</span>' : ''}
      </button><div class="detail" hidden></div></li>`,
        )
        .join('')
    : '<li class="empty">No annotations match the layers chosen.</li>';
  for (const b of document.querySelectorAll<HTMLButtonElement>('#list .row')) b.addEventListener('click', () => open(b.dataset.id!, { toggle: true }));
  mark();
}

function quoteLine(t: Target) {
  const note = t.note ? ` <span class="muted">(${esc(t.note)})</span>` : '';
  if (!t.quote) return `page ${t.page}, a mark in the margin${note}`;
  const ex = t.quote.exact.length > 90 ? t.quote.exact.slice(0, 87) + '…' : t.quote.exact;
  return `page ${t.page}: “${esc(ex)}”${note}`;
}

function detailHtml(a: Annotation): string {
  const i = annotations.indexOf(a);
  const prev = annotations[i - 1];
  const next = annotations[i + 1];
  const ocr = a.ocr
    ? `<p class="hand-line">${icon('pen-line')}<span><span class="hand">${esc(a.ocr.text ?? a.ocr.raw)}</span>${a.ocr.text && a.ocr.text !== a.ocr.raw ? `<span class="muted"> (first read as “${esc(a.ocr.raw)}”)</span>` : ''}</span></p>`
    : '';
  const cat = a.category ? categories.get(a.category) : undefined;
  const related = (a.related ?? [])
    .map((r) => {
      const href = r.url ? relatedHref(r.url, r.selector) : undefined;
      return `<li>${href ? `<a href="${esc(href)}" target="_blank" rel="noopener">${keepIcon(r.label)}</a>` : esc(r.label)}${r.note ? `<span class="muted"> · ${esc(r.note)}</span>` : ''}</li>`;
    })
    .join('');
  const see = (a.see ?? []).filter((s) => byId.has(s)).map((s) => `<a href="#${encodeURIComponent(s)}">${esc(s)}</a>`).join(', ');
  return `
    <p class="where">${a.targets.map(quoteLine).join('<br>')}${cat ? ` · <span class="cat" style="--c:${cat.color};--s:${cat.style}">${esc(cat.label)}</span>` : ''}</p>
    ${ocr}
    ${a.commentary ? `<div class="commentary">${renderMarkdown(a.commentary)}</div>` : ''}
    ${a.agentNote ? `<section class="agent-note" aria-label="Agent's note"><h3>Agent's note</h3><div class="commentary">${renderMarkdown(a.agentNote)}</div></section>` : ''}
    ${a.questions?.length ? `<h3>Questions</h3><ul class="questions">${a.questions.map((q) => `<li>${esc(q)}</li>`).join('')}</ul>` : ''}
    ${related ? `<h3>Possibly related</h3><ul class="related">${related}</ul>` : ''}
    ${see ? `<p class="see">See also ${see}</p>` : ''}
    <nav class="step">
      <button class="iconbtn" data-go="${prev ? esc(prev.id) : ''}" ${prev ? '' : 'disabled'} aria-label="Previous annotation">${icon('chevron-left')}</button>
      <span class="muted">${i + 1} of ${annotations.length}</span>
      <button class="iconbtn" data-go="${next ? esc(next.id) : ''}" ${next ? '' : 'disabled'} aria-label="Next annotation">${icon('chevron-right')}</button>
    </nav>`;
}

/** A link to a related passage: the URL with a Text Fragment (where browsers support one) and our own `#q=` form. */
function relatedHref(url: string, sel?: { exact: string; prefix?: string; suffix?: string }) {
  if (!sel || url.includes('#')) return url;
  const enc = (s: string) => encodeURIComponent(s).replace(/-/g, '%2D');
  const words = sel.exact.split(/\s+/);
  const text = words.length > 8 ? `${enc(words.slice(0, 4).join(' '))},${enc(words.slice(-4).join(' '))}` : enc(sel.exact);
  return `${url}#:~:text=${text}`;
}

/** Whether the entry under the current one is this page's own (so Back stays on the page). */
let pushedHere = false;

/** Open an annotation: a new history entry, or a replaced one when stepping inside an open one (next, previous). */
function open(id: string, { toggle = false, replace = false } = {}) {
  if (toggle && selected === id && WIDE.matches) id = '';
  const hash = id ? `#${encodeURIComponent(id)}` : location.pathname + location.search;
  if (location.hash === (id ? hash : '')) return route();
  if (replace || !id) history.replaceState(null, '', hash);
  else {
    history.pushState(null, '', hash);
    pushedHere = true;
  }
  route();
}

/** Leave the open annotation: Back when this page pushed it, otherwise replace (a pasted link has nothing of ours underneath). */
function leave() {
  if (pushedHere) {
    pushedHere = false;
    history.back();
  } else open('', { replace: true });
}

function route() {
  const h = decodeURIComponent(location.hash.slice(1));
  if (h.startsWith('q=')) return showPassage(h);
  selected = byId.has(h) ? h : undefined;
  mark();
  const a = selected ? byId.get(selected) : undefined;
  if (!a) return closeSheet();
  if (WIDE.matches) {
    const row = document.querySelector<HTMLElement>(`#list .row[data-id="${CSS.escape(a.id)}"]`);
    row?.nextElementSibling && ((row.nextElementSibling as HTMLElement).innerHTML = detailHtml(a));
    row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  } else {
    $('#sheet-title').innerHTML = `<span class="chip" style="--c:${colorOf(a)}">${esc(a.id)}</span> ${esc(label(a))}${a.status === 'to-confirm' ? ' <span class="badge">to confirm</span>' : ''}`;
    $('#sheet-body').innerHTML = detailHtml(a);
    openSheet('#sheet');
  }
  wireDetail();
  const hl = document.querySelector<HTMLElement>(`.hl[data-id="${CSS.escape(a.id)}"]`);
  if (hl) {
    const r = hl.getBoundingClientRect();
    const sheetH = WIDE.matches ? 0 : $('#sheet').getBoundingClientRect().height;
    if (r.top < 64 || r.bottom > window.innerHeight - sheetH - 16) window.scrollBy({ top: r.top - 96, behavior: 'smooth' });
  }
}

function wireDetail() {
  for (const b of document.querySelectorAll<HTMLButtonElement>('[data-go]')) b.onclick = () => b.dataset.go && open(b.dataset.go, { replace: true });
}

function mark() {
  for (const el of document.querySelectorAll<HTMLElement>('[data-id]')) el.classList.toggle('sel', el.dataset.id === selected);
  for (const row of document.querySelectorAll<HTMLElement>('#list .row')) {
    const d = row.nextElementSibling as HTMLElement | null;
    const on = row.dataset.id === selected && WIDE.matches;
    row.setAttribute('aria-expanded', String(on));
    if (d) d.hidden = !on;
  }
}

// ---------- a passage linked from elsewhere ----------
function showPassage(h: string) {
  const params = new URLSearchParams(h);
  try {
    const raw = params.get('q')!.replace(/-/g, '+').replace(/_/g, '/');
    const q = JSON.parse(decodeURIComponent(escape(atob(raw))));
    const pages = [...pageTexts.values()];
    const pageNo = Number(params.get('p')) || undefined;
    for (const p of pageNo ? pages.filter((x) => x.n === pageNo) : pages) {
      const r = resolveTarget([p], { page: p.n, quote: q });
      if (!r.ok || !r.target.rects) continue;
      const ov = document.querySelector<HTMLElement>(`.page[data-page="${p.n}"] .overlay`)!;
      ov.querySelectorAll('.passage').forEach((e) => e.remove());
      for (const b of r.target.rects) {
        const el = document.createElement('div');
        el.className = 'passage';
        place(el, pad(b, 0.003));
        ov.append(el);
      }
      ov.querySelector('.passage')?.scrollIntoView({ block: 'center' });
      return;
    }
  } catch {
    /* a malformed link: show the page as it is */
  }
}

// ---------- sheets ----------
function openSheet(sel: string) {
  const s = $(sel);
  s.hidden = false;
  requestAnimationFrame(() => s.classList.add('open'));
}
function closeSheet() {
  const s = $('#sheet');
  s.classList.remove('open');
  s.hidden = true;
}
$('#sheet-close').addEventListener('click', () => (location.hash ? leave() : closeSheet()));
$('#btn-list').addEventListener('click', () => {
  if (WIDE.matches) return $('#pane').scrollIntoView({ behavior: 'smooth' });
  $('#sheet-title').textContent = `${annotations.length} annotations`;
  $('#sheet-body').innerHTML = '';
  $('#sheet-body').append($('#list').cloneNode(true));
  for (const b of $('#sheet-body').querySelectorAll<HTMLButtonElement>('.row')) b.addEventListener('click', () => open(b.dataset.id!));
  openSheet('#sheet');
});

function renderLayers() {
  const cats = [...categories.values()];
  $('#layers-body').innerHTML = `
    <fieldset><legend>On the page</legend>
      <label><input type="checkbox" data-layer="highlights" ${layers.highlights ? 'checked' : ''}> Highlights</label>
      <label><input type="checkbox" data-layer="numbers" ${layers.numbers ? 'checked' : ''}> Numbers</label>
      <label><input type="checkbox" data-layer="arrows" ${layers.arrows ? 'checked' : ''}> Arrows</label>
    </fieldset>
    ${cats.length ? `<fieldset><legend>Categories</legend>${cats.map((c) => `<label><input type="checkbox" data-cat="${esc(c.id)}" ${layers.hidden.has(c.id) ? '' : 'checked'}> <span class="cat" style="--c:${c.color};--s:${c.style}">${esc(c.label)}</span></label>`).join('')}</fieldset>` : ''}
    <fieldset><legend>Show</legend>
      <label><input type="checkbox" data-layer="toConfirm" ${layers.toConfirm ? 'checked' : ''}> Only what is still to confirm</label>
    </fieldset>
    <button class="textbtn" id="download">${icon('download')} Download annotations (JSON)</button>`;
  for (const i of $('#layers-body').querySelectorAll<HTMLInputElement>('input')) {
    i.addEventListener('change', () => {
      if (i.dataset.layer) (layers as unknown as Record<string, boolean>)[i.dataset.layer] = i.checked;
      if (i.dataset.cat) i.checked ? layers.hidden.delete(i.dataset.cat) : layers.hidden.add(i.dataset.cat);
      drawMarks();
      renderList();
    });
  }
  $('#download').addEventListener('click', () => {
    const url = URL.createObjectURL(new Blob([JSON.stringify(set, null, 2)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `${set.id}.annotations.json` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}
$('#btn-layers').setAttribute('aria-expanded', 'false');
$('#btn-layers').addEventListener('click', () => {
  if (!$('#layers').hidden) return $('#layers-close').click();
  renderLayers();
  openSheet('#layers');
  $('#btn-layers').setAttribute('aria-expanded', 'true');
});
$('#layers-close').addEventListener('click', () => {
  const s = $('#layers');
  s.classList.remove('open');
  s.hidden = true;
  $('#btn-layers').setAttribute('aria-expanded', 'false');
});
// A tap anywhere outside the Layers sheet closes it (it holds settings, nothing to lose).
document.addEventListener('pointerdown', (e) => {
  const t = e.target as Node;
  if (!$('#layers').hidden && !$('#layers').contains(t) && !$('#btn-layers').contains(t)) $('#layers-close').click();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    if (!$('#layers').hidden) $('#layers-close').click();
    else if (!$('#sheet').hidden) $('#sheet-close').click();
  }
  if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && selected && !(e.target instanceof HTMLInputElement)) {
    const i = annotations.findIndex((a) => a.id === selected);
    const to = annotations[i + (e.key === 'ArrowRight' ? 1 : -1)];
    if (to) open(to.id, { replace: true });
  }
});
window.addEventListener('popstate', () => {
  pushedHere = false;
  route();
});
WIDE.addEventListener('change', () => {
  closeSheet();
  route();
});

renderList();
renderPages();
