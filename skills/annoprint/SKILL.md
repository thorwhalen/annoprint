---
name: annoprint
description: Capture handwritten annotations from photos of printed, hand-annotated pages (a PDF that was printed, marked with a pen, and photographed) into structured, anchored annotations and an HTML replica of the document with annotation layers, with the annoprint CLI. The agent reads the photo (handwriting, circles, underlines, arrows, margin notes, in reading order), anchors each mark to the PDF's own text, has the person verify the readings and explain each note (often by voice), and produces annotations.json (W3C Web Annotation compatible), a replica page, and Markdown for issue comments. Use when someone sends a photo of an annotated printout, says "I annotated this page", "here are my notes on the PDF", "transcribe my margin notes", "capture my annotations", "go through my annotations with me", "make a replica with my notes", or asks to anchor notes, highlights or comments to a PDF; also to turn hand-written annotation lists (### A1 — title / **Anchor:** / **OCR:** / **Commentary:**) into an annotated replica.
---

# annoprint: from a photo of an annotated page to anchored annotations

The person prints a document, writes on it, photographs it. You turn that into one annotation per mark, each pointing at the exact printed words (or the place on the page) it is about, with the handwriting as read, a short title and the person's explanation. The output is data (`annotations.json`) plus a page to read it on (the replica).

Commands: `annoprint` (npm). Until it is on npm, run it from a checkout of `thorwhalen/annoprint` as `node dist/cli.js` after `npm ci && npm run build`. Every command prints JSON; `annoprint help` lists them.

## Privacy first

The document and the photo are usually someone's private or client material. Keep every file in a private working folder, never in a repository, an issue of a public repo, a test or an example. Publish the replica only to a private place the person uses.

## 1. Find the source document

Read the title and any distinctive phrase off the photo, then find the original: ask, or search the person's document store or their folders. Get the PDF itself: anchoring needs its text. Note the page number(s) shown in the photo. If the printout was made from an earlier version than the one you found, anchor against the version that was printed: the marks sit on that text.

## 2. Read the page text, then the photo

```bash
annoprint pages source.pdf --page 1        # the page text in canonical order: quotes are matched against this
```

Look at the photo at full resolution, in crops (split it in four or six overlapping tiles and read each; a whole 12-megapixel photo read at once loses the small handwriting). In reading order (top to bottom, left to right), list every mark:

- **mark**: `underline`, `circle`, `box`, `highlight`, `bracket`, `strike`, `arrow`, `connector`, `margin-note` (writing with no other mark), `question-mark`, `tick`, `other`.
- **quote**: the printed words the mark touches, **copied from the page text, not read from the photo** (the photo only tells you which words). For an arrow, two targets with `role: "from"` and `role: "to"`.
- **near**: printed text just before the marked words (a heading, a box title, the start of the line) when the words occur more than once on the page (`annoprint find source.pdf "<words>"` tells you how many times).
- **box**: where the mark is, as fractions of the page (x, y from the top left, w, h), when the mark touches no printed text (a note in empty space), or to settle a repeat. Compute it rather than judge it by eye when you can: see "A box from the photo" below.
- **ocr.raw**: the handwriting exactly as you read it, with `confidence` high / medium / low. It is the record and is never edited.

Write them into a draft set (`examples/weekly-plan.draft.json` in the package is a complete example; `annoprint schema --input` is the JSON Schema):

```json
{ "id": "plan-p1", "source": { "title": "The Weekly Plan", "uri": "file:plan.pdf" },
  "annotations": [
    { "id": "A1", "mark": "underline", "targets": [{ "page": 1, "quote": "share it before nine" }],
      "ocr": { "raw": "why 9?", "confidence": "high" } },
    { "id": "A2", "mark": "circle", "targets": [{ "page": 1, "quote": "Why it", "near": "Review" }],
      "ocr": { "raw": "who writes it?", "confidence": "medium" } } ] }
```

### A box from the photo

`annoprint/register` (a library entry, not a command; until annoprint is on npm, run the script inside the checkout) fits the photo onto the rendered page, so the mark's box in the photo becomes its box on the page. It needs `npm install @techstark/opencv-js`, the photo and the page as pixels (`{data, width, height}`, the page rendered at about 150 dpi; decoding and rendering are yours to do):

```js
import { registerPhoto, photoBoxToPage } from 'annoprint/register';
const r = await registerPhoto(photo, page);
if (r.ok) console.log(photoBoxToPage(r.homography, { x, y, w, h }, page)); // x, y, w, h: the mark in the photo, in pixels
else console.log(r.reason);                                               // another page or version, a curled page, blur
```

When it refuses the photo, or you cannot run it, estimate the box from the photo and let quotes plus `near` carry the anchoring. `inkMask` (same entry) says which pixels of the page a coloured pen marked, not a black one; its limits are in the README, "Registering a photo".

## 3. Anchor

```bash
annoprint anchor draft.json --pdf source.pdf --out annotations.json
```

It finds each quote on its page (exactly, ignoring spaces for letter-spaced headings, or approximately when your copy of the print is slightly off), refuses to guess between repeats, and stores the printed text with 32 characters of context, the occurrence, the position, boxes to draw, and `unique`: the shortest run of whole words around the quote that occurs once on the page (a key a person can read). Exit code 2 means problems: `ambiguous` lists the candidates in context (add `near` or `box`), `not-found` means re-read the print. Fix and run again; nothing you wrote is dropped meanwhile.

## 4. Verify the readings with the person (often by voice)

One annotation per turn, in reading order. The person usually listens and does not see a screen.

- **Say where, then what you read**: "A4, on 'Name an owner for every goal': you wrote 'see definition', with an arrow to the right column." Use the printed words as the landmark, never coordinates or ids alone.
- **Confirm implicitly when confident**: say the reading and go straight to the next question ("What did you mean by it?"). Ask explicitly ("Is that 'tool' or 'tools'?") only when confidence is low, when two readings are plausible, or when your interpretation goes beyond the words.
- **Offer alternates, not spelling**: "Is it 'validation' or 'valuation'?" If the same item fails twice, mark it to check on screen and move on.
- **Record the confirmed reading in `ocr.text`** and how it was confirmed in `ocr.verified` (`voice`, `screen` or `typed`); `ocr.raw` stays as first read, and `confidence` stays how sure that first reading was.
- At most three or four items in any list you read aloud; end a page with a count ("five on this page, two still to confirm").

## 5. Capture the meaning

Let the person explain each mark. Then write:

- **title**: a few words, the point first ("Why must the plan go out before nine?").
- **commentary**: their explanation in their own words, first sentence able to stand alone, then detail (Markdown; bullets fine).
- **questions**: the open questions it raises, one per item.
- **status**: `to-confirm` when the title or commentary holds your interpretation and they have not heard and accepted it (write "(to confirm)" in the commentary where the interpretation is); `confirmed` once they have; `draft` before discussion.
- **see**: ids of related annotations in the set. **category**, **related** (passages in other documents, with a TextQuoteSelector): when the person or a later pass adds them.

Read back only the title. Save the set after every annotation: it is the state, and an interrupted session resumes at the first one not `confirmed`.

## 6. Produce the outputs

```bash
annoprint check annotations.json --pdf source.pdf                       # every anchor still found
annoprint replica annotations.json --pdf source.pdf --out replica.html  # one self-contained page (works offline, on a phone)
annoprint export annotations.json --format md                            # one section per annotation, for issue comments
annoprint export annotations.json --format w3c                           # W3C Web Annotation JSON-LD
```

The replica shows the pages with the marks drawn in ink, numbered in the margin, and the list beside (a bottom sheet on a phone); `#A7` opens one annotation; layers and categories toggle in its Layers sheet. For a long set, the set's `frontMatter` (`text`, and `groups` of `{title, text, ids}`, or `plain` in place of `text` for text shown as written, not as Markdown) puts an introduction and "review these first" lists above the pages, and `labels` renames the "Agent's note" and "Questions" headings. Publish it where the person reads, privately, and give the link.

Already have annotations written by hand in the `### A1 — title` / `**Anchor:**` (bold = the printed words) / `**OCR:**` / `**Commentary:**` shape (`page 3,` opening the Anchor line gives the page, a `**Status:**` line before the commentary one of `draft`, `to-confirm`, `confirmed`; someone else's answer is `**Reply (by <name>; at <date>):**` followed by `> ` lines, never part of the commentary)? `annoprint import notes.md --pdf source.pdf --title "<doc>" --out annotations.json` turns them into a set in one step.

## Not yet in annoprint

- Finding a black pen's ink, and cutting the ink into marks with their boxes: which marks there are, and which words they touch, is still yours to read.
- An OCR cross-check of the handwriting: when your confidence is low, a handwriting OCR engine can read a crop of the photo as a second opinion.

The research behind these rules (anchoring, the capture pipeline, voice verification and the replica) is in the package's `docs/research/`.
