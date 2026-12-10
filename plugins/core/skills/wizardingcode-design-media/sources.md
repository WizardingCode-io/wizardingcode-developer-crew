# Sources

The address is provenance: it is recorded with a choice and never opened by a session that reads this skill.

- https://github.com/Felpborges/pipeline-de-sites · `pipeline-de-sites`, two skills by Felipe Borges; this skill takes from the first, `gerar-imagem` · MIT, read in the repository's own `LICENSE` · read whole at commit `5923f6e` on 2026-12-10: the README, both skills, their eight references, the scroll script and the five Python scripts.

## How it entered

- By the user's yes of 2026-12-10, in item 2026-12-10-006. The source is under MIT, so decision 5 of ADR 0017 lets it in as it stands and no exception is made.
- The rules are restated in the crew's own words, in English, from a source in Portuguese. No sentence is translated line by line, and no file, prompt or command of the source is copied.
- The engine of `references/clip.md` is the crew's own code, written for this skill. It does what the source's scroll script does, by the same arithmetic of a clip's place on the screen; the source's script is not copied.
- What the scripts do, as read: none opens a network address. One runs another product's extractor through `node`, and one runs `ffprobe`. Nothing of the source was run or installed.

## What was taken

Eighteen rules, each with a row in `docs/sources/ledger.json`: the media list before any generation; a tool that takes reference pictures for a recurring character; the cast sheet first and the model sheet second; every scene made against both sheets; a flat ground asked three ways; whole figures asked for; the ratio in the request and never by a crop; a clip's camera still; a clip that ends where it began; small motion and one subject; a section's clip that never plays by itself; every frame a keyframe for a section's clip; the clip's budgets; a piece at its slot's ratio and never stretched; a new picture joining the page's reveal as its neighbours; an inventory of every piece with its prompt; sound off and a cheaper variant first; the user's own footage on the same path.

## Numbers that are the source's

Each is a starting point, tuned on its maker's sites and not measured by the crew: the budgets of `references/clip.md` (2 to 4 seconds, 24 frames a second, 1280 wide, under 900 KB, one or two clips a page, with their ceilings); the quality of 26 and the keyframe on every frame; 200 KB for a picture of the content and 400 KB for a first screen's scene.

## What was not taken

- Its bridge to another product's canvas (`ler_design.py`) and its two prompts written for that product.
- Its inventory script and the HTML page it writes: the inventory here is a Markdown file a session writes, and it does not ship.
- Its scroll script as code.
- Its named vendor, its models and its snapshot of a catalogue: a session finds what it has.
- Its rule that no video on a page ever plays by itself. `wizardingcode-design-build` allows one moving picture that can be paused, and that stands; the source's rule is taken for the clip of `references/clip.md` alone.
- Its single yes for a whole job's count of generations: here every paid generation has its own.
- Its raster at twice its slot: step 9 of `wizardingcode-design-build` stands.

## What is the crew's own

- The section "What stays the user's": the rules of `wizardingcode-design-film`, written here in full because a page with no film never reads that skill.
- The account a tool is signed in to kept out of the inventory.
- The inventory and the masters in `raw/`, out of commits and out of the shipped folder.
- The engine's guard for a clip of no height on a screen of no height, and its self-check's last two steps.
