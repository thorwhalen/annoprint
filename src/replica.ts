// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The replica: one self-contained HTML file showing the document's pages (rendered from the
 * embedded PDF with pdf.js) with the annotations drawn over them and listed beside them.
 * No network, no storage: it works as a mail attachment, from a file, or served anywhere
 * (including under a `sandbox` Content-Security-Policy, as annals serves documents).
 */
import { frontMatterHtml, staticNotesHtml } from './note-html';
import { AnnotationSet } from './schema';

/** JSON safe inside a <script> element. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').split('\u2028').join('\\u2028').split('\u2029').join('\\u2029');

/** Where the first `<main` tag is, ignoring any inside a `<script>` element (a string of markup in code); -1 for none. */
function mainOutsideScripts(html: string): number {
  const scripts = [...html.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)].map((m) => [m.index!, m.index! + m[0].length] as const);
  for (const m of html.matchAll(/<main\b/gi)) if (!scripts.some(([from, to]) => m.index! > from && m.index! < to)) return m.index!;
  return -1;
}

/** Base64 of bytes, in chunks (no Buffer: this runs in browsers too). */
function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export interface ReplicaOptions {
  /**
   * `'static'` (default): every note is also written out in full below the pages, as plain HTML,
   * so a print or a PDF of the page keeps the notes. `'none'`: only the interactive views.
   */
  notes?: 'static' | 'none';
  /** Told when a part of the set is left out of the page (default: `console.warn`). */
  warn?: (message: string) => void;
}

/**
 * The set, parsed; but a `frontMatter` or `labels` of the wrong shape (a hand edit) is left out of the
 * page and reported, rather than failing the whole replica: the notes matter more. Everything else still throws.
 */
function parseForReplica(set: unknown, warn: (message: string) => void): AnnotationSet {
  const first = AnnotationSet.safeParse(set);
  if (first.success) return first.data;
  const optional = ['frontMatter', 'labels'];
  const bad = new Set(first.error.issues.map((i) => i.path[0]).filter((k): k is string => typeof k === 'string' && optional.includes(k)));
  if (!bad.size || typeof set !== 'object' || set === null) return AnnotationSet.parse(set); // throws, with its own message
  const kept = Object.fromEntries(Object.entries(set).filter(([k]) => !bad.has(k)));
  const parsed = AnnotationSet.parse(kept); // throws when something else is wrong too, before anything is said about leaving fields out
  for (const k of bad) warn(`the set's ${k} is not the right shape and is left out of the replica: ${first.error.issues.filter((i) => i.path[0] === k).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  return parsed;
}

/**
 * Fill the replica template (dist/replica-template.html) with an anchored set and its PDF.
 * Pure: the Node entry's `buildReplica` finds the template for you.
 */
export function fillReplica(template: string, set: unknown, pdf: Uint8Array, { notes = 'static', warn = (m) => console.warn(`annoprint: ${m}`) }: ReplicaOptions = {}): string {
  if (notes !== 'static' && notes !== 'none') throw new Error(`notes must be 'static' or 'none', not ${JSON.stringify(notes)}`);
  const parsed = parseForReplica(set, warn);
  // A template made before the slot existed still gets the notes, at the end of its body.
  const end = template.lastIndexOf('</body>');
  if (!template.includes('<!--NOTES-->') && end >= 0) template = `${template.slice(0, end)}<!--NOTES-->${template.slice(end)}`;
  const start = mainOutsideScripts(template);
  if (!template.includes('<!--FRONT-->') && start >= 0) template = `${template.slice(0, start)}<!--FRONT-->${template.slice(start)}`;
  const slots: Record<string, () => string> = {
    '<!--FRONT-->': () => frontMatterHtml(parsed),
    '<title>Annotations</title>': () => `<title>${escapeHtml(parsed.title ?? parsed.source.title)} · annotations</title>`,
    '<!--NOTES-->': () => (notes === 'static' ? staticNotesHtml(parsed) : ''),
    '/*DATA*/': () => scriptJson(parsed),
    '/*PDF*/': () => base64(pdf),
  };
  // One pass, each slot once: text from the set can then never be mistaken for a later slot.
  const filled = new Set<string>();
  return template.replace(/<title>Annotations<\/title>|<!--FRONT-->|<!--NOTES-->|\/\*DATA\*\/|\/\*PDF\*\//g, (slot) => {
    if (filled.has(slot)) return slot;
    filled.add(slot);
    return slots[slot]!();
  });
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
