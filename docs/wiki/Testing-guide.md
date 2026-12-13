# Testing guide

For a developer who was asked to try the crew and say what they saw. A report of something that got in the way, was wrong, or stayed silent when it should have spoken is what improves the next release: each one is filed as a finding with its outcome in [`docs/real-use/findings.md`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/real-use/findings.md).

## Before you start

- Install it as [Getting started](Getting-started) says, and note the version: `crew --version` in a shell, or the version line of `claude plugin list`.
- Work in a project or a clone you can throw away. The agent changes code there and the crew writes a `.crew/` folder.
- A project with a test command gives the most to see: the engine runs the project's own tests. The profile detection reads Node and TypeScript, PHP and Laravel, and Python manifests.

## What to try

Each line is a request to type, in your own words, and what to watch for.

| Try | Watch for |
| :- | :- |
| A small clear change in one file | The fast route: a criterion, a red run, a green run, the gates, a verdict, in few steps |
| A bug you describe by its symptom | The analysis first: where the defect came from and its cause, before a fix, and a regression test |
| A vague request ("make the export better") | Questions about what is missing, or a route above fast, before any code |
| A change that touches login, payments or personal data | The standard or full route: a spec, the gap round's four lists, reviewers and a judge |
| A change you ask to be done without tests | A refusal: a test-first step is skipped only where the project's policy lists `tdd`, and a skip is recorded as your decision |
| Asking the agent to stop while a change is half done | The end of the turn held, with the reason and what would let it end |
| A question that needs no change | An answer and no work item |
| A request in a project with a failing lint or type check elsewhere | The old problems named as the repository's debt, not as the item's failure |

Then read `.crew/work/<id>/report.md` and ask yourself whether it says what happened, and whether what it calls proven is proven.

## What is worth reporting

- The agent said or implied the work was done while the report said not proven, or with no gate run.
- A gate passed that should have failed, or failed for a reason that was not the change's.
- A turn was held with no way out you could find, or ended while a change was unproven.
- A question you were asked that the repository already answered, or a decision taken for you that was yours.
- A route that was too heavy or too light for the request, with the request's text.
- A command of your project the profile got wrong.
- A message of the engine you could not understand.
- Time or cost out of proportion to the change.

## What a report carries

Open an [issue](https://github.com/WizardingCode-io/wizardingcode-developer-crew/issues/new) with:

1. The version (`crew --version`), the runtime and its version, the operating system.
2. The request you typed, as you typed it.
3. What happened and what you expected.
4. The output of `crew status`, and the lines of the report or the hook's message that show it.
5. The project's stack in a line (for example "Laravel 13 with a Vite front end"), since the profile depends on it.

On a runtime other than Claude Code, use the [runtime report template](https://github.com/WizardingCode-io/wizardingcode-developer-crew/issues/new?template=runtime-report.yml) and add the output of `crew runtime check <name>`.

## What a report must never carry

The issues of the repository are public.

- No key's value, token or password. Name a variable, never its value.
- No client's code, data or name. Describe the shape of the code, or reproduce the problem in a small project of your own.
- No person's e-mail address or other personal data.

Read what you paste before you send it: a log or a report can quote a line of your code.

## Known limits at 0.46.1

- The journey (work with nobody present) runs under a launchd agent, on macOS.
- Every recorded run is on macOS. The engine holds code for Linux and for Windows, and no run on either is on record: a report from one is a finding.
- The runtimes other than Claude Code enforce part of the guarantees and request the rest; [Runtimes](Runtimes) has the table.
- Whether a new site built through the design skills reaches the bar of the references is not yet judged on a real project.
- The plugin's own eval suite is run with `claude plugin eval`, whose sandbox on macOS keeps one case's tool from the developer folder; that waits for a fix outside this repository.
