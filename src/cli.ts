#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 Thor Whalen
/**
 * annoprint's command line: JSON on stdout, errors on stderr with a non-zero exit, nothing
 * interactive. Every command maps onto one function of the operations list (operations.ts).
 *
 *   annoprint pages <pdf> [--page N]                       page text in canonical order (what quotes are matched against)
 *   annoprint find <pdf> <text> [--page N] [--near T]      where a phrase is on a page, with context
 *   annoprint anchor <draft.json> --pdf <pdf> [--out F]    anchor every target; report problems and how each matched
 *   annoprint check <set.json> [--pdf <pdf>]               are all anchors still found
 *   annoprint replica <set.json> --pdf <pdf> --out F.html  one self-contained HTML page with the annotations (--no-notes: do not write them out below the pages)
 *   annoprint import <file.md> [--pdf <pdf>] [--title T] [--uri U] [--id I] [--page N] [--out F]
 *   annoprint export <set.json> [--format md|w3c|json]
 *   annoprint restatus <set.json> <answers.json> [--categories F] [--by B] [--at D] [--left-title T] [--counts] [--counts-title T] [--out F]
 *   annoprint schema [--input]                             JSON Schema of a set (or of a draft)
 */
import { readFile, writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import type { Category } from './schema';
import { EXPORT_FORMATS, operations as op, type ExportFormat } from './operations';

const USAGE = `annoprint's command line: JSON on stdout, errors on stderr with a non-zero exit, nothing
interactive. Every command maps onto one function of the operations list in annoprint/node.

  annoprint pages <pdf> [--page N]                       page text in canonical order (what quotes are matched against)
  annoprint find <pdf> <text> [--page N] [--near T]      where a phrase is on a page, with context
  annoprint anchor <draft.json> --pdf <pdf> [--out F]    anchor every target; report problems and how each matched
  annoprint check <set.json> [--pdf <pdf>]               are all anchors still found
  annoprint replica <set.json> --pdf <pdf> --out F.html  one self-contained HTML page with the annotations (--no-notes: do not write them out below the pages)
  annoprint import <file.md> [--pdf <pdf>] [--title T] [--uri U] [--id I] [--page N] [--out F]
  annoprint export <set.json> [--format md|w3c|json]
  annoprint restatus <set.json> <answers.json> [--categories F] [--by B] [--at D] [--left-title T] [--counts] [--counts-title T] [--out F]
                                                         new statuses from a mapping, the answers as replies, what is left
  annoprint schema [--input]                             JSON Schema of a set (or of a draft)`;

const out = (v: unknown) => process.stdout.write(typeof v === 'string' ? v : JSON.stringify(v, null, 2) + '\n');
const readJson = async (f: string) => JSON.parse(await readFile(f, 'utf8'));
const bytes = async (f: string) => new Uint8Array(await readFile(f));

async function main(argv: string[]): Promise<number> {
  const [cmd, ...rest] = argv;
  const { values: o, positionals: p } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      pdf: { type: 'string' },
      out: { type: 'string' },
      page: { type: 'string' },
      near: { type: 'string' },
      format: { type: 'string', default: 'md' },
      title: { type: 'string' },
      uri: { type: 'string' },
      id: { type: 'string' },
      'min-quality': { type: 'string' },
      input: { type: 'boolean' },
      'no-notes': { type: 'boolean' },
      categories: { type: 'string' },
      by: { type: 'string' },
      at: { type: 'string' },
      'left-title': { type: 'string' },
      counts: { type: 'boolean' },
      'counts-title': { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const need = (v: string | undefined, what: string) => {
    if (!v) throw new UsageError(`${cmd} needs ${what}`);
    return v;
  };
  const page = o.page ? Number(o.page) : undefined;
  /** Write a result to --out and print a summary, or print it. Exit 2 when there are problems. */
  const emit = async (r: { set?: unknown; draft?: unknown; problems: unknown[]; notes: unknown[] }) => {
    const doc = r.set ?? r.draft;
    if (o.out) {
      await writeFile(o.out, JSON.stringify(doc, null, 2) + '\n');
      out({ out: o.out, annotations: (doc as { annotations: unknown[] }).annotations.length, problems: r.problems, notes: r.notes });
    } else {
      out(doc);
      if (r.problems.length) process.stderr.write(JSON.stringify({ problems: r.problems }, null, 2) + '\n');
    }
    return r.problems.length ? 2 : 0;
  };
  switch (cmd) {
    case 'pages':
      out(await op.pages(await bytes(need(p[0], 'a PDF')), { page }));
      return 0;
    case 'find': {
      const r = await op.find(await bytes(need(p[0], 'a PDF')), need(p[1], 'the text to find'), { page, near: o.near });
      out(r);
      return r.length ? 0 : 1;
    }
    case 'anchor': {
      const minQuality = o['min-quality'] ? Number(o['min-quality']) : undefined;
      return emit(await op.anchor(await readJson(need(p[0], 'a draft set (JSON)')), await bytes(need(o.pdf, '--pdf')), { minQuality }));
    }
    case 'check': {
      const r = await op.check(await readJson(need(p[0], 'a set (JSON)')), o.pdf ? await bytes(o.pdf) : undefined);
      out(r);
      return r.ok ? 0 : 2;
    }
    case 'replica': {
      // What the page leaves out is said on stderr and kept in the JSON result.
      const notes: string[] = [];
      const warn = (m: string) => {
        notes.push(m);
        process.stderr.write(`annoprint: ${m}\n`);
      };
      const html = await op.replica(await readJson(need(p[0], 'a set (JSON)')), await bytes(need(o.pdf, '--pdf')), { notes: o['no-notes'] ? 'none' : 'static', warn });
      const file = need(o.out, '--out');
      await writeFile(file, html);
      out({ out: file, bytes: html.length, notes });
      return 0;
    }
    case 'import': {
      const md = await readFile(need(p[0], 'a Markdown file'), 'utf8');
      return emit(await op.import(md, { pdf: o.pdf ? await bytes(o.pdf) : undefined, title: o.title, uri: o.uri, id: o.id, page }));
    }
    case 'export': {
      const f = (o.format === 'markdown' ? 'md' : o.format) as ExportFormat;
      if (!EXPORT_FORMATS.includes(f)) throw new UsageError(`unknown format ${o.format}: ${EXPORT_FORMATS.join(', ')}`);
      out(op.export(await readJson(need(p[0], 'a set (JSON)')), f));
      return 0;
    }
    case 'restatus': {
      const cats = o.categories !== undefined ? await readJson(o.categories) : undefined;
      const r = op.restatus(await readJson(need(p[0], 'a set (JSON)')), await readJson(need(p[1], 'an answers file (JSON)')), {
        // A category list, or a set whose list is wanted.
        ...(cats ? { categories: categoryList(cats) } : {}),
        ...(o.by ? { by: o.by } : {}),
        ...(o.at ? { at: o.at } : {}),
        ...(o['left-title'] ? { leftTitle: o['left-title'] } : {}),
        // A title for the counts asks for them.
        ...(o.counts || o['counts-title'] ? { statusCounts: true } : {}),
        ...(o['counts-title'] ? { countsTitle: o['counts-title'] } : {}),
      });
      const { set, ...summary } = r;
      if (o.out) {
        await writeFile(o.out, JSON.stringify(set, null, 2) + '\n');
        out({ out: o.out, ...summary });
      } else {
        out(set);
        process.stderr.write(JSON.stringify(summary, null, 2) + '\n');
      }
      return 0; // `unlisted` is in the summary, as `check` reports it: a warning, not a failure
    }
    case 'schema':
      out(op.schema({ input: o.input }));
      return 0;
    case undefined:
    case 'help':
    case '--help':
    case '-h':
      process.stdout.write(USAGE + '\n');
      return 0;
    default:
      throw new UsageError(`unknown command ${cmd}`);
  }
}

class UsageError extends Error {}

/** The list in a `--categories` file: the array itself, or the `categories` of a set. */
function categoryList(file: unknown): Category[] {
  const list = Array.isArray(file) ? file : (file as { categories?: unknown } | null)?.categories;
  if (!Array.isArray(list)) throw new UsageError('--categories needs a JSON array of {id, label} or a set with `categories`');
  return list as Category[];
}

main(process.argv.slice(2)).then(
  (code) => process.exit(code),
  (e) => {
    const msg = e instanceof z.ZodError ? `invalid input:\n${z.prettifyError(e)}` : (e as Error).message;
    process.stderr.write(`annoprint: ${msg}\n${e instanceof UsageError ? 'Run `annoprint help` for the commands.\n' : ''}`);
    process.exit(e instanceof UsageError ? 64 : 1);
  },
);
