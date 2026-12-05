// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * The replica: one self-contained HTML file showing the document's pages (rendered from the
 * embedded PDF with pdf.js) with the annotations drawn over them and listed beside them.
 * No network, no storage: it works as a mail attachment, from a file, or served anywhere
 * (including under a `sandbox` Content-Security-Policy, as annals serves documents).
 */
import { AnnotationSet } from './schema';

/** JSON safe inside a <script> element. */
const scriptJson = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').split('\u2028').join('\\u2028').split('\u2029').join('\\u2029');

/** Base64 of bytes, in chunks (no Buffer: this runs in browsers too). */
function base64(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

/**
 * Fill the replica template (dist/replica-template.html) with an anchored set and its PDF.
 * Pure: the Node entry's `buildReplica` finds the template for you.
 */
export function fillReplica(template: string, set: unknown, pdf: Uint8Array): string {
  const parsed = AnnotationSet.parse(set);
  return template
    .replace('<title>Annotations</title>', () => `<title>${escapeHtml(parsed.title ?? parsed.source.title)} · annotations</title>`)
    .replace('/*DATA*/', () => scriptJson(parsed))
    .replace('/*PDF*/', () => base64(pdf));
}

const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
