# Getting started

From nothing to a first proven change in Claude Code. For another runtime, read [Runtimes](Runtimes) first.

## What you need

- Claude Code. The status strip above the prompt needs 2.1.287 or later; the hooks and the command work without it.
- Node.js 20 or later on `PATH`. The hooks and the `crew` command run on it. `node --version` says what you have.
- A git repository to work in. Use a project or a clone you can throw away for the first tries: the crew writes a `.crew/` folder in it and the agent changes its code.
- No key and no service.

## Install

```sh
claude plugin marketplace add WizardingCode-io/wizardingcode-plugins
claude plugin install wizardingcode-developer-crew@wizardingcode-plugins
```

Start Claude Code again so that the session loads the plugin. `claude plugin list` shows the plugin with its version and `enabled`.

## The first session

Open Claude Code inside the repository. The session's start carries a notice that the crew is active and names the engine's version. Then ask for a small change in your own words:

> The cart total should subtract an active discount.

What you will see, in order:

1. **The profile.** The first session runs `crew detect`, which reads the project's manifests and writes `.crew/profile.json`: the build, test, lint and type-check commands it found, per target. A command it could only guess (two lockfiles and no `packageManager` field, for example) is proposed, and the agent asks you once whether it is right.
2. **The route.** The agent answers nine typed questions about your request and the engine answers `route fast`, `standard` or `full`. A small clear change with no risk area is fast.
3. **The criterion.** The agent states what will be true when the work is done, as one sentence a test can check.
4. **Red, then green.** It writes the test, and `crew tdd red` records it failing. It writes the code, and `crew tdd green` records it passing. A green with no earlier red is refused.
5. **The gates.** `crew gate run` runs the project's build, tests, lint and type checks, a secret scan and a scan of the prose over the change.
6. **The verdict.** The answer ends with `Proven: …` or `Not proven: …` and the reason. The report is `.crew/work/<id>/report.md`.

You type no `crew` command. When a decision is yours (confirming a guessed command, approving a spec, skipping a step), the agent asks in the conversation, and your yes is recorded as your decision.

## What you can look at

| Where | What |
| :- | :- |
| The strip above the prompt | `crew <id> · phase · route · proven · gates`, or `not proven (<first reason>)` |
| `/crew panel` | The item's decisions, objections and judgement gates |
| `/crew status` | The same line as `crew status` in a shell |
| `.crew/work/<id>/report.md` | The delivery report: criteria, runs, gates, decisions |
| `crew status` in a shell | Where the work stands and every reason it is not proven |

`/crew` is the mod's command. The method's skill is named `crew-method`, since a skill would otherwise claim the bare `/crew`.

## A larger request

Ask for something that touches a risk area ("add a password reset by e-mail") and the route goes standard or full. The agent then writes a short spec, runs a gap round that tells you what it assumes, what only you can decide and what it warns against, and seats reviewers and a judge at the end. [How it works](How-it-works) explains each step.

## How you want it to talk

`/crew mode partner` (the default) is for an experienced developer: few questions, terse answers. `/crew mode guide` explains the decisions that are specific to a stack you do not know. `/crew mode pilot` is for a person who does not program: the agent decides the technical matters and asks only about the product. The gates are the same in the three modes.

## Update and remove

```sh
claude plugin marketplace update wizardingcode-plugins
claude plugin update wizardingcode-developer-crew@wizardingcode-plugins
```

Start Claude Code again after an update: a running session keeps the version it loaded.

```sh
claude plugin uninstall wizardingcode-developer-crew@wizardingcode-plugins
```

Removing the plugin leaves each project's `.crew/` folder and the folder `~/.wizardingcode/crew` as they are; delete them by hand if you want no trace.

## Next

- [How it works](How-it-works), to follow what the agent does on the standard and full routes.
- [Testing guide](Testing-guide), for what to try and how to report it.
