# Spec: a gate does not pass because its tool is absent

## Problem

The security and ETL definitions (`docs/specs/2026-11-15-security-team-design.md:123`, `docs/specs/2026-11-15-etl-team-design.md:231`) say: "A gate does not pass because its tool is absent." In plain words: when a gate needs a tool and the tool did not run, the gate must not count as passed. A read of the engine on 2026-12-01 found three places where it did:

- The e2e gate passed with axe, the DevTools audit or Lighthouse "not captured": `e2e.ts:250-262` built the gate's offence from the UI grade, the audit and the performance step, and each of those was null when its tool did not run (`ui.ts:1067-1091`, `devtools.ts:349-357, 387-390, 423`, `lighthouse.ts:115-125, 203-205, 365-369`).
- The secrets gate passed with gitleaks absent and said nothing (`secrets.ts:316-322, 369-370`).
- The dependency audit is left out of the plan on the standard route when its tool is missing, by the policy (`gates.ts:367-379`), with a plan note. That is the policy's decision and stays.

A gate command that exits 127 was already `unavailable` and named by the verdict (`gates.ts:452-454`, `evidence.ts:340-341`).

The user decided on 2026-12-01: a tool the project's profile configures that does not run makes the gate fail; axe always counts; a tool the project never configured is not part of the gate and the output says so; gitleaks absent is written in the secrets gate's result, which the built-in scan still decides.

## Goals and non-goals

Goals: the e2e gate fails when axe is not captured, or when a configured DevTools or Lighthouse step is not captured, with the reason, and names a tool it was not given; the secrets gate says when gitleaks did not finish a scan.

Non-goals: the dependency audit (the policy's plan, unchanged); requiring a tool a project did not configure; Go's and Rust's missing audit tools; axe per capture (below).

## Alternatives considered

- An absent tool as `unavailable`, as an exit 127 is: rejected, the user decided the gate fails.
- Every "not captured" reason of a step, page by page: rejected; a page that ran out of the step's time budget, or one of five Lighthouse runs, would fail the gate on a tool that did run. Only a whole step not captured counts.
- Axe per capture: deferred to the next item. The run-wide summary reads clean as soon as one capture is clean (`ui.ts:1082-1086`), so a run where axe ran on one page passes; the judge ruled it owed, not this item's.
- Gitleaks absent failing the full route: rejected, the user decided the built-in scan decides.

## Design

- `packages/engine/src/absent-tools.ts`, `absentToolCheck(profile, ui, audit, performance, e2ePassed)`:
  - configured is the steps' own run rule: the command's `source` is `confirmed` and its text is not empty (`devtools.ts:390`, `lighthouse.ts:147`); absent, proposed, detected or empty is not configured;
  - axe: the run's UI artifact (`uiGrade.artifacts`) with `axe === "not captured"`; with no UI artifact (no captures, no declared screens) there is no summary to read and no offence;
  - DevTools configured and its step's `status === "not captured"`; Lighthouse configured and its step's `status === "not captured"`; the reason is the step's own (tool not found, could not start, no `environment.url`, the step's time budget spent before any page, the e2e command failed); a page-level reason of a captured step stays the step's advisory;
  - the first offence in the order axe, DevTools, Lighthouse; none when the e2e command failed or timed out (`e2ePassed` false), so the gate's reason stays the run's own;
  - a line `devtools|lighthouse: not configured, not part of this gate` for a tool not configured.
- `e2e.ts`: the absent offence comes after the UI grade's offence and before the design grade's, the audit's and the performance step's; its lines come after the audit and performance lines, before the plan and sweep lines.
- `secrets.ts`: where gitleaks did not finish a scan (`ran` false: not on PATH, no stdin command, a signal, an exit other than 0 or 1), the tail's second line, after the verdict and before the skipped files, is `gitleaks: did not finish a scan (not on PATH, no stdin command, or it failed); the built-in scan decides`; the status is the built-in scan's. A change the engine cannot read returns `unavailable` before any scan, so it carries no gitleaks line.

## Acceptance criteria

The criteria in `work.json` (AC-1 to AC-4 were superseded after the spec review's round 1):

- AC-5: when the e2e command passed and did not time out, the e2e gate fails with "axe: not captured; the e2e gate's accessibility check did not run" where the run's UI evidence exists and its axe summary is not captured; when the e2e command failed or timed out, no absent-tool offence is set.
- AC-6: when the e2e command passed, the gate fails with "devtools: configured but not captured (<reason>)" for a confirmed, non-empty `browser.devtools` whose audit step is not captured, and with "lighthouse: configured but not captured (<reason>)" likewise; a page-level reason of a captured step fails nothing.
- AC-7: an absent, proposed, detected or empty `browser.devtools` or `browser.lighthouse` fails nothing and is named "… not configured, not part of this gate".
- AC-8: the secrets gate's second line says "gitleaks: did not finish a scan (not on PATH, no stdin command, or it failed); the built-in scan decides" when gitleaks did not run; its status is the built-in scan's, a secret still failing.

Tests: `absent-tools.test.ts` (unit AC-5 to AC-7; AC-8 through `scanSecrets` with a PATH of `/usr/bin:/bin`, clean and with a planted key); `gates.test.ts`, "2026-12-01-006 e2e gate" (AC-5, AC-6 and AC-7 through the gate: axe absent, a confirmed DevTools that cannot start, a detected one, an unconfigured one, a failed e2e command).

Standing tests changed (from the gate runs; no other went red): `gates.test.ts`, the `seedingE2e` fixture (axe clean by default, a mode `axe-absent`) and the SP9-T4 row's clean run; SP7b-T4 AC-2's pinned tail; `secrets.test.ts` 2026-10-29-001 AC-16's pinned tail.

## Risks and rollback

A project whose profile confirmed a DevTools or Lighthouse command, on a machine without the tool, now sees its e2e gate fail with the reason; so does a project whose axe does not know `target-size` (item 2026-11-29-004 leaves axe not captured there, `e2e-capture.test.ts:832-846`) until axe is updated. An item in the middle of its build whose e2e gate passed before sees it fail at its next run, with the reason naming the tool. The cost is small: one pure function and three call sites. Rollback: revert.

# Plan: a gate does not pass because its tool is absent

Written after the first build: the route was raised to full during the gate run (the change touches secrets paths), and the spec review's round 1 changed the design. This plan is the one the corrected build follows.

1. Modify the tests first, then see them fail (`crew tdd red` per criterion):
   - `packages/engine/tests/absent-tools.test.ts`: AC-5 to AC-7 as unit cases of `absentToolCheck` (the configured rule with proposed, detected and empty commands; the stand-down with `e2ePassed` false; a page-level reason of a captured step failing nothing); AC-8 through `scanSecrets` with `PATH=/usr/bin:/bin`, clean and with a planted key, asserting the line is the tail's second.
   - `packages/engine/tests/gates.test.ts`, "2026-12-01-006 e2e gate": the axe-absent run fails with AC-5's reason; a confirmed DevTools that cannot start fails with AC-6's; a detected DevTools passes and is named; the clean run names both tools; the `exit1` run with a confirmed DevTools keeps its own reason.
2. Modify `packages/engine/src/absent-tools.ts`: `configured` is `source === "confirmed"` with a non-empty command (why: the steps run only then, `devtools.ts:390`, `lighthouse.ts:147`); the Lighthouse page check goes (why: a page of a captured step is the step's advisory); `absentToolCheck` takes `e2ePassed` and returns no offence when it is false (why: the run's own reason stands); `GITLEAKS_ABSENT` gets the neutral wording (why: `ran` false covers more than a missing binary).
3. Modify `packages/engine/src/e2e.ts`: pass `result.exit === 0 && !result.timedOut` as `e2ePassed`.
4. `packages/engine/src/secrets.ts` is unchanged by the round: its line already sits after the verdict and before the skipped files, and the unreadable path returns before any scan.
5. Verify: `crew tdd green` per criterion; `bunx biome check packages/engine/src packages/engine/tests`; `bun run typecheck`; `bun run build`; `crew gate run`.

---

Published by `crew learn` from item `2026-12-01-006-the-teams-build-a-gate-does-not-pass-bec`, reviewed before the code (ADR 0019).
