# annoprint replica: design brief

*Written 2026-12-04 with the design-lead skill. This file is the app's design contract: the builder follows it, the design critic reviews against it, and a change of look is a change here first. Keep it to what was decided; delete a section that does not apply rather than leaving it vague.*

## 1. What it is, and for whom

- **Kind:** reader (document, article or score reader).
- **Who uses it, where:** the person who annotated a printed page (or someone they send it to), reading on a phone or tablet away from a desk, sometimes on a laptop.
- **Top three tasks:** 1. See where each annotation sits on the page. 2. Read one annotation: title, the handwriting as read, then the commentary. 3. Walk through them in order (next, previous). Everything else (layers, categories, downloads) is secondary and sits one tap deeper.
- **Mode:** expressive. **Personality in one word:** sophisticated.

## 2. Look and feel

- **Direction:** Editorial (`editorial`). A display serif, warm paper, ink, and rules in place of cards. Content is the interface.
- **Chosen by:** the lead's default for the reader kind (no one was present to pick from the gallery).
- **What makes it this app's and not the template's:** the annotation marks are drawn in ballpoint-blue "ink" over the warm paper, the way the pen sat on the printout; the handwriting as read is set in italics beside an ink rule. Categories (when a set has them) add their own colour, always paired with an underline style.
- **Default mode:** light (theme.css is `:root` light and `.dark` dark; a dark default puts `class="dark"` on `<html>`); the other mode ships too.

```yaml
# tokens as chosen (a record). theme.css is generated: design_kb.py css editorial --overrides design-overrides.json --out src/theme.css --force
# this app's own deltas go in design-overrides.json, never in theme.css by hand
direction: editorial
fonts: {heading: "Fraunces", body: "Source Serif 4", mono: "IBM Plex Mono", heading_weight: 700}
colour: {background: "#faf6ee", foreground: "#1c1a17", primary: "#1c1a17", accent: "#a83e1b"}
shape: {radius: "2px", border: "1px", shadow: "none"}
density: spacious
motion: "slow fades, 250-400 ms"
icons: {set: "lucide", stroke: 1.25}
```

## 3. Layout

- **Archetype:** Reader (`reader`). Phone: content from the top quarter, one row of controls, settings in a sheet. Wide: a centred measure of 65-75 characters, with an optional outline rail.
- **Screens:** one. The document pages (rendered from the embedded PDF) and the annotation list. Phone: pages full width, the list and a selected annotation in a bottom sheet. From 840 px: pages on the left, the list as a second pane on the right.
- **Chrome budget on a phone:** one bar, at most one chip or summary row; the controls end and the main content starts in the top 30% of a 390 by 844 screen (a reading screen: the top quarter, one row).
- **Breakpoints:** single pane under 600 px; labels appear beside icons and navigation moves to a rail from 600 px; a second pane from 840 px; prose capped at 65-75 characters.

## 4. Actions and icons

One row per user action. Tier 1 sits on the bar, tier 2 in the more menu, tier 3 in settings or an empty state.

| Action | Tier | Shown as | Icon | Name (accessible name and tooltip) |
|---|---|---|---|---|
| Show the annotation list (phone) | 1 | icon + count | `list` | Annotations |
| Layers and categories | 1 | icon | `layers` | Layers |
| Previous / next annotation | 1 (in the sheet and the pane) | icon | `chevron-left` / `chevron-right` | Previous annotation / Next annotation |
| Close the sheet | 1 (sheet) | icon | `x` | Close |
| Download the annotations (JSON) | 2 | icon + label, in the layers sheet | `download` | Download annotations |
| Open a related passage | inline | link + icon | `external-link` | the passage's label |

## 5. Information architecture

- **Navigation model:** a single screen; selecting an annotation is a hash route (`#A7`), so Back walks back through what was opened and a link can open one annotation.
- **Where each of the top three tasks starts:** 1. on load (highlights and numbers are on). 2. one tap on a highlight or a list row. 3. next/previous in the open annotation.

## 6. Interaction rules

The behaviour rules are `tw-frontend-ux` (feedback, Back, drafts, touch, controls). Record only what is specific here:

- **Empty, loading and error states** of the main screen: loading shows the page frames at their final size with "Rendering page N"; a set with no annotations says so in the list; a PDF that fails to render keeps the list usable and says why.
- **Selection, filtering, undo:** read-only page, nothing to undo; layers and category filters open in a sheet.

## 7. Components

- **Reused:** pdf.js (rendering), annoprint's own anchoring (a `#q=` passage link is found in the page text in the browser), lucide icons (inlined SVG). **New here:** the page overlay and the annotation pane; a static, data-baked page needs no framework (frontend skill: static site).

## 8. Do and do not

- Do: keep the page the hero; ink colour for marks, brand rust only for the selected annotation; rules between list rows, not cards.
- Do not: Cap the measure at 65-75 characters; controls stay small and quiet so the text leads.

## 9. Acceptance checks

Photograph the page at phone and desktop width, in light and dark, with the design probe and have the `design-critic` agent review the screenshots against this file.

- [ ] First content item within the top 30% of the phone screen; no horizontal overflow.
- [ ] Every icon-only control has a name; touch targets at least 44 px.
- [ ] Fonts and colours on screen are the ones in section 2 (no system-font fallback, no stray palette).
- [ ] At 1440 px the content uses the width as section 3 says.
- [ ] Every highlight is on the words it names (checked against the synthetic fixture), and tapping it opens that annotation.

## 10. Decisions

| Date | Decision | Why |
|---|---|---|
| 2026-12-04 | Direction `editorial`, layout `reader` | A document reader; the printed page is the content, so the chrome stays paper and ink. |
| 2026-12-04 | One typeface (Source Serif 4, embedded) instead of Fraunces + Source Serif | The page is one self-contained file read offline; a second face costs weight for headings that are a few words long. |
| 2026-12-05 | Chips sit in the page margin, pushed down the margin when crowded (29 px apart), never inwards; their tap areas are 44 px wide and 28 px tall, so neighbours never share one (pushing a full 44 px apart moved chips off the bottom of a dense page); a leader joins chip and mark when selected or hovered | Lanes stepping inwards covered printed words on a dense page (found in use and by the design critic). |
| 2026-12-05 | Selection is a ring on the chip and an inset rule on the highlight, not a fill swap; no category hue near the selection rust | A rust category made a selected mark look unselected, and white on the dark-mode rust failed contrast. |
| 2026-12-05 | A circled passage is drawn as a ring | The kind of pen mark is part of what the person did. |
| 2026-12-04 | Number chips are drawn 30×24 px with a larger tap area (`::before`; see the 2026-12-05 row for its size) | A larger chip would cover the printed words it labels; the probe measures the drawn box, so its 44 px finding on `.num` is expected. |
| 2026-12-04 | pdf.js legacy build in the page | The modern build of pdf.js 6 needs `Map.prototype.getOrInsertComputed`, which current Chromium and Safari lack. |
| 2026-12-04 | No pdf.js text layer in v1 | Highlights come from precomputed boxes; selectable text is a later addition. |
