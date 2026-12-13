// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * A very small Markdown renderer for commentary: paragraphs, bullet lists, **bold**, *italic*,
 * `code` and [links](url) (http, https, or relative: no other scheme), and collapsible blocks: a line `::: details Summary text`, then the
 * hidden Markdown, then a line `:::` (rendered as `<details><summary>`; blocks may nest).
 * Everything is escaped first, so a commentary can never inject markup.
 */
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

// A relative URL has no colon before its first `/`, `?` or `#` (so no scheme), and has to look
// like an address (`#A7`, `other.html`, `a/b`), so a bracketed aside stays text.
const LINK = /\[([^\]]+)\]\((https?:[^)\s]+|(?![/\\]{2}|\\|[^)\s/?#]*:)[^)\s]*[#./][^)\s]*)\)/g;

const emphasis = (s: string) => s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');

/**
 * Code spans and links first, set aside while bold and italic are applied to the rest: a `*` in a URL
 * or inside code is never emphasis, so no tag ends up inside an href or a code span.
 */
function inline(s: string): string {
  const kept: string[] = [];
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`;
  const restore = (t: string): string => t.replace(/\u0000(\d+)\u0000/g, (_m, i: string) => restore(kept[Number(i)]!));
  let t = esc(s.replace(/\u0000/g, ''));
  t = t.replace(/`([^`]+)`/g, (_m, c: string) => keep(`<code>${c}</code>`));
  t = t.replace(LINK, (_m, text: string, u: string) => keep(`<a href="${u}"${u.startsWith('#') ? '' : ' target="_blank" rel="noopener"'}>${emphasis(text)}</a>`));
  return restore(emphasis(t));
}

const OPEN = /^\s*:::\s*details(?:\s+(.*?))?\s*$/;
const CLOSE = /^\s*:::\s*$/;

/** Render Markdown to safe HTML. */
export function renderMarkdown(md: string): string {
  const lines = md.split(/\r?\n/);
  const blocks: string[] = [];
  let flat: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = OPEN.exec(lines[i]!);
    if (!open) {
      flat.push(lines[i]!);
      continue;
    }
    let depth = 1;
    let j = i + 1;
    for (; j < lines.length; j++) {
      if (OPEN.test(lines[j]!)) depth++;
      else if (CLOSE.test(lines[j]!) && --depth === 0) break;
    }
    blocks.push(renderFlat(flat.join('\n')));
    flat = [];
    const summary = open[1] ? inline(open[1]) : 'Details';
    blocks.push(`<details><summary>${summary}</summary>${renderMarkdown(lines.slice(i + 1, j).join('\n'))}</details>`);
    i = j; // an unclosed block runs to the end
  }
  blocks.push(renderFlat(flat.join('\n')));
  return blocks.join('');
}

function renderFlat(md: string): string {
  const out: string[] = [];
  let list: string[] | undefined;
  let para: string[] = [];
  const flushPara = () => {
    if (para.length) out.push(`<p>${inline(para.join(' '))}</p>`);
    para = [];
  };
  const flushList = () => {
    if (list) out.push(`<ul>${list.map((li) => `<li>${inline(li)}</li>`).join('')}</ul>`);
    list = undefined;
  };
  for (const line of md.split(/\r?\n/)) {
    const li = /^\s*[-*]\s+(.*)$/.exec(line);
    if (li) {
      flushPara();
      (list ??= []).push(li[1]!);
    } else if (!line.trim()) {
      flushPara();
      flushList();
    } else if (list && /^\s{2,}/.test(line)) {
      list[list.length - 1] += ' ' + line.trim();
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return out.join('');
}

export { esc };
