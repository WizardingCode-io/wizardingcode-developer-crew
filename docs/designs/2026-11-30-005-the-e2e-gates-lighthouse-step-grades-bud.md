# Spec: budgets in the e2e gate's Lighthouse step

## Problem

Since item 2026-11-30-004, the e2e gate's Lighthouse step (`packages/engine/src/lighthouse.ts`) has run Lighthouse five times per page on mobile. It grades each page's median LCP, CLS and TBT: the median of the five runs, taken for each metric on its own. The user's decision of 2026-11-30 asks for budgets on JavaScript, images and fonts as well, but only where the project sets them, because no source gives a value that a gate could adopt (research item 2026-11-30-002, K-175).

In plain words: a project should be able to say "my pages may not send more than N kilobytes of scripts, images or fonts", and the gate should fail when a page sends more. Today there is no place to say this. A page can triple its JavaScript and pass the gate as long as its three timing metrics stay under their limits. This matters to the people who own a project's frontend and set its performance limits.

The bytes are in the reports the step already reads. A real Lighthouse 13.6.0 report, run with the step's flags, holds them at `audits["resource-summary"].details.items`: one row per `resourceType`, with its `transferSize`. That report has a row for `script`, `image` and `font`, and a type with no request has a row of 0 bytes. The evidence is `probes/report-13.6.0-cut.json`, which is the real report cut to the keys the step reads, each at its original path. Only 13.6.0 is known to carry the audit; the step does not check the version of a project's own Lighthouse command.

## Goals and Non-Goals

Goals:

- A person sets a budget per type in KiB with `crew profile set budgets.<script|image|font> <KiB>`, and removes it with `none`. `crew profile` prints the budgets, and `crew detect` keeps them.
- Each counted run records the transfer bytes of the three types, and each page records the median of each type.
- A median above a set budget is an offence that fails the e2e run.
- With no budget set, the step's lines and offences are exactly those of item 2026-11-30-004.

Non-goals:

- Budgets per page or per URL pattern: one budget per type covers every audited page.
- Separating first-party bytes from third-party bytes.
- Types other than the three (stylesheet, document, total, third-party).
- A value proposed by detection.
- Checking a project's own Lighthouse command against version 13.6.0.
- The chrome-devtools audit's `performance` advisory (`packages/engine/src/devtools.ts`). That CLI's audit excludes performance (K-175), so the line never has a value on a real run. It is a separate leftover of item 2026-11-30-004.

## Open Questions

None. The user's decision of 2026-11-30 settles when a budget is graded.

## Critical User Journeys

1. **Pick a value.**
   - Given: a profile with `browser.lighthouse` confirmed and `environment.url` set, and no budget.
   - When: the e2e gate runs.
   - Then: `review/ui/audit/performance.json` holds each page's `transfer.median`. The person reads it and chooses a budget above it. The figure is measured against the build that `environment.url` serves, so a dev server's figure is not production's.
2. **Set a budget and fail on it.**
   - Given: the same profile.
   - When: the person says yes to a script budget of 300 KiB, the session runs `crew profile set budgets.script 300`, and a page's median script transfer is 412.3 KiB.
   - Then: the e2e run fails with `performance: script transfer 412.3 KiB on <url> (median of 5, budget 300 KiB)`. The line comes after that page's LCP, CLS and TBT offences. `performance.json` holds `budgets: { "script": 300 }`.
3. **Under budget.**
   - Given: a script budget of 300 KiB.
   - When: the median is 307200 bytes (exactly 300 KiB) or less.
   - Then: there is no budget offence.
4. **No budget.**
   - Given: a profile with no `budgets`.
   - When: the e2e run runs.
   - Then: the lines and offences are those of item 2026-11-30-004, whatever the bytes, and `performance.json` holds `budgets: null`.
5. **Bytes missing.**
   - Given: a script budget.
   - When: the third run's report has no `resource-summary`.
   - Then: the page still gets its LCP, CLS and TBT medians. It gets one advisory, `performance: transfer not measured on <url> (script, run 3: no resource-summary)`, and no budget offence.
6. **Remove a budget.**
   - Given: a profile with `budgets: { script: 300 }`.
   - When: the session runs `crew profile set budgets.script none`.
   - Then: the budget is removed, and the block is removed with it when it is left empty. The same command on a type with no budget is refused with `budgets.script is not set`.
7. **Refusal.**
   - Given: any profile.
   - When: the value is `300KiB`, `0`, `-1`, `Infinity` or `1048577`, or the key is `budgets.css`.
   - Then: the command is refused with `usage: crew profile set budgets.script|budgets.image|budgets.font <KiB above 0, at most 1048576>|none (transfer bytes, KiB = 1024 bytes)`.

## Proposed architecture

### Where the budget lives

The budget is a top-level block, `profile.budgets?: { script?: number; image?: number; font?: number }`, in KiB. It sits beside `ui`, not inside `browser`.

`browser` holds commands only. Three helpers walk its two command keys alone and drop anything else:

- `browserBlock` (`profile.ts:25`);
- `mergeBrowser` (`detect/index.ts:303`);
- the loop of `confirm browser` (`cli.ts:4911`).

Inside `browser`, a budget would be lost at every load and every detect.

`detectProfile` keeps the `budgets` block with one line, as it keeps `ui` (`detect/index.ts:257`). `loadProfile` keeps only the keys that have the expected shape: one of the three types, holding a finite number above 0 and at most 1048576. It drops any other key, and drops the block when nothing is left.

### Departures from the concept brief

D-1 to D-4 and D-7 of `concepts_brief.md` hold. Two decisions changed after the review:

- **D-5.** The advisory names each type's own first run and cause (`(<type>, run <k>: <cause>; …)`), not one run and cause for all types, and comes before the score line (AC-17).
- **D-6.** The bytes live in a separate `transfer` field on each page, not inside each run's and each median's values, so the record shapes and tests of item 2026-11-30-004 stay unchanged.

### One table of types

`types.ts` declares `BudgetType` and `Budgets` beside `GateCommand`. `lighthouse.ts` holds the value table `BUDGET_TYPES`. The CLI's key check, the loader, the report reader, the medians and the lines all read that one table.

### Setting a budget

`crew profile set budgets.<type> <KiB|none>` refuses:

- a key outside the table;
- a value that is not a decimal number above 0 and at most 1048576, or `none`;
- `none` on a type with no budget.

The command records a decision, as `crew profile unset` does, because raising or removing a budget loosens a gate. The `browser.` and `ui.` branches record none. `crew profile` prints `budgets: script 300 KiB, image 1000 KiB` after the `ui` line.

### Reading the bytes

- The bytes are read from `audits["resource-summary"].details.items`.
- When `items` is not an array, every type is null with the cause `no resource-summary`.
- Otherwise, each type's bytes are the `transferSize` of the item whose `resourceType` is that type. The value counts when it is a finite number of 0 or more; when it is not, the type is null with the cause `no <type> bytes`.
- An item that is not an object is skipped.
- The bytes never decide whether a run counts toward LCP, CLS and TBT.
- Each page gains `transfer: { runs, median, missing }`, apart from the values of item 2026-11-30-004:
  - `runs` holds each counted run's bytes per type.
  - `median` holds each type's median over the five runs, using the same `middle` helper as the other medians. A type's median is null when any run lacks it, and `median` is null when the page has fewer than five runs.
  - `missing` holds, per type, the first run (1-based) that lacked it and the cause.

### Grading

- For a page with a median, after its TBT check, each budgeted type is checked.
- When the median is a number above `budget × 1024` bytes, the offence is `performance: <type> transfer <KiB to one decimal> KiB on <url> (median of 5, budget <b> KiB)`.
- The budgeted types whose median is null give one advisory per page, placed before the page's `performance: score … (median of 5)` advisory: `performance: transfer not measured on <url> (<type>, run <k>: <cause>; …)`. Each type's run and cause are its own.
- A type with no budget never gives a line.
- With no budgets, nothing is added.
- Budgets that the step cannot grade are said, never passed in silence (AC-18):
  - When the step stops `not captured` (no command, a command only proposed, no `environment.url`, or a failed e2e command) and budgets are set, its lines gain `performance: budgets not graded (<the stop's reason>)`.
  - A page with no median, for example one skipped for time, gets its existing advisory with `; budgets not graded` added inside the parentheses: `performance: not captured on <url> (<reason>; budgets not graded)`.
  - `crew profile set budgets.<type> <KiB>` adds `; not graded until browser.lighthouse is confirmed and environment.url is set` to its reply when either is missing.
- `performance.json` gains `budgets`: the profile's block, or null. It is written the same way on every path: the captured record, an early stop, and the step's catch.

### Alternatives considered

- **Budgets inside `profile.browser`.** Rejected: three helpers built for commands would drop them.
- **Bytes as advisory lines only.** Rejected: the user decided on 2026-11-30 that a budget the project sets is graded.
- **Lighthouse's own budgets (`--budget-path`, `performance-budget`).** Rejected: they were removed in Lighthouse 12.0.0 (K-175).
- **A budget that is set but not measured as an offence.** Rejected: an unmeasured LCP on a page is an advisory in item 2026-11-30-004, and the budget follows the same rule. The advisory names the cause, and AC-14 catches a renamed audit.
- **`crew profile unset budgets.<type>`.** Rejected in favour of `set … none`: `unset` removes a gate from a target and takes `--target` and `--stack`, and a budget has neither.
- **Rounding before comparing.** Rejected: the comparison is in bytes, and the line prints one decimal. An overrun of less than 0.05 KiB (51 bytes) prints the budget's own figure, such as `300.0 KiB … budget 300 KiB`. The line still fails, and `performance.json` holds the exact bytes.

## Acceptance criteria

The criteria are in `work.json`:

| Criterion | What it covers |
| :- | :- |
| AC-8 | setting, removing and printing a budget, and the refusals |
| AC-16 | the bytes per run, the medians, the record's `budgets` (supersedes AC-9) |
| AC-10 | the offence, and the e2e run failing on it |
| AC-11 | no budget, no change |
| AC-17 | the advisory, with each type's own run and cause (supersedes AC-12) |
| AC-13 | the loader and detection keep the block |
| AC-14 | the path and rows of a real 13.6.0 report |
| AC-15 | the real run (observed) |
| AC-18 | budgets the step cannot grade are said |

## Risks and mitigations

- **A later Lighthouse renames or moves `resource-summary`.** AC-14 pins the engine's reader to the 13.6.0 shape: a real report cut to its original paths, so a change to the reader fails the test. It cannot see a project's newer Lighthouse, and checking that version is a non-goal. With a newer Lighthouse that moves the audit, no test fails and no gate fails: every budget turns into the advisory `transfer not measured … no resource-summary`, which is the only signal.
- **The bytes are not all the project's own.** They are compressed bytes over the network on Lighthouse's first mobile load, from every origin. Third-party bytes count, lazy-loaded images do not, and a dev server's bytes are not production's. The line says `transfer`, journey 1 says what the figure is measured against, and the delivery notes repeat it. Splitting first-party bytes out is a non-goal.
- **A wrong budget.** It is raised or removed with one command at the person's yes (journey 6).
- **Downgrade.** An engine older than this item keeps the unknown key when it loads the profile, but its `crew detect` rebuilds the profile without the key. The budgets are then set again with one command. This is accepted (D-7).
- **Rollback.** Revert the commit. A profile holding `budgets` loads on the reverted engine, which ignores the key.

## Non-Functional Requirements

There are no new Lighthouse runs and no new caps. The bytes come from the reports the step already reads, under the existing caps of 90 s per run, 600 s for the step and 8 MiB per report.

Cost and time: one session's build. Five source files change, and two test files plus a fixture are written. There is no new dependency, service or billed resource. The one real run (AC-15) takes about 50 s.

## Out of scope

Everything listed under Non-goals.

# Plan: budgets in the e2e gate's Lighthouse step

Every criterion starts with its test seen failing. Every new test is named `2026-11-30-005 AC-n: …`, and each record uses that prefix:

```
crew tdd red <id> AC-n -- bun test packages/engine/tests/<file> -t "2026-11-30-005 AC-n"
```

After the code lands, the same command is recorded green: `crew tdd green <id> AC-n -- bun test packages/engine/tests/<file> -t "2026-11-30-005 AC-n"`.

The criteria are AC-8, AC-10, AC-11, AC-13 to AC-18. AC-9 is superseded by AC-16 and AC-12 by AC-17, so no record names either. Run `bun run check` at the end.

## Files

| File | Change |
| :- | :- |
| `packages/engine/src/types.ts` | Modify: `BudgetType`, `Budgets`, `Profile.budgets` |
| `packages/engine/src/lighthouse.ts` | Modify: the table, the bytes, `transfer`, grading, the record |
| `packages/engine/src/profile.ts` | Modify: `budgetsBlock` in `loadProfile` |
| `packages/engine/src/detect/index.ts` | Modify: keep `budgets` |
| `packages/engine/src/cli.ts` | Modify: the `budgets.` branch, the view line, a HELP line |
| `packages/engine/tests/lighthouse.test.ts` | Modify: the fake's modes, the `record` type, `e2eWithBoth`'s options, the new tests |
| `packages/engine/tests/cli.test.ts` | Modify: the AC-8 test |
| `packages/engine/tests/fixtures/lighthouse/report-13.6.0.json` | Create: a copy of the item's `probes/report-13.6.0-cut.json`, a real 13.6.0 report cut to its three metric audits, `resource-summary` and the performance score, every key at its original path |
| `packages/engine/tests/fixtures/lighthouse/resource-summary-13.6.0.json` | Delete: the untracked excerpt the review found does not pin the path |
| `plugins/core/dist/crew.mjs` | Modify: rebuilt by `bun run build` |
| `.crew/work/<id>/probes/ac-15-site/` | Exists (made in the spec phase): `index.html` (`<link rel=stylesheet href=s.css>`, `<h1>`, `<img src=a.svg alt=a>`, `<script src=a.js>`), `a.js` (`console.log(1)`), `s.css` (`h1{color:red}`), `a.svg` (a 10 by 10 empty SVG): the page of the 13.6.0 probe of 2026-11-30T13:58:58Z |
| `.crew/work/<id>/probes/ac-15-observe.ts` | Create |
| `.crew/work/<id>/probes/ac-15-real-lighthouse.txt` | Create: its output |

## Phase 1: the type and the loader (AC-13; the helpers are first covered by AC-13's loader test)

- **`types.ts`.** Right after `GateCommand` (line 152), declare `export type BudgetType = "script" | "image" | "font"` and `export type Budgets = Partial<Record<BudgetType, number>>`. Add `budgets?: Budgets` to `Profile`, after `ui`, with a doc comment naming item 2026-11-30-005 and the unit (KiB, 1024 bytes of transfer).
- **`lighthouse.ts`.** Import the two types from `./types.ts` (no re-export). Export:
  - `export const BUDGET_TYPES: readonly BudgetType[] = ["script", "image", "font"]`
  - `export const BUDGET_MAX_KIB = 1048576`
  - `export function validBudget(n: unknown): n is number`, true for a finite number above 0 and at most `BUDGET_MAX_KIB`.
- **`profile.ts`.** `loadProfile`: when `"budgets" in read.data`, call `budgetsBlock(read.data.budgets)`. The function reads the value as `(value as Record<string, unknown> | null)?.[type]` per type, as `browserBlock` does, so a non-object, null or array gives no key. It keeps each type whose value passes `validBudget`. An empty result deletes `budgets`.
- **`detect/index.ts`.** After the `ui` line at 257, add `...(previous?.budgets ? { budgets: previous.budgets } : {})`.
- **Tests, in `lighthouse.test.ts`.** Both are `2026-11-30-005 AC-13: …`:
  - `mergeProfile(previousWithBudgets, [], null, null).budgets` equals `{ script: 300 }`.
  - Through `saveProfile` and `loadProfile`, two saves:
    - `{ script: 0, css: 5, image: 10 }` loads as `{ image: 10 }`;
    - `{ script: -1 }` loads with no `budgets` key.

## Phase 2: the CLI (AC-8)

**`cli.ts`.** A new branch in `case "profile"`, right before the `browser.` branch (4898): `if (sub === "set" && gate?.startsWith("budgets."))`. The checks run in this order:

1. The key: `type = gate.slice(8)` must be in `BUDGET_TYPES`.
2. The value `cmd`: either `none`, or a string matching `/^\d+(\.\d+)?$/` whose `Number` passes `validBudget`.
3. A failure of 1 or 2 is refused with `BUDGET_USAGE`: `usage: crew profile set budgets.script|budgets.image|budgets.font <KiB above 0, at most 1048576>|none (transfer bytes, KiB = 1024 bytes)`.
4. `none` on a type with no budget is refused with `budgets.<type> is not set`.
5. `decisionFlag(parsed, env.policy)` comes after these refusals, as in `unset`.
6. The change is applied: set `env.profile.budgets = { ...env.profile.budgets, [type]: n }`, or delete the key and drop the block when it is left empty.
7. `saveProfile`, then `decide(env, "profile", { kind: "profile", text, by: whoDecides(decided) })`. `text` is `budgets.<type> set: <n> KiB` or `budgets.<type> removed (was: <n> KiB)`.
8. The reply is `ok(\`${text} ${decisionText(env.policy, decided)}\`, { budgets: env.profile.budgets ?? null })`.

Why it records a decision when the `browser.` and `ui.` branches do not: raising or removing a budget loosens a gate, as `unset` does.

Two more changes in `cli.ts`:

- **The profile view** (after the `ui` line, 1124, before the browser lines): `  budgets: script 300 KiB, image 1000 KiB`, in the table's order, only the types that are set.
- **HELP:** a line of its own beside the other `profile set` lines, `profile set budgets.<script|image|font> <KiB>|none   a budget of the e2e gate's Lighthouse step (asks the user)`.

**Test in `cli.test.ts`, `2026-11-30-005 AC-8: …`:**

- set `300`, `0.5` and `1048576` on script, image and font, each reply starting with `budgets.<type> set: <n> KiB`;
- `crew profile` shows `budgets: script 300 KiB, image 0.5 KiB, font 1048576 KiB` after the `ui` line (or where the `ui` line would be) and before any browser line;
- `none` on script removes it, the reply starts with `budgets.script removed (was: 300 KiB)`, and the view no longer names it;
- the refusals, each with `BUDGET_USAGE`: `300KiB`, `0`, `-1`, `Infinity`, `1048577`, and the key `budgets.css`;
- `none` on a type that is not set gives `budgets.script is not set`.

## Phase 3: the bytes (AC-16, AC-14)

**`lighthouse.ts`.**

- `type Bytes = Record<BudgetType, number | null>`.
- `readReport` keeps its string return for a run that does not count. A counted run returns `{ values: PerformanceValues; bytes: Bytes; causes: Partial<Record<BudgetType, string>> }`. The bytes are read this way:
  - `const summary = audits["resource-summary"]`, `const items = summary?.details?.items`.
  - If `items` is not an array, every type is null with the cause `no resource-summary`.
  - Otherwise, for each type, `find` an item that is an object (not null, not an array) whose `resourceType` equals the type. Its `transferSize` counts when it is a finite number of 0 or more. If not, the type is null with the cause `no <type> bytes`. Items that are not objects are skipped.
- `PerformancePage` gains `transfer: { runs: Bytes[]; median: Bytes | null; missing: Partial<Record<BudgetType, { run: number; cause: string }>> }`. Each page starts with `{ runs: [], median: null, missing: {} }`, including a page skipped for time, URL or quoting.
- In `stepRun`, for each counted run `k`, push `bytes` and set `missing[type] ??= { run: k, cause }` for each type in `causes`.
- When the page has its five runs, `transfer.median` is computed. The helper `middle` moves out of `medianOf` to module scope and serves both medians. Per type, the value is `middle(values)` when all five are numbers, and null otherwise.

**Test fake.** `fakeEnv(runs, extra?)` gains an optional record of extra variables (`FAKE_REAL`) written into the returned environment. A `real` line still carries four placeholder metrics, e.g. `0 0 0 0 real`. The 5th field of a `FAKE_QUEUE` line is one token:

- the existing modes (`exit1`, `hang`, `none`, `partial`, `link`, `big`);
- `b=S,I,F`, where each of `S`, `I` and `F` is a number, `null` (the row with `transferSize: null`) or `absent` (the row left out), with no space or comma inside;
- `real`: the fake copies `$FAKE_REAL`, the fixture report, whole as its output, ignoring the queue's metric values;
- `junk`: a `resource-summary` with `items` `[null, 3, {"resourceType":"script","transferSize":"x"}]`.

With no 5th field there is no `resource-summary`. The `record` type in the test gains `budgets?: Budgets | null` and, on each page, `transfer`.

**Tests:**

- `2026-11-30-005 AC-16: …`:
  - five runs with `b=` values, where the script bytes differ per run; `transfer.runs` and `transfer.median` equal the expected bytes, with one median per type;
  - four runs `b=1,1,1` and run 2 with no 5th field: `transfer.runs[1]` is all null, each type's median is null, and the LCP median is still a number;
  - a `junk` run gives null bytes and counts toward the medians;
  - `record.budgets` equals `{ script: 300 }` with that block set.
- `2026-11-30-005 AC-14: …`: five `real` runs. `transfer.median` equals `{ script: 206, image: 254, font: 0 }`, and the LCP median equals the fixture's value. A copy of the fixture with the key `resource-summary` renamed gives the cause `no resource-summary`, which proves that a rename is seen.

## Phase 4: grading (AC-10, AC-11, AC-17)

**`lighthouse.ts`.**

- `stepRun` reads `const budgets = profile.budgets ?? null`.
- `writeRecord`'s record gains an optional `budgets: Budgets | null`, written as follows:
  - by the captured path and by `stop`: `profile.budgets ?? null`;
  - by `runLighthouse`'s catch: `options.profile.budgets ?? null`.
- `grade(pages, budgets)`. For a page with a median, after its TBT check:
  - For each type in the table with a budget `b`, where the median bytes are a number above `b * 1024`, push the offence `` `performance: ${type} transfer ${(bytes / 1024).toFixed(1)} KiB on ${page.url} (median of 5, budget ${b} KiB)` ``.
  - The budgeted types whose `transfer.median[type]` is null are gathered in `BUDGET_TYPES` order. If there are any, push before the page's score advisory, from each type's own `missing` entry: `` `performance: transfer not measured on ${page.url} (${parts.join("; ")})` ``, with each part `${type}, run ${run}: ${cause}`.
  - With `budgets` null, nothing is added.
- `budgets` is the profile's own block, so every value is a person's.
- AC-18: in `stop`, when `profile.budgets` has a key, the returned lines are `[`performance: not captured (${reason})`, `performance: budgets not graded (${reason})`]`. In `grade`, a page with no median and budgets set gets `performance: not captured on ${url} (${reason}; budgets not graded)`; with no budgets the line is unchanged. In `cli.ts`, the `set` reply (not `none`) adds `; not graded until browser.lighthouse is confirmed and environment.url is set` before the decision suffix when `profile.browser?.lighthouse?.source !== "confirmed"` or `!profile.environment?.url`.

**Tests:**

- `2026-11-30-005 AC-10: …`:
  - Script bytes with a median of 422195 (412.3 KiB), LCP 3000, CLS 0.2, TBT 300 and `budgets: { script: 300 }`. The offences are, in this order, the LCP line, the CLS line, the TBT line and then `performance: script transfer 412.3 KiB on http://localhost:3000/ (median of 5, budget 300 KiB)` (QA lead's R-1).
  - At exactly 307200 bytes there is no budget offence.
  - The e2e run, through `e2eWithBoth(lcp, url, opts)` with `opts: { budgets?: Budgets; bytes?: string; devtools?: boolean }`:
    - `budgets` is set on the profile `item()` builds;
    - `bytes` is the `b=` token appended to each of the five queue lines;
    - `devtools: false` leaves `browser.devtools` out, so the audit step is not captured and has no offence.
  - With LCP 1000, `bytes: "b=422195,0,0"`, `budgets: { script: 300 }` and `devtools: false`:
    - `run.status` is `fail`;
    - `run.reason` is the budget line verbatim;
    - in `run.tail`, the line comes after `performance: captured (1 page; review/ui/audit/performance.json)`.
  - The same run with no budget passes.
- `2026-11-30-005 AC-11: …`, through `step()`: five runs of LCP 1000, once with `b=9999999,9999999,9999999` and once with no 5th field, and no `budgets`. `result.lines` and the record's `offences` and `advisories` are equal between the two, and `record.budgets` is null.
- `2026-11-30-005 AC-18: …`, through `step()`:
  - `budgets: { script: 300 }` and `browser.lighthouse` proposed: `result.lines` equal `["performance: not captured (lighthouse proposed; crew profile confirm browser)", "performance: budgets not graded (lighthouse proposed; crew profile confirm browser)"]`; the same with no budgets gives only the first line.
  - `budgets: { script: 300 }`, two pages, `limits.totalMs: 0`: page 2's advisory is `performance: not captured on <url2> (time budget; budgets not graded)`. The same run with no budgets gives `performance: not captured on <url2> (time budget)`, item 2026-11-30-004's line unchanged.
  - In `cli.test.ts`, `crew profile set budgets.script 300` on a profile with no `browser.lighthouse` has a reply containing `; not graded until browser.lighthouse is confirmed and environment.url is set`.
- `2026-11-30-005 AC-17: …`:
  - `budgets: { script: 300 }`, with runs 1, 2, 4 and 5 `b=1,1,1` and run 3 with no 5th field. There is one advisory, `performance: transfer not measured on http://localhost:3000/ (script, run 3: no resource-summary)`, placed before the score line, and no budget offence.
  - The mixed case: `budgets: { script: 300, font: 10 }`, run 1 `b=1,1,absent`, run 3 with no 5th field, and the others `b=1,1,1`. The advisory is `(script, run 3: no resource-summary; font, run 1: no font bytes)`.

## Phase 5: observed (AC-15)

**Create `probes/ac-15-observe.ts`.** It takes the URL as `process.argv[2]`, as item 2026-11-30-004's `probes/ac-12-observe.ts` does. It makes a temporary repository and calls `runLighthouse` with:

- the profile `browser.lighthouse` confirmed as `npx -y lighthouse@13.6.0`;
- `environment.url` set to the URL;
- `budgets: { script: 0.1 }`.

It prints the step's lines and then `performance.json`.

Run from the item folder (`.crew/work/<id>/`):

1. `python3 -m http.server 8766 --bind 127.0.0.1 --directory probes/ac-15-site` (in the background).
2. `bun probes/ac-15-observe.ts http://127.0.0.1:8766/ > probes/ac-15-real-lighthouse.txt`.
3. Stop the server.

What to see: `performance.json` holds `transfer.runs` (five rows with `script` near 206), `transfer.median` and `budgets: { "script": 0.1 }`, and the lines hold `performance: script transfer 0.2 KiB on http://127.0.0.1:8766/ (median of 5, budget 0.1 KiB)`.

Record it from the repository root:

```
crew tdd observed <id> AC-15 --reason "<what was seen>" -- cat .crew/work/<id>/probes/ac-15-real-lighthouse.txt
```

## Verify

1. `bun run check`
2. `bun run build`
3. `crew gate run <id>`

---

Published by `crew learn` from item `2026-11-30-005-the-e2e-gates-lighthouse-step-grades-bud`, reviewed before the code (ADR 0019).
