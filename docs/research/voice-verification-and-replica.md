# Voice verification of OCR'd handwritten annotations, and an HTML replica with annotation layers

Date: 2026-12-04. Scope: themes A1-A3 and B1-B3 of the brief, plus terminology and gaps. Sources were opened by address where known; about 12 searches were used. No search was refused. Claims marked (inference) are mine, not a source's; (estimate) are labelled guesses.

## Summary and recommendation

1. Use confidence-driven, mostly implicit confirmation: the agent speaks the clean title (not the raw OCR) as a landmark, "Got it: 'check the 2019 figure'. Next.", and asks an explicit question only when OCR confidence is low, the agent's interpretation differs from the raw reading, or the mark is costly to get wrong. Google and Amazon both reserve explicit confirmation for high-cost errors [1][2]; slot-filling systems conventionally vary the strategy by recognition confidence [3].
2. Go one annotation at a time, with chunks of at most 3 to 4 items for any list read aloud. Working-memory evidence points to about 4 chunks [4], but no source gives a validated cutoff for speech-only lists [5]. Offer a spoken summary count at the end, not a full read-back.
3. Make voice correction one-step and alternates-based ("Did you mean A, B or C?") rather than free spelling. Dictation research found correction is slow and cascades into further errors [6][7]; a 2025 HTR pipeline found about half of low-confidence tokens had the right reading in the top three [8].
4. Keep the raw OCR reading immutable beside the corrected text, and record who or what produced each field (OCR engine, agent, person). PROV-O gives the vocabulary [9]; the W3C Web Annotation model gives motivations and selectors [10]. Mark agent-written title and commentary "to confirm" until the person has heard and accepted them (design inference; no source found for the exact pattern).
5. Titles and commentary: two disclosure levels (title, then commentary) is the practical limit [11]; write the commentary inverted-pyramid style [12]. The raw OCR is a record, not a third disclosure level.
6. Replica: do not use pdf2htmlEX (GPLv3+ [13]). Render pages as images plus an invisible, positioned text layer (the hOCR idea [14]) or use pdf.js (Apache-2.0 [15]) if live text and zoom fidelity matter more than file size. For one self-contained file on a phone, page images (WebP/JPEG) plus a text layer is the simplest. Size figures below are estimates.
7. Colours: at most 7 categories by hue [16], never colour alone [17][18]: pair each colour with an underline style. On phones, put the expanded annotation in a bottom sheet and keep tap targets at least 24 by 24 CSS px, aiming for 44 [19]. Wide screens can show margin notes that collapse to tap-to-reveal on narrow screens, the Tufte pattern [20].
8. Cross-document links: emit a Text Fragment (`#:~:text=prefix-,start,end,-suffix`) as an enhancement, but do not depend on it. It works in Chrome/Edge 89+, Firefox 131+, Safari 18.2+ per web.dev [21], only on user-activated full navigations, not same-page ones, and fails silently otherwise [21][22]. The self-hosted TextQuote-selector hash with anchoring on load is the reliable path (see B3).

## A1. Spoken-dialogue confirmation strategies

### Explicit vs implicit

Google's conversation design guide: implicit confirmation shows what was understood without asking for a reply and lets the user correct in one step ("No, 3 people"); explicit confirmation asks yes/no and is for costly or irreversible actions; and for high-confidence, self-evident input none is needed. It adds: always allow correction and avoid forcing a restart [1]. Amazon's glossary defines implicit confirmation (also "landmarking") as subtly repeating back what was heard, and explicit confirmation as repeating back and asking whether it was right; Alexa Haus guidance says explicit steps protect against high-consequence failures such as money or lost data [2]. Contextual confirmation, implying understanding through the next prompt, is a third option [2].

For this tool the consequence of a wrong confirmation is low (the output is the person's own notes, and they can be edited later), which argues for implicit confirmation by default (inference).

### Confidence-driven confirmation

A Columbia paper notes that slot-filling dialogue systems typically reject at low recognition confidence and use explicit or implicit confirmation at higher confidence [3]. Bohus's 2007 CMU thesis frames error handling as detection, recovery strategies, and policies for choosing among them, covering both misunderstandings (a wrong hypothesis accepted) and non-understandings (nothing usable) [23]. The 2005 SIGDIAL paper "Sorry, I Didn't Catch That!" studies non-understanding recovery with ten strategies [24]; I only saw its opening pages, so I cannot report its findings. Mapping to this tool (inference): the OCR confidence per word plays the recogniser's role, and the person's spoken answer is a second, independent recogniser whose own confidence also matters.

### Read-back and batching

I found no study of reading back annotation lists. What exists:

- Working memory: Cowan argues the real limit is about 3 to 5 chunks, about 4 [4], and Miller's 7 was a rough estimate [4].
- Speech-only menus: sources range from "3 or 4 items" to "the optimum depends on modality and complexity" (a Commarford IVR study as summarised in the results), and Speech Technology notes working memory varies by person and age, and a screen can offset it, which a voice-only session lacks [5]. No validated cutoff for speech-only lists was found [5].
- Google's "rule of three" design piece argues voice designers should not stretch the listener's memory [5].

Recommendation (inference): one annotation per turn; if the agent must list, group by page and keep to 3 to 4; end each page with a count ("four annotations on page 2, one question, to check later"). The reading session happens afterwards on a screen, so the voice session need not be exhaustive.

### Error correction by voice

Karat et al. (CHI 1999) studied entry and correction patterns in large-vocabulary dictation; a later paper summarises that correction is "extraordinarily difficult" and takes more time than dictation, and cites Karat for correction errors cascading [6][7]. I did not read the full text and could not verify specific timings. Larson and Mowatt (2003) is the source on the alternates list as the correction aid [7].

Design consequences (inference): prefer "Which is it: A, B, or something else?" to spelling; accept "replace X with Y" only as an advanced path with the agent echoing the full corrected line; if the same item fails twice, mark it "to check on screen" and move on rather than loop. No source was found on "replace X with Y" grammars specifically.

## A2. HITL OCR correction and provenance

- Confidence is useful but needs care. An HTR evaluation paper says scores are not always available and how well they track real accuracy across documents and models is unclear [25]. A PyLaia paper adds temperature scaling to make scores more reliable [26]. So calibrate the threshold on a few of the person's own pages before trusting "only ask about low confidence" (inference).
- Selective review is in use. A Nepali manuscript pipeline flags low-confidence tokens for post-correction or human review, and about half of them had the correct token in the top three predictions [8]. A Latin court-hand study used variance across LLM passes as an uncertainty proxy [27].
- Transkribus: a vendor page says HTR returns per-line confidence meant for targeted review [28]; this is promotional, and I found no documentation of a confidence filter in its interface [28]. Crowd-sourced transcription verification (Zooniverse, FromThePage and similar) was not searched.
- hOCR stores per-word confidence (`x_wconf`, 0-100 preferred) and bounding boxes (`bbox`) in HTML [14], a ready format for the record of raw readings.
- Provenance: PROV-O's Entity, Activity, Agent, with `wasDerivedFrom`, `wasGeneratedBy`, `wasAttributedTo` [9], maps cleanly: raw OCR text is an Entity generated by an OCR Activity; the corrected text is derived from it and attributed to the person or the agent. In practice (inference): store `raw` (never edited), `text` (current), and per field `source` in {ocr, agent, person} and `status` in {proposed, confirmed}, plus the audio span or turn that confirmed it.
- Also keep the transcript of the person's explanation as a record: it is itself speech-recognition output and can be wrong (inference).

## A3. Capturing explanation in layers

- Progressive disclosure: show the most important first, move the rest to a secondary display on request; two levels is the practical limit [11]. Title then commentary fits that.
- Inverted pyramid: most important information first, then supporting detail, so a reader can stop early; front-load the first words [12]. Apply to the commentary: first sentence stands alone.
- Rambling to crisp (inference; no source found on this exact task): have the agent produce a title of a few words and a commentary in the person's words, keeping their first-person claims and questions, then read back only the title; offer "want to hear the commentary?" on request. Preserve the transcript untouched.
- Marking interpretations "to confirm": the W3C model gives one useful lever, `motivation` (commenting, questioning, describing, linking, tagging) [10], and PROV attribution gives agent versus person [9]. I found no source on user-facing "unconfirmed" markers, so treat the visual (for example a dotted outline or a small "?" badge, hidden once confirmed) as a design decision to test (inference).

## B1. Faithful HTML replica of a PDF page

| Approach | Fidelity | Text selectable | Size | Licence | Notes |
|---|---|---|---|---|---|
| pdf.js | Highest; canvas plus text layer plus annotation layer | Yes | Library plus worker; about 3.5 MB of canvas memory per letter page at 96 DPI, more on HiDPI [29] | Apache-2.0 [15] | Worker and library versions must match [29]; a single-file build must inline the worker (inference) |
| Page image plus invisible text layer (hOCR-style) | Exact image; text approximate | Yes, via transparent positioned spans | Image dominates (estimate: 100-300 KB per page as WebP/JPEG; verify) | Free | hOCR's `ocr_page`, `ocr_line`, `ocrx_word`, `bbox` give the coordinate model [14] |
| pdf2htmlEX | High; native HTML text with exact fonts and positions | Yes | "Moderate", sometimes smaller than the PDF; duplicate images and fonts need post-processing [13] | GPLv3+ [13] | Community fork with 124 open issues; last-commit date not shown [13] |

Recommendation: for a phone, a single file, and overlays whose positions come from the original PDF's coordinates, use page images plus a transparent text layer. The person's handwritten marks are not part of the replica; the annotations are overlays anchored to PDF coordinates and to a TextQuote of the printed passage. If the source PDF has real text, extract it once for the text layer and for TextQuote anchoring (inference). Use pdf.js only if pinch-zoom sharpness matters, since rasters blur when zoomed; mitigation (inference): ship 2x images. pdf2htmlEX's GPL would infect the shipped HTML if its resources are embedded; check `LICENSE` for the relaxed resource licences before using it [13]; I did not read it.

## B2. Annotation layer UX

### Colour

- Count: the European data visualisation guide says 7 is a good maximum for categories [16]; another guide says up to 10 [16]. The same guide reports that ColorBrewer's colour-blind-safe filter leaves one categorical palette of at most 4 colours [16]. Perception work finds discrimination gets harder as categories grow [16]. Recommendation: 5 to 6 categories.
- Never colour alone: WCAG 1.4.1 [17]; the Okabe-Ito page says to add shape, position, pattern, dotted/solid lines or hatching, and to label directly rather than use a separate key [18]. About 8% of Caucasian, 5% of Asian and 4% of African males have red-green colour blindness [18]. I could not confirm the palette's colour count or hex values from that page [18].
- Pairing (inference): each category gets a colour and an underline style (solid, dashed, dotted, double, wavy) so the category survives greyscale and colour blindness; tint the highlight lightly so text contrast stays high.

### Notes: margin, popover, side panel

- Tufte-CSS: sidenotes appear in the margin on wide screens and collapse to tap-to-toggle on narrow ones [20]. Hypothesis, Google Docs and Word comment margins were not freshly searched; the in-house prior-art covers the web overlays.
- On phones, Material distinguishes standard bottom sheets (page stays usable) and modal bottom sheets (scrim, mobile only, drag to dismiss), with expanding sheets as a third kind [30]. Recommendation (inference): tap a highlight, open a half-height standard sheet with title, then "more" for commentary; the page stays visible so the highlight is in view.
- Tap targets: WCAG 2.5.8 requires 24 by 24 CSS px with spacing and inline exceptions; 2.5.5 uses 44 by 44 [19]. Highlight spans in running text fall under the inline exception, but give small marker dots a 44 px hit area (inference).

### Layer toggles

Not researched: map-style layer controls and Acrobat comment filters. Practical suggestion (inference): a bottom toolbar with one chip per layer (Annotations, Highlights, Questions, Links), default to annotations only as the brief says; persist the choice.

## B3. Linking to a passage in another document

### Text Fragments

Syntax `#:~:text=[prefix-,]textStart[,textEnd][,-suffix]`, percent-encoded, matching case-insensitive; each part must sit inside one block-level element; multiple with `&` [22][21]. Support: web.dev's table says Chrome and Edge 89, Firefox 131, Safari 18.2 [21]. Searches disagree on edges: a web-features page lists Chrome 80 and Safari 16.1, and MDN lists Safari 18.4 for the `FragmentDirective` API [31]; caniuse says Firefox has "a number of open issues" [31]. I could not read the caniuse table. Treat all current evergreen browsers as supporting basic highlighting, but verify on the target phones.

Limits: applied only on user-activated full navigations, not same-page ones; main frame only, not iframes; cross-origin links need `noopener`; sites can opt out with `Document-Policy: force-load-at-top`; no match means the fragment is silently ignored [21][22]. Feature detection: `document.fragmentDirective` [22]. Style via `::target-text` [22]. For a local HTML file or a PDF, these do not help (inference; not tested).

### Hypothesis bouncer and Via

Bouncer's `/go?url=...` opens a page with Hypothesis active, with optional `group` and `q`; `/{id}` opens one annotation; without the browser extension it redirects to Via [32]. Its README does not say how the highlight is anchored, so I cannot confirm selector use [32]. This needs a server and the Hypothesis service, so it is not a fit for a self-contained replica (inference).

### Self-hosted fallback

Put a TextQuoteSelector (`exact`, `prefix`, `suffix`) [10], optionally a TextPositionSelector as a hint [10], in the URL hash, for example `replica.html#a=<base64url JSON>`; on load, find the quote in the target document's text and highlight it with the CSS Custom Highlight API (see the in-house browser-techniques note for anchoring and re-anchoring). This works for same-page navigations, local files and every browser with the highlight API, and does not depend on `:~:` handling. Whether a single URL may carry both the custom hash and a `:~:text=` directive is unverified; web.dev says element fragments can be combined with text fragments [21], but I did not test mixing a custom parameter (inference). Safe plan: emit the self-hosted hash as primary and add the `:~:text=` form only for cross-site targets.

## Standard terminology

- Dialogue: implicit confirmation (landmarking), explicit confirmation, contextual confirmation [1][2]; misunderstanding versus non-understanding [23]; error recovery; recognition confidence; alternates (n-best) list [7]; one-step correction [1].
- OCR/HTR: HTR (handwritten text recognition), per-word or per-line confidence, calibration [26], ground truth, post-correction, hOCR [14]; selective or confidence-based review (descriptive terms, not established standards).
- Annotation: Web Annotation model: target, body, selector, motivation, TextQuoteSelector, TextPositionSelector, FragmentSelector [10]; text layer; marginalia; sidenote [20].
- Provenance: PROV-O Entity, Activity, Agent, derivation, attribution [9].
- UX: progressive disclosure [11]; inverted pyramid [12]; redundant coding [18]; bottom sheet (standard, modal, expanding) [30].

## Not asked, but important

- Verify the anchor as well as the text: which printed passage a mark refers to is as likely to be wrong as the OCR, and links rest on it (inference).
- Yes-bias: people tend to agree to implicit confirmations; track how often corrections happen and escalate to explicit when none occur for a long run (inference; no source found).
- Voice privacy and retention: audio and transcripts are personal data; decide retention and whether audio is kept as evidence (inference; no legal source consulted).
- Interruptions and resume: sessions will be interrupted; persist per-annotation status so the agent can resume at the first unconfirmed item (inference).
- Undo and "later": a one-word "skip, I'll check on screen" path prevents loops [1].
- Accessibility of the output: keyboard and screen-reader access to the layers; WCAG 1.4.1 and 2.5.8 [17][19].
- Text Fragment privacy: browsers deliberately hide whether a match was found [21]; do not build features that depend on detecting a hit.

## Open questions

1. Real HTR confidence distributions on the person's handwriting: what threshold gives the right question rate (estimate unavailable; needs a pilot).
2. caniuse table values for Safari and Firefox text fragments (unread; sources conflict).
3. Whether `#custom-hash:~:text=...` coexist cleanly across browsers (untested).
4. Image versus pdf.js size and sharpness on the target phones (needs a measurement; the size figure above is an estimate).
5. Not searched: crowd-sourced transcription verification workflows; Acrobat comment filters and map layer controls; Google Docs and Word comment margins; voice grammars for "replace X with Y"; Hypothesis sidebar UX beyond the in-house note.
6. The 2005 and 2007 Bohus work was seen only through summaries; read the thesis chapters on confirmation policies before fixing thresholds.

## REFERENCES

1. [Google Conversation Design: Confirmations](https://developers.google.com/assistant/conversation-design/confirmations)
2. [Amazon Alexa Voice Design Guide: glossary](https://developer.amazon.com/fr/designing-for-voice/glossary/) and [Alexa Haus: be trustworthy](https://developer.amazon.com/en-US/alexa/alexa-haus/design-principles/be-trustworthy) (seen through search summaries)
3. [Columbia University, W13-4021 (spoken dialogue paper, via search summary)](https://www.cs.columbia.edu/speech/PaperFiles/2013/W13-4021.pdf)
4. Cowan N. [The magical number 4 in short-term memory](https://pubmed.ncbi.nlm.nih.gov/11515286/). Behav Brain Sci. 2001;24:87-114.
5. [Google Design: rule of three](https://design.google/library/rule-of-three); [Speech Technology: Standards in the Voice User Interface](https://speechtechmag.com/Articles/Columns/Standards/Standards-in-the-Voice-User-Interface-56311.aspx); [InformIt article on IVR menus](https://www.informit.com/articles/article.aspx?p=170792&seqNum=2) (all seen through search summaries)
6. Karat CM, Halverson C, Horn D, Karat J. [Patterns of entry and correction in large vocabulary continuous speech recognition systems](https://bibtex.github.io/CHI-1999-KaratHHK.html). CHI 1999, 568-575.
7. Larson K, Mowatt D. [Speech error correction: the story of the alternates list](https://www.microsoft.com/en-us/research/uploads/prod/2021/06/Larson-Mowatt-2003-speech-error-correction-the-story-of-the-alternates-list.pdf). 2003.
8. [Digitizing Nepal's Written Heritage: an HTR pipeline for Old Nepali manuscripts](https://arxiv.org/pdf/2512.17111)
9. W3C. [PROV-O: The PROV Ontology](https://www.w3.org/TR/prov-o/)
10. W3C. [Web Annotation Data Model](https://www.w3.org/TR/annotation-model/)
11. Nielsen Norman Group. [Progressive Disclosure](https://www.nngroup.com/articles/progressive-disclosure/)
12. Nielsen Norman Group. [Inverted Pyramid](https://www.nngroup.com/articles/inverted-pyramid/)
13. [pdf2htmlEX on GitHub](https://github.com/pdf2htmlEX/pdf2htmlEX)
14. [hOCR 1.2 specification](https://kba.github.io/hocr-spec/1.2/)
15. [pdf.js on GitHub](https://github.com/mozilla/pdf.js)
16. [European Data Visualisation Guide: colour for categories](https://data.europa.eu/apps/data-visualisation-guide/colour-for-categories) (seen through search summary, with [Atlassian guide](https://www.atlassian.com/es/data/charts/how-to-choose-colors-data-visualization))
17. W3C. [WCAG 2.2](https://www.w3.org/TR/WCAG22/) (SC 1.4.1 Use of Color)
18. Okabe M, Ito K. [Color Universal Design](https://jfly.uni-koeln.de/color/)
19. W3C. [Understanding SC 2.5.8 Target Size (Minimum)](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html)
20. [Tufte CSS](https://edwardtufte.github.io/tufte-css/)
21. web.dev. [Boldly link where no one has linked before: Text Fragments](https://web.dev/articles/text-fragments)
22. MDN. [Text fragments](https://developer.mozilla.org/en-US/docs/Web/URI/Reference/Fragment/Text_fragments)
23. Bohus D. [Error awareness and recovery in conversational spoken language interfaces](https://www.csd.cmu.edu/sites/default/files/phd-thesis/CMU-CS-07-124.pdf). CMU-CS-07-124, 2007 (seen through search summary).
24. Bohus D, Rudnicky A. [Sorry, I didn't catch that!](https://preview.aclanthology.org/fix_video/2005.sigdial-1.14.pdf) SIGDIAL 2005 (opening pages only).
25. [Evaluation of HTR models without ground truth material](https://ar5iv.labs.arxiv.org/html/2201.06170)
26. [Improving automatic text recognition with language models in PyLaia](https://arxiv.org/html/2404.18722v1)
27. [An HTR-LLM workflow for abbreviated Latin court hand](https://arxiv.org/pdf/2507.04132)
28. [Transkribus: medieval manuscript transcription (vendor page)](https://transkribus.org/medieval-manuscript-transcription)
29. [pdf.js wiki: Frequently asked questions](https://github.com/mozilla/pdf.js/wiki/Frequently-Asked-Questions)
30. [Material Design: Sheets, bottom](https://material.io/components/sheets-bottom) (seen through search summary)
31. [caniuse: URL Scroll-To-Text Fragment](https://caniuse.com/url-scroll-to-text-fragment) and [web-features explorer](https://web-platform-dx.github.io/web-features-explorer/features/scroll-to-text-fragment) (search summaries only)
32. [Hypothesis bouncer](https://github.com/hypothesis/bouncer)
