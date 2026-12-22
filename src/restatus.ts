// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `restatus`: when the author of the annotated document answers the notes, give each annotation
 * its new status (a category of the set), show the answer under the note, and list what is left.
 * Pure: a set and a mapping in, a new set and the counts out; the CLI and any other surface only
 * read and write the files.
 *
 * The answer is a `Reply` (the schema's place for words that are not the annotator's), so it is
 * shown under the commentary with its author and date, and written to Markdown and W3C like any
 * reply. Running again with the same answer adds nothing.
 */
import { z } from 'zod';
import { AnnotationSet, Category, type Reply } from './schema';

/** One annotation's new state: its category id, the answer, and what is still open. */
export const RestatusAnswer = z
  .strictObject({
    status: z.string().min(1).describe("A category id of the set (it sets the colour): 'answered', 'open', ..."),
    reply: z.string().optional().describe('Markdown: the answer, added to the annotation as a reply.'),
    followup: z.string().optional().describe('What is left to do about it: listed in the front matter.'),
    by: z.string().min(1).optional().describe("Who answered, when not the options' `by`."),
    ref: z.string().optional().describe('Where the answer was given (a URL or an id), as a reply\'s `ref`.'),
  })
  .describe('What restatus does to one annotation.');
export type RestatusAnswer = z.infer<typeof RestatusAnswer>;

export interface RestatusOptions {
  /** The category list to use (and to store on the set); default: the set's own. */
  categories?: Category[];
  /** Who answers, for a reply that does not say (default `'the author'`). */
  by?: string;
  /** When they answered (ISO 8601); default today, by the local clock. */
  at?: string;
  /** The title of the front-matter group that lists what is left. */
  leftTitle?: string;
  /** Also say, in a front-matter group, how many annotations each status has ("Answered 12 · Open 3"). */
  statusCounts?: boolean;
  /** The title of that group (default 'Status'). */
  countsTitle?: string;
}

export interface RestatusResult {
  set: AnnotationSet;
  /** Annotations per category id (`''` for none), after the change. */
  counts: Record<string, number>;
  /** Ids the mapping named. */
  mapped: string[];
  /** Ids of annotations, mapped or not, whose category is not in the category list (it draws in no colour). */
  unlisted: string[];
}

const Categories = z
  .array(Category)
  .refine((cs) => new Set(cs.map((c) => c.id)).size === cs.length, { message: 'category ids must be unique' });

const DEFAULT_BY = 'the author';
const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/**
 * A new set with each mapped annotation's `category` set and its reply added. Ids missing from the
 * mapping keep their status. Throws, changing nothing, when an id is not in the set or a status is
 * not in the category list; `unlisted` names annotations left with a category the list lacks.
 */
export function restatus(set: unknown, answers: unknown, options: RestatusOptions = {}): RestatusResult {
  const parsed = AnnotationSet.parse(set);
  if (typeof answers !== 'object' || answers === null || Array.isArray(answers)) throw new Error('the answers must be an object: {annotation id: {status, reply?, followup?}}');
  // Entries, not property lookups: an id such as `constructor` or `__proto__` is just an id.
  const mapping = new Map(Object.entries(answers).map(([id, a]) => [id, RestatusAnswer.parse(a)] as const));
  const { by: defaultBy = DEFAULT_BY, at = today(), leftTitle = 'What is left', statusCounts = false, countsTitle = 'Status' } = options;
  const categories = options.categories ? Categories.parse(options.categories) : parsed.categories ?? [];
  if (!categories.length) throw new Error('the set has no categories: give the category list');
  const known = new Set(categories.map((c) => c.id));
  const ids = new Set(parsed.annotations.map((a) => a.id));
  const unknownIds = [...mapping.keys()].filter((id) => !ids.has(id));
  if (unknownIds.length) throw new Error(`ids not in the set: ${unknownIds.join(', ')}`);
  const unknownStatus = [...mapping].filter(([, a]) => !known.has(a.status));
  if (unknownStatus.length)
    throw new Error(`statuses not in the category list (${[...known].join(', ')}): ${unknownStatus.map(([id, a]) => `${id}: ${a.status}`).join(', ')}`);

  const annotations = parsed.annotations.map((a) => {
    const m = mapping.get(a.id);
    if (!m) return a;
    const { followup: _earlier, ...rest } = a; // what is left is stated afresh by each run that names the annotation
    const next: typeof a = { ...rest, category: m.status };
    if (m.followup && squash(m.followup)) next.followup = squash(m.followup);
    const text = m.reply?.trim();
    const by = m.by ?? defaultBy;
    // The same answer again adds nothing; a different one is a further reply, so none is overwritten.
    if (text) {
      const seen = (a.replies ?? []).some((r) => r.by === by && squash(r.text) === squash(text));
      if (!seen) next.replies = [...(a.replies ?? []), { by, at, text, ...(m.ref ? { ref: m.ref } : {}) } satisfies Reply];
    }
    return next;
  });

  // What is left: rebuilt from the annotations' own `followup`, so nothing is parsed back out of text.
  // The group is ours by its `restatus` key, not by its title: a group someone wrote by hand stays.
  const left = annotations.filter((a) => a.followup);
  const groups = (parsed.frontMatter?.groups ?? []).filter((g) => g.restatus !== true);
  if (left.length)
    groups.push({ title: leftTitle, text: left.map((a) => `- \`${a.id}\`: ${a.followup}`).join('\n'), ids: left.map((a) => a.id), restatus: true });
  const counts: Record<string, number> = Object.create(null);
  for (const a of annotations) counts[a.category ?? ''] = (counts[a.category ?? ''] ?? 0) + 1;
  // Ours like the group above, so each run rebuilds it, and a run without the option drops it rather than leave it stale.
  // `plain`, not `text`: labels are not Markdown, and a `*` or `::: details` in one must stay a label.
  // A set's own list may repeat an id (only `options.categories` is checked): each is counted once.
  const listed = [...new Map(categories.map((c) => [c.id, c])).values()].filter((c) => counts[c.id]);
  const other = annotations.length - listed.reduce((n, c) => n + counts[c.id]!, 0);
  const tally = [...listed.map((c) => `${c.label} ${counts[c.id]}`), ...(other ? [`${listed.some((c) => c.label === 'Other') ? 'Unlisted' : 'Other'} ${other}`] : [])].join(' · ');
  if (statusCounts && tally) groups.unshift({ title: countsTitle, plain: tally, restatus: true });
  const { groups: _groups, ...otherFront } = parsed.frontMatter ?? {};
  const frontMatter = parsed.frontMatter || groups.length ? { ...otherFront, ...(groups.length ? { groups } : {}) } : undefined;

  const next = AnnotationSet.parse({ ...parsed, categories, annotations, ...(frontMatter ? { frontMatter } : {}) });
  const unlisted = annotations.filter((a) => a.category !== undefined && !known.has(a.category)).map((a) => a.id);
  return { set: next, counts: { ...counts }, mapped: [...mapping.keys()], unlisted };
}
