# WizardingCode Developer Crew

**Done is proven, not claimed.** The crew takes one request to your coding agent and guides it to a delivered change, and the agent does not get to say the work is finished: a deterministic engine does, from the evidence on disk.

This wiki describes release 0.46.1 (2026-12-12) for a person who installs the crew and tests it.

## Start here

| If you want to | Read |
| :- | :- |
| Install it and make a first change | [Getting started](Getting-started) |
| Understand what the agent is doing and why | [How it works](How-it-works) |
| Test it and report what you saw | [Testing guide](Testing-guide) |
| Fix something that went wrong | [Troubleshooting](Troubleshooting) |

## Reference

| Page | What it holds |
| :- | :- |
| [Commands](Commands) | The output of `crew help`, and the commands a tester runs |
| [Roles and teams](Roles-and-teams) | The twenty-three subagents, the nine teams and when each is seated |
| [Skills](Skills) | The seventy-nine skills the plugin ships, by family |
| [Packs](Packs) | The five packs of stack and team knowledge that install apart |
| [Runtimes](Runtimes) | Codex CLI, Cursor, GitHub Copilot CLI, Gemini CLI and OpenCode: the install and what each enforces |
| [Configuration](Configuration) | The profile, the policy, the modes, the environment variables and where state lives |
| [Unattended work](Unattended-work) | Sessions nobody watches, the journey and mail between projects |

## What the crew is, in five lines

- **One entry.** You describe what you want; the agent runs the commands.
- **Process follows risk.** A clear one-spot change takes the fast route; a change to authentication, payments, personal data, a migration, infrastructure or a public API takes a spec, independent reviewers and a judge.
- **Test first, recorded.** The engine records the test failing before the code exists and passing after it.
- **The project's own gates.** Its build, tests, lint and type checks, with a secret scan and a scan of the prose, run before anything is called proven.
- **A turn cannot end unproven.** While a watched source file has a change the evidence does not cover, the end of the turn is held.

## About these pages

The source of this wiki is the folder [`docs/wiki`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/docs/wiki) of the repository, and the wiki is published from it. A correction is a change to the repository: open an [issue](https://github.com/WizardingCode-io/wizardingcode-developer-crew/issues) or a pull request there. The repository's [README](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/README.md) is the longer description, the [vision](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/vision.md) says why the system exists, and [releases](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/releases.md) lists every version.

A [WizardingCode](https://wizardingcode.io) product, MIT.
