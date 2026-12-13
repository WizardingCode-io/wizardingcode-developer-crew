# Plan

Standard route: list the tasks in the conversation. Full route: write `.crew/work/<id>/plan.md`.

A skill these pages name (`wizardingcode-…`) is a file outside Claude's listing: `crew skill <name>` prints its path; read it there (ADR 0036).

On the full route `wizardingcode-spec-review` reads the plan with no context, so it leaves zero choices to the implementer: every file marked `Create`, `Modify` or `Delete`, with what changes and why, the test cases, and no implementation code (`wizardingcode-spec-draft`).

Each task names the criterion it serves and ends with something the engine can check:

```markdown
# Plan: <title>

1. AC-1: write the failing test for the discount in `tests/cart.test.ts`; red run.
2. AC-1: subtract the discount in `src/cart/total.ts`; green run.
3. AC-2: ...
4. Gates: `crew gate run <id>`.
```

Before the gates line the plan lists up to five inputs or failures that the spec implies and that no task's test covers, the likeliest first, each with the task whose test will cover it: the program must still hold on an input its spec never mentions. Provenance (ADR 0017): this list distils Superpowers 6.4.1's skill `writing-plans` (MIT, Jesse Vincent, `eafe962`), in the crew's words; `docs/sources/ledger.json` has its row.

Keep tasks small enough that each has its own red and green. Then `crew phase <id> next` to enter the build phase.

An interface item has the capture spec as a task of the plan: `tests/e2e/<page>.crew.spec.ts`, one `capture()` per declared state and viewport and one `captureMotion()` per interaction of the thesis, written red first like any test (the e2e gate runs it and grades its evidence); more than three pages make one todo per page.

## The todo loop

A request in several parts done in this checkout, one after the other, is one item with a todo per part, never an item per part: each part is a line of the plan and runs the loop below; a separate item is for a part the user wants proven and delivered on its own. An item started with `--part` per part ties each todo to its part with `crew task <id> note T-n --part P-k` (the todo's text is the part's when neither `--text` nor the plan names it), and the verdict waits for each part's todo to be gated and briefed; a part's todo is noted inline, in this checkout, never opened for an implementer (`crew task open` takes no part).

Each todo of the plan ends with its own gate and its brief (SP7 §8.1). A handed-out task, after its merge: `crew task <id> gate T-n`, then `crew task <id> brief T-n`. A todo you do inline, after its commit: `crew task <id> note T-n --criteria AC-k --scope <path>[,<path>]` once (the text comes from `plan.md`'s line `n.`, or `--text "<todo>"`), then the same two commands. The gate runs the deterministic gates on the files the todo touched (the merge commit's diff, or the declared scope), never the secrets scan (the item's gate run covers the whole change); the test command is narrowed where the profile has a scoped template (detected for vitest, jest and pytest; set with `crew profile set testScoped "<cmd with {files}>" [--target <path>]` otherwise). Two failing rounds wait for a person (`team.maxGateRounds`; `crew continue <id> gate T-n` is the user's). When the todo's files ask for a judgement gate (an interface file: ui-ux; a risk path: security), the gate prints it and cuts the todo's inputs under review/T-n/; launch exactly those reviewers and the judge as for the item and record with crew judgement <id> record --task T-n --ruling <file>; the todo is gated only when every planned judgement is proven. The brief says what changed, what was proven and what is left; the leads read the briefs at delivery. A handed-out task that will not be merged (its implementer did not start, or the plan dropped it) is removed with `crew task <id> drop T-n`, never by hand: its worktree, its branch and its record go and its message is refused; it is the user's decision, and a merged task, an inline todo or one whose implementer still runs is refused.

## Tasks for implementers

A task whose files are disjoint from the rest of the plan may go to an implementer: a headless session in a worktree on its own branch, running the method on the task as its own item (`references/mail.md`). A task is handed out from a commit: commit before you open one, since the child branches from HEAD and the engine refuses `crew task <id> open` while watched files are uncommitted. Then `crew task <id> open T-n --criteria AC-k,AC-m` (the text comes from `plan.md`'s line `n.`, or `--text "<task>"`). Up to `mail.maxConcurrent` tasks at once; pick the ones whose files do not touch. `crew task <id> list` shows each task's message status, child and verdict. A lead waiting for a task's reply runs `crew await <id> mail <message id>` once; `await user` is for a decision only a person can make. A reply that says proven: `crew task <id> merge T-n` (refused for an unproven child; `--force` is the user's decision, recorded as such), then your own `crew gate run <id>` proves the merged tree and the judgement gates see the whole diff. The report's "Tasks" section lists each task, its child and the child's report.
