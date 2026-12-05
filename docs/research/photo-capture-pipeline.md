# Capturing handwritten annotations from a photo of a printed page: a pipeline for an agent

Research report, 2026-12-04. Scope: a person prints a born-digital PDF, marks it with a pen, photographs the page with a phone, and an agent with vision (in a voice conversation, with the person confirming readings aloud) turns the photo into structured annotations anchored to the PDF's own text. Read first and not repeated here: the in-house OCR landscape report [1] and the `ocracy` OCR facade [2].

> Public copy: the literature, libraries and design. No measurements are reported here; the recommendations that call for measuring are listed under Open questions.

## Summary and recommendation

1. **Frame it as registration against a known template, not as document understanding.** Once the photo is mapped onto the rendered PDF page, "which printed words does this mark touch" is geometry over the PDF's own word boxes, which code does exactly; a vision model's coordinates are approximate by its vendor's own account [3, 4]. This is how the annotation-extraction literature has worked since the late 1990s (align, subtract, classify, anchor) [5, 6, 7].
2. **Registration is the easy part for a page lying flat.** The standard chain (features, a robust homography, optionally ECC refinement) is designed for exactly this case [38, 39]; ORB is the detector the browser build of OpenCV ships, so it is the one to try first there. Page curl needs a second, local step; with the original known, fit it from correspondences rather than with a learned dewarper.
3. **Separate ink by colour when the pen colour differs from the print; fall back to the diff.** A hue mask after registration keeps marks drawn over printed words, which a diff against the rendered page erases by construction (the diff removes every pixel where print is expected). The literature agrees that marks over print (highlight, strike-through) are where extraction fails [8].
4. **Split the work three ways.** Deterministic code: render the page, identify it, register, build the ink mask, cut it into mark candidates, convert each to PDF coordinates, anchor to word boxes, order. The agent's own vision: read the handwriting from high-resolution crops, name each mark's type and intent, pair notes with their arrows and passages, and check the geometric anchor against what it sees. The person: confirms only what the two disagree on.
5. **Everything needed for v1 is free and CPU-only**: OpenCV (Apache-2.0) [9], pypdfium2 (Apache-2.0/BSD-3) [10], RapidFuzz (MIT) [11], scikit-image (BSD-3) [12], and a local OCR engine for the print (`ocrmac` on a Mac, Tesseract elsewhere, through `ocracy`) [2]. Defer learned dewarping (DocTr's licence forbids commercial use without permission [13]; UVDoc is MIT but needs PyTorch [14]), learned matchers, and trained annotation detectors.
6. **The cheapest accuracy is bought at print time**: a small QR code (document id, page number, version hash) and four corner markers on each printed page make page identification and registration deterministic; OpenCV's QR and ArUco detectors are in its browser build too [15]. Asking for a coloured pen is the second cheapest.

## In-house starting points (checked first)

- `ocracy` [2] and its landscape report [1]: one call over many OCR engines, with word or line boxes and confidence where the engine has them. Its README warns that each backend reports exactly one granularity (words or lines), which matters below. TrOCR-handwritten there reads one pre-segmented line only.
- `pdfdol.find_passage` [16]: the inverse of what this tool needs (a quote in, a page and boxes out), already tolerant of case, curly quotes, attached punctuation and end-of-line hyphenation. It uses PyMuPDF, which is AGPL-3.0 [17]; pdfdol imports it only when those functions are called. Its matching rules are worth reusing on a permissive text layer.
- An in-house `scan-print` skill: OpenCV code that finds hand-drawn boxes on a scan, warps by four corners and whitens the paper. A starter for the page-quad step, not for feature registration.
- The draft output schema (now `src/schema.ts`) and the sibling report on voice verification (`voice-verification-and-replica.md`). The mark vocabulary below matches the schema's `mark` field.
- A quick search of the projects folder found no other in-house use of homography estimation or PDF word-box extraction.

## Standard terminology

| Term | Meaning here | Where it is used |
|---|---|---|
| Annotation extraction | Pulling pen marks out of an image of a printed page | [6, 8] |
| Annotation lifting | Microsoft's name for the same, with the clean original subtracted | [18] |
| Handwriting / machine-print separation (identification) | Classifying regions or pixels as print or handwriting without the original | [19, 20] |
| Camera-based document image retrieval | Finding which page of a collection a phone photo shows | [21, 22] |
| Document registration (alignment) | Dense mapping between two images of the same document, such as a photo and its digital version | [23, 24] |
| Dewarping, unwarping, geometric rectification | Flattening a curled or folded page without a reference | [25, 14] |
| Template-guided unwarping | Unwarping when the flat original is known | [26] |
| Freeform (digital) ink annotation recognition | Grouping strokes into marks, classifying them, anchoring them | [7, 27] |
| Anchoring, robust annotation positioning, reflow | Attaching a mark to document content so it survives edits and layout changes | [28, 29] |
| Online vs offline handwriting | Pen strokes with timing (tablet, digital pen) vs pixels (photo, scan); this tool is offline | [30] |
| Paper-digital integration, interactive paper, PADD | Systems that carry paper marks back into the digital document | [31, 32] |
| Selectors (TextQuoteSelector, TextPositionSelector, FragmentSelector) | Standard ways to point into a document | [33] |
| Markup annotations (Highlight, Underline, StrikeOut, Squiggly, Ink, Circle, Square, Line, FreeText, Caret) | PDF's own annotation types, a natural export target | [34] |

## 1. Page identification

| Method | How | Robust to handwriting over text? | Cost | Notes |
|---|---|---|---|---|
| Agent reads header, title, page number | Look at the photo | Usually | One model call | Good first guess; not proof. Many pages have no number. |
| OCR the print, fuzzy-match the text | OCR the photo, vote word 3-grams against each candidate page's text layer; RapidFuzz [11] for near matches | Yes: marks cover a small share of the page, and each surviving n-gram votes | One local OCR pass, milliseconds of matching | Fails on near-identical page versions and on pages with little text. Needs the print OCR in the right language. |
| Geometric hashing of word layout (LLAH) | Perspective invariants over arrangements of word centroids, hashed and voted | Designed for partial views [21] | Fast: 99.4% accuracy in 38 ms on a 10-million-page database (abstract only) [22] | The method of choice in the literature; I did not search for a maintained open-source implementation. Ricoh's paper-AR work and FX Palo Alto's PACER also recognised printed pages from phone photos [35, 36]. |
| Feature matching against each candidate page | Count homography inliers | Yes | Seconds per candidate | Text glyphs repeat across documents, so inlier counts on text-heavy pages need a margin over the runner-up, not a fixed threshold (inference; see the repetitive-pattern note below). |
| Perceptual hash | Hash the rectified, cropped page; compare | Weakly (inference: added ink and imperfect crops change a global hash) | Trivial; `imagehash` is BSD-2 [37] | A tie-breaker only. |
| Printed fiducial | QR code with document id, page and version hash | Fully, unless covered | Trivial; `QRCodeDetector` in OpenCV and opencv.js [15] | Needs control of the print step. |

Recommendation: for a knowledge base of tens to thousands of pages, OCR the print and vote n-grams against the PDF text layers, then confirm the winner with registration (inlier ratio and a plausible homography). Keep a hash of the page text with each page (the draft schema already has `textHash`) to catch a newer version of the same document. Ask the person only when the top two candidates are close.

## 2. Registering the photo onto the rendered page

**The standard chain.** Detect and describe features in the photo and in the page rendered at a known dpi; match; estimate a homography robustly (RANSAC or MAGSAC); optionally refine with ECC, an intensity-based method that maximises the enhanced correlation coefficient [38]. OpenCV's ECC needs a rough initial warp when the displacement is large, supports a full homography, and in recent versions accepts validity masks for both images [39], which lets the ink be masked out of the refinement. SIFT has been in OpenCV's main repository since 4.4.0, after its patent expired [40], and OpenCV is Apache-2.0 since 4.5.0 [9].

To check a homography, measure the residual shift of tiles (phase correlation on a grid) after warping: a page lying flat should need nothing more than one homography (inference from the planar model; to be measured).

**How much accuracy is needed.** Schmid et al. inserted extracted ink into the PDF with up to 11 px of vertical misalignment, about half the height of a lowercase letter, and note that this could turn a strike-through into an underline [8]. A working budget (estimate): residual below a quarter of the x-height of the body text, which for 10-point text at 150 dpi is about 2 to 3 px.

**Page curl.** A homography cannot model a curled page or a book spread. Options, in order of fit for v1:

- Fit a smooth local correction from correspondences after the homography: thin-plate spline or piecewise-affine warps from scikit-image (both present in version 0.26, BSD-3) [12]. The correspondences can be feature inliers or matched words (below). No GPU, no model.
- `page-dewarp` (MIT) [41]: fits a cubic-sheet page model to detected text lines; it assumes curvature varies across the page and is constant down it, does not correct horizontal compression on steep slopes, and took 5 to 25 s per page on a 2012 laptop in its author's tests [42]. It is blind (no reference), so its output still needs registration.
- Learned blind dewarpers, benchmarked on DocUNet [25]: DocTr reports a local-distortion score of 7.76 px on DocUNet [13] but its licence prohibits commercial use without the author's permission; UVDoc is MIT and "relatively small" (SIGGRAPH Asia 2023) [14] but brings PyTorch. Defer.
- Template-guided registration with a learned dense matcher, the closest research match to this problem: DocAligner maps photos onto their clean digital versions [24] but its code requires CUDA through CuPy; Inv3D is a dataset for template-guided unwarping [26]; a curated list collects the "document registration" line of work [23]. Defer, and revisit if curled books become common.

**Features vs text for text pages.** DocAligner names repetitive patterns as a source of alignment error [24], and LLAH avoids glyph descriptors altogether by working on word centroids [21]. Text-based correspondences (OCR word boxes in the photo matched to PDF word boxes, keeping words that occur once on the page) are semantically certain and spread over the whole page; that should make them the better input for the curl correction and a good check on the homography (inference, not measured here). Recommendation: features first (fast, no OCR), text correspondences as the curl path and the fallback; measure both on curled pages before deciding (see Open questions).

**Libraries and licences.**

| Need | Python (no GPU) | Browser | Licence |
|---|---|---|---|
| Features, matching, homography, warp | OpenCV: ORB, AKAZE, SIFT, `findHomography`, `warpPerspective` | opencv.js 4.x build exports ORB, AKAZE, KAZE, BRISK, `findHomography`, `findTransformECC`, `warpPerspective`, QR and ArUco detectors; not SIFT [15]; adding SIFT to opencv.js needs a custom build that users report trouble with [43] | Apache-2.0 [9] |
| Local correction (TPS, piecewise affine) | scikit-image [12] | write it (small) | BSD-3 |
| PDF render and text with boxes | pypdfium2: character boxes (`get_charbox`), text in a rectangle (`get_text_bounded`), search [10]; group characters into words yourself. pdfplumber gives word boxes directly (MIT, on pdfminer.six) [44] | pdf.js: `getTextContent` returns text runs with a transform and width, not words [45]; split runs into words | Apache-2.0/BSD-3; MIT; Apache-2.0 |
| Avoid | PyMuPDF (AGPL-3.0) [17] | | |
| Learned matchers (deferred) | LightGlue (Apache-2.0) [46] | | |

## 3. Separating the pen ink from the print

**The classic approach is align-and-subtract.** Stevens, Gee and Dance (1998) already matched annotations to text segments, given the document's text [5]. Nakai, Kise and Iwamura aligned the scan to the original with RANSAC over colour-clustered connected-component centroids, then subtracted; they report 85.6% precision and 81% recall [6, 47] (figures as summarised by [8]). Microsoft patented the same idea as "annotation lifting" [18]. Without an original, classifiers separate print from handwriting: 97.3% accuracy at telling printed from handwritten word segments, though only text-like notes were found and noise was taken for annotation [19], 96.4% pixel accuracy with an 11.1% false-positive rate [20], 95.6% IoU with a fully convolutional network on 50 historical pages [48], and a method that removes 93.49% of annotations but cannot handle those that overlap print [49]. A camera-based extract-and-classify system also exists (2010; I could not open its full text) [50]. Schmid et al. sidestep alignment with infrared: black laser toner absorbs infrared and most inks do not; on 93 pages, highlight and strike-through were extracted worst, and the method fails on colour prints and graphite pencil [8].

Two masks are worth comparing. A diff mask (the flat-fielded photo darker than a threshold, minus the dilated printed ink of the rendered page) loses ink drawn over print by construction. A colour mask (the pen's hue, saturated, minus print of that hue) keeps marks over print but fails for a black pen. The two combine well: colour where the pen is coloured, the diff for black pens, and the diff's "darker than the print should be" test for black ink over black print (inference).

**Failure modes to design for.** Uneven light and shadow (divide by a blurred background first); blur and residual misalignment (the reference mask must be dilated, which costs ink that touches print); ink over print (lost by any diff; recovered by colour); highlighter (translucent: Schmid et al. found its bright areas classified as background [8]; saturation over near-black print is the cue, inference); dark or coloured printed regions (diff artefacts; inference); a pen whose colour matches coloured print; the paper edge, the table and fingers in the frame (crop to the registered page).

## 4. Detecting each mark, classifying it, and finding the words it touches

**What the ink-annotation literature settled.** Shilman and Wei group strokes, classify them, and anchor them to the document's text so they can reflow [7]. Their patent's vocabulary is horizontal range (underline, strike), vertical range (a bar or bracket beside lines), container (circle, box), connector (callout arrow), symbol, writing, and drawing; candidates that share strokes are resolved together by dynamic programming; anchors point into the text: a horizontal range to the words it covers, a vertical range to the lines it covers, a container to the words inside, a connector to a word at one end. The test set was about 100 heavily annotated web pages with 229 underlines, 250 strike-throughs, 422 containers, 255 callouts and 36 vertical ranges; the patent claims high accuracy without giving figures [27]. Brush et al. studied how to position annotations robustly when the document changes [28]; Bargeron and Moscovich found in a user study how sensitive people are to reflow errors and to losing their personal style [29]. Microsoft's Ink Analysis API recognises shapes (circle, ellipse, rectangle, triangle and others) [30], but it works on pen strokes (online ink); a photo gives pixels (offline ink), so those recognisers do not apply without first recovering strokes.

**What vision models bring.** I found no benchmark of multimodal models on hand-drawn marks over printed pages (one search; queries listed at the end). A 2025 patent application proposes using a multimodal model exactly for marks that an ink parser finds ambiguous [51]. Anthropic's documentation says Claude's coordinates are approximate, to be verified, and that small targets lose precision when the image is downscaled, so crop the region of interest [3, 4]. Inference from both: use the model for what a mark means (its type, its intent, which note belongs to which arrow and passage), and let code decide its extent.

**Geometric anchoring rules** (proposals in the spirit of [27]; thresholds are starting values to tune on real pages). All geometry is in PDF page coordinates after registration; "line height" is that of the printed line nearest the mark.

| Mark | Cue in the ink mask | Anchor |
|---|---|---|
| Underline | Long, thin, roughly horizontal component, below a text line's baseline (within about half a line height) | Words of the line above whose horizontal extent overlaps the stroke by at least half |
| Strike-through | Same shape, through the middle of the x-height | The words it crosses |
| Highlight | Wide, translucent, saturated band over a line | Words whose box it covers by at least half |
| Circle, ellipse, box (container) | Closed or nearly closed contour; fill the hull | Words whose box centre lies inside |
| Bracket, vertical bar (vertical range) | Tall, thin component in a margin or between columns | Lines whose vertical extent overlaps it |
| Arrow, connector | Elongated curve with an arrowhead (a fork at one end of its skeleton) | Tail: the nearest mark, note or word at one end; head: the nearest at the other. Two targets in the draft schema |
| Margin note | Handwriting block in a margin or a gap | Through its connector if there is one; else the nearest line by vertical position, flagged for confirmation |
| Symbol (?, !, star, tick) | Small isolated glyph | Nearest line or mark; often a modifier of another annotation |

Two practical points. One mark can be several connected components (a dashed or broken circle) and one component can hold several marks (an arrow drawn into a note), so group by proximity and let the agent confirm the grouping on a crop. And order annotations by their anchor's position in the PDF's reading order (the text offset of the first anchored word), not by where the ink sits in the photo: a note written above a paragraph about the paragraph below would otherwise come first. Margin notes without a connector take the order of their nearest line.

## 5. Reading the handwritten notes

**State of the evidence (2025-2026).** In a benchmark across English, French, German and Italian, proprietary multimodal models, Claude 3.5 Sonnet especially, led the open models zero-shot, did well on modern handwriting, showed no consistent advantage over trained Transkribus models, showed little ability to correct their own transcriptions, and preferred English [52]. On historical tabular documents, GPT-4o and Claude 3.5 Sonnet produced transcriptions closer to the ground truth than EasyOCR, Keras-OCR, Tesseract and TrOCR [53]. Gemini was compared with fine-tuned TrOCR on historical documents in 2024 [54]. The failure mode that matters for this tool is plausible text that is not on the page: a NeurIPS 2025 benchmark targets exactly this "OCR hallucination" on degraded documents [55], and a 2026 diagnostic benchmark of thirteen models finds that "several generative models hallucinate plausible but visually unsupported corrections" [56]. Specialised engines give what VLMs lack, boxes and confidence [1]: Azure's Read model returns word polygons and confidence, flags each line as handwritten or not with a confidence, and needs text at least 12 px tall in a 1024 x 768 image [57]; Apple's Vision framework through `ocrmac` returns text, confidence and boxes, while its LiveText mode always reports a confidence of 1 [58]; TrOCR reads one pre-segmented line [2].

**Resolution budget (estimates from Anthropic's published resize rule [4]).** A 3024 x 4032 phone photo is downscaled to 1659 x 2212 on Claude's high-resolution tier and to 952 x 1270 on the standard tier. With the page filling about 85% of the frame, that is about 160 and 90 pixels per inch of paper; a page cropped from the photo first gets about 196 and 112. Handwriting with a 2 mm x-height then spans about 15 or 9 px. Reading the whole page in one image is therefore marginal on the standard tier: send crops (each mark's neighbourhood, padded) at native resolution, as the documentation advises [4].

**Cross-checking and what to ask the person.** Read each note twice: the agent's vision on a crop, and a box-producing local engine on the same crop (`ocrmac` on a Mac; TrOCR per line elsewhere). Signals that should send a reading to the person (proposals): the two readings disagree (normalised edit distance above a threshold); a word is neither in a lexicon nor in the page's own text (annotators often reuse the passage's words, which also makes the page text a strong spelling prior); the note contains numbers, names or abbreviations; the reading changed when the crop changed; the engine's own confidence is low; the mark's type was decided near a threshold (underline versus strike); the registration residual near the mark is large. Everything else can be read back in a batch rather than one by one; the sibling report covers how to confirm by voice.

## 6. Earlier systems that carried paper marks back to the digital document

| System | What it did | Lesson for this tool |
|---|---|---|
| XLibris (FX Palo Alto, 1998) | Freeform ink on a tablet that looked like paper; used the marked passages to organise and search [59]; ink annotations turned into queries [60] | The anchored text is the payload: an underline is a statement about those words |
| PADD and ProofRite (2003) | Digital-pen marks on printouts merged back into the digital document [31] | Exactly this tool's goal, with special pens and paper |
| PapierCraft (2005, 2008) | Pen gestures on printouts as commands (copy, paste, link) [32] | A small fixed gesture vocabulary is learnable and recognisable |
| PaperProof (2008) | Anoto pen; five proof-editing operations (insert, delete, replace, move, annotate); a logical mapping between print and digital that survives parallel edits [61] | Anchor to logical text, not coordinates |
| Ricoh paper AR, PACER (2007, 2010) | Phone camera recognises the printed page and the words pointed at [35, 36] | Page identification from a phone photo is solved at scale |
| Readwise (current) | A scanning mode finds the highlighted passage in a photo of a book page [62] | Highlights alone are already a product; it works without the original |
| Rocketbook (current) | Printed symbols on the page route the scan; OCR reads a printed title bar [63] | Printed affordances make recognition trivial |
| Kindle Scribe (current) | Exports pen marks rendered onto the PDF rather than as PDF annotation objects (user reports) [64, 65] | Even native digital ink loses its structure on export: the structure is the value |

Not verified (no search spent): reMarkable, Goodnotes, Adobe Scan and Google Lens behaviour with annotated pages.

## 7. Recommendation for v1 (no GPU, no paid API)

| Step | Who | How | Seam (one keyword argument, default first) |
|---|---|---|---|
| 1. Render the candidate PDF page(s) | Code | pypdfium2 at 150-200 dpi; character boxes grouped into words, in PDF points | `pdf_backend`: pypdfium2; pdfplumber |
| 2. Identify document and page | Code, then agent | Print OCR through `ocracy`, n-gram vote against text layers; confirm by registration; agent states the result for the person to confirm | `ocr_print`: ocrmac on macOS, Tesseract elsewhere |
| 3. Find the page in the photo | Code | Largest bright quadrilateral or registration directly | |
| 4. Register | Code | ORB or SIFT, MAGSAC homography; ECC refine with ink masked; thin-plate-spline correction from text or feature correspondences when residuals are large | `matcher`: sift (Python), orb (browser); `local_warp`: none, tps |
| 5. Ink mask | Code | Flat-field; colour mask if the pen colour is known or detected, diff against the render otherwise, both combined | `ink_separator`: colour+diff |
| 6. Mark candidates | Code | Connected components, grouped by proximity; boxes converted to PDF coordinates through the inverse warp | |
| 7. Classify, pair, read | Agent | One padded crop per candidate at native resolution: type, intent, transcription, which note goes with which arrow and passage | `reader`: the agent's own vision; optional second engine |
| 8. Anchor | Code | The rules of section 4 against the PDF's word boxes; quote, prefix, suffix and position from the PDF text (the draft schema's `quote`, `position`, `box`) | |
| 9. Cross-check | Code and agent | Compare the agent's claimed words with the geometric anchor and the two readings; flag disagreements | thresholds as keyword arguments |
| 10. Confirm | Person | Only flagged items one by one; the rest read back in a batch | |
| 11. Keep provenance | Code | The photo, the homography and local warp, the masks, both readings, and who confirmed what | |

Defer: learned dewarping and dense registration (DocAligner, UVDoc, DocTr), learned matchers (LightGlue), a trained annotation detector (wait for a labelled set from real use), paid handwriting engines (Azure, Google) as optional second readers, LLAH-style indexing (only when the knowledge base is large).

Browser note: steps 1 to 6 and 8 have browser equivalents (pdf.js and opencv.js, with ORB instead of SIFT and word splitting of pdf.js text runs) [45, 15]; nothing in the pipeline needs Python on a server except the optional local OCR engines.

## Not asked, but important

- **Design the print, not only the capture.** If the tool produces the printout, add a footer QR code (document id, page, version hash) and four ArUco corner markers; page identification and registration then cost one detector call each [15]. Rocketbook's printed symbols show the idea in a shipped product [63].
- **Ask for a coloured pen** (blue or red, not black, not pencil, not a colour used in the print). It decides which of the two masks above can work, and pencil defeats even infrared separation [8].
- **Capture guidance the agent can say in one breath**: page flat and filling the frame, even light without flash glare, no fingers on the page, one page per photo. Estimate: a 12-megapixel photo of a page filling the frame gives about 290 pixels per inch of paper, more than enough.
- **Version drift.** The PDF on disk may not be the one printed. Compare the page text hash and the registration residual; a large residual with a good page match suggests a reflowed version.
- **Privacy.** Sending the photo to a cloud model sends the whole page, not only the notes. Cropping to the marks before sending, with the anchored print text added from the PDF, reduces that (inference).
- **Evaluate early with a small labelled set**: per-mark detection precision and recall, anchor accuracy at word level (exact set match and overlap), character error rate of notes, and the number of questions asked per page. Twenty real pages would show which failure dominates.
- **Two-sided printing, two pages per sheet, and notes that continue on the back** break the one-photo-one-page assumption; detect them rather than mis-anchor.

## Open questions

- How large is the residual on curled pages (a stapled report, a book) after a homography, and does a thin-plate spline from text correspondences bring it within the 2-3 px budget? Not measured here.
- Do text-based correspondences beat SIFT and ORB on dense prose pages with few graphics?
- How often does the agent's vision misjudge a mark's extent by a whole word, and does the geometric anchor catch it? Needs the labelled set.
- What lexicon or prior makes the cross-check useful without suppressing the person's own coinages and abbreviations?
- Is there a maintained open-source LLAH implementation? Not searched.
- Searches that found nothing usable (so this report does not claim absence beyond them): "multimodal LLM detect hand-drawn markup on printed document ... proofreading marks" (one search); reMarkable export behaviour (covered only incidentally by one search). No search was refused.

## REFERENCES

1. ocracy contributors. The OCR landscape: engines, services and build-vs-wrap analysis (as of 2026-06). [github.com/thorwhalen/ocracy](https://github.com/thorwhalen/ocracy/blob/main/misc/docs/ocr_landscape_research.md)
2. ocracy: one facade over many OCR engines (README). [github.com/thorwhalen/ocracy](https://github.com/thorwhalen/ocracy)
3. Anthropic. Vision (Claude API documentation), sections Resolution and token cost, Limitations. [platform.claude.com](https://platform.claude.com/docs/en/build-with-claude/vision)
4. Anthropic. Coordinates and bounding boxes (Claude API documentation). [platform.claude.com](https://platform.claude.com/docs/en/build-with-claude/vision-coordinates)
5. Stevens J, Gee A, Dance C. Automatic processing of document annotations. Proc. British Machine Vision Conference 1998:44.1-44.11. [doi:10.5244/C.12.44](https://doi.org/10.5244/C.12.44)
6. Nakai T, Kise K, Iwamura M. A method of annotation extraction from paper documents using alignment based on local arrangements of feature points. ICDAR 2007:23-27. [doi:10.1109/ICDAR.2007.4378669](https://doi.org/10.1109/ICDAR.2007.4378669)
7. Shilman M, Wei Z. Recognizing freeform digital ink annotations. Document Analysis Systems VI, LNCS 3163. 2004:322-331. [doi:10.1007/978-3-540-28640-0_30](https://doi.org/10.1007/978-3-540-28640-0_30); summary page [microsoft.com](https://www.microsoft.com/en-us/research/?p=152039)
8. Schmid A, Heckelbacher L, Wimmer R. Extracting handwritten annotations from printed documents via infrared scanning. CHI EA 2022:1-6. [doi:10.1145/3491101.3519872](https://doi.org/10.1145/3491101.3519872); author version [epub.uni-regensburg.de](https://epub.uni-regensburg.de/53129/1/irscan_author-version.pdf)
9. OpenCV. OpenCV 4.5.0 release (licence changed to Apache 2). [opencv.org](https://opencv.org/opencv-4-5-0/); repository licence [github.com/opencv/opencv](https://github.com/opencv/opencv)
10. pypdfium2 (Apache-2.0 / BSD-3-Clause), README and `_helpers/textpage.py`. [github.com/pypdfium2-team/pypdfium2](https://github.com/pypdfium2-team/pypdfium2)
11. RapidFuzz (MIT). [github.com/rapidfuzz/RapidFuzz](https://github.com/rapidfuzz/RapidFuzz)
12. scikit-image (BSD-3-Clause); `ThinPlateSplineTransform` and `PiecewiseAffineTransform` checked present in version 0.26. [github.com/scikit-image/scikit-image](https://github.com/scikit-image/scikit-image)
13. Feng H, Wang Y, Zhou W, Deng J, Li H. DocTr: document image transformer for geometric unwarping and illumination correction. ACM Multimedia 2021:273-281. [doi:10.1145/3474085.3475388](https://doi.org/10.1145/3474085.3475388); code, DocUNet scores and licence (non-commercial use only) [github.com/fh2019ustc/DocTr](https://github.com/fh2019ustc/DocTr)
14. Verhoeven F, Magne T, Sorkine-Hornung O. UVDoc: neural grid-based document unwarping. SIGGRAPH Asia 2023. [igl.ethz.ch/projects/uvdoc](https://igl.ethz.ch/projects/uvdoc/); code (MIT) [github.com/tanguymagne/UVDoc](https://github.com/tanguymagne/UVDoc)
15. OpenCV. opencv.js export list, branch 4.x (`platforms/js/opencv_js.config.py`). [github.com/opencv/opencv](https://github.com/opencv/opencv/blob/4.x/platforms/js/opencv_js.config.py)
16. pdfdol (MIT; optional PyMuPDF), README section on `find_passage`. [github.com/i2mint/pdfdol](https://github.com/i2mint/pdfdol)
17. PyMuPDF (AGPL-3.0). [github.com/pymupdf/PyMuPDF](https://github.com/pymupdf/PyMuPDF)
18. Bargeron DM. Lifting ink annotations from paper. US Patent 7,526,129 B2. 2009. [patents.google.com](https://patents.google.com/patent/US7526129)
19. Zheng Y, Li H, Doermann D. The segmentation and identification of handwriting in noisy document images. Document Analysis Systems V, LNCS 2423. 2002:95-105. [doi:10.1007/3-540-45869-7_12](https://doi.org/10.1007/3-540-45869-7_12)
20. Chen J, Saund E, Wang Y. Image objects and multi-scale features for annotation detection. ICPR 2008:1-5. [doi:10.1109/ICPR.2008.4761932](https://doi.org/10.1109/ICPR.2008.4761932)
21. Nakai T, Kise K, Iwamura M. Use of affine invariants in locally likely arrangement hashing for camera-based document image retrieval. Document Analysis Systems VII, LNCS 3872. 2006:541-552. [doi:10.1007/11669487_48](https://doi.org/10.1007/11669487_48)
22. Takeda K, Kise K, Iwamura M. Memory reduction and stability improvement for real-time document image retrieval with a database of 10 million pages. IEICE technical report PRMU2010-238. 2011:7-12 (abstract only read). [ken.ieice.org](https://ken.ieice.org/ken/paper/20110310v0Fd/eng/)
23. Zhang J et al. Recommendations for document image processing (curated list; section 1, Registration). [github.com/ZZZHANG-jx/Recommendations-Document-Image-Processing](https://github.com/ZZZHANG-jx/Recommendations-Document-Image-Processing)
24. Zhang J, Chen B, Cheng H, Guo F, Ding K, Jin L. DocAligner: annotating real-world photographic document images by simply taking pictures. arXiv:2306.05749. 2023 (Pattern Recognition 2025). [arxiv.org/abs/2306.05749](https://arxiv.org/abs/2306.05749); code requires CUDA via CuPy [github.com/ZZZHANG-jx/DocAligner](https://github.com/ZZZHANG-jx/DocAligner)
25. Ma K, Shu Z, Bai X, Wang J, Samaras D. DocUNet: document image unwarping via a stacked U-Net. CVPR 2018:4700-4709. [doi:10.1109/CVPR.2018.00494](https://doi.org/10.1109/CVPR.2018.00494)
26. Hertlein F et al. Inv3D: a high-resolution 3D invoice dataset for template-guided single-image document unwarping. IJDAR 2023. [link.springer.com](https://link.springer.com/article/10.1007/s10032-023-00434-x)
27. Shilman M, Wei Z, Bargeron D. Freeform digital ink annotation recognition. US Patent 7,574,048 B2. 2009. [patents.google.com](https://patents.google.com/patent/US7574048)
28. Brush AJB, Bargeron D, Gupta A, Cadiz JJ. Robust annotation positioning in digital documents. CHI 2001:285-292. [doi:10.1145/365024.365117](https://doi.org/10.1145/365024.365117)
29. Bargeron D, Moscovich T. Reflowing digital ink annotations. CHI 2003:385-393. [doi:10.1145/642611.642678](https://doi.org/10.1145/642611.642678)
30. Microsoft. InkAnalysisDrawingKind enum (Windows.UI.Input.Inking.Analysis). [learn.microsoft.com](https://learn.microsoft.com/en-us/uwp/api/windows.ui.input.inking.analysis.inkanalysisdrawingkind)
31. Guimbretière F. Paper augmented digital documents. UIST 2003:51-60. [doi:10.1145/964696.964702](https://doi.org/10.1145/964696.964702)
32. Liao C, Guimbretière F, Hinckley K, Hollan J. PapierCraft: a gesture-based command system for interactive paper. ACM TOCHI 14(4). 2008:1-27. [doi:10.1145/1314683.1314686](https://doi.org/10.1145/1314683.1314686)
33. W3C. Web Annotation Data Model (Recommendation, 2017): selectors. [w3.org/TR/annotation-model](https://www.w3.org/TR/annotation-model/)
34. ISO 32000-1:2008, Document management: Portable document format, part 1: PDF 1.7, section 12.5 Annotations (Adobe-hosted copy). [opensource.adobe.com](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf)
35. Hull JJ, Erol B, Graham J, Ke Q, Kishi H, Moraleda J, et al. Paper-based augmented reality. ICAT 2007:205-209. [doi:10.1109/ICAT.2007.49](https://doi.org/10.1109/ICAT.2007.49)
36. Liao C, Liu Q, Liew B, Wilcox L. PACER: fine-grained interactive paper via camera-touch hybrid gestures on a cell phone. CHI 2010:2441-2450. [doi:10.1145/1753326.1753696](https://doi.org/10.1145/1753326.1753696)
37. ImageHash (BSD-2-Clause). [github.com/JohannesBuchner/imagehash](https://github.com/JohannesBuchner/imagehash)
38. Evangelidis GD, Psarakis EZ. Parametric image alignment using enhanced correlation coefficient maximization. IEEE TPAMI 30(10). 2008:1858-1865. [doi:10.1109/TPAMI.2008.113](https://doi.org/10.1109/TPAMI.2008.113)
39. OpenCV. `findTransformECC` documentation in `modules/video/include/opencv2/video/tracking.hpp`. [github.com/opencv/opencv](https://github.com/opencv/opencv/blob/HEAD/modules/video/include/opencv2/video/tracking.hpp)
40. OpenCV. OpenCV 4.4.0 release (SIFT moved to the main repository, patent expired). [opencv.org](https://opencv.org/opencv-4-4-0/); patent expiry discussion [answers.opencv.org](https://answers.opencv.org/question/238447/expired-us-patent-on-sift)
41. page-dewarp: document image dewarping using a cubic sheet model (MIT). [github.com/lmmx/page-dewarp](https://github.com/lmmx/page-dewarp)
42. Zucker M. Page dewarping (blog post). 2016. [mzucker.github.io](https://mzucker.github.io/2016/08/15/page-dewarping.html)
43. OpenCV forum. SIFT algorithm in opencv.js is undefined. [forum.opencv.org](https://forum.opencv.org/t/sift-algorithm-in-opencvjs-is-undefined/23973); draft PR adding SIFT to an opencv.js package [github.com/TechStark/opencv-js/pull/101](https://github.com/TechStark/opencv-js/pull/101)
44. pdfplumber (MIT). [github.com/jsvine/pdfplumber](https://github.com/jsvine/pdfplumber)
45. Mozilla. pdf.js (Apache-2.0): `TextItem` type in `src/display/api.js`. [github.com/mozilla/pdf.js](https://github.com/mozilla/pdf.js)
46. Lindenberger P, Sarlin PE, Pollefeys M. LightGlue: local feature matching at light speed. ICCV 2023. Code (Apache-2.0) [github.com/cvg/LightGlue](https://github.com/cvg/LightGlue)
47. Nakai T, Iwata K, Kise K. Accuracy improvement and objective evaluation of annotation extraction from printed documents. DAS 2008:329-336. [doi:10.1109/DAS.2008.80](https://doi.org/10.1109/DAS.2008.80)
48. Kölsch A, Mishra A, Varshneya S, Afzal MZ, Liwicki M. Recognizing challenging handwritten annotations with fully convolutional networks. ICFHR 2018:25-31. [arxiv.org/abs/1804.00236](https://arxiv.org/abs/1804.00236)
49. Nagabhushan P, Hannane R, Elboushaki A, Javed M. Automatic removal of handwritten annotations from between-text-lines and inside-text-line regions of a printed text document. Procedia Computer Science 45. 2015:205-214. [doi:10.1016/j.procs.2015.03.123](https://doi.org/10.1016/j.procs.2015.03.123)
50. Mazzei A, Kaplan F, Dillenbourg P. Extraction and classification of handwritten annotations. 2010 (full text not opened; described from search metadata). [academia.edu](https://www.academia.edu/1067577/Extraction_and_Classification_of_Handwritten_Annotations)
51. System for enhanced ink gesture support. US Patent 12,632,644. [ppubs.uspto.gov](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12632644)
52. Crosilla G, Klic L, Colavizza G. Benchmarking large language models for handwritten text recognition. arXiv:2503.15195. 2025 (Journal of Documentation 2025). [arxiv.org/abs/2503.15195](https://arxiv.org/abs/2503.15195)
53. Kim et al. Transcribing historical handwritten tabular documents with GPT-4o and Claude 3.5 Sonnet compared with OCR/HTR systems. arXiv:2501.11623. 2025 (abstract as summarised by search; full text not opened). [arxiv.org/abs/2501.11623](https://arxiv.org/abs/2501.11623)
54. Evaluation of Gemini against fine-tuned TrOCR on historical documents. CHR 2024. arXiv:2410.24034 (not opened beyond search summary). [arxiv.org/abs/2410.24034](https://arxiv.org/abs/2410.24034)
55. Seeing is believing? Mitigating OCR hallucinations in multimodal large language models (KIE-HVQA benchmark). NeurIPS 2025. arXiv:2506.20168. [arxiv.org/abs/2506.20168](https://arxiv.org/abs/2506.20168)
56. Guo Z, Zhang M, Jiang B. OmniHandwritingOCR: a diagnostic benchmark for evaluating multimodal LLMs in handwritten OCR scenarios. CIKM 2026. arXiv:2608.18586. [arxiv.org/abs/2608.18586](https://arxiv.org/abs/2608.18586)
57. Microsoft. Read model OCR data extraction, Document Intelligence v4.0. [learn.microsoft.com](https://learn.microsoft.com/en-us/azure/ai-services/document-intelligence/prebuilt/read)
58. ocrmac: Apple Vision OCR wrapper (MIT), README. [github.com/straussmaximilian/ocrmac](https://github.com/straussmaximilian/ocrmac)
59. Schilit BN, Golovchinsky G, Price MN. Beyond paper: supporting active reading with free form digital ink annotations. CHI 1998:249-256. [doi:10.1145/274644.274680](https://doi.org/10.1145/274644.274680)
60. Golovchinsky G, Price MN, Schilit BN. From reading to retrieval: freeform ink annotations as queries. SIGIR 1999:19-25. [doi:10.1145/312624.312637](https://doi.org/10.1145/312624.312637)
61. Weibel N, Ispas A, Signer B, Norrie MC. PaperProof: a paper-digital proof-editing system. CHI EA 2008:2349-2354. [doi:10.1145/1358628.1358682](https://doi.org/10.1145/1358628.1358682); PDF [beatsigner.com](https://beatsigner.com/publications/paperproof-a-paper-digital-proof-editing-system.pdf)
62. Readwise. Import from physical books (scanning mode). [docs.readwise.io](https://docs.readwise.io/readwise/docs/importing-highlights/ocr)
63. Rocketbook help center. Smart Titles. [rocketbookhelp.zendesk.com](https://rocketbookhelp.zendesk.com/hc/en-us/articles/360015750833-Smart-Titles); app listing [apps.apple.com](https://apps.apple.com/us/app/rocketbook-app/id1036898971)
64. MobileRead forums. Kindle Scribe sharing of personal documents with pen annotations rendered to PDF (user reports). [mobileread.com](https://www.mobileread.com/forums/showthread.php?p=4437802)
65. Zotero forums. "Add Note from Annotations" and Kindle Scribe exported PDFs (user report). [forums.zotero.org](https://forums.zotero.org/discussion/comment/448594)
