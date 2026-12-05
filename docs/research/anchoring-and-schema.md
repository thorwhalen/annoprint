# Anchoring and schema for handwritten annotations on printed PDF pages

Research report, 2026-12-04. Scope: how a tool that photographs printed PDF pages, lifts the handwritten marks, and stores them as structured annotations should *anchor* each annotation (document, page, region, words) and what it should *store*. It evaluates a proposed anchoring rule (page first; a linear ordering of the page's text; the marked text as the key when unique; otherwise an occurrence index or a verified-unique surrounding context) against the state of the art. In-house inputs read first and not repeated here: the annoquest prior-art report (section 1.2) and design notes, annoquest's `src/anchor.ts` (`normalizeText`, `indexText`, `findQuote`, `describeQuote`, `occurrenceOf`), the `annotation-systems` skill and survey, the creel traceability report, and ductus's `Span` (TextPosition plus TextQuote with 40 characters of context). Claims I could not open a primary source for are marked **[unverified]**; my own analysis and estimates are marked **[analysis]** or **[estimate]**.

## Summary and recommendation

1. **The proposed rule is sound and is already covered, piece by piece, by existing practice; its distinctive part, checking at write time that the key is unique, is worth keeping.** "Page first" is the W3C page `FragmentSelector` (RFC 3778/8118 `page=N`) or Hypothesis's `PageSelector` [1][3][5]. "Linear ordering" is the precondition of a `TextPositionSelector` [1]. "Text as key when unique" is a `TextQuoteSelector` with empty context, which is what the Text Fragments spec recommends when the snippet is unique [23]. "Shortest verified-unique context" is exactly Apache Annotator's `describeTextQuote` with `minimalContext: true` [9]. The occurrence index has no W3C selector; it is a coarse positional key.
2. **Do not store only the minimal key.** Store three things for each text anchor: (a) the quote with *padded* context (a floor of about 32 characters or 5 words per side, clipped to the text block, and extended further until unique), (b) the occurrence index within the page *and* within the document, and (c) a page-relative position under a named, versioned text model. Keep the minimal unique key as a derived, human-readable field. Apache Annotator's own docs say minimal context should be used "only if robustness against text variations is not required" [9].
3. **On the printed edition, geometry settles ambiguity better than any text key.** After registering the photo to the rendered page, the mark's region intersects exactly one occurrence's word boxes in almost every case **[analysis]**. Text keys (quote, context, occurrence) matter when re-anchoring to *another rendition*: the HTML replica, or a later edit of the source document, where page geometry does not carry over.
4. **Check uniqueness under the matcher you will re-anchor with, at two scopes.** Check it under the same folding (NFKC, whitespace, dehyphenation, quotes and dashes) and against near-duplicates within the fuzzy error budget, not just exact equality. Check it on the page and in the whole document, because a key unique on page 4 can be ambiguous once page boundaries disappear in the source document **[analysis]**.
5. **Take the quote from the PDF's text layer, never from OCR of the photo.** The photo only tells you *which* words were marked (by geometry). The quote must be the clean extracted text. That removes OCR noise from the anchor and confines it to the handwritten note [43] **[analysis]**.
6. **Re-anchoring order:** page plus position (verify the text there equals the quote), then exact quote on the page (context, then occurrence, then region to break ties), then exact quote in the document, then fuzzy quote scored as Hypothesis does (quote 50, prefix 20, suffix 20, position 2) [4], then `ambiguous` or `orphaned`. Never silently take the first match. Hypothesis loses 22% of highlights this way on the live web [17], and users would rather have an orphan than a misplaced annotation [12].
7. **Non-text marks:** store geometry once, in page-normalised coordinates (0 to 1, top-left origin, relative to the CropBox, rotation stated). Derive PDF user-space `QuadPoints`/`InkList` and an `SvgSelector` on export. Anchor margin marks to the nearest block (paragraph) and arrows as *two* anchors with roles `from`/`to`. W3C multi-target semantics would apply the body to each target separately, losing the direction [1].
8. **Schema:** W3C Web Annotation as the export shape, with a small extension namespace for: mark type (a vocabulary built on Shilman and Wei's seven ink classes [40] mapped to PDF subtypes [19]), raw OCR, clean title, commentary, edition fingerprint (sha256 of the bytes plus the PDF `/ID` pair [19]), page text hash, text-model id, per-rendition anchoring status, confidence, and review status. Use PROV-O/PAV for provenance (PAV even names OCR transcription: `pav:importedFrom`) [36][37].

## 1. W3C Web Annotation: what applies here

**Model.** An Annotation links Bodies to Targets. A Target is usually a `SpecificResource` with a `source` (the document IRI) and one or more `selector`s. "There MAY be 0 or more selector relationships", and multiple selectors "SHOULD select the same content" [1]. Selectors can be refined: "A Selector MAY be refinedBy 1 or more other Selectors. If more than 1 is given, then they are considered to be alternatives that will result in the same selection" [1]. That gives exactly the chain document → page → region → quote.

**Selectors relevant to printed pages** [1]:

| Selector | Fields | Use here | Notes from the spec |
|---|---|---|---|
| `TextQuoteSelector` | `exact`, `prefix`, `suffix` | the marked words | The text "MUST be normalized before recording"; selection is in Unicode code points. The spec sets no amount of context. If several matches exist, "the selection SHOULD be treated as matching all of the matches", so an ambiguous bare quote means *every* occurrence, which is why a disambiguator is needed. |
| `TextPositionSelector` | `start`, `end` | page-relative offsets under a text model | Characters are counted after the same normalisation as for quotes. The spec calls it "very brittle with regards to changes to the resource". |
| `FragmentSelector` | `value`, `conformsTo` | `page=N` | The spec's table lists RFC 3778 for PDF (example `page=10&viewrect=50,50,640,480`), Media Fragments (`xywh=…`), SVG (`svgView(viewBox(…))`), RFC 5147 for plain text, EPUB CFI. RFC 8118 obsoletes RFC 3778 [3] but the W3C table predates it. |
| `SvgSelector` | `value` (inline SVG) | circle, freeform stroke, arrow | "The dimensions of the SVG shape or canvas MUST be relative to the dimensions of the Source resource". |
| `RangeSelector` | `startSelector`, `endSelector` | a long underlined passage, a bracketed paragraph | Exactly one of each, preferably of the same class; the end is exclusive. |
| `CssSelector`, `XPathSelector` | `value` | the HTML replica's block elements | Useful once the replica exists, as the coarse selector refined by a quote. |

**RFC 8118 PDF fragments** [3]: `page=<n>` names a *physical* page, "the first page in the document has a pageNum value of 1" (so not a printed page label). It also defines `nameddest`, `structelem`, `comment=<NM>` (an annotation's `/NM` name), `zoom`, `view`, `viewrect=<left>,<top>,<width>,<height>`, `highlight=<left>,<right>,<top>,<bottom>` (note the different argument order), `search="<words>"` (selects the *first* match), and `fdf=<URI>`. The RFC describes coordinates in default user space units (1/72 inch); the fetched text describes them as measured from the upper-left of the page, which is not PDF's native bottom-left user space. **[unverified: whether `viewrect`/`highlight` are top-left-origin in practice; viewers differ]**.

**Motivations** (13, as SKOS concepts): assessing, bookmarking, classifying, commenting, describing, editing, highlighting, identifying, linking, moderating, questioning, replying, tagging [1]. New ones "MUST be instances of `oa:Motivation`" and should point to a broader existing one with `skos:broader` [2]. For handwriting: `?` in the margin → `questioning`; strike-through or a caret → `editing`; plain underline or highlight → `highlighting`; a margin remark → `commenting`; an arrow between passages → `linking`; `!`, `*` or a check mark → `assessing` or `bookmarking` **[analysis]**.

**Bodies.** `TextualBody` with exactly one `value`, optional `format` (media type), `language` (BCP 47), and zero or more `purpose`s; purposes reuse the motivation vocabulary [1]. Example 15 in the spec uses `purpose: "tagging"` and `purpose: "describing"` on two bodies [1]. A body is "equally related to each Target individually" [1], so several targets mean "the same note applies to each", not "a relation between them".

**Agents and provenance on the annotation** [1]: `creator` (SHOULD be exactly 1), `created` (SHOULD be exactly 1), `generator` (the software, 0 or more), `generated`, `modified`; all timestamps are `xsd:dateTime` in UTC with `Z`. `State` (`TimeState` with `cached`, `HttpRequestState`) records *which representation* a selector was made against, and "States MUST be processed before processing Selector or Style information" [1]. That is the W3C hook for "this quote was taken from edition X of the document".

**Collections.** `AnnotationCollection` (`label`, `total`, `first`, `last`) and `AnnotationPage` (`partOf`, `items`, `next`, `prev`, `startIndex`) [1]; one collection per capture session or per document edition is natural.

**Example: page 1, a box region, the words "Why it" with context, handwritten note "who writes it?".** The `ac:` terms are this tool's extension namespace (invented IRI). The region refines the page, and the quote refines the region, meaning "the occurrence of 'Why' inside this box on this page". The W3C spec does not define how a text selector refines an image-like region of a PDF page, so that reading is our documented convention **[analysis]**. The second refinement of the page (a page-relative `TextPositionSelector`) is an alternative selection of the same span.

```json
{
  "@context": ["http://www.w3.org/ns/anno.jsonld", {"ac": "https://example.org/ns/annot-capture#"}],
  "id": "urn:uuid:6f1c2a9e-3b7d-4c55-9a51-2f0f6c1d9e10",
  "type": "Annotation",
  "motivation": "questioning",
  "created": "2026-12-04T09:15:00Z",
  "creator": {"id": "urn:uuid:reader-a", "type": "Person", "name": "Reader A"},
  "generator": {"id": "https://example.org/annot-capture", "type": "Software", "name": "annot-capture 0.1.0"},
  "body": [
    {"type": "TextualBody", "purpose": "commenting", "value": "Who writes it?", "format": "text/plain", "language": "en"},
    {"type": "TextualBody", "purpose": "ac:transcribing", "value": "who writs it?", "ac:ocrEngine": "example-htr-2", "ac:confidence": 0.71},
    {"type": "TextualBody", "purpose": "ac:titling", "value": "Who writes the reason a goal moved?"},
    {"type": "TextualBody", "purpose": "describing", "format": "text/markdown", "value": "The reader asks who writes the one line saying why a goal moved: its owner or the person who did the work."}
  ],
  "target": {
    "source": "urn:sha256:9b1d…e4a2",
    "state": {"type": "TimeState", "sourceDate": "2026-11-28T00:00:00Z"},
    "selector": {
      "type": "FragmentSelector",
      "conformsTo": "http://tools.ietf.org/rfc/rfc3778",
      "value": "page=1",
      "refinedBy": [
        {
          "type": "SvgSelector",
          "value": "<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 612 792'><rect x='72' y='241' width='40' height='14'/></svg>",
          "refinedBy": {
            "type": "TextQuoteSelector",
            "exact": "Why it",
            "prefix": "the team checks each goal: done, moved, or dropped. ",
            "suffix": " moved is written next to it, in one"
          }
        },
        {"type": "TextPositionSelector", "start": 418, "end": 424}
      ]
    },
    "ac:occurrence": {"page": 2, "document": 5},
    "ac:minimalKey": {"prefix": "", "suffix": " moved"},
    "ac:textModel": "ac-linear/1",
    "ac:passageHash": "sha256:51c0…"
  },
  "ac:mark": {"type": "box", "geometry": {"space": "page-normalized", "bbox": [0.1176, 0.3043, 0.0654, 0.0177]}},
  "ac:reviewStatus": "machine"
}
```

The SVG `viewBox` uses the page's size in PDF points, so the SVG "is relative to the dimensions of the Source resource" [1]. The y coordinate in the SVG is top-down, while PDF user space is bottom-up, so the converter must flip y against the CropBox height. Hypothesis's own `ShapeSelector` instead stores PDF user-space points with a bottom-left origin and a `view` box [5].

## 2. Anchoring algorithms in practice

**Hypothesis client (BSD-2).** Selectors stored per target: `RangeSelector` (XPath plus offsets), `TextPositionSelector`, `TextQuoteSelector` [7]. The HTML anchoring order is range, then position (each followed by a check that the quote still matches), then quote [4]. When a selection is described, the quote's prefix and suffix are taken with `contextLen = 32` characters (`types.ts`) [4]. Neither the original blog post nor the code says why 32 [7]. Fuzzy matching was first built on a modified google-diff-match-patch (Bitap for search, Myers for comparison) [7]. Today `match-quote.ts` uses `approx-string-match` (Myers bit-parallel) with `maxErrors = min(256, quote.length / 2)`, exact `indexOf` first, and scores each candidate as quote similarity ×50, prefix ×20, suffix ×20, position proximity ×2, normalised [4][8]. Two properties matter for the rule under review. First, **Hypothesis never reports "ambiguous"**: it sorts by score and returns the top candidate, so two identical occurrences with identical context fall to the position tie-breaker, or to sort order when no hint is given [4]. Second, **it does not check uniqueness at write time**: the context is a fixed 32 characters, unique or not [4].

**Hypothesis on PDFs** (`pdf.ts`) [4]. Text comes from PDF.js `getTextContent` per page and is cached per page. The `TextPositionSelector` is a **document-wide** offset: the page's start offset plus the offset within the page. A `PageSelector` (0-based `index`, optional printed `label`) is also stored [4][5]. Anchoring tries the position first and accepts it only if the text there equals `exact`. Then it tries a session cache keyed by quote and position. Then it searches for the quote page by page, in order of distance from the hinted page, **ignoring whitespace entirely** (spaces stripped from both page text and selectors), because "text extracted from a PDF by different PDF viewers, including different versions of PDF.js, can often differ in the whitespace between characters and words" [4]. It compares NFKD-normalised strings when mapping offsets [4]. It stops early once the quote matches exactly together with an exact prefix or suffix. **Apparent bug, worth knowing if you port it:** the exact-suffix test reads `strippedText.slice(match.end, strippedSuffix.length)`, where `match.end + strippedSuffix.length` must be meant, so in practice only the prefix can trigger the early stop (main branch, read 2026-12-04) [4]. Pages not yet rendered get a placeholder anchor and are re-anchored when scrolled into view [4]. PDFs are identified by `urn:x-pdf:<fingerprint>`, the first ("original") file identifier from the PDF `/ID`, or a content hash if there is none [6]. That lets one file served at several URLs share its annotations.

**Orphans.** When the anchor text can no longer be found, Hypothesis keeps the annotation and lists it separately, formerly as "Orphans", now "Unanchored", with the old quote shown struck through [18]. An independent study of 20,953 Hypothesis highlights found "about 22% … can no longer be attached to their live Web pages"; only about 12% of those could be re-attached through web archives; and 53% of the still-attached ones were at risk [17]. For printed PDFs the edition is frozen, so orphaning arises only when re-anchoring to a *different* rendition **[analysis]**.

**Apache Annotator** (Apache-2.0, repository archived per the in-house report). Its `describeTextQuote` implements the "minimal verified-unique context" idea directly [9]. It starts with empty prefix and suffix. It optionally pads to a `minimumQuoteLength`, and by default extends to word boundaries ("in an attempt to not end halfway a word (mainly for human readability)"). Then it loops: find matches; skip the intended one; for the first *unintended* match, compute how many extra characters of prefix (and of suffix) make it differ (`readUntilDifferent`). With `minimalContext: true` it adds only the shorter of the two. Otherwise it adds both, "for redundancy". The option's own doc reads: "Keep prefix and suffix to the minimum that is necessary to disambiguate the quote. Use only if robustness against text variations is not required." [9]. This is a greedy, per-competitor expansion. It is not guaranteed to be the globally shortest key, but it is always unique when it returns **[analysis]**.

**Text Fragments** (WICG draft) [23]. Syntax `#:~:text=[prefix-,]start[,end][,-suffix]`. Matching is case-insensitive and accent-insensitive ("primary-level comparison"), uses word boundaries, and each term must match within a single block. An ambiguous directive resolves to "the first instance of rendered text that matches", in document order. Its non-normative generation guidance is the proposed rule in spec form: "Where a text snippet is long enough and unique, … avoid adding superfluous context terms". Context is added only if the text is ambiguous or "contains 3 or fewer words". The spec marks its 300-character and 3-word thresholds as arbitrary [23].

**Phelps & Wilensky, Robust Locations (2000)** [10][11]. A location is stored as redundant descriptors: a unique id when the format has one, a *tree walk* (root-to-leaf path down to a word index and a character offset; "the central component of robust locations"), and *context*: "We use up 25 characters, which may be truncated at text element boundaries" [11]. Re-attachment cascades: id, then tree walk (with sibling search and level-skipping heuristics), then context (search both ways, prefer the nearer match, shed context until a minimum length). Each departure from the original description adds to an "unreliability" factor, and a client-set bound turns a too-unreliable match into a failure [11]. Their sibling idea, *lexical signatures* for robust hyperlinks, picks about five rare-but-stable words per page (IDF times capped TF) so that a search finds the page uniquely. They note that picking only the rarest words gives short but edit-fragile signatures [11]. That is the document-scale analogue of minimal unique context, with the same trade-off between brevity and robustness.

**Brush, Bargeron, Gupta & Cadiz (CHI 2001)** [12]. Two user studies on what people expect when an annotated document changes. Findings: participants "pay little attention to the text surrounding their annotations"; in some cases "participants would have preferred the system to orphan the annotation" rather than attach it to a partial match; they gave high ratings to annotations on text that had moved a long way and to annotations orphaned because their text was deleted; and they cared about keywords, proper names and quotations. The authors conclude that context "should perhaps be weighted less heavily", while noting it "may be crucial for annotations with margin anchors". The study's algorithm stored only the selected text. On failure it alternately cut words from the front and back until a match was found or fewer than 15 characters were left [12]. The follow-up *Keyword Anchoring* (MSR-TR-2001-107) anchors on "unique words in the vicinity of an annotation", tracked across versions [13]. Their terms **range anchor** (circled or highlighted text) and **margin anchor** (an asterisk or a note beside a paragraph) are the right top-level split for handwritten marks [12].

**STAM** (KNAW Humanities Cluster) [14]. A minimal stand-off pivot model. A `TextSelector` holds `begin`/`end` cursors, each either begin-aligned or end-aligned, so "the last 5 characters" survives appends. Offsets are "always in unicode codepoints". `MultiSelector` (independent targets), `CompositeSelector` (parts forming one target) and `DirectionalSelector` (ordered parts) separate three multi-target meanings that W3C leaves implicit. That distinction is useful for arrows. The text-validation extension stores either the target `text` or its lowercase hex SHA-1 `checksum` (recommended for texts over 40 bytes), and a mismatch "SHOULD raise a hard validation failure" [15]. That is the same idea as a passage hash.

**Recogito** (`@recogito/text-annotator`, `@recogito/pdf-annotator`, BSD-3) [16]. The native PDF selector is `{quote, start, end, pageNumber, quadpoints}`, with no prefix or suffix. The W3C adapter adds context of **10 graphemes** (`Intl.Segmenter`) and emits the page as a `FragmentSelector` with value `page=N&viewrect=…` but `conformsTo` Media Fragments rather than RFC 3778/8118, a mismatch to avoid copying [16].

**PDF-native annotations.** ISO 32000 text-markup annotations (`Highlight`, `Underline`, `Squiggly`, `StrikeOut`) carry `QuadPoints`: "An array of 8 × n numbers specifying the coordinates of n quadrilaterals in default user space. Each quadrilateral shall encompasses a word or group of contiguous words…", vertices "in counterclockwise order" [19]. Acrobat is widely reported to write them in top-left, top-right, bottom-left, bottom-right order instead, so readers should sort the points rather than trust either order [21]. Other subtypes map to hand marks: `Square`, `Circle`, `Polygon`, `PolyLine`, `Line` (arrows via line endings), `Ink`, `Caret`, `Stamp`, `Text` (sticky note), `FreeText`, `Popup` [19]. Each annotation may have `NM`, "a text string uniquely identifying it among all the annotations on its page", and replies use `IRT` [19]. Annotations live in the page's `Annots` array, "not interleaved within the page's content stream" [19]. So a PDF annotation is anchored by **geometry only**: it carries no text selector and does not survive re-layout **[analysis]**. **XFDF** (ISO 19444-1; 2016 edition withdrawn, 2019 current) is the XML exchange form for PDF form data and annotations [22], the natural export if the tool should write marks back into a PDF.

## 3. Reading order and the "linear ordering"

**What extractors emit.** A PDF "does not contain anything that resembles paragraphs, sentences or even words"; characters are placed at positions [24]. ISO 32000 distinguishes *page content order* ("determined by the sequencing of graphics objects within a page's content stream") from *logical structure order* (a depth-first walk of the tag tree): "The two orderings are logically distinct and may or may not coincide" [19]. PDF.js `getTextContent` returns items in content-stream (paint) order, which for multi-column pages may or may not be reading order [26] (secondary source; **[unverified against PDF.js documentation]**). pdfminer.six rebuilds lines and boxes by proximity (`char_margin`, `line_margin`, `word_margin`) and orders boxes by a `boxes_flow` weight between horizontal and vertical position [24][25]. Layout-aware approaches range from the recursive **XY-cut** (Nagy & Seth 1984; on connected-component boxes, Ha, Haralick & Phillips 1995) [27][28] to learned reading order such as **LayoutReader** (EMNLP 2021, 500,000 pages in ReadingBank, reported to improve OCR engines' line ordering) [29].

**Is the linear ordering a TextPositionSelector in disguise? Yes, and the occurrence index is one too, at a coarser grain [analysis].** A position selector is meaningful only relative to a defined serialisation of the text, which is the linear ordering. An occurrence index is the rank of the match among matches of the same string in that serialisation. Both break under:

- a **different extractor or version**: Hypothesis's whitespace-stripping exists because PDF.js versions differ in the spaces they emit [4];
- **column, header, footer and float order**, which differ between content-stream order, tag order, XY-cut and learned order [19][24][29];
- **hyphenation and ligatures**: an end-of-line hyphen may be a real hyphen or a soft hyphen (which ISO 32000 treats as an incidental artifact) [19]; `ﬁ` (U+FB01) versus `fi` differ unless both sides are NFKC-folded [33];
- **any edit to the source** before the target (for positions), or an edit that adds or removes an *earlier copy of the same string* (for occurrence indexes).

The quote with context depends on the order only *locally*: inside a line or block, order is stable across extractors, while context that crosses block boundaries inherits the instability **[analysis]**. Text Fragments makes the same call by forcing each term to match within one block [23].

**Recommendation for the ordering [analysis].** Define one deterministic, versioned text model (for example `ac-linear/1`): extractor and version, word boxes, block grouping, block order (an XY-cut or the tag tree when the PDF is tagged), and normalisation (NFC storage; NFKC, whitespace collapse, quote/dash folding and dehyphenation for matching). Store its id and a hash of each page's resulting text. Use it for positions and occurrence counts, and treat both as **hints** that are valid only while the page-text hash matches, never as the system of record. This is also the creel report's conclusion (quote is the system of record, position a disposable hint).

## 4. Evaluating the proposed rule

**Mapping to existing practice.**

| Part of the rule | Existing equivalent | Covered? |
|---|---|---|
| Identify the page first | RFC 3778/8118 `page=N` FragmentSelector [1][3]; Hypothesis `PageSelector` [5]; Phelps & Wilensky's tree walk starts from structure [11] | Yes |
| Standard linear ordering | Precondition of `TextPositionSelector` [1]; page content order versus structure order [19] | Yes, implicitly; rarely *named and versioned* |
| Unique text is its own key | `TextQuoteSelector` without context; Text Fragments "avoid superfluous context" [23] | Yes |
| Occurrence index | No W3C selector. Text Fragments uses "first match" implicitly [23]; annoquest already stores `occurrence` | Partly; it is a positional key |
| Minimal context, checked to be unique | Apache Annotator `minimalContext: true` [9]; Text Fragments generation guidance [23]; lexical signatures at document scale [11] | Yes |

**Robustness comparison [analysis].** ✓ = still finds the right span, ~ = finds it only with fuzzy matching or a tie-break, ✗ = fails or is ambiguous.

| Change between capture and re-anchoring | Occurrence index | Minimal unique context | Fixed 32-char context (W3C/Hypothesis) | Padded and verified context, plus occurrence and region (recommended) |
|---|---|---|---|---|
| Same edition, same extractor | ✓ | ✓ | ✓ (✗ if the 32 chars are not unique and there is no position hint) | ✓ |
| Different extractor (whitespace, columns) | ✗ if order changes | ✓ if within a block | ~ | ✓ (block-clipped context; region) |
| Edit elsewhere in the document | ✓ | ✓ | ✓ | ✓ |
| Edit adds an earlier copy of the quote | ✗ | ✓ (unless the copy also takes the context) | ✓ | ✓ |
| Edit inside the context words | ✓ | ✗ exact, ~ fuzzy (little slack) | ~ (fuzzy scoring absorbs it) | ~ then ✓ |
| Edit to the quote itself | ✗ | ✗ exact, ~ fuzzy | ~ | ~ (then orphan, per Brush [12]) |
| Re-anchor in the whole source document (page boundaries gone) | ✗ page-scoped index | ✗ if only page-unique | ~ | ✓ if uniqueness is checked at document scope |
| Ligature, hyphen, quote style differences | ✓ if both sides use the same folding | same | same | same; fold at match time, keep offset maps |

**Why still store more than the minimal context.** (1) Fuzzy re-anchoring scores context similarity, and a 1-character suffix gives the scorer nothing to work with [4]. (2) The minimal key is unique only under *exact* equality, while re-anchoring after an edit is approximate, so the key must also beat near-duplicates **[analysis]**. (3) The key must hold at document scope too. (4) Brush et al. show users lean on keywords and distinctive words, so padding to word boundaries and including a distinctive word helps people check the anchor [12][13]. (5) Storage cost is trivial: about 64 characters per anchor **[estimate]**.

**Algorithm: shortest unique context, then padding [analysis, built on [9][30][31]].** Work on *word tokens* of the folded text model (folded the way the matcher folds), since people and Text Fragments reason in words [23].

1. Let the target be tokens `[i, j)` and the scope be the page (then repeat at document scope).
2. **Shortest unique key.** The relevant literature is the *shortest unique substring* (SUS) query: the shortest substring containing a given position that occurs once. Pei, Wu & Yeh answer it in O(n) with a suffix tree [30]; Hu, Pei & Tao give an O(n)-space structure answering in O(1) [31]; İleri, Külekci & Xu return all SUSes covering a position [32]. Our case covers an *interval*. With a suffix array over tokens, `T[l:r]` occurs once if and only if `r − l > max(LCP[rank(l)], LCP[rank(l)+1])`. So for each candidate start `l ≤ i`, the shortest unique end is `r(l) = max(j, l + 1 + maxLCP(l))`; take the `l` that minimises `r(l) − l`. That is O(n) after building the array; I derived this from the standard LCP property and did not find it published for the interval case **[unverified as published]**. A page has only a few hundred tokens **[estimate]**, so the naive version (grow left or right one token at a time, recount, pick the side that removes the most competitors, as Apache Annotator does [9]) is fast enough and simpler to audit.
3. **Robust uniqueness.** Accept the key only if approximate search with the re-anchoring error budget (for example `k = ⌈0.1 · |key|⌉` characters) finds no second match. Otherwise extend further.
4. **Padding.** Pad prefix and suffix to at least `max(5 words, 32 characters)` per side **[estimate; Hypothesis uses 32, Phelps 25, ductus 40, Recogito 10]**, clipped at the block boundary. Never cut mid-word [9].
5. Store the padded quote as the `TextQuoteSelector`, the minimal key separately, occurrence indexes at page and document scope, and the position as a hint.
6. If no unique key exists (the target and its whole block repeat verbatim, such as a duplicated boilerplate paragraph), store `occurrence` and the region, flag `ambiguousText: true`, and let geometry or the occurrence decide.

annoquest's `describeQuote` already does a version of this. It starts at 32 characters and doubles (capped at 400) until `findQuote` returns the intended start, and it always records `occurrence`. Its gaps for this use **[analysis]**: the count is over the whole indexed text, so there is no page scope; uniqueness is exact-only, so there is no near-duplicate check; the context is not clipped to block boundaries; and when the 400-character cap is reached it returns a still-ambiguous quote without a flag.

**Recommended combined rule.** Page first (physical index and printed label). Then the quote from the PDF text layer, located by the mark's geometry. Then padded, block-clipped context extended until unique (robustly, at page and document scope). Then occurrence indexes and a page-relative position under a versioned text model, both as hints. Region geometry always. At read time: position (verified), then exact quote with context, then occurrence, then region, then fuzzy, then `ambiguous`/`orphaned`, recording which step succeeded and its score. This mirrors Phelps & Wilensky's "unreliability" factor [11] and the creel report's `needs_review` downgrade.

## 5. Region anchoring for non-text marks

**Coordinate spaces.** (a) **Page-normalised** coordinates (0 to 1, top-left origin, relative to the CropBox after `/Rotate`) are independent of resolution. They are what a photo-to-page homography produces and what an HTML replica needs; IIIF uses the same idea with an abstract canvas, and Media Fragments allows `xywh=percent:` [34][35]. (b) **PDF user space** (points, 1/72 inch, bottom-left origin) is needed to write `QuadPoints`, `Rect` and `InkList` back into a PDF [19], and is Hypothesis's `ShapeSelector` convention [5]. (c) **SvgSelector** is the W3C interchange form for anything that is not a rectangle [1]. Store (a) as the record, with page size, rotation and box, and derive (b) and (c) **[analysis]**. IIIF's `PointSelector` (`x`, `y`, optional `t`) covers point marks such as a tick or an asterisk, which Media Fragments cannot express because "zero-sized fragments are not allowed" [35].

**Mapping marks to text [analysis, following [40][41][12]].**

- Underline, highlight or strike (horizontal range): the words whose boxes overlap the stroke's band, as quote spans (several for multi-line marks, joined with a `RangeSelector` or a list).
- Circle or box (container): the words whose box centres fall inside the polygon. If none (a circled figure or table), a region-only anchor with the nearest caption as context.
- Vertical bar, bracket or margin note (vertical range or margin anchor): the lines or block that overlap the mark's vertical extent. Anchor to the block as a `TextQuoteSelector` of its opening words, or a `RangeSelector` from first to last line, plus the region. Brush et al. note that context matters most for margin anchors [12].
- Arrow (connector): two anchors, tail and head, each resolved as above. If one end lands in the margin, its anchor is the handwritten note itself.
- Freestanding writing or drawing: a region anchor with the nearest block as `scope` [2].

**Multi-target annotations.** W3C's several targets mean "the body applies to each target individually" [1], which cannot express *direction*. Options: (1) one target (the tail passage) plus a `SpecificResource` body for the head passage with `purpose: "linking"`, and a `TextualBody` for any note; (2) an explicit `ac:anchors` list with `role: from | to`, mirroring STAM's `DirectionalSelector` [14]. Use (2) as the record and (1) as the W3C export **[analysis]**.

## 6. Schema: what to store besides selectors

**Recommended record per annotation [analysis; field choices sourced inline].**

- `id` (UUID), `schemaVersion`, `created`/`modified` (UTC `Z`) [1].
- `document`: a stable `docId`; `edition` with `sha256` of the PDF bytes, the PDF `/ID` pair (the first identifier stays the same across incremental updates and the second changes; "If only the first identifier matches, a different version of the correct file has been found") [19], `pageCount`, and the `sourceUri` and revision of the living source (for example a document-editor revision id) when known; `renditions[]` (HTML replica, later revisions) each with its own anchoring status.
- `page`: `index` (0-based) and `number` (1-based physical, as RFC 8118 uses) [3], the printed `label`, `sizePt`, `rotate`, `cropBox`, `textModel` id, `pageTextHash`.
- `capture`: photo reference (in a store, not inline), photo `sha256`, the photo-to-page homography, a registration score, the time captured. Strip location EXIF from stored photos **[analysis]**.
- `mark`: `type` (vocabulary below), geometry in page-normalised coordinates (polyline, polygon or box), ink colour, detector confidence.
- `anchors[]`: `role`, `kind` (`span | block | region | point`), padded `quote`, `minimalKey`, `occurrence {page, document}`, `position {start, end, scope: "page"}` (in Unicode code points as W3C requires [1]; a JS client must convert from UTF-16 as ductus notes), `quadPointsPt`, `passageHash` (sha256 of the folded exact text, as in annoquest's `passageHash` and STAM text validation [15]), `anchorConfidence`.
- `note`: `rawOcr` with engine and confidence, `title` (short and clean), `commentary` (markdown, expandable), `language`.
- `motivation` (W3C), plus custom motivations declared with `skos:broader` [2].
- Provenance: `creator` (the person who wrote on the paper), `generator` (software and version) [1]. In PROV-O, the annotation `prov:wasGeneratedBy` a capture activity and `prov:wasAttributedTo` a `prov:Person` or `prov:SoftwareAgent`; a human correction is a new entity that `prov:wasRevisionOf` the machine one [36]. PAV adds `pav:createdWith`, `pav:authoredBy` versus `pav:createdBy`, and `pav:importedFrom`, whose definition covers information "transcribed, such as by format conversion or OCR" [37].
- `reviewStatus`: `machine | confirmed | corrected | rejected`, derivable from provenance as the creel report argues, but worth caching.
- Per-rendition `anchoring`: `{renditionId, status: anchored | fuzzy | ambiguous | orphaned, step, score, checkedAt}`.

**Mark-type vocabulary.** There is no single standard taxonomy of handwritten marks. The closest are: **Shilman & Wei (2004)**, with seven recognised ink classes (horizontal range, vertical range, container, connector, symbol, writing, drawing), each with an anchoring rule (ranges and containers anchor to the words they cover; a connector anchors a word at one end; writing is grouped into words, lines and paragraphs) [40][41]; the **ISO 32000 annotation subtypes** for export [19]; and **Marshall's** descriptive dimensions of annotation (formal/informal, explicit/implicit, permanent/transient, published/private and others), which describe *why and for whom* rather than *shape* [38][39] (**[unverified: exact dimension list; the full text was not opened]**). Proposed vocabulary, with the class, PDF export and default motivation in brackets **[analysis]**:

| mark | class [40] | PDF export [19] | default motivation [1] |
|---|---|---|---|
| underline, double underline, squiggle | horizontal range | Underline, Squiggly | highlighting |
| highlight (marker) | horizontal range | Highlight | highlighting |
| strike-through | horizontal range | StrikeOut | editing |
| circle or ellipse, box | container | Circle, Square, Polygon | highlighting |
| margin bar, bracket, brace | vertical range | Line or Ink | highlighting |
| arrow, connector | connector | Line (with line endings) or PolyLine | linking |
| symbol (`?`, `!`, `*`, ✓, ✗, caret, proofreading marks) | symbol | Caret, Text, Stamp | questioning, assessing, bookmarking, editing |
| margin or interlinear note | writing | FreeText or Text plus Popup | commenting |
| drawing, sketch | drawing | Ink | describing |

Each mark keeps its *anchor kind* separately, because a symbol can be a range anchor (`?` above a word) or a margin anchor (`?` beside a paragraph) [12].

## 7. Terminology

*Anchoring* / *re-anchoring* (finding a stored target in a document, possibly changed) [4][7]; *orphan* / *unanchored annotation* [18]; *stand-off annotation* [14]; *selector*, *target*, *body*, *SpecificResource*, *refinement* [1]; *robust location*, *tree walk*, *lexical signature* [10][11]; *range anchor* versus *margin anchor* [12]; *keyword anchoring* [13]; *fuzzy anchoring* [7]; *freeform digital ink annotation*, *annotation reflow* [40][42]; *lifting ink annotations from paper* (finding the page, registration, subtracting the original, attaching ink to anchors) [43]; *camera-based document image retrieval* (finding the page from a photo; for example LLAH, which hashes arrangements of word centroids with perspective-invariant ratios) [44]; *page content order* versus *logical structure order* [19]; *reading order detection* [29]; *shortest unique substring* [30].

## 8. Other findings worth knowing

- **Lifting ink from paper is prior art from 2005.** Microsoft's patent "Lifting ink annotations from paper" describes this pipeline: store a baseline image at print time; find the original for a scan or photo by signature search; register on word locations; subtract the original to keep only the ink; when no original is available, remove the uniform machine print; join broken strokes; and link the resulting objects "to appropriate anchor locations within an electronic version of the document" [43]. The companion patents cover recognition and reflow [41][42]. Infrared scanning, which makes toner and most inks separable, is another way to split ink from print [45] **[only the abstract was seen in search results]**.
- **Ambiguity is legal in W3C.** A bare `TextQuoteSelector` that matches twice selects *both* [1]. A renderer that highlights one occurrence is therefore relying on information outside the selector (position, occurrence, region), so always store it.
- **Code points versus UTF-16.** W3C counts positions in code points [1] and STAM does too [14]. JavaScript string indexes are UTF-16 code units, so positions must be converted after any astral character (emoji, some CJK).
- **Two identities per document.** The printed edition (bytes hash, `/ID`) and the living source (its URI and revision) are different targets. Hypothesis keys PDFs on `/ID` so copies share annotations [6]. A frozen edition needs no re-anchoring; the living source always does.
- **Do not copy:** Hypothesis's early-stop suffix check (the apparent bug above) [4]; Recogito's `conformsTo` for PDF fragments [16]; RFC 8118's `search=` (first match only) as an anchor [3].

## Open questions

1. RFC 8118 `viewrect`/`highlight`: is the origin top-left as the fetched text says, and do Acrobat, PDF.js and Chromium agree? This needs a test with real viewers.
2. Is there a published algorithm for the shortest unique substring covering an *interval* (rather than a position)? The derivation in section 4 is mine.
3. What context floor holds up best under OCR and extractor differences for *this* corpus? 32 characters is a convention with no stated rationale [7]. A small experiment (re-extract the same PDFs with two extractors, perturb the source, measure the anchoring rate per context size) would settle it.
4. Marshall's 1997 and 1998 papers were not opened; the dimension list is from secondary descriptions.
5. Should the clean title and the commentary be W3C bodies with custom purposes (as in the example) or plain extension fields? Either round-trips; the choice affects how other W3C tools display them.

## REFERENCES

1. W3C. [Web Annotation Data Model](https://www.w3.org/TR/annotation-model/). W3C Recommendation, 23 Feb 2017.
2. W3C. [Web Annotation Vocabulary](https://www.w3.org/TR/annotation-vocab/). W3C Recommendation, 23 Feb 2017.
3. Hardy M, et al. [RFC 8118: The application/pdf Media Type](https://www.rfc-editor.org/rfc/rfc8118.html). IETF, 2017 (obsoletes RFC 3778).
4. Hypothesis. [client/src/annotator/anchoring (match-quote.ts, html.ts, pdf.ts, types.ts)](https://github.com/hypothesis/client/tree/main/src/annotator/anchoring). BSD-2-Clause; main branch read 2026-12-04.
5. Hypothesis. [client/src/types/api.ts (PageSelector, ShapeSelector)](https://github.com/hypothesis/client/blob/main/src/types/api.ts).
6. Hypothesis. [client/src/annotator/integrations/pdf-metadata.ts (urn:x-pdf fingerprint)](https://github.com/hypothesis/client/blob/main/src/annotator/integrations/pdf-metadata.ts).
7. csillag. [Fuzzy Anchoring](https://web.hypothes.is/blog/fuzzy-anchoring/). Hypothesis blog, 22 Apr 2013.
8. Knight R. [approx-string-match](https://www.npmjs.com/package/approx-string-match). MIT (licence and version per the in-house prior-art report).
9. Apache Software Foundation. [Apache Annotator: describe-text-quote.ts](https://github.com/apache/incubator-annotator/blob/main/packages/selector/src/text/describe-text-quote.ts). Apache-2.0.
10. Phelps TA, Wilensky R. [Robust intra-document locations](https://doi.org/10.1016/S1389-1286(00)00043-8). Computer Networks 33(1–6):105–118, 2000 (WWW9).
11. Phelps TA, Wilensky R. [Robust Hyperlinks and Locations](https://dlib.org/dlib/july00/wilensky/07wilensky.html). D-Lib Magazine 6(7/8), 2000.
12. Brush AJB, Bargeron D, Gupta A, Cadiz JJ. [Robust Annotation Positioning in Digital Documents](https://www.microsoft.com/en-us/research/publication/robust-annotation-positioning-in-digital-documents/). CHI 2001:285–292; full text read from Microsoft Research technical report MSR-TR-2000-95.
13. Brush AJB, Bargeron D. [Robustly Anchoring Annotations Using Keywords](https://www.microsoft.com/en-us/research/?p=152574). MSR-TR-2001-107, 2001.
14. KNAW Humanities Cluster. [STAM: Stand-off Text Annotation Model](https://github.com/annotation/stam). KNAW Humanities Cluster / CLARIAH.
15. STAM. [STAM-Textvalidation extension](https://github.com/annotation/stam/blob/master/extensions/stam-textvalidation/README.md).
16. Recogito. [text-annotator-js: pdf-annotator README, get-quote-context.ts, w3c-pdf-format-adapter.ts](https://github.com/recogito/text-annotator-js/tree/main/packages/pdf-annotator). BSD-3-Clause.
17. Aturban M, Nelson ML, Weigle MC. [Quantifying Orphaned Annotations in Hypothes.is](https://arxiv.org/abs/1512.06195). arXiv:1512.06195, 2015.
18. Hypothesis. [What are Unanchored Annotations?](https://web.hypothes.is/help/what-are-unanchored-annotations/) Help article.
19. Adobe / ISO. [PDF 32000-1:2008 (public copy of ISO 32000-1)](https://opensource.adobe.com/dc-acrobat-sdk-docs/pdfstandards/PDF32000_2008.pdf): 12.5 Annotations (annotation subtypes, text-markup QuadPoints, NM, IRT), 14.4 File Identifiers, 14.8.2.3 Page Content Order, 14.8.2.2.3 incidental artifacts (soft hyphen).
20. PDF Association. [ISO 32000-2:2020 clause 12 errata (QuadPoints wording)](https://pdf-issues.pdfa.org/32000-2-2020/clause12.html).
21. PdfPig. [QuadPointsQuadrilateral (notes that Adobe's order differs from the specification)](https://docs.dndocs.com/n/PdfPig/0.1.8/api/UglyToad.PdfPig.Annotations.QuadPointsQuadrilateral.html).
22. PDF Association. [ISO 19444-1: XFDF](https://www.pdfa.org/resource/iso-19444-xfdf/).
23. WICG. [URL Fragment Text Directives (Text Fragments)](https://wicg.github.io/scroll-to-text-fragment/). Draft community group report.
24. pdfminer.six. [Converting a PDF file to text (layout analysis)](https://pdfminersix.readthedocs.io/en/latest/topic/converting_pdf_to_text.html).
25. pdfminer.six. [LAParams reference](https://pdfminersix.readthedocs.io/en/latest/reference/composable.html).
26. bonzai2carn. [The three-tier PDF extraction model: demystifying PDF.js](https://dev.to/bonzai2carn/the-three-tier-pdf-extraction-model-demystifying-pdfjs-52bc). DEV Community (secondary source).
27. Nagy G, Seth SC. [Hierarchical representation of optically scanned documents](https://digitalcommons.unl.edu/cseconfwork/292). Proc. 7th ICPR, 1984:347–349.
28. Ha J, Haralick RM, Phillips IT. [Recursive X-Y cut using bounding boxes of connected components](https://www.haralick.org/conferences/71280952.pdf). ICDAR 1995.
29. Wang Z, Xu Y, Cui L, Shang J, Wei F. [LayoutReader: Pre-training of Text and Layout for Reading Order Detection](https://arxiv.org/abs/2108.11591). EMNLP 2021.
30. Pei J, Wu WCH, Yeh MY. [On shortest unique substring queries](https://www2.cs.sfu.ca/~jpei/publications/Shortest%20Unique%20Substring%20Queries%20ICDE13.pdf). ICDE 2013:937–948.
31. Hu X, Pei J, Tao Y. [Shortest Unique Queries on Strings](https://www2.cs.sfu.ca/~jpei/publications/ShortestUniqueQueries_SPIRE14.pdf). SPIRE 2014, LNCS 8799.
32. İleri AM, Külekci MO, Xu B. [Shortest Unique Substring Query Revisited](https://arxiv.org/abs/1312.2738). CPM 2014.
33. Unicode Consortium. [UAX #15: Unicode Normalization Forms](https://unicode.org/reports/tr15/) (not re-read for this report).
34. W3C. [Media Fragments URI 1.0 (basic)](https://www.w3.org/TR/media-frags/) (spatial `xywh`, `percent:`; not re-read for this report).
35. IIIF. [Open Annotation extensions: ImageApiSelector, PointSelector](https://iiif.io/api/annex/openannotation/).
36. W3C. [PROV-O: The PROV Ontology](https://www.w3.org/TR/prov-o/). Recommendation, 2013.
37. Ciccarese P, Soiland-Reyes S. [PAV ontology 2.3](https://pav-ontology.github.io/pav/).
38. Marshall CC. [Toward an ecology of hypertext annotation](https://doi.org/10.1145/276627.276632). HYPERTEXT '98:40–49.
39. Marshall CC. [Annotation: from paper books to the digital library](https://typeset.io/papers/annotation-from-paper-books-to-the-digital-library-2f5ldry0p6). DL '97:131–140.
40. Shilman M, Wei Z. [Recognizing Freeform Digital Ink Annotations](https://doi.org/10.1007/978-3-540-28640-0_30). DAS 2004, LNCS 3163:322–331.
41. Shilman M, Wei Z, Bargeron D. [US7574048B2: Freeform digital ink annotation recognition](https://patents.google.com/patent/US7574048).
42. Bargeron D, Moscovich T. [Reflowing digital ink annotations](https://bibtex.github.io/CHI-2003-BargeronM.html). CHI 2003:385–393.
43. Bargeron DM. [US7526129B2: Lifting ink annotations from paper](https://patents.google.com/patent/US7526129). Microsoft, filed 2005.
44. Nakai T, Kise K, Iwamura M. [Use of Affine Invariants in Locally Likely Arrangement Hashing for Camera-Based Document Image Retrieval](https://doi.org/10.1007/11669487_48). DAS 2006, LNCS 3872:541–552.
45. Schmid A, Heckelbacher M, Wimmer R. [Separating handwritten annotations from printed text with infrared scanning](https://epub.uni-regensburg.de/53129/1/irscan_author-version.pdf). CHI 2022 (title paraphrased from the search result; full text not opened).
