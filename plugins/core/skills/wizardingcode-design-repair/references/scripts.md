# Scripts that are not Latin

Read first for a screen in Arabic, Persian, Urdu, Hebrew, Korean, Japanese or Chinese, or one that is to be. A rule here stands over the passes of `SKILL.md`. Most of what reads as generated on such a screen is a Latin screen with its words replaced.

The session reads none of these languages as a native reader does. It applies the rules below and says in the report that the words were checked by no native reader; this rule is the crew's own.

## Right to left

- **The root says the direction.** The document's root holds `dir="rtl"` and names the language in `lang`. Without the two the browser aligns to the left and picks the wrong fallback font.
- **Logical properties.** Margins, paddings, insets, alignment and corner radii are written with the start and end properties, so the layout turns with the direction. A physical left or right in such a screen is a defect.
- **The screen mirrors whole.** The sidebar and the mark stand on the right, a back arrow points right, and a progress bar, a slider and a stepper fill from the right. A container is never mirrored with a transform, which mirrors its text too.
- **Icons.** An icon that shows a direction or an order is mirrored: back and forward, a breadcrumb's chevron, undo and redo, send. An icon that shows an object or a sign known everywhere is not: media controls, a clock, a tick, a search glass, a mark.
- **Mixed runs.** A Latin word, a number, an address or code inside a right-to-left sentence is isolated with `<bdi>` or `unicode-bidi: isolate`, and a signed number in `<bdi dir="ltr">`, or its sign lands on the far side. A field for an email, an address, a phone number or a code stays `dir="ltr"` and aligns to the end.
- **One system of digits a screen**, Western or the script's own, never the two, and numbers formatted by `Intl.NumberFormat` with the locale.
- **Arabic type.** A family made for Arabic, with weights of its own, never a Latin family's fallback. Letter spacing is 0 at every size: tracking pulls joined letters apart. No italic. Body line height of 1.6 to 1.8 and headings of 1.3 to 1.4, since marks stand above and below the line. Short interface text is not justified.
- **Hebrew type and words.** A headline's line height is 1.15 to 1.25, since final letters fall under the baseline. A button or a label is a noun or an infinitive, which needs no gender.
- **Quoted scripture** is copied exactly, with its marks, from a source the person names, never shortened inside a verse and never written by the session. No gradient, outline, glow or motion is put on it.

## Korean, Japanese and Chinese

- **A family made for the script**, with weights of its own, and a check that the web font loads: a fall back to the system's font changes weight and width from line to line.
- **`lang` on the root**: Han characters are shared by the three languages; from `lang` the browser picks their shapes and its line breaking.
- **Weights.** Headings of 600 to 700 are normal, since dense strokes at 500 barely part from body text at 400; three weights at most. No italic: the browser slants the glyphs.
- **Body line height of 1.5 to 1.7** and letter spacing of 0 on body and small text.
- **Line breaking.** Korean text wraps at word boundaries: `word-break: keep-all`, with `overflow-wrap: anywhere` for a long address or number. Japanese and Chinese text wraps at any character: `line-break: strict`.
- **Punctuation of one system a screen**, the script's full-width marks or Latin marks, never mixed. A full sentence keeps its closing mark, also in a caption; a label, a button and a title have none.

---

Distilled, with changes, from the `rtl.md` and `cjk.md` references of unslop by Damir Sokolovsky (@heydamir), https://github.com/heydamir/unslop, CC BY 4.0. This credit stays in copies and adaptations.
