# annoprint

Annotations on print, captured. You print a PDF, write on it, take a photo; an agent reads the photo and annoprint turns each mark into an annotation anchored to the exact printed words it is about, then builds an HTML replica of the document with the annotations drawn on it.

Not on npm yet (0.1.0): until it is, `npm install annoprint` finds nothing. Work from a checkout of `thorwhalen/annoprint` (`npm ci && npm run build`; build again after every pull, since the replica comes from `dist/`) and run the CLI as `node dist/cli.js`. Never install a package of this name from anywhere else.

```bash
npm install -g annoprint
annoprint anchor draft.json --pdf doc.pdf --out annotations.json     # anchor every mark to the PDF's text
annoprint replica annotations.json --pdf doc.pdf --out replica.html  # one self-contained page to read them on
```

A draft is what the agent writes after looking at the photo: for each mark, the printed words it touches and what was written by hand.

```json
{ "id": "plan", "source": { "title": "The Weekly Plan" },
  "annotations": [
    { "id": "A1", "mark": "underline", "targets": [{ "page": 1, "quote": "share it before nine" }],
      "ocr": { "raw": "why 9?" }, "title": "Why must the plan go out before nine?" } ] }
```

`anchor` finds each quote on its page and stores it the way the [W3C Web Annotation](https://www.w3.org/TR/annotation-model/) model does (the text with its context, its position, its page), plus the boxes to draw and the shortest run of words around it that occurs once on the page. It never guesses: when a phrase occurs twice and nothing says which, it lists both and asks for a hint.

## The agent skill

annoprint is meant to be driven by an agent (Claude Code or any agent with vision and a shell). [`skills/annoprint/SKILL.md`](skills/annoprint/SKILL.md) is the procedure: find the source document, read the photo in reading order, anchor, go through the readings with the person (often by voice: one annotation at a time, confirming implicitly when the reading is confident, offering alternatives rather than spelling), capture what each note means, and publish the replica. Copy or link the folder into your agent's skills directory.

## Commands

Every command prints JSON on stdout and exits non-zero on problems (2: some anchors failed; 64: usage).

| Command | Does |
|---|---|
| `annoprint pages <pdf> [--page N]` | The page text in the order quotes are matched against. |
| `annoprint find <pdf> <text> [--page N] [--near T]` | Where a phrase is on a page, how many times, with context. |
| `annoprint anchor <draft.json> --pdf <pdf> [--out F]` | Anchor every target; report how each matched and what failed. |
| `annoprint check <set.json> [--pdf <pdf>]` | Are all anchors still found (also after the PDF changed). |
| `annoprint replica <set.json> --pdf <pdf> --out F.html` | The replica page. |
| `annoprint import <notes.md> [--pdf <pdf>] [--title T]` | Annotations written in Markdown (`### A1 — title`, `**Anchor:**` with the printed words in bold, `**OCR:**`, `**Commentary:**`) to a set. `page 3,` opening the Anchor line gives the page; a `**Status:**` line before the commentary gives `draft`, `to-confirm` or `confirmed`. |
| `annoprint export <set.json> --format md\|w3c\|json` | Markdown (one section per annotation), W3C Web Annotation JSON-LD, or the set. |
| `annoprint restatus <set.json> <answers.json> [--categories F] [--by B] [--at D] [--left-title T] [--counts] [--counts-title T] [--out F]` | New statuses from a mapping `{id: {status, reply?, followup?, by?, ref?}}`: each `status` is a category id, each reply is added to the annotation as a reply (by `--by`, dated `--at`, default today; the same answer twice adds nothing), the follow-ups become a "What is left" group in the front matter (kept on each annotation as `followup`, so a later run keeps the ones it does not mention; a group written by hand is left alone), and the counts per status are printed (`--counts` also writes them into the front matter, "Answered 12 · Open 3"; `--counts-title` titles that group and implies `--counts`). An id not in the set, or a status not in the category list, is an error and nothing is written. |
| `annoprint schema [--input]` | JSON Schema of a set, or of a draft. |

`examples/weekly-plan.draft.json` is a complete draft for the synthetic page in `tests/fixtures/sample.pdf`; `examples/weekly-plan.annotations.json` is what `anchor` makes of it.

## The replica

One HTML file, about 2 MB plus the PDF, that works offline and from a sandboxed viewer (no network, no storage). The pages are rendered with pdf.js; marks are drawn in ink colours by category, with a numbered chip in the margin; the list sits beside the page on a wide screen and in a bottom sheet on a phone. `#A7` opens annotation A7; `#q=<base64url JSON>&p=N` shows a passage (`{"exact": …, "prefix": …, "suffix": …}`), which is how one replica links into another. A set can open with `frontMatter` (`{text?, groups?: [{title, text?, ids?}]}`): an introduction, a legend of the categories and named lists of annotations, above the pages. Its `labels` (`{agentNote?, questions?}`) rename the "Agent's note" and "Questions" headings. A set can carry a second key: `shapes` (`[{id, label, shape: circle|diamond|square|triangle}]`) and a `shape` id on each annotation. The colour stays the category and the shape is drawn in the chip, the legend ("Colour = …", "Shape = …"), the notes and a Layers filter of its own, so a review set can show what kind of note it is and where it stands at once, in greyscale too. A set without `shapes` looks as before. A `frontMatter` or `labels` of the wrong shape is left out of the replica (listed in the result's `notes`) and of the Markdown export, and `check` reports it as a problem. A Layers sheet turns highlights, numbers, arrows, categories and the agent's notes on and off, and downloads the annotations as JSON. Commentary is a small Markdown (paragraphs, lists, bold, italic, code, links); a line `::: details Summary`, then Markdown, then `:::` makes a collapsible block, for detail a reader can skip. An answer to a note goes in its `replies` (`[{by, at, text, ref?}]`), so it is never read as the annotator's words; the replica shows each under the commentary with its author and date, and the W3C export makes it an annotation with motivation `replying`. Below the pages every note is also written out in full, as plain HTML, so printing the page (or saving it as PDF) keeps the notes. Every annotation is written out whatever the Layers switches say (that is the record), except that turning the agent's notes off hides them there too; the pages drawn above follow all the switches.

## As a library

```ts
import { readPdf, buildReplica, operations } from 'annoprint/node';   // Node: files, pdf.js fonts, the shipped template
import { anchorSet, checkSet, toW3C, resolveTarget } from 'annoprint'; // anywhere: browsers, workers, Node

const pdf = await readPdf(bytes);
const { set, problems } = anchorSet(draft, pdf);
const html = await buildReplica(set, bytes);
```

`annoprint` (the root entry) has no Node built-ins: the schema, anchoring, sets, Markdown and W3C exports, and `fillReplica(template, set, bytes)`; its `readPdf` imports pdf.js only when first called. `annoprint/node` adds what needs the file system, and `operations`, the one list of operations the CLI dispatches over (an MCP server would map onto the same list).

### Seams

| Seam | Default | Replace with |
|---|---|---|
| `readPdf(bytes, { pdfjs })` | the bundled pdf.js legacy build | another pdf.js build or version |
| `buildReplica(set, bytes, { template })` | `dist/replica-template.html` | your own page using the same `/*DATA*/`, `/*PDF*/` and `<!--NOTES-->` slots |
| `buildReplica(set, bytes, { notes })` (`--no-notes`) | `'static'`: every note written out below the pages, so a print or PDF keeps them | `'none'` |
| `anchorSet(draft, pdf, { minQuality })` | 0.75 | stricter or looser approximate matching |
| where a mark's box comes from | the agent's estimate from the photo (`box`) | `registerPhoto` then `photoBoxToPage` (`annoprint/register`), through the same field |
| `registerPhoto(photo, page, { cv })` | `@techstark/opencv-js` (optional peer dependency, loaded on first use in Node) | another opencv.js build with ORB and `findHomography` |

Not seams: the CLI's argument parsing, the replica's layout and palette (see `docs/DESIGN.md`).

## How anchoring works

Each target keeps several descriptions of the same place, so it survives small changes to the document and can be checked: the quoted text with up to 32 characters on each side (longer when needed to make it unique), its occurrence on the page, its character position, the page, and its region as fractions of the page. Matching tries the exact text, then the text ignoring spaces (letter-spaced headings), then an approximate match, and between repeats it decides by context, then the `near` hint (printed text just before the mark), then the occurrence, then the mark's position in the photo. The research behind these choices, with references, is in [`docs/research/`](docs/research/): [anchoring and the schema](docs/research/anchoring-and-schema.md), [capturing marks from a photo](docs/research/photo-capture-pipeline.md), [voice verification and the replica](docs/research/voice-verification-and-replica.md).

## Registering a photo

`annoprint/register` maps a photo of a printed page onto the rendered page, so a mark's place in the photo becomes a `box` on the page. Install its engine beside annoprint: `npm install @techstark/opencv-js`.

```ts
import { registerPhoto, photoBoxToPage } from 'annoprint/register';

const r = await registerPhoto(photo, page);   // {data, width, height}: RGBA or grey; `page` rendered at about 150 dpi
if (!r.ok) console.log(r.reason);             // never used silently: another page or version, curled page, blur
else photoBoxToPage(r.homography!, { x, y, w, h }, page);
```

In a browser, load opencv.js yourself and pass it as `{ cv }` (do not `await` the module itself: it has a `then`). Decoding the photo and rendering the page are the caller's job. The fit is checked word by word against the page, then by the ends of its rules, so a ruled form (a table, fill-in lines, boxes to tick) passes on its labels and headings: the rules look the same on another page. A few words struck out or written over do no harm; when more than a fifth are, or several side by side, nothing tells the page from another and it is refused. A page that differs in a word or two, or lacks its last row, passes: `ok` says where things are, not which version was printed. With almost no text on it, or with very pale print in a poor photo, the right page may still be refused. The fit is one homography (a flat page seen at an angle): on a page bent sideways, a place with nothing printed near it can be up to 10 pixels off.

```ts
import { inkMask } from 'annoprint/register';

const { mask, covered } = inkMask(photo, page, r);              // the photo in colour (RGBA); any coloured pen or highlighter
inkMask(photo, page, r, { pen: [35, 60, 190] });               // only ink of about that hue
```

`inkMask` says which pixels of the page a coloured pen or a highlighter marked. It goes by colour, so marks over the print are kept, and coloured light, a shadow or tinted paper is not taken for ink. It uses no OpenCV, and refuses a photo that `registerPhoto` did not accept. Render the page in colour at about 150 dpi; on a large photo it takes seconds, so run it in a worker.

It takes for ink what is not:

- a finger on the page: keep them off it;
- the coloured print of a page that was rendered in grey;
- a printed grey picture under a reflection of another colour than the light (a window, in a room lit by lamps);
- the edges of large bold type, when the lens shifts red against blue by most of a page pixel.

It does not find, or only in part:

- a black, grey or very dark (navy) pen;
- a thin stroke of a dark blue, purple or green pen across words (beside them it is found), and any stroke across very large type;
- a pen of a colour that the page has in that place;
- a highlighter over a blank area of more than about 50 pixels each way, or over half the page, and a very pale one over a whole paragraph: that looks like coloured light.

`pen` tells blue from red, not two close colours: orange and red, or yellow and orange, can come together, and a pen over a highlighter mixes with it.

## Not yet

- Finding a black pen's ink (by its difference with the page), and cutting the ink into marks with their boxes. The agent's vision still says which words a mark touches; the anchoring is done on the PDF's text.
- Sources other than PDF (an HTML page, a slide deck).

## Development

```bash
npm ci
npm test          # vitest: anchoring, sets, Markdown, W3C export, the CLI end to end
npm run build     # dist/: library, CLI, replica template
node scripts/make-fixture.mjs   # regenerate the synthetic test page
```

`src/vendor/annoquest-anchor.ts` is copied from [annoquest](https://github.com/i2mint/annoquest)'s anchoring core by `scripts/vendor-anchor.sh` at a pinned commit; fix it there and refresh. Third-party licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). Design decisions for the replica: [docs/DESIGN.md](docs/DESIGN.md).

MIT licence.
