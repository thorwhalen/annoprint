# Third-party notices

annoprint is MIT-licensed. The built files include or load the following.

| Component | Licence | Where it is used |
|---|---|---|
| [pdf.js](https://github.com/mozilla/pdf.js) (`pdfjs-dist`) | Apache-2.0 | A dependency in Node (reading page text); inlined in `dist/replica-template.html` and in every replica built from it (rendering pages). |
| [approx-string-match](https://github.com/robertknight/approx-string-match-js) | MIT | Bundled into `dist/` (approximate matching). |
| [annoquest](https://github.com/i2mint/annoquest) anchoring core (`src/vendor/annoquest-anchor.ts`) | MIT | Vendored from a pinned commit by `scripts/vendor-anchor.sh`. |
| [Lucide](https://lucide.dev) icons | ISC | Eight icons inlined in the replica. |
| [Source Serif 4](https://github.com/adobe-fonts/source-serif) (via `@fontsource-variable/source-serif-4`) | SIL Open Font License 1.1 | The replica's typeface: the distributor's Latin WOFF2 files, embedded byte for byte (base64) and not altered by annoprint. Its reserved font name stays with those files as their distributor ships them; annoprint does not rename, subset or rebuild the font. |
| [Zod](https://zod.dev) | MIT | A dependency (the schema). |

The full licence texts, with their copyright lines, are in [`LICENSES/`](LICENSES/), which ships with the package. The built files name these components in a header comment: `dist/` (approx-string-match, annoquest's anchoring core) and every replica page (pdf.js, Lucide, Source Serif 4 and the two above), as Apache-2.0 asks for pdf.js.
