# Analyse

An issue only (a `fix`, or an answered `kind: issue`), on every route, right after Recognize. Goal: know where the defect came from before deciding how to fix it, so that a fix never creates (rule 11).

## 1. The origin, from the records

`crew analyse <id> --paths <the files the defect touches, comma-separated>` writes `analysis/origin.json` (engine-owned) and prints its size: `analysis/origin.json: 3 commits, 1 item (2026-10-18-004-…: roles review-code-quality, judge; tasks T-1)`. For each path: the newest twenty commits that touched it (`sha`, `at`, `author`), the lines `git blame` still attributes to each at HEAD (`lines`, 0 for a commit a rewrite replaced) and the items whose artifacts the commit carried (`items`, the `.crew/work/<id>/` folders it touched); then each item summarised from the records at HEAD (`title`, `kind`, `roles`, `tasks`, `decisions`, `mail`), or its id alone when the folder is gone. A path must be a tracked file (not a folder, not a pattern); an unknown one is refused and nothing is written. Outside git the file is empty with `note: "no git repository"`, the command says so, and the guard asks for the document alone. `crew status` prints `analysis: <size>` while the item is in this phase; the report's `## Analysis` section lists the paths and the items. An origin older than twenty commits, or code committed before the crew (`items: []`), is read by hand from `git log` and said in the document as outside the records.

The same command reads the knowledge base (rule 17): a root cause the base holds on one of the paths is printed as `known root causes: K-4 "<title>" (src/accounts.mjs)` and written into `origin.json`, and `knowledge.md` is rewritten with the base's hits on the request and the paths (read it before the document). A known root cause is cited in `analysis.md` as `[K:K-4]` with what this fix does differently, or contradicted on record with `crew knowledge contradict K-4 --reason "<why>" --item <id>` (this item, in this project); the guard out of this phase refuses `crew phase <id> next` while it is neither.

## Finding the cause

Before the document, while the cause is not yet seen:

- In a flow of several components, log what enters and what leaves each boundary and run it once, to see which component breaks before reading any of them. The limit is the crew's own: the log names a credential by its variable's name and never prints its value, masks or leaves out personal data, runs in the project's local or test environment only, and is removed before the commit.
- Set the broken code beside code of the same project that does the same thing and works, and list every difference between the two, the slight ones too.
- Failures that may share a cause are investigated together first; only those shown to be independent are handed out in parallel.
- After three fixes that did not hold, stop: before a fourth, take the design to the person as a doubt (rule 5 of the skill page), since the fault may lie in the design and not in the last fix.

Provenance (ADR 0017): the four rules distil Superpowers 6.4.1's skills `systematic-debugging` and `dispatching-parallel-agents` (MIT, Jesse Vincent, `eafe962`), in the crew's words; the limit on the log is the crew's own; `docs/sources/ledger.json` has a row per rule.

## 2. The document

Write `.crew/work/<id>/analysis.md` with three sections, "none" where there is nothing:

- `## Origin`: which item, which agent or task, under which decisions the lines were written (from `origin.json`); "outside the records" when the code predates the crew.
- `## Cause`: what is wrong and why, in a paragraph a reviewer can check against the code.
- `## Blast radius`: what else reads the same code or data, and what the fix must not break.

One screen on the fast route. Then `crew phase <id> next`: the engine reads the three headings and the origin file.

## 3. The criteria of a fix

Before build an issue needs both: the regression test as a behaviour criterion (`crew criteria <id> add "<the behaviour the defect broke>"`, red first) and what works kept as a preserve criterion (`crew criteria <id> add "<what stays green>" --kind preserve`, proven with `tdd after` once the fix is in). The engine records the before itself when the criterion is created, while the tree stands at the item's base, and says so (`before recorded for AC-n`); a line `no baseline recorded` gives the reason and the command to run before the first edit. The engine refuses build without them, and the root cause goes to the knowledge base at Learn (SP4).
