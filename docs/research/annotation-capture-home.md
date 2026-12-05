# Where annotation capture lives — gate record

*2026-12-04 · the prior-art step and the new-package gate, run before the first line of code.*

## Verdict

Build new: a TypeScript npm package, **annoprint**, that depends on `pdfjs-dist` (Apache-2.0) and takes its anchoring from annoquest's anchoring core (vendored, pinned, refreshed by `scripts/vendor-anchor.sh`, as manicules does, until `annoquest/anchor` is on npm).

## Why not an existing home

| Candidate | Verdict | Reason |
|---|---|---|
| annoquest (i2mint/annoquest) | compose (anchoring) | Its anchoring core is the reusable part. Its model (request, items, sink, identity) is a reader answering items; capture shares none of that loop, and `pdfjs-dist` (about 38 MB unpacked) would be new weight on every annoquest user. |
| manicules | not a home | Saved highlights on live web pages. Same anchoring core, vendored the same way. Its target shape `{source, quote, position}` was the starting point; annoprint's diverges on purpose (a page, a region, line boxes, a readable unique key, an arrow role), and its `Quote` stays assignable to the vendored one (a type test checks it). |
| annals | compose | The document store the source is found in and the replica is published to. Python; a store, not a home. |
| ocracy | compose later | OCR facade with handwriting backends and word boxes: the cross-check of the agent's reading, from a Python step. |
| ductus, pdfdol, lacing | not a home | Text provenance spans; PDF text without word boxes; time-interval annotation. |
| A Python package (pypdfium2) | not chosen | Anchoring must also run in the browser (the replica re-anchors at view time, and links into other HTML documents re-anchor there), so a Python copy would duplicate the core. |

## Dependencies

| Package | Licence | Weight | Use |
|---|---|---|---|
| pdfjs-dist 6.x | Apache-2.0 | 37.6 MB unpacked, no runtime deps | Page text with positions in Node (legacy build, no canvas needed); the replica renders pages with it in the browser (about 1.75 MB raw, 514 KB gzipped, inlined). |
| zod 4 | MIT | small | The schema (SSOT). |
| approx-string-match | MIT | tiny, bundled | Fuzzy matching inside the anchoring core. |
| @napi-rs/canvas | MIT | 29 MB native | Not taken. Only needed to render pages to PNG in Node, which the browser does instead. |
| mupdf.js, PyMuPDF | AGPL-3.0 | | Avoid. |
| pdf-lib | MIT | dev only | Generates the synthetic test PDF. |

## Names

annoprint, annotake, inkcapture, scrawlback were free on npm, PyPI and GitHub on 2026-12-04.
