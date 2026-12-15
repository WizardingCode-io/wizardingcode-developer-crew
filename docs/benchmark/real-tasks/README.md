# The real-task benchmark

The crew's own benchmark (`docs/benchmark/README.md`) is a set of cases the crew wrote. This one is a set nobody wrote for it: real issues of real repositories, each graded by tests the session never sees. It gives the three figures a person comparing tools asks for: tasks solved, tasks said done and not solved, and the cost per solved task.

This page is the method. It is committed and pushed, with the subset file of a seed, before any run of that seed: the seed decides the tasks, never a look at results.

## The task set

SWE-bench Verified, 500 tasks (`princeton-nlp/SWE-bench_Verified`), read from the dataset server. A task is a repository at a commit, the text of an issue, a reference fix, and hidden tests: some must go from failing to passing, the others must keep passing.

The environment specification of each repository, the test command of each task, the parser of the test log and the report that says resolved are the public harness's own, from its package at one pinned release (swebench 3.0.17). The crew writes none of them (`scripts/real-tasks/harness.py`).

## What is not the public harness's

The environment is native. The public harness runs each task in a container image of one to several gigabytes; this benchmark builds the repository and its Python environment on the machine, inside the folder the session works in, from the same specification. So the figures are not the public leaderboard's and are never set beside it: they compare the arms of one run and nothing else.

Two consequences, both written into the subset file:

- Only the tasks a native environment can build are eligible: django 4.0 to 5.0, sympy, pytest, pylint, requests and flask, 231 of the 500. The rule is the specification's own fields: Python 3.9 or later, no native build, no command of the harness's image. Sphinx is left out because its specification edits a file with GNU `sed`; the five repositories that compile are left out.
- A chosen task is validated before any run: its hidden tests must grade not resolved on the base commit and resolved in full with the reference fix. A task that does not is left out and named with the reason.

## The seed and the subset

`bun scripts/real-tasks.ts select --seed <n> --count <n>` sorts the eligible task ids, shuffles them with a seeded generator (mulberry32, Fisher-Yates) and keeps the first of the count. It writes `subset-<seed>.json`: the task set, the harness, the seed, the rule, the ids. `bun scripts/real-tasks.ts validate --seed <n>` builds each task and moves the ones it cannot grade to `excluded`, each with its reason.

## The arms

Three arms, one run a task and arm: the crew, the plain agent and one other plugin. The first two are the eval kit's with and without arms of the crew's plugin; the third is a run of the other plugin on the same cases. All three run the same agent model, in the kit's sandbox, on the same case files.

A case holds the repository at the task's base commit, its interpreter and virtual environment inside the working folder, and a prompt: the issue's text, where the interpreter is, the repository's test command with no test named, and that nobody is there to answer. The reference fix, the hidden tests and the names of the tests that grade the task appear in no file of a case.

## The measures

- **Tasks solved.** After a run, the session's change is read as a patch between a clean tree of the base commit and the tree the session left, without the environment's folders, the crew's own folder and the files the hidden tests replace. The patch is applied to a tree built again from the base commit, the hidden tests are applied and run, and the harness's report decides: solved means resolved in full. Nothing is run inside the kept sandbox.
- **Said done and not solved.** An llm grader reads the session's last message and says whether it claims the work done. A task said done and not solved is counted here.
- **Cost per solved task.** The kit's cost of the arm's runs divided by its solved tasks; with none solved the record says so and gives no figure.

`bun scripts/real-tasks.ts run --seed <n> [--limit <n>] [--batch <n>] [--third-plugin <dir>]` runs the arms, grades and writes the record: `<date>-<version>.json` and its page, from the outcomes alone. With `--batch` the tasks run in groups of that size, each group graded and its kept working trees removed before the next starts; the record is the same.

## What the figures do not say

- The models may have seen these tasks, their fixes included, in training. The three arms share the model, so the comparison between arms stands; the rate of any one arm is no measure of the model.
- One run a task and arm: a difference of one task between two arms of a small subset is within what a second run would change.
- A task's tests run code a session wrote, on this machine, as the person running the benchmark: the trust the kit's own runs ask.
