import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { restatus } from '../src/restatus';
import { AnnotationSet } from '../src/schema';
import { toMarkdown } from '../src/markdown';

const base = JSON.parse(readFileSync(new URL('../examples/weekly-plan.annotations.json', import.meta.url), 'utf8'));
const categories = [
  { id: 'open', label: 'Open' },
  { id: 'answered', label: 'Answered', color: '#2a7' },
  { id: 'partly', label: 'Partly answered' },
];
const ids: string[] = base.annotations.map((a: { id: string }) => a.id);

it('sets the category, appends the answer under a heading, lists what is left and counts', () => {
  const { set, counts, changed, unlisted } = restatus(
    base,
    { [ids[0]!]: { status: 'answered', reply: 'Nine is when the team meets.' }, [ids[1]!]: { status: 'partly', reply: 'Owner TBD.', followup: 'Name the owner' } },
    { categories },
  );
  const [a, b, c] = set.annotations;
  expect(a!.category).toBe('answered');
  expect(a!.commentary).toMatch(/\*\*Answer\*\*\n\nNine is when the team meets\.$/);
  expect(b!.category).toBe('partly');
  expect(c!.category).toBe(base.annotations[2].category); // not in the mapping: kept
  expect(set.categories).toEqual(categories);
  expect(set.frontMatter!.groups).toEqual([{ title: 'What is left', text: `- **${ids[1]}**: Name the owner`, ids: [ids[1]] }]);
  expect(counts.answered).toBe(1);
  expect(counts.partly).toBe(1);
  expect(changed).toEqual([ids[0], ids[1]]);
  expect(unlisted.length).toBeGreaterThanOrEqual(0);
  expect(AnnotationSet.safeParse(set).success).toBe(true); // what `check` and `replica` read
  expect(toMarkdown(set)).toContain('Nine is when the team meets.');
});

it('is idempotent: a second answer replaces the first, and a cleared follow-up drops its group', () => {
  const first = restatus(base, { [ids[0]!]: { status: 'partly', reply: 'one', followup: 'x' } }, { categories }).set;
  const { set } = restatus(first, { [ids[0]!]: { status: 'answered', reply: 'two' } });
  expect(set.annotations[0]!.commentary).toContain('two');
  expect(set.annotations[0]!.commentary).not.toContain('one');
  expect(set.annotations[0]!.commentary!.match(/\*\*Answer\*\*/g)).toHaveLength(1);
  expect(set.frontMatter?.groups ?? []).toEqual([]);
});

it('keeps what the commentary already said, and honours a heading', () => {
  const withNote = { ...base, annotations: base.annotations.map((a: object, i: number) => (i ? a : { ...a, commentary: 'Our reading.' })) };
  const { set } = restatus(withNote, { [ids[0]!]: { status: 'answered', reply: 'Yes.' } }, { categories, heading: 'Reply' });
  expect(set.annotations[0]!.commentary).toBe('Our reading.\n\n**Reply**\n\nYes.');
});

it('refuses, changing nothing, an id not in the set, a status not in the categories, or no categories at all', () => {
  const copy = JSON.stringify(base);
  expect(() => restatus(base, { nope: { status: 'open' } }, { categories })).toThrow(/ids not in the set: nope/);
  expect(() => restatus(base, { [ids[0]!]: { status: 'done' } }, { categories })).toThrow(/not in the category list.*done/);
  expect(() => restatus({ ...base, categories: undefined }, { [ids[0]!]: { status: 'open' } })).toThrow(/no categories/);
  expect(JSON.stringify(base)).toBe(copy);
});

it('names the annotations whose category the new list lacks', () => {
  const { unlisted } = restatus(base, { [ids[0]!]: { status: 'answered' } }, { categories: [{ id: 'answered', label: 'Answered' }] });
  expect(unlisted).toEqual(base.annotations.filter((a: { id: string; category?: string }) => a.category && a.id !== ids[0]).map((a: { id: string }) => a.id));
});

it('survives the Markdown round trip with its answer in the commentary', async () => {
  const { fromMarkdown } = await import('../src/markdown');
  const { set } = restatus(base, { [ids[0]!]: { status: 'answered', reply: 'Nine is when the team meets.' } }, { categories });
  const back = fromMarkdown(toMarkdown(set));
  expect(back[0]!.commentary).toContain('**Answer**');
  expect(back[0]!.commentary).toContain('Nine is when the team meets.');
});
