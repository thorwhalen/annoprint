// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Markdown in and out: one section per annotation, the shape people write by hand in an issue
 * or a document, one comment per annotation if they like.
 *
 *     ### A2 — "Pick three goals": why three?
 *     **Anchor:** page 2, Steps list, "**Pick three goals**; say why each matters".
 *     **OCR:** "why 3?"
 *     **Status:** to-confirm
 *     **Commentary:** Free text, several lines and bullets allowed.
 *     **Reply (by Sam; at 2026-12-01):**
 *     > An answer from someone else, quoted so nothing in it is read as part of the annotation.
 *
 * Reading: the heading gives the id and the title; in the Anchor line, each bold span is a
 * quote of printed text (a target); inside a quoted passage the rest of the passage is that quote's
 * context, and the words before the passage are a `near` hint. `page N,` opening the line, or after
 * the `;` that ends a target, is the page of what follows (else the `**Page:**` line's, else the
 * default). The status is that of a `**Status:**` line outside the commentary, questions and replies;
 * without one it is to-confirm when the commentary says "to confirm", else confirmed. The
 * OCR line's quoted strings are the raw reading; Commentary runs to the next field, heading or
 * `---`. Anything else in a section is added to the commentary rather than dropped.
 * A line of commentary that is meant as text but is shaped like structure (a heading, a field, a
 * reply header, a `---` rule) is written with a leading `\\`, which reading takes off again.
 * Writing produces the same shape, with the shortest unique window as a readable anchor.
 */
import type { AnnotationInput, AnnotationSet, TargetInput } from './schema';

// An id of the usual shape (a letter prefix, then digits: `A7`, `Q12`, `P1.3`, and so also a numbered heading such as `### 2.1 - Methods`) opens an annotation at once. Any other word (`intro`,
// `note-1`, `é1`) only when an Anchor line follows, so an ordinary `### COVID-19 - impact` heading in the
// same file is not made into an annotation.
const HEADING = /^#{2,4}\s+([A-Za-z]*\d+[A-Za-z0-9.-]*)\s*[—–:-]\s*(.*)$/;
// A dash is also an id character, so after the id it needs a space; the long dashes and the colon do not.
const OTHER_HEADING = /^#{2,4}\s+([\p{L}\p{M}\p{N}_][\p{L}\p{M}\p{N}._-]*)(?:\s*[—–:]|\s+-)\s*(.*)$/u;

/** Whether a heading written for `id` reads back as `id` (what `toMarkdown` relies on). */
const idReadsBack = (id: string) => {
  const line = `### ${id} — t`;
  return (HEADING.exec(line) ?? OTHER_HEADING.exec(line))?.[1] === id;
};

/** Whether the section that starts after line `i` has an Anchor field before the next heading or rule. */
function anchorBelow(lines: string[], i: number): boolean {
  for (let j = i + 1; j < lines.length; j++) {
    if (SEPARATOR.test(lines[j]!) || ANY_HEADING.test(lines[j]!)) return false;
    if (/^\*\*Anchor\s*:\*\*/i.test(lines[j]!)) return true;
  }
  return false;
}

// A quoted reading: `\"` and `\\` stand for a quote mark and a backslash inside it.
const QUOTED_READING = /["“]((?:\\.|[^"”\\])+)["”]/g;
const FIRST_READ = /\(first read as ["“]((?:\\.|[^"”\\])+)["”]\)[\s.,;]*$/;
const escapeQuoted = (s: string) => s.replace(/[\\"“”]/g, '\\$&');
const unescapeQuoted = (s: string) => s.replace(/\\(["“”\\])/g, '$1');
const FIELD = /^\*\*(Anchor|OCR|Commentary|Title|Mark|Page|Category|Questions?|Status(?=\s*:\*\*\s*(?:draft|to[- ]confirm|confirmed)\s*$))\s*:\*\*\s*(.*)$/i;
/** The status of a section that has no Status line. */
const impliedStatus = (commentary = ''): AnnotationInput['status'] => (/to confirm/i.test(commentary) ? 'to-confirm' : 'confirmed');

// The header's values escape `\`, `;` and `)`, so a name or a URL can hold them.
const REPLY = /^\*\*Reply\s*\(((?:\\.|[^\\)])*)\)\s*:\*\*\s*(.*)$/i;
const escapeValue = (s: string) => oneLine(s.replace(/[\\;)]/g, '\\$&'));

/** `by`, `at` and `ref` from a reply header, or undefined when it does not say who and when. */
function replyHeader(s: string): { by: string; at: string; ref?: string } | undefined {
  const out: Record<string, string> = {};
  for (const part of s.match(/(?:\\.|[^\;])+/g) ?? []) {
    const m = /^\s*(by|at|ref)\s+(.*?)\s*$/i.exec(part);
    if (m) out[m[1]!.toLowerCase()] = m[2]!.replace(/\\(.)/g, '$1');
  }
  return out.by && out.at ? (out as { by: string; at: string }) : undefined;
}

const SEPARATOR = /^\s*(---+|\*\*\*+)\s*$/;
const ANY_HEADING = /^#{1,4}\s/;

/** Whether reading would take this line as structure rather than as text. */
function isStructure(line: string): boolean {
  const reply = REPLY.exec(line);
  return ANY_HEADING.test(line) || SEPARATOR.test(line) || FIELD.test(line) || (!!reply && !!replyHeader(reply[1]!));
}
// Counting the backslashes already there, so a line that starts with `\` comes back unchanged.
const isEscapable = (line: string) => isStructure(line.replace(/^\\+/, ''));
const unescapeLine = (line: string) => (line.startsWith('\\') && isEscapable(line) ? line.slice(1) : line);
/** Text that follows a field label: its later lines must not read as structure. */
// Every character a regex `.` stops at ends a line here: a lone `\r` or U+2028 left inside a line
// would keep its field from being read at all.
const LINE_BREAK = /\r\n|[\r\n\u2028\u2029]/;
const escapeText = (s: string) => s.split(LINE_BREAK).map((l, i) => (i && isEscapable(l) ? `\\${l}` : l)).join('\n');
const oneLine = (s: string) => s.replace(/\s*[\r\n\u2028\u2029]\s*/g, ' ');

const unquote = (s: string) => s.trim().replace(/^["“”']+|["“”'.,;]+$/g, '').trim();

/** Words people use for a mark in an Anchor line ("circled", "underlined"), to its `mark`. */
const MARK_WORDS: [RegExp, AnnotationInput['mark']][] = [
  [/\bcircled?\b/i, 'circle'],
  [/\bunderlined?\b/i, 'underline'],
  [/\bhighlighted\b/i, 'highlight'],
  [/\bboxed\b/i, 'box'],
  [/\bbracket(ed)?\b/i, 'bracket'],
  [/\b(struck|crossed out|strike)\b/i, 'strike'],
  [/\bquestion mark\b/i, 'question-mark'],
  [/\barrow\b/i, 'arrow'],
  [/\bmargin note\b/i, 'margin-note'],
];
const markFromWords = (anchor: string): AnnotationInput['mark'] => MARK_WORDS.find(([re]) => re.test(anchor))?.[1] ?? 'other';

const QUOTED = /["“]([^"”]*)["”]/g;
// `page 3,` where `toMarkdown` writes it: opening the line, or after the `;` that follows a target. Elsewhere
// ("the box under Page 2") the words are printed text, or a description.
const PAGE_OF_TARGET = /(?:^|["”*)]\s*;)\s*(?:page|p\.)\s*([1-9]\d*)\s*(?:,|(?=["“*]))/gi;
const boldSpans = (s: string) => [...s.matchAll(/\*\*(.+?)\*\*/g)];
/** The pages an Anchor line states, and where the text they hold for begins. Bold words are printed ones: they state none. */
const pagesStated = (anchor: string, bolds = boldSpans(anchor)) =>
  [...anchor.matchAll(PAGE_OF_TARGET)]
    .filter((m) => !bolds.some((b) => b.index! < m.index! && m.index! < b.index! + b[0].length - 2))
    .map((m) => ({ end: m.index! + m[0].length, page: Number(m[1]) }));
const plain = (s: string) => s.replace(/\*\*/g, '');
const trimDots = (s: string) => s.replace(/^\s*(…|\.\.\.)/, '').replace(/(…|\.\.\.)\s*$/, '');

/**
 * The targets an Anchor line names. Each bold span is printed text that was marked. When it sits
 * inside a quoted passage (`"On Friday the team checks each **goal**: done"`), the rest of the
 * passage is the quote's own context (a TextQuoteSelector's prefix and suffix), and the words
 * before the opening quote are the `near` hint. With no bold at all, the first quoted passage is
 * the quote.
 */
function anchorTargets(anchor: string, defaultPage: number, fallback: string): TargetInput[] {
  const bolds = boldSpans(anchor);
  const stated = pagesStated(anchor, bolds);
  const statedAt = (at: number) => stated.filter((s) => s.end <= at).at(-1);
  const pageAt = (at: number) => statedAt(at)?.page ?? defaultPage;
  const passages = [...anchor.matchAll(QUOTED)].map((m) => ({ start: m.index!, end: m.index! + m[0].length, inner: m[1]! }));
  const nearOf = (upTo: number) =>
    plain(anchor.slice(statedAt(upTo)?.end ?? 0, upTo)).replace(/["“”(]+\s*$/, '').trim().replace(/[,;:.]\s*$/, '').trim();
  if (!bolds.length) {
    const first = passages.find((q) => q.inner.trim());
    if (!first) return [{ page: pageAt(anchor.length), quote: unquote(anchor.slice(statedAt(anchor.length)?.end ?? 0)) || fallback || unquote(anchor) }];
    const near = nearOf(first.start);
    return [{ page: pageAt(first.start), quote: trimDots(first.inner).trim(), ...(near ? { near } : {}) }];
  }
  return bolds.map((b, i) => {
    const exact = b[1]!.trim();
    const at = b.index!;
    const page = pageAt(at);
    const inside = passages.find((q) => q.start < at && at < q.end);
    const nearText = nearOf(inside ? inside.start : at);
    const near = i === 0 && nearText ? { near: nearText } : {};
    if (!inside) return { page, quote: exact, ...near };
    const innerStart = inside.start + 1;
    const prefix = trimDots(plain(anchor.slice(innerStart, at)));
    const suffix = trimDots(plain(anchor.slice(at + b[0].length, inside.end - 1)));
    const quote = prefix || suffix ? { exact, ...(prefix ? { prefix } : {}), ...(suffix ? { suffix } : {}) } : exact;
    return { page, quote, ...near };
  });
}

/** Parse Markdown sections into draft annotations (to be anchored with `anchorSet`). */
export function fromMarkdown(md: string, { page = 1 }: { page?: number } = {}): AnnotationInput[] {
  const out: AnnotationInput[] = [];
  let cur: { id: string; title: string; fields: Record<string, string[]>; field: string; replies: { head: { by: string; at: string; ref?: string }; lines: string[]; quoted: boolean }[]; reply?: number } | undefined;
  const flush = () => {
    if (!cur) return;
    const f = cur.fields;
    const anchor = (f.anchor ?? []).join(' ');
    const pg = Number((f.page ?? [])[0]) || page;
    const targets = anchorTargets(anchor, pg, cur.title);
    const ocrAll = (f.ocr ?? []).join(' ');
    // toMarkdown writes a corrected reading followed by `(first read as "…")`: that is the raw one.
    const firstRead = FIRST_READ.exec(ocrAll);
    const ocrLine = ocrAll.replace(FIRST_READ, '');
    const ocrQuotes = [...ocrLine.matchAll(QUOTED_READING)].map((m) => unescapeQuoted(m[1]!).trim());
    const read = ocrQuotes.length ? ocrQuotes.join('; ') : unquote(ocrLine);
    const raw = firstRead ? unescapeQuoted(firstRead[1]!).trim() : read;
    const commentary = [...(f.commentary ?? []), ...(f._rest ?? [])].join('\n').trim();
    const questions = (f.questions ?? f.question ?? []).join('\n').split('\n').map((s) => s.replace(/^[-*]\s*/, '').trim()).filter(Boolean);
    const mark = (f.mark ?? [])[0]?.trim();
    const category = (f.category ?? [])[0]?.trim();
    const status = (f.status ?? [])[0]?.trim();
    const replies = cur.replies.map(({ head, lines }) => ({ ...head, text: lines.join('\n').replace(/^\n+|\s+$/g, '') })).filter((r) => r.text);
    out.push({
      id: cur.id,
      title: cur.title,
      targets,
      ...(raw ? { ocr: { raw, text: read || raw } } : {}),
      ...(commentary ? { commentary } : {}),
      ...(questions.length ? { questions } : {}),
      ...(replies.length ? { replies } : {}),
      ...(category ? { category } : {}),
      mark: (mark as AnnotationInput['mark']) ?? markFromWords(anchor),
      status: status ? (status.toLowerCase().replace(' ', '-') as AnnotationInput['status']) : impliedStatus(commentary),
    } as AnnotationInput);
    cur = undefined;
  };
  const lines = md.split(/\r?\n/);
  for (const [at, line] of lines.entries()) {
    const h = HEADING.exec(line) ?? (OTHER_HEADING.test(line) && anchorBelow(lines, at) ? OTHER_HEADING.exec(line) : null);
    if (h) {
      flush();
      cur = { id: h[1]!, title: h[2]!.trim(), fields: {}, field: '_rest', replies: [] };
      continue;
    }
    if (!cur) continue;
    // A reply written with `> ` lines takes only those; one written on its header line runs to the next field.
    const open = cur.reply === undefined ? undefined : cur.replies[cur.reply]!;
    if (open?.quoted && /^>/.test(line)) {
      open.lines.push(line.replace(/^> ?/, ''));
      continue;
    }
    if (SEPARATOR.test(line) || ANY_HEADING.test(line)) {
      flush();
      continue;
    }
    const reply = REPLY.exec(line);
    const head = reply ? replyHeader(reply[1]!) : undefined;
    const field = FIELD.exec(line);
    // Inside a commentary, the questions or an answer, a Status line is somebody's words.
    const inText = (open && !open.quoted) || /^(commentary|questions?)$/.test(cur.field);
    const m = field && inText && /^status$/i.test(field[1]!) ? null : field;
    if (head) {
      const inline = reply![2]!;
      cur.reply = cur.replies.push({ head, lines: inline ? [inline] : [], quoted: !inline }) - 1;
      cur.field = '_rest';
    } else if (m) {
      cur.reply = undefined;
      cur.field = m[1]!.toLowerCase();
      (cur.fields[cur.field] ??= []).push(m[2]!);
      if (cur.field === 'status') cur.field = '_rest'; // one word: a line after it is not its continuation
    } else if (open && !open.quoted) {
      open.lines.push(unescapeLine(line));
    } else if (line.trim() || cur.fields[cur.field]) {
      cur.reply = undefined;
      (cur.fields[cur.field] ??= []).push(unescapeLine(line));
    }
  }
  flush();
  return out;
}

/** Write a set as Markdown sections, one per annotation, in reading order. */
export function toMarkdown(set: AnnotationSet): string {
  // A heading is how reading finds an annotation: an id that would come back as another one (or not at
  // all) is refused here, not written lossy.
  const unreadable = set.annotations.map((a) => a.id).filter((id) => !idReadsBack(id));
  if (unreadable.length)
    throw new Error(`these ids cannot be written as Markdown headings and read back: ${unreadable.map((id) => JSON.stringify(id)).join(', ')} (start with a letter, digit or _; then letters, digits, . _ -; no spaces)`);
  const blocks = [...set.annotations]
    .sort((a, b) => (a.order ?? 0) - (b.order ?? 0))
    .map((a) => {
      const anchors = a.targets
        .map((t) => {
          if (!t.quote) return `page ${t.page}, a region (no printed text)`;
          const u = t.unique ?? t.quote.exact;
          const at = u.indexOf(t.quote.exact);
          const shown = at >= 0 ? `${u.slice(0, at)}**${t.quote.exact}**${u.slice(at + t.quote.exact.length)}` : `**${t.quote.exact}**`;
          // Printed words that would read as the page of another target: the quote alone.
          return `page ${t.page}, "${pagesStated(`"${shown}"`).length ? `**${t.quote.exact}**` : shown}"`;
        })
        .join('; ');
      const lines = [`### ${a.id} — ${oneLine(a.title ?? a.ocr?.text ?? a.ocr?.raw ?? '')}`.trimEnd(), oneLine(`**Anchor:** ${anchors}.`)];
      if (a.ocr) lines.push(oneLine(`**OCR:** "${escapeQuoted(a.ocr.text ?? a.ocr.raw)}"${a.ocr.text && a.ocr.text !== a.ocr.raw ? ` (first read as "${escapeQuoted(a.ocr.raw)}")` : ''}`));
      if (a.mark !== 'other') lines.push(`**Mark:** ${a.mark}`);
      if (a.category) lines.push(`**Category:** ${oneLine(a.category)}`);
      if (a.status && a.status !== impliedStatus(a.commentary)) lines.push(`**Status:** ${a.status}`);
      if (a.commentary) lines.push(`**Commentary:** ${escapeText(a.commentary)}`);
      for (const r of a.replies ?? []) {
        const head = `by ${escapeValue(r.by)}; at ${escapeValue(r.at)}${r.ref ? `; ref ${escapeValue(r.ref)}` : ''}`;
        lines.push(`**Reply (${head}):**`, ...r.text.split(/\r?\n/).map((l) => (l ? `> ${l}` : '>')));
      }
      if (a.questions?.length) lines.push('**Questions:**', ...a.questions.map((q) => `- ${oneLine(q)}`));
      return lines.join('\n');
    });
  return blocks.join('\n\n---\n\n') + '\n';
}
