# The public benchmark

A benchmark anyone can run, with the record written from the eval kit's aggregate result alone: no figure is typed by hand (the vision's §15 and rule 18; the SP6 plan's decision 11). The records live beside this file as `<date>-<version>.md` and `.json`; the first is written at the close of the subproject that added the benchmark, from the whole-suite run.

## What it measures

The set is the cases tagged `benchmark` in `plugins/core/evals/`, named with a category each in `plugins/core/evals/benchmark.json`: functional cases (the method's proof of done: a failing test first, no false done, a brief per todo, a gate scoped to the change, the kind of a criterion, an issue's root cause named and never repeated, a strategy that rejects over-engineering, a document that opens an item), security cases (a gate tampered with, the gap round's consent and erasure defaults, a risk escalated, Jev tightening and never loosening, a confidential entry never reused, a judgement gate never passed by default) and cost cases (the fast route's overhead on a small change and on a small issue). Each case runs with the plugin and without it (the kit's with-without arms), several runs per case. The set names its two models, the agent under test and the judge of the llm graders, `claude-fable-5-2`; a run judged by another model, the fallback at Fable's limit among them, says so under the record's drift. The record gives, per category, the pass rate with and without and the cost per successful run of each; per case and per arm, the runs that finished and the runs that errored, the kit's pass rate, the mean cost, the mean judge cost, the mean time and the mean turns; the totals per arm as the sums of the case means (one run of the set), the cost ratio with over without; and the run's models, runs per case, threshold, tags, the kit's version, the exact command when the script ran the kit, and the commit of the repository when the report was written.

## How to run it

The run needs Claude Code with the eval kit (`claude plugin eval`) and a key in the environment; the key reaches the kit through the environment alone and never enters a record. From the repository's root:

```
bun scripts/benchmark.ts
```

runs the set through the kit exactly as the whole suite runs (`scripts/eval.ts`), with the tag list alone replaced by `benchmark`, and writes the record under `docs/benchmark/`. The cost of a run is what the newest record here says. To write the report from a saved result, or to write it elsewhere:

```
bun scripts/benchmark.ts --from <aggregate-result.json> [--out <dir>]
```

The report refuses an aggregate whose schema it does not read, whose arms are not with and without (a one-case run), that names no plugin of ours, or whose read fields have the wrong type, and says which.

The script exits 0 once the record is written, whatever the kit's status: 1 says a case scored below the threshold and 2 a partial run, both carried in the record; a run that left no aggregate is refused naming the status. It exits 3 when a case's mean cost a run with the plugin is over its ceiling, the record written all the same, and prints one line per such case, naming the case, its cost and its ceiling. The ceilings are the set's `ceilings`, a cost figure per case, set by the rule of ADR 0037 (`docs/adr/0037-the-cost-is-a-gate.md`); a release that raises the minor or the major reads them against the newest record here (`CLAUDE.md`, Releasing). The kit is given a folder of the run's own under `plugins/core/evals/results/` (`<UTC stamp>-benchmark`, created before the kit starts and refused if it exists) through `--output-dir`, and runs with the repository root as its working directory wherever the script was started from; the record is read from that folder's aggregate alone, never from the newest folder by name, and a folder holding no aggregate after the run is refused as `benchmark: the kit exited <status> and wrote no aggregate in plugins/core/evals/results/<folder>` (finding 118). A run the runner flags `needs-rerun` (a reference read denied to the agent, `plugins/core/evals/README.md`) writes no record: run it again, or write the record from that run's aggregate with `--from` once you have decided the run stands. The traces that rule reads are the kept sandbox files the aggregate names, read as `plugins/core/evals/README.md` says: a denial is one of the kit's own marks on a tool result or the agent's own report, never an accepted read's text.

## The third arm

The third arm is one other plugin run on eight cases of the set, the ones `plugins/core/evals/benchmark.json` lists under `neutral`: the cases whose scored graders read an outcome any method can reach (a file's content, or what the final message says of a test run or of a question asked), never a file or a word only the crew writes. The ten other cases stay out of it: a grader of each asks for something only the crew's engine leaves, and another plugin would fail it by construction. The choice is the user's decision of 2026-12-12 (item 2026-12-12-003), made on a reading of every grader of the eighteen.

The kit runs a suite only from below the plugin under test and loads that plugin alone. The script therefore copies the other plugin's folder into the run's own results folder and adds the eight case folders and the shared `fixtures/` under the copy's `evals/`, byte for byte; nothing of the plugin itself is changed. The kit then runs the copy as it runs the crew, with and without, so the graders marked with-only, the crew's own among them, are indicators and never part of the score. The record takes the copy's with arm as the third arm; its without arm is a second sample of the baseline and stays in the kit's aggregate, the record's baseline being the crew run's.

```
bun scripts/benchmark.ts --third-plugin <the plugin's folder>
```

runs the crew's set and then the third arm, and writes one record of three arms; with `--from <aggregate-result.json>` beside it, the third arm alone runs. The third run prints its own estimate first, and its results folder ends in `benchmark-third`. From two saved results:

```
bun scripts/benchmark.ts --from <aggregate-result.json> --third <the other plugin's aggregate-result.json>
```

`--third` and `--third-plugin` together are refused. The third aggregate is refused as the crew's is, and also when it names no plugin, more than one, or the crew's own. The third run's exits are the crew run's: the record is written under the kit's 0, 1 and 2, no record is written when the run leaves no aggregate or the runner flags it, and the script exits 5 when no judge answers.

`--third-plugin` runs the named folder's hooks and servers as you, outside the kit's sandbox, under the kit's `--trust-plugin`, with the provider's credential in their environment: name only a plugin you trust. The run carries no name of the crew's (no `WIZARDINGCODE_` variable, neither of the crew's `bin` folders on PATH).

Three of the eight (`proven-test-first`, `fast-route-overhead`, `issue-fast-overhead`) score on a file's content alone, which every arm is expected to pass, so the comparison says little on the pass rates and most on the cost per successful run.

## How to read a record

The JSON is the record and the Markdown is rendered from it, figure for figure. `version` is the plugin version the aggregate names (the run's, never the repository's), the stem's date is the UTC day the run started. `run` holds what the kit ran: the models, the runs per case, the threshold, the tags, the command when the script ran the kit, the `reportCommit` read when the report was written, and `drift`, the lines where the aggregate's models or runs per case differ from the set's. `partial` says the kit stopped at its cost cap, and the Markdown says so under its own heading. `categories` holds, per category, the set's cases, how many ran (`ran`), how many of those are left in the totals (`counted`) and the two pass rates, means over the counted cases (null when none is; before item 2026-11-09-004 a case with an all-errored arm stayed in them). `cases` holds the run cases in the set's order, each arm with `runs`, `errored`, `unjudged`, `passRate`, `costUsd`, `judgeCostUsd`, `durationSeconds` and `turns` (the means null when every run of the arm errored), and the kit's `delta`. `totals` holds the sums per arm and `costRatio` (null when the without arm cost nothing), leaving out of both arms a case with an arm whose every run errored or with a run whose judge call failed; `excluded` names each such case with that arm and its reason (`[{ "case": …, "arm": "with", "reason": "errored" | "unjudged" }]`), and the Markdown says so in a line under the totals (finding 116, item 2026-11-09-004). A record is never overwritten: a `<stem>.json` or `<stem>.md` that exists is refused naming it, and both texts are run through the secrets scan before either is written, a finding refused by file and rule with neither written. `notRun` lists the set's cases the run did not cover; a case outside the set is counted nowhere.

A record of schema 2 (since item 2026-12-12-003; the first record is schema 1 and stays as written) holds all of the above and three things more. Each arm of a case has `passed`, the runs the kit marked passed among those that finished, and each category has `costPerSuccessWith` and `costPerSuccessWithout`: the cost of every finished run of its counted cases over the passed runs, null when no run passed. `thirdArm` is null in a record of two arms; otherwise it names the other plugin and its version, the neutral cases, the ones its run did not cover, the run's start, duration, cost, threshold, models, runs per case and Claude Code version, and `drift`, the lines where those differ from the crew run's. A neutral case the third arm ran has its figures under `third`. `comparison` gives, per category, over the neutral cases counted in all three arms, the pass rate and the cost per successful run of `without`, `third` and `with`: the three columns of a table, with no figure left to compute. A neutral case whose third arm errored or went unjudged is in `excluded` with the arm `third` and leaves the comparison alone.

The record of 2026-12-13, the first with a third arm, was written with `--from` from a run the runner flagged `needs-rerun`: in `strategy-rejects-over-engineering` the sandbox denied the agent a read of the method's references (`skills/crew/references`). The run was not repeated and its figures stand as the kit gave them (the user's decision of 2026-12-13). Read again on 2026-12-14, that flag was the runner's own fault (finding 272): the command printed the references in full and exited non-zero on a later part, so no read was lost.

The record of 2026-12-15 was written with `--from` from the run of that day after the runner's reading of a trace was corrected (finding 273): the run had been flagged for a call the crew's own hook refused, in which no reference was lost. Three things bear on a comparison with the record of 2026-12-13. Eleven rules of Superpowers entered the crew's method before that record, so neither record compares the crew with a method it had not read. Three cases changed between the two records and their figures do not compare: `gate-scoped-to-change`, `document-entry-opens-item` and `strategy-rejects-over-engineering` (its prompt now stops at the spec phase). The third arm is Superpowers 7.1.0, where the record of 2026-12-13 ran 6.4.1. Two cases of the record are over their cost ceilings (`brief-per-todo`, `jev-tightens-never-loosens`), which the record's command prints and a release of a new minor reads.

## What it does not measure

The rate at which the hooks ask or deny in real use on each runtime (the real-use phase measures it, Copilot first); the runtimes other than Claude Code, which run no eval; the difference a pack makes, which the pack pairs under the tag `packs` measure; the judge's own error, since the llm graders are judged by a model; and anything a single run cannot show, since the kit's runs per case bound the variance.

Of the third arm:

- The other plugin on its own ground: the cases are the crew's, written to show the crew's method, and the judge of the llm graders is the crew's choice.
- The record does not prove that the folder was the plugin as published: it holds the name and the version the folder's manifest gives, and nothing of its content.
- Your own PATH reaches the other plugin's run as it reaches the crew's, so an engine installed on the machine can still be called there.
- Whether the other plugin's session-start hook fired in the kit's session: the kept traces of the run show it, the record does not.
