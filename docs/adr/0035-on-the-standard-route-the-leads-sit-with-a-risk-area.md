# 0035. On the standard route the QA and security leads sit with a risk area

- Status: accepted (the user, 2026-12-13).
- Date: 2026-12-13

## Context

The registry seated the QA team and the security team from the standard route up, and each team's lead validated the spec before the plan and the delivery before the report (SP7, §6.3 and §6.4). A standard item with no risk area launched two leads at least twice each, a round more for each return, on the model the leads run on.

The benchmark run of 2026-12-13 (`docs/benchmark/2026-12-13-1.0.0.md`) was read from its traces, each case's cost split by the role that spent it. Of the 23.29 USD of one run of the set with the crew, the tech leads were 12.92 USD (55 percent), the session 7.48, the judge 1.14, and the two code reviewers together 0.15. In `proven-test-first`, one function with one test, the leads were 2.43 of 3.12 USD, launched 6.3 times a run; Claude Code alone did the same work for 0.06 USD with the same result.

Principle 2 of the vision says that process follows risk, not size. With no risk area named, the leads' validation was process the risk did not ask for. The user said yes on 2026-12-13 to the cost plan of that day, whose step 3 makes the standard route proportional and follows the measured table.

## Decision

1. **The rule.** The lead of a team seated from the standard route up (QA, security) validates on the full route, and on the standard route only when a risk area is named. Its seat then says why: `risk area personal-data`.
2. **What a standard item with no risk area keeps.** The spec file, the gap round, the researcher in understand, the code-quality and test-quality reviewers, the judge, and every deterministic gate, the secret scan and the dependency audit among them.
3. **How a team keeps the leads.** The policy's `team.leads` says when the two leads sit on the standard route: `risk`, the default, is the rule above; `standard` seats them on every standard item with the reason `standard route`, as before this decision, and adds no reviewer. `crew policy set team.leads standard` writes it.
4. **What stays as it was.** The full route seats the leads of QA, security and the architects. The policy's `team.always` seats a named team's lead on any route, with the team's reviewers. The frontend's lead sits on a frontend change, and the leads of ETL and DevOps on the full route with their risk area. The security reviewer's own rule is unchanged: on the standard route it sits with a risk area.
5. **The one path to a standard item with a risk area.** The answers, a decision's answer and the changed paths send a risk area to the full route. The gate's personal-data raise is what makes a standard item with a risk area: the gate run that finds the lines seats both leads, and the verdict then asks each for the spec and for the delivery.

## What the engine enforces

`plannedSeats` (`packages/engine/src/team.ts`) plans the lead seats through one function that reads the rule and the policy's `team.leads`, which `loadPolicy` reads as `risk` unless it is `standard`. `leadsMissing` asks a validation only of a recorded lead seat, so no seat means none is asked, at the guard into Plan and at the verdict. `crew validation record` refuses a lead that is not a seat of the item. The tests of `packages/engine/tests/team.test.ts` hold the rule and what stays, and `packages/engine/tests/cli.test.ts` holds the start with no lead and the gate run that seats both.

## Consequences

- A standard item with no risk area no longer has the QA lead's reading of the criteria and of the delivery, or the security lead's reading of both. What those readings caught and nothing else is asked to look for: a criterion no test can prove, and a file outside the diff that states the old behaviour (an eval grader, a fixture), which no gate runs. On such an item these are caught by the reviewers, the judge and the gates, or not at all.
- A new dependency, a secret, a cryptographic primitive or outside text sent to a model has no risk area of its own. On a standard item that names no risk area, the security team no longer reads a change that adds one.
- A change on a risk path that the policy's `riskPathExclusions` keeps out names no risk area, and neither does personal data in a test file or in an excluded path. On the standard route such a change has no security reading. A project that uses exclusions keeps the lead's reading with `team.leads: standard`, and the security reviewer's with `security` in `team.always`.
- An item open when the rule arrives is planned again at its next `crew team` or gate run and loses its two lead seats when it names no risk area. A `returned` validation of such a lead is then no longer asked.
- A lead seated by the gate's raise arrives after the plan: it validates the spec and the delivery at the gate, not before the build.
- A team that wants the leads on every standard item sets `team.leads` to `standard` in `policy.json`.
- A lead the gate's raise seats sits after the conclave. The gate run then prints `Leads to launch: <roles>`, with how each is launched (one launch per lead and per subject, the spec first), for every lead seated with no validation on record. The first run of the eval case `team-by-route` on the rule (2026-12-13) showed why: the session launched each lead once for both subjects, in a format of its own, and no validation could be recorded.
- The engine's own tests of the leads' machinery (validations, rounds, witnesses, tasks) run on standard items whose repository sets that key.
