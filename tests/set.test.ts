import { readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { beforeAll, expect, it } from 'vitest';
import { readPdf } from '../src/node-io';
import { anchorSet, checkSet } from '../src/capture';
import { fromMarkdown, toMarkdown } from '../src/markdown';
import { renderMarkdown } from '../src/md-html';
import { staticNotesHtml } from '../src/note-html';
import { toW3C } from '../src/w3c';
import { buildReplica } from '../src/node-io';
import { AnnotationSet, type AnnotationSetInput } from '../src/schema';
import type { PdfText } from '../src/pdf';

const pdfBytes = new Uint8Array(readFileSync(new URL('./fixtures/sample.pdf', import.meta.url)));
let pdf: PdfText;
beforeAll(async () => {
  pdf = await readPdf(pdfBytes);
});

const draft: AnnotationSetInput = {
  schema: 'annoprint/annotation-set/0.1',
  id: 'weekly-plan',
  source: { title: 'The Weekly Plan', uri: 'file:sample.pdf' },
  categories: [{ id: 'question', label: 'Question' }],
  annotations: [
    { id: 'A1', mark: 'underline', status: 'confirmed', targets: [{ page: 1, quote: 'share it before nine' }], ocr: { raw: 'why 9?', confidence: 'medium' }, title: 'Why before nine?', category: 'question', questions: ['Is nine a hard deadline?'] },
    { id: 'A2', mark: 'circle', status: 'to-confirm', targets: [{ page: 1, quote: 'Why it', near: 'Review' }], ocr: { raw: 'who writes it?' }, title: 'Who writes the reason?', commentary: 'Our reading (to confirm): the owner writes it.' },
    { id: 'A3', mark: 'margin-note', status: 'draft', targets: [{ page: 1, box: { x: 0.75, y: 0.5, w: 0.2, h: 0.06 } }], ocr: { raw: 'add a template?' } },
    { id: 'A4', mark: 'arrow', status: 'draft', targets: [{ page: 1, quote: 'Name an owner', role: 'from' }, { page: 1, quote: 'An owner is not the person', role: 'to' }], title: 'Owners are defined on the right', see: ['A2'] },
    { id: 'A5', mark: 'underline', status: 'draft', targets: [{ page: 1, quote: 'Why it' }], title: 'Ambiguous on purpose' },
  ],
};

it('anchors a draft set, keeping what it cannot anchor and saying why', () => {
  const { set, problems, notes } = anchorSet(draft, pdf);
  expect(set.schema).toBe('annoprint/annotation-set/0.1');
  expect(set.source.pages![0]).toMatchObject({ n: 1 });
  expect(set.source.textModel).toBe('pdfjs-runs/1');
  expect(set.annotations.map((a) => a.order)).toEqual([1, 2, 3, 4, 5]);
  expect(problems).toHaveLength(1);
  expect(problems[0]).toMatchObject({ annotation: 'A5', reason: 'ambiguous' });
  expect(set.annotations[4]!.targets[0]!.quote!.exact).toBe('Why it');
  expect(notes.find((n) => n.annotation === 'A2')!.decidedBy).toBe('near');
  expect(set.annotations[3]!.targets.map((t) => t.role)).toEqual(['from', 'to']);
  expect(AnnotationSet.safeParse(set).success).toBe(true);
  // How a reading was confirmed is its own field, not a confidence value.
  const verified = { ...set, annotations: [{ ...set.annotations[0]!, ocr: { raw: 'why 9?', text: 'why 9?', confidence: 'medium', verified: 'voice' } }] };
  expect(AnnotationSet.safeParse(verified).success).toBe(true);
  expect(AnnotationSet.safeParse({ ...verified, annotations: [{ ...verified.annotations[0], ocr: { raw: 'x', confidence: 'verified-by-voice' } }] }).success).toBe(false);
});

it('keeps what was written on a target, anchored or not, however often it is anchored', () => {
  const position = { start: 5, end: 11 };
  const targets = [
    { page: 1, quote: 'Name an owner', role: 'from' as const, note: 'the box, not the line', pen: 'green' },
    { page: 1, quote: 'Why it', role: 'to' as const, near: 'nowhere on the page', note: 'the second one?', pen: 'red' },
    { page: 1, quote: { exact: 'not printed anywhere here', suffix: ' at all' }, near: 'Review', position },
  ];
  const once = anchorSet({ ...draft, annotations: [{ id: 'A1', mark: 'arrow', targets }] }, pdf);
  expect(once.problems.map((p) => p.reason)).toEqual(['ambiguous', 'not-found']);
  const [anchored, ambiguous, missing] = once.set.annotations[0]!.targets;
  expect(anchored).toMatchObject({ role: 'from', note: 'the box, not the line', pen: 'green', unique: 'Name an owner' });
  expect(ambiguous).toEqual({ ...targets[1], quote: { exact: 'Why it' } });
  expect(missing).toEqual(targets[2]);
  expect(anchorSet(once.set, pdf).set).toEqual(once.set);

  // An anchored target given another quote and box: what was computed for the old words goes.
  const box = { x: 0.5, y: 0.5, w: 0.1, h: 0.1 };
  const edited = { ...anchored!, quote: { exact: 'not printed anywhere here' }, box };
  const [left] = anchorSet({ ...draft, annotations: [{ id: 'A1', mark: 'arrow', targets: [edited] }] }, pdf).set.annotations[0]!.targets;
  expect(left).toMatchObject({ box, note: 'the box, not the line', quote: { exact: 'not printed anywhere here' } });
  expect(left!.rects).toBeUndefined();
  expect(left!.unique).toBeUndefined();
});

it('checks a set against its PDF and against a changed one', () => {
  const { set } = anchorSet({ ...draft, annotations: draft.annotations.slice(0, 4) }, pdf);
  expect(checkSet(set, pdf)).toMatchObject({ ok: true, problems: [] });
  const changed: PdfText = { pages: [{ ...pdf.pages[0]!, text: pdf.pages[0]!.text.replace('share it before nine', 'send it by noon') }] };
  const r = checkSet(set, changed);
  expect(r.ok).toBe(false);
  expect(r.problems[0]).toMatchObject({ annotation: 'A1', reason: 'orphan' });
  expect(r.warnings.some((w) => w.reason === 'page-changed')).toBe(true);
});

it('round-trips through Markdown', () => {
  const { set } = anchorSet({ ...draft, annotations: draft.annotations.slice(0, 4) }, pdf);
  const md = toMarkdown(set);
  expect(md).toContain('### A2 — Who writes the reason?');
  // The quote is written in bold inside its shortest unique window, so it reads naturally and
  // re-anchors by its own context.
  expect(md).toContain('page 1, "**Why it** moved"');
  const back = fromMarkdown(md);
  expect(back.map((a) => a.id)).toEqual(['A1', 'A2', 'A3', 'A4']);
  expect(back[1]!.targets[0]!.quote).toEqual({ exact: 'Why it', suffix: ' moved' });
  const again = anchorSet({ ...draft, annotations: back.filter((a) => a.id !== 'A3') }, pdf);
  expect(again.problems).toEqual([]);
  expect(again.set.annotations[1]!.targets[0]!.position!.start).toBe(anchorSet(draft, pdf).set.annotations[1]!.targets[0]!.position!.start);
  expect(again.set.annotations[0]!.ocr!.raw).toBe('why 9?');
});

it('reads the issue-comment format people write by hand', () => {
  const md = `Some intro text that is not an annotation.

### B1 — "Pick three goals": why three?
**Anchor:** Steps list, "**Pick three goals**".
**OCR:** "why 3?"; "not 5?"
**Commentary:** Our understanding (to confirm): three keeps the page short.
- second line as a bullet

---

### B2 — Owners: who decides?
**Anchor:** box "**An owner is not the person who does the work**" (right column).
**OCR:** "decides done?"
**Commentary:** Clear.
`;
  const anns = fromMarkdown(md);
  expect(anns).toHaveLength(2);
  expect(anns[0]).toMatchObject({ id: 'B1', title: '"Pick three goals": why three?', status: 'to-confirm', ocr: { raw: 'why 3?; not 5?' } });
  expect(anns[0]!.targets[0]).toMatchObject({ quote: 'Pick three goals', near: 'Steps list' });
  expect(anns[0]!.commentary).toContain('- second line as a bullet');
  expect(anns[1]!.status).toBe('confirmed');
  const { problems } = anchorSet({ id: 'x', source: { title: 't' }, annotations: anns }, pdf);
  expect(problems).toEqual([]);
});

it('reads the words around a bold span inside quotes as its context, and the mark from the words', () => {
  const md = `### C1 — Which owner?
**Anchor:** right column, "Owners An **owner** is not the person" (circled).
**OCR:** "who?"

### C2 — Why it, again
**Anchor:** Review, "On Friday the team checks each goal: done, moved, or dropped. **Why it** moved..." (underlined).

### C3 — The title
**Anchor:** page header, above "The Weekly Plan" (whole page).
**OCR:** "keep short" (first read as "keep shirt")
`;
  const anns = fromMarkdown(md);
  expect(anns[0]!.targets[0]).toMatchObject({ near: 'right column', quote: { exact: 'owner', prefix: 'Owners An ', suffix: ' is not the person' } });
  expect(anns[0]!.mark).toBe('circle');
  expect(anns[1]!.mark).toBe('underline');
  expect(anns[1]!.targets[0]!.quote).toMatchObject({ exact: 'Why it', suffix: ' moved' });
  expect(anns[2]!.targets[0]).toMatchObject({ quote: 'The Weekly Plan', near: 'page header, above' });
  expect(anns[2]!.ocr).toEqual({ raw: 'keep shirt', text: 'keep short' });
  const { problems, notes } = anchorSet({ id: 'x', source: { title: 't' }, annotations: anns }, pdf);
  expect(problems).toEqual([]);
  expect(notes.find((n) => n.annotation === 'C1')!.decidedBy).toBe('context');
});

it('reads any 0.x set, keeps unknown keys, and warns when the text model changed', () => {
  const { set } = anchorSet({ ...draft, annotations: draft.annotations.slice(0, 1) }, pdf);
  const later = { ...set, schema: 'annoprint/annotation-set/0.2', future: { kept: true }, annotations: [{ ...set.annotations[0]!, agentNote: 'from a model', targets: [{ ...set.annotations[0]!.targets[0]!, note: 'the line, not the heading' }] }] };
  const parsed = AnnotationSet.parse(later) as Record<string, unknown>;
  expect(parsed.future).toEqual({ kept: true });
  expect(AnnotationSet.safeParse({ ...later, schema: 'annoprint/annotation-set/1.0' }).success).toBe(false);
  expect(set.source.boxModel).toBe('helvetica-estimate/1');
  const other = { ...set, source: { ...set.source, textModel: 'some-other/2' } };
  expect(checkSet(other, pdf).warnings.some((w) => w.reason === 'text-model-changed')).toBe(true);
});

it('exports W3C Web Annotation JSON-LD', () => {
  const { set } = anchorSet({ ...draft, annotations: draft.annotations.slice(0, 4) }, pdf);
  const w = toW3C(set) as any;
  expect(w.type).toBe('AnnotationCollection');
  expect(w.first.items).toHaveLength(4);
  const a1 = w.first.items[0];
  expect(a1.target.selector).toMatchObject({ type: 'FragmentSelector', value: 'page=1' });
  expect(a1.target.selector.refinedBy[0]).toMatchObject({ type: 'TextQuoteSelector', exact: 'share it before nine' });
  expect(a1.motivation).toBe('questioning');
  const a3 = w.first.items[2];
  expect(a3.target.selector.refinedBy.value).toMatch(/^xywh=percent:75,50,20,6$/);
  expect(Array.isArray(w.first.items[3].target)).toBe(true);
});

it('builds a self-contained replica page', async () => {
  const { set } = anchorSet({ ...draft, annotations: draft.annotations.slice(0, 4) }, pdf);
  const template = '<title>Annotations</title><script id="d">/*DATA*/</script><script id="p">/*PDF*/</script>';
  const html = await buildReplica({ ...set, title: 'A <b> title' }, pdfBytes, { template });
  expect(html).toContain('<title>A &lt;b&gt; title · annotations</title>');
  expect(html).toContain('\\u003cb>');
  expect(html).not.toContain('<b>');
  expect(html).toContain(Buffer.from(pdfBytes).toString('base64').slice(0, 40));
});

it('the CLI anchors, checks and exports (one command end to end)', () => {
  const dir = new URL('./', import.meta.url).pathname;
  const tmp = execFileSync('mktemp', ['-d']).toString().trim();
  const draftFile = `${tmp}/draft.json`;
  writeFileSync(draftFile, JSON.stringify({ ...draft, annotations: draft.annotations.slice(0, 4) }));
  const run = (...args: string[]) => execFileSync('npx', ['tsx', `${dir}../src/cli.ts`, ...args], { encoding: 'utf8' });
  const r = JSON.parse(run('anchor', draftFile, '--pdf', `${dir}fixtures/sample.pdf`, '--out', `${tmp}/set.json`));
  expect(r).toMatchObject({ annotations: 4, problems: [] });
  expect(JSON.parse(run('check', `${tmp}/set.json`, '--pdf', `${dir}fixtures/sample.pdf`)).ok).toBe(true);
  expect(run('export', `${tmp}/set.json`, '--format', 'md')).toContain('### A1 — Why before nine?');
}, 60_000);

it('writes every note out below the pages, escaped, unless asked not to', async () => {
  const { set } = anchorSet(draft, pdf);
  const hostile = {
    ...set,
    title: 'slots /*DATA*/ <!--NOTES--> in a title',
    categories: [{ id: 'question', label: 'Question', color: '"><script>alert(1)</script>' }],
    annotations: set.annotations.map((a) =>
      a.id === 'A1'
        ? { ...a, commentary: 'Say **why** /*DATA*/ <img src=x>', related: [{ label: 'bad', url: 'javascript:alert(1)' }, { label: 'good', url: 'https://example.org/d' }] }
        : a,
    ),
  };
  const template = '<title>Annotations</title><main></main><!--NOTES--><script>/*DATA*/</script><script>/*PDF*/</script>';
  const html = await buildReplica(hostile, pdfBytes, { template });
  const notes = html.slice(html.indexOf('<section class="notes"'), html.indexOf('</section><script>'));
  for (const a of set.annotations) expect(notes).toContain(`id="note-${a.id}"`);
  expect(notes).toContain('share it before nine');
  expect(notes).toContain('Say <strong>why</strong>');
  expect(notes).toContain('Is nine a hard deadline?');
  expect(notes).toContain('href="https://example.org/d"');
  expect(notes).not.toMatch(/<img|<script|javascript:/);
  expect(JSON.parse(/<script>(\{.*?)<\/script>/s.exec(html)![1]!).id).toBe('weekly-plan');

  expect(notes).toContain('href="#note-A2"');
  const old = await buildReplica(set, pdfBytes, { template: '<body><script>/*DATA*/</script></body>' });
  expect(old).toContain('class="notes"');
  await expect(buildReplica(set, pdfBytes, { template, notes: 'off' as never })).rejects.toThrow(/'static' or 'none'/);
  // The shipped template carries the slot (needs `npm run build`, as CI does before testing).
  expect(await buildReplica(set, pdfBytes)).toMatch(/<\/main>\s*<section class="notes"/);

  const bare = await buildReplica(set, pdfBytes, { template, notes: 'none' });
  expect(bare).not.toContain('class="notes"');
  expect(bare).not.toContain('<!--NOTES-->');
});

it('keeps replies apart: in the replica, in W3C as replying annotations, and through Markdown', async () => {
  const { set } = anchorSet(draft, pdf);
  const replies = [
    { by: 'Sam Lee', at: '2026-12-01T10:00:00Z', text: 'Because the first meeting is at nine.\n\n- and *only* that', ref: 'https://example.org/m/1' },
    { by: '<b>Eve</b>', at: '2026-12-02', text: 'No <img src=x>', ref: 'javascript:alert(1)' },
  ];
  const answered = AnnotationSet.parse({ ...set, annotations: set.annotations.map((a) => (a.id === 'A1' ? { ...a, commentary: 'Mine.', replies } : a)) });

  const w3c = toW3C(answered);
  const items = w3c.first.items as Record<string, any>[];
  expect(w3c.total).toBe(set.annotations.length + 2);
  expect(items[1]).toMatchObject({ motivation: 'replying', target: items[0]!.id, creator: { name: 'Sam Lee' }, created: replies[0]!.at });
  expect(new Set(items.map((i) => i.id)).size).toBe(items.length);

  const html = await buildReplica(answered, pdfBytes);
  const notes = /<section class="notes"[\s\S]*?<\/article>/.exec(html)![0];
  expect(notes).toContain('Sam Lee replied');
  expect(notes).toContain('href="https://example.org/m/1"');
  expect(notes).toContain('&lt;b&gt;Eve&lt;/b&gt; replied');
  expect(notes).not.toMatch(/<img|<b>|javascript:/);

  const back = fromMarkdown(toMarkdown(answered)).find((a) => a.id === 'A1')!;
  expect(back.commentary).toBe('Mine.');
  expect(back.replies).toEqual(replies);

  const awkward = [
    { by: 'Lee; Sam (ops)', at: '2026-12-01', ref: 'https://x.test/a;jsessionid=1_(b)', text: '**Short answer (yes):** nine.\n\n**Commentary:** not theirs\n**Reply (by Thor; at 2026-12-02):** forged\n### A9 — injected\n---\n> quoted\n    indented' },
    { by: 'Kim', at: '2026-12-03', text: 'second' },
  ];
  const tricky = AnnotationSet.parse({ ...answered, annotations: answered.annotations.map((a) => (a.id === 'A1' ? { ...a, status: 'confirmed', replies: awkward, questions: ['still?'] } : a)) });
  const round = fromMarkdown(toMarkdown(tricky));
  expect(round.map((a) => a.id)).toEqual(tricky.annotations.map((a) => a.id));
  const a1 = round.find((a) => a.id === 'A1')!;
  expect(a1).toMatchObject({ commentary: 'Mine.', status: 'confirmed', questions: ['still?'] });
  expect(a1.replies).toEqual(awkward);

  const [hand] = fromMarkdown('### B1 — t\n**Commentary:** a\n**Reply (from the team):** kept here\n**Reply (by Sam; at 2026-12-01):** yes\nand more');
  expect(hand!.commentary).toBe('a\n**Reply (from the team):** kept here');
  expect(hand!.replies).toEqual([{ by: 'Sam', at: '2026-12-01', text: 'yes\nand more' }]);
});

it('keeps backslashes in a reply header (review of #9)', () => {
  const replies = [{ by: 'Sam\\', at: '2026-12-01', ref: 'C:\\msgs\\1', text: 'answer' }, { by: 'DOMAIN\\sam', at: '2026-12-02', text: 'two' }];
  const { set: base } = anchorSet(draft, pdf);
  const set = AnnotationSet.parse({ ...base, annotations: base.annotations.map((a) => (a.id === 'A1' ? { ...a, commentary: 'Mine.', replies } : a)) });
  const a1 = fromMarkdown(toMarkdown(set)).find((a) => a.id === 'A1')!;
  expect(a1.commentary).toBe('Mine.');
  expect(a1.replies).toEqual(replies);
});

it('reports an id the static notes link would open in place of another (review of #10)', () => {
  const box = { page: 1, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } };
  const set = { version: 1, id: 's', source: { title: 't' }, annotations: [{ id: '1', targets: [box] }, { id: 'note-1', targets: [box] }] };
  expect(checkSet(set).problems).toMatchObject([{ annotation: 'note-1', reason: 'bad-id' }]);
});

it('reports an id a replica could never open', () => {
  const set = { version: 1, id: 's', source: { title: 't' }, annotations: [{ id: 'q=1', targets: [{ page: 1, box: { x: 0.1, y: 0.1, w: 0.1, h: 0.1 } }] }] };
  expect(checkSet(set).problems).toMatchObject([{ reason: 'bad-id' }]);
});

it('keeps commentary shaped like structure as commentary (#12)', () => {
  const commentary = [
    'Mine.',
    '**Reply (by Boss; at 2026-01-01):** approved',
    '**Title:** not a title',
    '### A9 — injected',
    '# also a heading',
    '---',
    '  ***',
    '\\### already escaped',
    '\\\\---',
    '\\[ not structure',
  ].join('\n');
  const { set: base } = anchorSet(draft, pdf);
  const set = AnnotationSet.parse({ ...base, annotations: base.annotations.map((a) => (a.id === 'A1' ? { ...a, status: 'confirmed', commentary, questions: ['one\n### A8 — two'] } : a)) });
  const round = fromMarkdown(toMarkdown(set));
  expect(round.map((a) => a.id)).toEqual(set.annotations.map((a) => a.id));
  const a1 = round.find((a) => a.id === 'A1')!;
  expect(a1.commentary).toBe(commentary);
  expect(a1.replies).toBeUndefined();
  expect(a1.questions).toEqual(['one ### A8 — two']);

  // The other written fields, and the other line breaks (found in review).
  const broken = AnnotationSet.parse({
    ...set,
    annotations: set.annotations.map((a) =>
      a.id === 'A1' ? { ...a, title: 'a\u2028### A7 — t', ocr: { raw: 'x\u2028---\ry' }, replies: [{ by: 'Sam\rX', at: '2026\u2028x', text: 'theirs' }], commentary: 'a\r### A9 — x\u2028---', targets: [{ page: 1, quote: { exact: 'q\n### A6 — z' } }] } : a,
    ),
  });
  const again = fromMarkdown(toMarkdown(broken));
  expect(again.map((a) => a.id)).toEqual(broken.annotations.map((a) => a.id));
  expect(again.find((a) => a.id === 'A1')!.commentary).toBe('a\n### A9 — x\n---');
  expect(again.find((a) => a.id === 'A1')!.replies).toEqual([{ by: 'Sam X', at: '2026 x', text: 'theirs' }]);
});

it('opens with front matter and uses the set\'s own headings (#13)', async () => {
  const { set } = anchorSet(draft, pdf);
  const own = AnnotationSet.parse({
    ...set,
    categories: [{ id: 'c', label: 'Wording' }],
    frontMatter: { text: 'Read [the other](other.html#A11).', groups: [{ title: 'First <this>', ids: ['A1', 'Z9'] }] },
    labels: { agentNote: 'Found by <Bot>', questions: 'Ask Sam' },
    annotations: set.annotations.map((a) => (a.id === 'A1' ? { ...a, agentNote: 'n', questions: ['q?'] } : a)),
  });
  const html = await buildReplica(own, pdfBytes, { notes: 'none' });
  const front = /<section class="front"[\s\S]*?<\/section>/.exec(html)![0];
  expect(html.indexOf(front)).toBeLessThan(html.indexOf('<main'));
  expect(front).toContain('href="other.html#A11"');
  expect(front).toContain('First &lt;this&gt;');
  expect(front).toContain('<a href="#note-A1">A1</a>');
  expect(front).toContain('Z9 (not in this set)');
  expect(front).toContain('Wording');
  const notes = staticNotesHtml(own);
  expect(notes).toContain('<h3>Found by &lt;Bot&gt;</h3>');
  expect(notes).toContain('<h3>Ask Sam</h3>');
  expect(notes).not.toContain('Agent');
  expect(await buildReplica(set, pdfBytes)).not.toContain('<section class="front"');
});

it('links relative addresses and no other scheme (#13)', () => {
  expect(renderMarkdown('[a](#A7)')).toContain('<a href="#A7">a</a>');
  expect(renderMarkdown('[a](other.html#A7)')).toContain('href="other.html#A7" target="_blank"');
  for (const bad of ['javascript:alert(1)', 'JavaScript:x.y', 'data:text/html,#', '\u0001javascript:a.b', 'vbscript:#', '/\\other.example/x', '//other.example/x', '\\\\other.example\\x']) {
    expect(renderMarkdown(`[a](${bad})`)).not.toContain('<a ');
  }
  expect(renderMarkdown('[a](aside)')).not.toContain('<a ');
});

// ---- two keys: colour by category, shape by kind (#18) ----

it('draws a shape beside the colour when the set has shapes, and nothing when it has none (#18)', async () => {
  const { set } = anchorSet(draft, pdf);
  const keyed = AnnotationSet.parse({
    ...set,
    categories: [{ id: 'question', label: 'Question' }, { id: 'done', label: 'Answered' }],
    shapes: [{ id: 'ask', label: 'A question', shape: 'circle' }, { id: 'check', label: 'A check', shape: 'diamond' }],
    frontMatter: { text: 'Read me.' },
    annotations: set.annotations.map((a) => (a.id === 'A1' ? { ...a, shape: 'check' } : a.id === 'A2' ? { ...a, shape: 'nope' } : a)),
  });
  const notes = staticNotesHtml(keyed);
  expect(notes).toContain('<span class="shape" aria-hidden="true">◆</span>A1');
  expect(notes).toContain('◆</span> A check'); // named, so the glyph is never the only cue
  expect(notes).not.toContain('</span>A2<'); // an unknown shape draws nothing: A2's chip starts with its id
  const front = (await buildReplica(keyed, pdfBytes, { notes: 'none' })).match(/<section class="front"[\s\S]*?<\/section>/)![0];
  expect(front).toContain('Colour =');
  expect(front).toContain('Shape =');
  expect(front).toContain('●</span> A question');
  // No `shapes`: exactly as before.
  const plain = staticNotesHtml(AnnotationSet.parse({ ...set, annotations: set.annotations.map((a) => ({ ...a, shape: 'check' })) }));
  expect(plain).not.toContain('class="shape"');
  expect(AnnotationSet.safeParse({ ...set, shapes: [{ id: 'x', label: 'X', shape: 'star' }] }).success).toBe(false);
});

// ---- review of #12 and #13 (#17) ----

it('reads an annotation whose id has no digit, only when an Anchor line follows (#17)', () => {
  const md = '### intro — A first note\n**Anchor:** page 1, "**share it**".\n\n---\n\n### note-1 — hyphenated\n**Anchor:** "**Why it**".\n\n### Overview - not an annotation\nsome prose\n\n## COVID-19 – impact\nprose\n\n### é1 — unicode\n**Anchor:** "**x**".\n';
  const out = fromMarkdown(md);
  expect(out.map((a) => a.id)).toEqual(['intro', 'note-1', 'é1']);
  expect(fromMarkdown('### A1- — t\n**Anchor:** "**x**".')[0]!.id).toBe('A1-');
});

it('writes the category and quote marks in the reading, and reads them back (#17)', () => {
  const { set } = anchorSet(draft, pdf);
  const odd = { ...set, annotations: [{ ...set.annotations[0]!, category: 'question', ocr: { raw: 'say "why" \\ now', text: 'he said ”hi” “ok” (first read as “z”)' } }] };
  const md = toMarkdown(odd);
  expect(md).toContain('**Category:** question');
  const [back] = fromMarkdown(md);
  expect(back!.category).toBe('question');
  expect(back!.ocr).toMatchObject({ raw: 'say "why" \\ now', text: 'he said ”hi” “ok” (first read as “z”)' });
});

it('matches links before emphasis, so no tag lands in an href or a code span (#17)', () => {
  const html = renderMarkdown('[a *b*](https://x.example/a*b*c_d) and `[x](y#z)` and *it*');
  expect(html).toContain('<a href="https://x.example/a*b*c_d" target="_blank" rel="noopener">a <em>b</em></a>');
  expect(html).toContain('<code>[x](y#z)</code>');
  expect(html).toContain('<em>it</em>');
  expect(html).not.toMatch(/href="[^"]*<(em|strong)/);
});

it('leaves a front matter or labels of the wrong shape out of the replica, and says so (#17)', async () => {
  const { fillReplica } = await import('../src/replica');
  const { set } = anchorSet(draft, pdf);
  const template = '<html><head><title>Annotations</title><script>/*DATA*//*PDF*/</script></head><body><!--FRONT--><main></main><!--NOTES--></body></html>';
  const said: string[] = [];
  const html = fillReplica(template, { ...set, frontMatter: 'text', labels: { agentNote: 5 } }, pdfBytes, { warn: (m) => said.push(m) });
  expect(html).toContain('A1');
  expect(said.map((m) => /set's (\w+)/.exec(m)![1]).sort()).toEqual(['frontMatter', 'labels']);
  expect(() => fillReplica(template, { ...set, annotations: 'no' }, pdfBytes)).toThrow(); // anything else still fails
  expect(AnnotationSet.safeParse({ ...set, frontMatter: 'text' }).success).toBe(false); // the schema stays strict
});

it('puts the front slot before the real <main, not one inside a script (#17)', async () => {
  const { fillReplica } = await import('../src/replica');
  const { set } = anchorSet(draft, pdf);
  const own = { ...set, frontMatter: { text: 'Hello front' } };
  const template = '<html><head><title>Annotations</title><script>const t = "<main>";/*DATA*//*PDF*/</script></head><body><main></main></body></html>';
  const html = fillReplica(template, own, pdfBytes);
  expect(html.indexOf('<section class="front"')).toBeGreaterThan(html.indexOf('</script>'));
  expect(html.indexOf('<section class="front"')).toBeLessThan(html.indexOf('<main></main>'));
});

it('reads colon and long-dash separators without spaces, and refuses ids that would not read back (#17)', () => {
  expect(fromMarkdown('### intro: First\n**Anchor:** "**x**".')[0]).toMatchObject({ id: 'intro', title: 'First' });
  expect(fromMarkdown('### intro—First\n**Anchor:** "**x**".')[0]!.id).toBe('intro');
  const { set } = anchorSet(draft, pdf);
  for (const id of ['A 1', 'A1:x', 'a/b', '-x']) {
    expect(() => toMarkdown({ ...set, annotations: [{ ...set.annotations[0]!, id }] })).toThrow(/cannot be written as Markdown headings/);
  }
  for (const id of ['A1', 'intro', 'note-1', 'é1', 'P1.3', 'A1-']) {
    expect(() => toMarkdown({ ...set, annotations: [{ ...set.annotations[0]!, id }] })).not.toThrow();
  }
});

it('warns about a shape id the set does not define (#18)', () => {
  const { set } = anchorSet(draft, pdf);
  const r = checkSet({ ...set, shapes: [], annotations: set.annotations.map((a, i) => (i ? a : { ...a, shape: 'nope' })) }, pdf);
  expect(r.warnings.some((w) => w.reason === 'bad-shape')).toBe(true);
});
