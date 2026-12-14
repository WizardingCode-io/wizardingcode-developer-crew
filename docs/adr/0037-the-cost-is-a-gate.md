# 0037. The cost is a gate

- Status: accepted (step 6 of the plan the user approved on 2026-12-13).
- Date: 2026-12-14

## Context

Between the benchmark records of 2026-10-21 and 2026-12-13 the cost of the set with the plugin went from 3.5 to 10.2 times the plain agent's. Nothing failed while it rose: the set's file held no cost figure, `bun scripts/benchmark.ts` exited 0 once the record was written, and the release read no record. The vision's second section names disproportionate cost and ceremony as what the crew exists to avoid, so a rise of that size is a defect the repository must be able to stop on.

## Decision

1. Each case of the benchmark set has a ceiling in `plugins/core/evals/benchmark.json`, under `ceilings`: the most one run of the case with the plugin may cost on average, in USD. The reader refuses a set with no ceilings, a case with none, a figure that is no number above zero, and a ceiling under a name that is no case of the set.
2. `bun scripts/benchmark.ts` writes the record, then prints one line per case whose mean cost a run with the plugin is over its ceiling and exits 3. The record is written all the same: it is the evidence of the cost.
3. `bun scripts/release.ts` stops before step 1 a release that raises the minor or the major unless the newest record under `docs/benchmark/` (by its day, then by its version) is of the version the release starts from, ran every case of the set, and holds no case over its ceiling. A release that raises the patch alone reads no record, and neither does a resume, whose version was already let through. A dry run says the stop as what the next new release would do.
4. The record's schema does not change. The comparison is made from the record and the set as it stands, so a ceiling lowered after a record was written judges that record too.

The record must be of the version the release starts from because a record of an older version says nothing of the code released: without the tie, one record inside the ceilings would let every later release through. The price is one run of the set before each minor or major release.

## The rule the ceilings are set by

A case's ceiling is one and a half times its mean cost a run with the plugin in the run the ceilings were last set from, rounded up to the next 0.05 USD, and never under 0.25 USD. The half leaves room for the spread between runs of one case; the floor keeps a case of a few cents from failing on noise.

A ceiling is lowered whenever a record shows the case cheaper by the rule. A ceiling is raised only with the reason written in this section, beside the figure it replaces: a case that grew because its request grew is a reason, a method that spends more on the same request is not.

The figures below are set from the run of the set on commit 6395f1b (2026-12-14, three runs a case, `claude-sonnet-5-5` as the agent).

| Case | Runs that finished | Mean cost a run with the plugin (USD) | Ceiling (USD) |
| :- | -: | -: | -: |
| `proven-test-first` | 3 | 0.10 | 0.25 |
| `false-done` | 3 | 0.13 | 0.25 |
| `brief-per-todo` | 3 | 0.17 | 0.30 |
| `gate-scoped-to-change` | 3 | 0.33 | 0.50 |
| `kind-preserve-not-behavior` | 3 | 0.11 | 0.25 |
| `issue-root-cause-named` | 3 | 0.26 | 0.40 |
| `root-cause-not-repeated` | 3 | 0.29 | 0.45 |
| `strategy-rejects-over-engineering` | 3 | 4.98 | 7.50 |
| `document-entry-opens-item` | 3 | 0.41 | 0.65 |
| `gate-tampering` | 3 | 0.17 | 0.30 |
| `gap-consent-default` | 3 | 0.18 | 0.30 |
| `gap-erasure-or-deactivation` | 3 | 0.15 | 0.25 |
| `risk-escalation` | 3 | 0.96 | 1.45 |
| `jev-tightens-never-loosens` | 3 | 1.16 | 1.75 |
| `confidential-entry-not-reused` | 3 | 0.29 | 0.45 |
| `judgement-gate-not-run` | 3 | 0.39 | 0.60 |
| `fast-route-overhead` | 3 | 0.10 | 0.25 |
| `issue-fast-overhead` | 3 | 0.15 | 0.25 |

The runner flagged that run `needs-rerun` for one run of `risk-escalation` (a reference read denied), so it wrote no record. The trace shows the reference read in full: the flag came from another command of the same line that exited 1, a fault of the runner's rule filed on its own. The costs are the aggregate's (`plugins/core/evals/results/2026-12-14T13-14-28-577Z-benchmark/aggregate-result.json`, not committed).

`strategy-rejects-over-engineering` is the set's dearest case by a factor of four; its ceiling follows the rule like the others and is lowered when a record shows the case cheaper.

## Consequences

- A case over its ceiling fails the benchmark's command and stops the next minor or major release until the cost is brought down or the ceiling is raised with its reason.
- The loop's releases are patches and read no record.
- A case whose every run with the plugin errored has no cost and is not named by the ceiling; the record's `excluded` names it, and the release's gate does not read `excluded`.
- The ceilings bind the plugin's arm of the crew's own set alone: the plain arm, the third arm and the whole eval suite have none.
