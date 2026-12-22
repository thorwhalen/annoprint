// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * Reading a set whose optional decorations are broken. `frontMatter` and `labels` only change how a
 * page looks, so a hand edit that breaks one must not cost the notes: the replica and the Markdown
 * export leave it out, and `check` reports it as a problem. Anything else wrong still throws.
 */
import { AnnotationSet } from './schema';

/** The fields that may be dropped. */
export const DROPPABLE = ['frontMatter', 'labels'] as const;

export interface Dropped {
  field: (typeof DROPPABLE)[number];
  why: string;
}

/** The set, parsed, without any droppable field of the wrong shape, and what was dropped. */
export function parseDroppingOptional(set: unknown): { set: AnnotationSet; dropped: Dropped[] } {
  const first = AnnotationSet.safeParse(set);
  if (first.success) return { set: first.data, dropped: [] };
  const bad = DROPPABLE.filter((f) => first.error.issues.some((i) => i.path[0] === f));
  if (!bad.length || typeof set !== 'object' || set === null) return { set: AnnotationSet.parse(set), dropped: [] }; // throws, with its own message
  const kept = Object.fromEntries(Object.entries(set).filter(([k]) => !(bad as string[]).includes(k)));
  return {
    set: AnnotationSet.parse(kept), // throws when something else is wrong too
    dropped: bad.map((field) => ({
      field,
      why: first.error.issues.filter((i) => i.path[0] === field).map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    })),
  };
}
