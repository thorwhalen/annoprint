// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * `restatus`: when the author of the annotated document answers the notes, give each annotation
 * its new status (a category of the set), show the answer under the note, and list what is left.
 * Pure: a set and a mapping in, a new set and the counts out; the CLI and any other surface only
 * read and write the files.
 */
import { z } from 'zod';
import { AnnotationSet, Category } from './schema';

/** One annotation's new state: its category id, the answer, and what is still open. */
export const Answer = z
  .looseObject({
    status: z.string().min(1).describe("A category id of the set (its colour): 'answered', 'open', ..."),
    reply: z.string().optional().describe('Markdown: the answer, appended to the commentary.'),
    followup: z.string().optional().describe('What is left to do about it: listed in the front matter.'),
  })
  .describe('What restatus does to one annotation.');
export type Answer = z.infer<typeof Answer>;

export const Answers = z.record(z.string(), Answer).describe('Annotation id to its new state.');

export interface RestatusOptions {
  /** The category list to use (and to store on the set); default: the set's own. */
  categories?: Category[];
  /** The bold line that opens the answer in the commentary. */
  heading?: string;
  /** The title of the front-matter group that lists the follow-ups. */
  leftTitle?: string;
}

export interface RestatusResult {
  set: AnnotationSet;
  /** Annotations per category id (`''` for none), after the change. */
  counts: Record<string, number>;
  /** Ids whose status or answer was written. */
  changed: string[];
  /** Ids of annotations, mapped or not, whose category is not in the category list (it draws in no colour). */
  unlisted: string[];
}

/** The commentary with the answer under `heading`, replacing an earlier answer under the same heading. */
function withAnswer(commentary: string | undefined, heading: string, reply: string): string {
  const mark = `**${heading}**`;
  const text = commentary ?? '';
  const at = text.startsWith(mark + '\n') ? 0 : text.lastIndexOf('\n\n' + mark + '\n');
  const kept = (at < 0 ? text : text.slice(0, at)).trimEnd();
  return (kept ? kept + '\n\n' : '') + `${mark}\n\n${reply.trim()}`;
}

/**
 * A new set with each mapped annotation's `category` set and its reply appended to its commentary.
 * Ids missing from the mapping keep their status. `unlisted` names annotations left with a category the list lacks. Throws, changing nothing, when an id is not in
 * the set or a status is not in the category list.
 */
export function restatus(set: unknown, answers: unknown, options: RestatusOptions = {}): RestatusResult {
  const parsed = AnnotationSet.parse(set);
  const mapping = Answers.parse(answers);
  const { heading = 'Answer', leftTitle = 'What is left' } = options;
  const categories = options.categories ? options.categories.map((c) => Category.parse(c)) : parsed.categories ?? [];
  if (!categories.length) throw new Error('the set has no categories: give the category list');
  const known = new Set(categories.map((c) => c.id));
  const ids = new Set(parsed.annotations.map((a) => a.id));
  const unknownIds = Object.keys(mapping).filter((id) => !ids.has(id));
  if (unknownIds.length) throw new Error(`ids not in the set: ${unknownIds.join(', ')}`);
  const unknownStatus = Object.entries(mapping).filter(([, a]) => !known.has(a.status));
  if (unknownStatus.length)
    throw new Error(
      `statuses not in the category list (${[...known].join(', ')}): ${unknownStatus.map(([id, a]) => `${id}: ${a.status}`).join(', ')}`,
    );

  const annotations = parsed.annotations.map((a) => {
    const m = mapping[a.id];
    if (!m) return a;
    const next = { ...a, category: m.status };
    if (m.reply?.trim()) next.commentary = withAnswer(a.commentary, heading, m.reply);
    return next;
  });

  // What is left: from this mapping's follow-ups, replacing the group an earlier run wrote.
  const left = Object.entries(mapping).filter(([, a]) => a.followup?.trim());
  const groups = (parsed.frontMatter?.groups ?? []).filter((g) => g.title !== leftTitle);
  if (left.length)
    groups.push({
      title: leftTitle,
      text: left.map(([id, a]) => `- **${id}**: ${a.followup!.trim()}`).join('\n'),
      ids: left.map(([id]) => id),
    });
  const frontMatter = parsed.frontMatter || groups.length ? { ...parsed.frontMatter, groups } : undefined;

  const counts: Record<string, number> = {};
  for (const a of annotations) counts[a.category ?? ''] = (counts[a.category ?? ''] ?? 0) + 1;
  const next = AnnotationSet.parse({ ...parsed, categories, annotations, ...(frontMatter ? { frontMatter } : {}) });
  const unlisted = annotations.filter((a) => a.category !== undefined && !known.has(a.category)).map((a) => a.id);
  return { set: next, counts, changed: Object.keys(mapping), unlisted };
}
