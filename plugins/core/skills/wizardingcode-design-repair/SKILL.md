---
name: wizardingcode-design-repair
description: "Repairs a screen that exists and reads as generated: an audit of its signs, a decision of how much to change, then five passes in a fixed order, the product's features and content kept."
disable-model-invocation: true
---

# Design repair

## When

A change to a screen that already exists, an app screen, a dashboard or a page, where the person asks to polish it, clean it up or redesign it, or where the audit of step 2 finds signs. A new site starts at `wizardingcode-design-brief` and does not read this skill. A screen in Arabic, Persian, Urdu, Hebrew, Korean, Japanese or Chinese reads `references/scripts.md` first, and its rules stand over the passes.

## Inputs

The files that render the screen, a capture of it as rendered, `DESIGN.md` and `design/direction.md` where the project has them, and the brand's own assets.

## Steps

1. **The screen as rendered.** Take a capture with the project's e2e command or its capture spec before reading the code: the screen is judged as a person sees it, and the code says only where a sign lives.
2. **The audit.** Write `design/repair.md`: one line a sign, with the file and the place that holds it, under eight groups: surfaces, type, icons, spacing, words, parts, pictures, motion. A sign is a default nobody chose. A choice the direction or the brand made is no sign, whatever a list says of it.
3. **How much to change.** From the audit, say one of three sizes to the person, with the audit, before any edit:
   - Signs in most groups: every pass of step 5.
   - A few signs on a screen that is otherwise designed: only the lines of the audit are fixed. The palette, the type, the layout and the picture stay, and a larger idea is written as a suggestion and not built.
   - No sign: say so. At most three small refinements, each with its exact value, applied only at the person's yes. A good screen is never changed to make it different.
4. **The direction, before any pass.** Where the project has `design/direction.md`, it stands. Where it has none and every pass is owed, write five lines in `design/repair.md`, each taken from what the screen says the product does: the product and its user in one sentence; two or three concrete words of character, never a word every template claims, such as clean, modern, minimal or premium; the place or the material the product belongs to, which tints the neutrals and gives the accent; one or two places of the screen that carry rich colour and detail; one small detail no other product would carry, kept to one place. Show the five lines and wait for the person's answer, since a direction changed later undoes every pass. With nobody present the lines are recorded as an assumption; this rule is the crew's own. A real mark, colour or typeface of the brand is kept and the direction is built around it.
5. **The passes.** Five, in this order, each finished over the whole screen before the next starts, each change under `crew tdd`.
   - **Rhythm first**, because every later choice reads differently once the spacing is right. Every margin, padding and gap is a step of the system's scale. Things of one kind have one size: the rows of a list one height and one gap, the cards of a row one padding. A group's inner gaps are smaller than the gaps between groups. Icons stand in one column, every label begins on one vertical line, figures align to the end of their column. An app's navigation is its densest part: rows of 32 to 36 px with 2 to 4 px between them, and a section's label nearer to the items it names than to the group above. The sidebar is measured once the pass ends.
   - **Surfaces.** One neutral ramp gives the background, the raised surfaces, the borders and the text, tinted faintly toward the direction's material. In an app the surfaces stay grey and the content carries the colour. Text has three roles and no more. The chrome has one accent, on the main action, on what is selected or on the one figure that matters. A border is a hairline of the text colour at low opacity. On a dark theme depth comes from steps of surface and not from shadows. No gradient runs from one hue to another, and no text or shadow is coloured to glow.
   - **Words, then type**: the length of a headline decides its size and its place. A headline says what the product does and for whom, from facts already on the page. A title names the page or the period and never greets. A change is written with what it is compared to, as in `+12% vs last month`. A claim nobody can check is asked about, then made specific or removed. Sample data is plausible. A label, a button and a caption end with no full stop. Then one interface family and at most one partner, hierarchy from size and colour before weight, small text with no negative tracking, and figures tabular and in one format over the screen.
   - **Parts.** Icons come from one set, the project's, at one size and one stroke, in the colour of their text role, each in a box of one width so labels align; no emoji stands for an icon. An inner radius is the outer radius less the padding between the two, and never under 4 px. A count is quiet text and a keyboard shortcut a small keycap. A stat card is a label, a figure and its change: no small chart is added to fill it. One chart is the main one and plainly the largest; any other block of data is of another kind, a ranked list or a short table. A chart has one accent, on the thing that matters, and neutral steps for the rest; several hues only where series must be told apart. Equal cards side by side, alike in content, look like a template, so the grid has widths that differ. An active state is a step of surface, and keyboard focus has a ring a person can see.
   - **Pictures and motion last**: they are fitted to a screen that works with neither. Decoration that says nothing of the product goes, and no new decoration takes its place. An app screen's rich places come from the product, a chart drawn with care, its figures, its real content; a generated picture is `wizardingcode-design-media`'s, with its yes for each paid generation. Motion that loops on a thing that is not live goes. A transition names its properties and never all of them, and no property of layout is animated. The values are `wizardingcode-frontend-motion`'s.
6. **The check.** Capture again and read the audit line by line: a line still true is fixed. Then put another product's name on the screen in thought. If the screen still fits, the direction is pushed harder in the words, the picture and the one detail.
7. **The report.** The size chosen, the direction, a few lines a pass, each claim asked about and each suggestion not built.

## What stays

The product's name, its features, its content and the order of its sections. Nothing is invented: no feature, no claim, no figure. An app keeps an app's proportions, a shell that fills the viewport with a sidebar 240 to 280 px wide, and is never shrunk into a narrow centred column.

## What the repair is not

- It is no gate and proves nothing. `crew gate run` and the reviewers are owed after it as before.
- A list of signs is a hypothesis. No study read measures that a screen without them is preferred, and an exclusion with no direction moves a model to its next default: step 4 comes before step 5 for that reason.
- Where the source's values and the crew's standard differ, the crew's stand: body text of 16 px or more where the source gives 14 to 15, the project's icon set where the source names one by default, and a monospace label only where the direction asks for it.
- It records no video, saves no live site and offers no paid service.

## Output

`design/repair.md`, with the audit, the size, the direction and the report, and the screen as the last pass left it.

## Done when

Every line of the audit is fixed or said to the person as left, with why, and the name test of step 6 is answered. Then `crew gate run <id>`.

## Provenance

The method and most rules are distilled, with changes, from unslop by Damir Sokolovsky (@heydamir), https://github.com/heydamir/unslop, under CC BY 4.0 (https://creativecommons.org/licenses/by/4.0/). The rules are restated in the crew's words and regrouped, and `sources.md` beside this file says what was taken, what was not and what is the crew's own.
