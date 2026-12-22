import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { checkSet } from '../src/capture';
import { fromMarkdown, toMarkdown } from '../src/markdown';
import { exportSet } from '../src/operations';
import { fillReplica } from '../src/replica';
import { toW3C } from '../src/w3c';
import { restatus } from '../src/restatus';
import { AnnotationSet } from '../src/schema';

const base = JSON.parse(readFileSync(new URL('../examples/weekly-plan.annotations.json', import.meta.url), 'utf8'));
const categories = [
  { id: 'open', label: 'Open' },
  { id: 'answered', label: 'Answered', color: '#2a7' },
  { id: 'partly', label: 'Partly answered' },
];
const ids: string[] = base.annotations.map((a: { id: string }) => a.id);
const all = (set: typeof base) => ({ ...set, annotations: set.annotations.map((a: object) => ({ ...a, category: 'open' })) });
const opts = { categories, by: 'Sam', at: '2026-12-13' };

it('writes the counts per status into the front matter only when asked, and rebuilds them (#23)', () => {
  const answered = { [ids[0]!]: { status: 'answered' } };
  const { set } = restatus(all(base), answered, { ...opts, statusCounts: true });
  expect(set.frontMatter!.groups).toEqual([{ title: 'Status', plain: `Open ${ids.length - 1} · Answered 1`, restatus: true }]);
  const again = restatus(set, { [ids[1]!]: { status: 'answered' } }, { ...opts, statusCounts: true, countsTitle: 'Now' });
  expect(again.set.frontMatter!.groups).toEqual([{ title: 'Now', plain: `Open ${ids.length - 2} · Answered 2`, restatus: true }]);
  expect(restatus(set, {}, opts).set.frontMatter!.groups ?? []).toEqual([]);
});

it('shows labels in the counts as written, and counts the rest as Other (#23)', async () => {
  const { frontMatterHtml } = await import('../src/note-html');
  const odd = [{ id: 'answered', label: '::: details <b>*x*' }];
  const { set } = restatus(base, { [ids[0]!]: { status: 'answered' } }, { ...opts, categories: odd, statusCounts: true });
  expect(set.frontMatter!.groups![0]!.plain).toBe(`::: details <b>*x* 1 · Other ${ids.length - 1}`);
  const html = frontMatterHtml(set);
  expect(html).toContain('<p>::: details &lt;b&gt;*x* 1 · Other');
  expect(html).not.toContain('<details');
});

it('carries the shape key into the W3C export (#25)', () => {
  const set = AnnotationSet.parse({
    ...base,
    shapes: [{ id: 'q', label: 'Question', shape: 'diamond' }],
    annotations: base.annotations.map((a: object, i: number) => (i ? a : { ...a, shape: 'q' })),
  });
  const bodies = [toW3C(set).first.items[0]!].flatMap((item: any) => item.body);
  expect(bodies).toContainEqual({ type: 'TextualBody', purpose: 'tagging', value: 'Question', 'annoprint:shape': 'diamond' });
});

it('reports a broken front matter in check, ignores it in Markdown export, and notes it in replica (#24)', async () => {
  const broken = { ...base, frontMatter: 'text' };
  const check = checkSet(broken);
  expect(check.ok).toBe(false);
  expect(check.problems).toMatchObject([{ reason: 'bad-field', annotation: '*' }]);
  expect(exportSet(broken, 'md')).toBe(exportSet(base, 'md'));
  expect(() => exportSet(broken, 'json')).toThrow();
  expect(() => checkSet({ ...broken, annotations: 'no' })).toThrow();
  const said: string[] = [];
  fillReplica('<html><body></body></html>', broken, new Uint8Array(), { warn: (m) => said.push(m) });
  expect(said).toHaveLength(1);
});

it('sets the category, adds the answer as a reply, lists what is left and counts', () => {
  const { set, counts, mapped, unlisted } = restatus(
    all(base),
    { [ids[0]!]: { status: 'answered', reply: 'Nine is when the team meets.', ref: 'msg-1' }, [ids[1]!]: { status: 'partly', reply: 'Owner TBD.', followup: 'Name\nthe owner' } },
    opts,
  );
  const [a, b, c] = set.annotations;
  expect(a!.category).toBe('answered');
  expect(a!.replies).toEqual([{ by: 'Sam', at: '2026-12-13', text: 'Nine is when the team meets.', ref: 'msg-1' }]);
  expect(a!.commentary).toBe(base.annotations[0].commentary); // the annotator's words are untouched
  expect(b!.category).toBe('partly');
  expect(c!.category).toBe('open'); // not in the mapping: kept
  expect(set.categories).toEqual(categories);
  expect(b!.followup).toBe('Name the owner');
  expect(set.frontMatter!.groups).toEqual([{ title: 'What is left', text: `- \`${ids[1]}\`: Name the owner`, ids: [ids[1]], restatus: true }]);
  expect(counts).toMatchObject({ answered: 1, partly: 1, open: ids.length - 2 });
  expect(mapped).toEqual([ids[0], ids[1]]);
  expect(unlisted).toEqual([]);
  expect(AnnotationSet.safeParse(set).success).toBe(true);
  const [back] = fromMarkdown(toMarkdown(set));
  expect(back!.replies![0]).toMatchObject({ by: 'Sam', text: 'Nine is when the team meets.' });
});

it('is idempotent, keeps earlier follow-ups, and a different answer is a further reply', () => {
  const first = restatus(all(base), { [ids[0]!]: { status: 'partly', reply: 'one', followup: 'x' }, [ids[1]!]: { status: 'partly', followup: 'y' } }, opts).set;
  const again = restatus(first, { [ids[0]!]: { status: 'partly', reply: 'one', followup: 'x' } }, opts).set;
  expect(again.annotations[0]!.replies).toHaveLength(1);
  // A partial mapping does not drop the lines of ids it does not mention; clearing a followup removes its line.
  const next = restatus(again, { [ids[0]!]: { status: 'answered', reply: 'two' } }, opts).set;
  expect(next.annotations[0]!.replies!.map((r) => r.text)).toEqual(['one', 'two']);
  expect(next.frontMatter!.groups![0]!.ids).toEqual([ids[1]]);
});

it('treats ids like constructor and __proto__ as ids, and writes nothing for a bad mapping', () => {
  const odd = { ...all(base), annotations: [{ ...base.annotations[0], id: 'constructor', category: 'open' }, { ...base.annotations[1], id: 'A2', category: 'open' }] };
  const { set, counts } = restatus(odd, { A2: { status: 'answered' } }, opts);
  expect(set.annotations[0]!.category).toBe('open');
  expect(counts).toEqual({ open: 1, answered: 1 });
  const copy = JSON.stringify(base);
  expect(() => restatus(base, JSON.parse('{"__proto__": {"status": "open"}}'), opts)).toThrow(/ids not in the set: __proto__/);
  expect(() => restatus(base, { nope: { status: 'open' } }, opts)).toThrow(/ids not in the set: nope/);
  expect(() => restatus(base, { [ids[0]!]: { status: 'done' } }, opts)).toThrow(/not in the category list.*done/);
  expect(() => restatus(base, { [ids[0]!]: { status: 'open', folowup: 'typo' } }, opts)).toThrow();
  expect(() => restatus({ ...base, categories: undefined }, { [ids[0]!]: { status: 'open' } })).toThrow(/no categories/);
  expect(() => restatus(base, {}, { categories: [...categories, categories[0]!] })).toThrow(/unique/);
  expect(JSON.stringify(base)).toBe(copy);
});

it('names the annotations whose category the new list lacks', () => {
  const { unlisted } = restatus(base, { [ids[0]!]: { status: 'answered' } }, { categories: [{ id: 'answered', label: 'Answered' }] });
  expect(unlisted).toEqual(base.annotations.filter((a: { id: string; category?: string }) => a.category && a.id !== ids[0]).map((a: { id: string }) => a.id));
});

it('the CLI: restatus, then check, then replica (end to end)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'annoprint-restatus-'));
  const file = (name: string, v: unknown) => (writeFileSync(join(dir, name), typeof v === 'string' ? v : JSON.stringify(v)), join(dir, name));
  const cli = (...args: string[]) => spawnSync('node', ['dist/cli.js', ...args], { encoding: 'utf8', cwd: new URL('..', import.meta.url).pathname });
  const set = file('set.json', base);
  const answers = file('answers.json', { [ids[0]!]: { status: 'answered', reply: 'Nine is when the team meets.' } });
  const cats = file('cats.json', [{ id: 'answered', label: 'Answered' }, ...base.categories]);
  const done = cli('restatus', set, answers, '--categories', cats, '--by', 'Sam', '--out', join(dir, 'new.json'));
  expect(done.status).toBe(0);
  expect(JSON.parse(done.stdout)).toMatchObject({ mapped: [ids[0]], unlisted: [] });
  const pdf = new URL('./fixtures/sample.pdf', import.meta.url).pathname;
  expect(JSON.parse(cli('check', join(dir, 'new.json'), '--pdf', pdf).stdout).ok).toBe(true);
  expect(cli('replica', join(dir, 'new.json'), '--pdf', pdf, '--out', join(dir, 'r.html')).status).toBe(0);
  expect(readFileSync(join(dir, 'r.html'), 'utf8')).toContain('Nine is when the team meets.');
  const titled = cli('restatus', set, answers, '--categories', cats, '--counts-title', 'Now', '--out', join(dir, 'c.json'));
  expect(titled.status).toBe(0);
  expect(JSON.parse(readFileSync(join(dir, 'c.json'), 'utf8')).frontMatter.groups[0].title).toBe('Now');
  const broken = file('broken.json', { ...JSON.parse(readFileSync(join(dir, 'new.json'), 'utf8')), frontMatter: 'text' });
  expect(JSON.parse(cli('replica', broken, '--pdf', pdf, '--out', join(dir, 'b.html')).stdout).notes).toHaveLength(1);
  // Without --out: the bare set on stdout, so `> new.json` works; the summary on stderr, exit 0.
  const bare = cli('restatus', set, answers, '--categories', file('one.json', [{ id: 'answered', label: 'Answered' }]));
  expect(AnnotationSet.safeParse(JSON.parse(bare.stdout)).success).toBe(true);
  expect(bare.status).toBe(0); // reported, as `check` does, not a failure
  expect(JSON.parse(bare.stderr).unlisted.length).toBeGreaterThan(0);
});

it('leaves a hand-written group of the same title alone, drops lines of cleared follow-ups, and omits empty groups', () => {
  const own = { ...all(base), frontMatter: { groups: [{ title: 'What is left', text: 'mine', ids: [ids[2]!] }] } };
  const one = restatus(own, { [ids[0]!]: { status: 'partly', followup: 'a**: b\n- c' } }, opts).set;
  expect(one.frontMatter!.groups).toHaveLength(2);
  expect(one.frontMatter!.groups![0]).toEqual(own.frontMatter.groups[0]);
  expect(one.annotations[0]!.followup).toBe('a**: b - c');
  const cleared = restatus(one, { [ids[0]!]: { status: 'answered' } }, opts).set;
  expect(cleared.annotations[0]!.followup).toBeUndefined();
  expect(cleared.frontMatter!.groups).toEqual(own.frontMatter.groups);
  const none = restatus(all(base), { [ids[0]!]: { status: 'partly', followup: 'x' } }, opts);
  expect(restatus(none.set, { [ids[0]!]: { status: 'answered' } }, opts).set.frontMatter).toEqual({});
});

it('treats the same answer as the same despite whitespace', () => {
  const once = restatus(all(base), { [ids[0]!]: { status: 'answered', reply: 'Nine  is\nwhen.' } }, opts).set;
  const twice = restatus(once, { [ids[0]!]: { status: 'answered', reply: ' Nine is when. ' } }, opts).set;
  expect(twice.annotations[0]!.replies).toHaveLength(1);
});

it('counts a repeated category id once, and never two "Other"s (#27)', () => {
  const twice = [{ id: 'answered', label: 'Other' }, { id: 'answered', label: 'Other' }];
  const set = { ...base, categories: twice };
  const r = restatus(set, { [ids[0]!]: { status: 'answered' } }, { ...opts, categories: undefined, statusCounts: true });
  expect(r.set.frontMatter!.groups![0]!.plain).toBe(`Other 1 · Unlisted ${ids.length - 1}`);
});

it('exports a shape id the key list lacks as such, not as a category (#27)', () => {
  const set = AnnotationSet.parse({ ...base, shapes: [], annotations: [{ ...base.annotations[0], shape: 'gone' }] });
  const body = [toW3C(set).first.items[0]!].flatMap((item: any) => item.body);
  expect(body).toContainEqual({ type: 'TextualBody', purpose: 'tagging', value: 'gone', 'annoprint:shape-id': 'gone' });
});
