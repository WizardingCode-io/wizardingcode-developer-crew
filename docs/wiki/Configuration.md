# Configuration

The crew needs no configuration to start. This page says what exists for when you want to change something, and where each piece of state lives.

## Where state lives

**In the repository, under `.crew/`:**

| Path | What |
| :- | :- |
| `profile.json` | The detected project: its targets and the gate commands of each |
| `policy.json` | Optional: the team's policy, written by a person |
| `decisions.json` | The project's decision register |
| `work/<id>/` | One folder per work item: `work.json`, `brief.md`, `spec.md`, `conclave.md`, `plan.md`, `objections.json`, `evidence.json`, `report.md`, `logs/`, `review/`, `conclave/` |
| `local/` | Per-machine state, ignored by git |

The work items are committed with the change by default, so a pull request carries its own evidence.

**For the user, under `~/.wizardingcode/crew/`** (or under `WIZARDINGCODE_HOME` when it is set): `config.json` with the mode and the settings, the knowledge base, the mail between projects, the registry of projects, and `integrity/`, the hashes by which the engine notices state changed outside it.

The engine's files are written by the `crew` command alone. An edit by hand is noticed: every command that saves stops and names the file, and only you decide to trust it (`crew accept <id|profile|policy>`).

## The profile

`crew detect` writes the profile from the project's manifests; `crew detect --refresh` rebuilds it. The profile follows the manifests at every gate run, so a script or a lockfile added by the work is picked up by itself.

| Command | Use |
| :- | :- |
| `crew profile set <gate> "<cmd>"` | Give a gate its command, set and confirmed in one step; `--target` and `--stack` name one target, `--timeout <minutes>` its limit |
| `crew profile confirm [<gate>]` | Confirm a command the detector only guessed |
| `crew profile set environment.<key> "<value>"` | The project's environment, key by key: `start`, `health`, `stop`, `logs`, `url`, `timeout` |
| `crew env start \| health \| stop \| status` | Drive that environment; the engine never stops one you already had running |

Each of these records a decision that is yours.

## The policy

`.crew/policy.json` is the team's file. Every key is optional; the defaults below are the engine's at 1.0.0.

| Key | Default | What it says |
| :- | :- | :- |
| `attendedDecisions` | `relay` | With a person present: `relay`, the agent runs a decision's command after your yes in the conversation; `prompt`, a permission prompt signs it |
| `unattendedDecisions` | `wait` | With nobody present: `wait`, the item waits for a person; `count`, the agent's decision counts; `validator`, the validator decides under a named rule |
| `unattendedPolicyChanges` | `never` | `validator` lets the validator lower one of eight caps where nobody watches, never raise one |
| `allowSkips` | `["e2e"]` | What may be skipped. Gates are mandatory unless a person lists one here; a test-first step is skipped only where `tdd` is listed. An entry `<gate>@<path>` (`test@scripts`) allows the skip of that gate at that target alone, taken with `crew skip <id> <gate> --target <path>` |
| `standingE2eSkip` | none | Your one decision that the e2e gate is skipped on every item while the project cannot run it |
| `requiredGates` | `[]` | Gates required on every item |
| `judgementGates` | `[]` | Judgement gates planned on every item |
| `minimumRoute` | `fast` | The lowest route an item may take |
| `riskPaths` | `{}` | Paths that count as a risk area, by area |
| `riskPathExclusions` | `[]` | Globs of paths that never raise the route |
| `actingCommands` | `off` | `ask` makes the hook ask you before a command that changes something outside the machine, a deploy among them |
| `artifacts` | `commit` | `commit`, the work items are committed with the change; `local`, they stay on the machine |
| `team` | see below | The seats and the caps on rounds |
| `mail` | see below | Mail between the projects of a workspace |
| `verify` | see below | What Jev is asked and what leaves the machine |
| `ui.lint.disabled` | `[]` | Rules of the design lint a person turned off |
| `design` | `pictures: false`, `imageTool: null` | The search of open picture archives and the image tool, off until set |

`team`: `template` `core`, `always` `[]`, `specialists` `[]`, `maxExperts` 3, `maxValidationRounds` 2, `maxJudgementRounds` 2, `maxGateRounds` 2, `continuations` `ask` (`granted` is a standing grant of every round past a cap, each on record), `leads` `risk` (the QA and security leads sit on the standard route only with a risk area; `standard` seats them on every standard item, ADR 0035).

`mail`: `workspace` and `name` unset, `accept` `["question", "notice"]`, `open` `read-only`, `maxConcurrent` 2, `maxHops` 2, `maxTurns` 40, `maxMinutes` 30, `maxParties` 4, `worktrees` `..`.

`verify`: `send` `claims`, `maxClaimsPerItem` 50, `threshold` 0.8, `asks` `["defect", "validator", "fact", "triage", "knowledge"]`.

Change a key through the engine where it takes one, so that the change is recorded as yours: `crew policy set <key> <value>` (`crew help` lists the keys it takes). A policy edited by hand needs `crew policy accept`.

## The mode

`crew mode` prints how the crew talks to you; `crew mode partner|guide|pilot` or `/crew mode <mode>` changes it. Partner is for an experienced developer, guide for one outside their usual stack, pilot for a person who does not program. The gates are the same in the three; in pilot the secret scan and the dependency audit cannot be skipped.

## Environment variables

| Variable | Use |
| :- | :- |
| `WIZARDINGCODE_HOME` | Where the user's state lives, in place of `~/.wizardingcode` |
| `WIZARDINGCODE_JEV_API_KEY` | Turns Jev on (below). Keep the value out of every file of a repository |
| `WIZARDINGCODE_JEV_ENDPOINT`, `WIZARDINGCODE_JEV_MODEL` | Another endpoint or model for Jev; `crew config jev.endpoint` and `jev.model` set the same |
| `WIZARDINGCODE_CREW_BROWSER` | The browser the engine uses for a page capture or a PDF when it finds none |

## Jev, the optional second reader

Jev is TypeSafe's System One model. With a key set, the engine asks it typed questions at fixed points: whether an upheld defect holds, whether a validator's rule holds, whether a researcher's source supports its claim, a source's urgency, and the order of knowledge-base hits. Every answer is recorded on the item with its confidence.

A verdict only tightens from it: a disputed defect stays a defect, a disputed validator condition makes the approval wait for a person. With Jev down the record says unverified, and a full-route item waits. The policy's `verify.send` says what leaves the machine: `claims` (the default, no code) or `claims-and-snippets` (the cited lines as well).

Without a key nothing is sent anywhere and the crew works as described on every other page.

## Requests from a ticket or a document

A request can come from the conversation, from a task manager the session reads through its MCP tools, or from a document in the repository. `crew start --source '<json>'` records where it came from, and the brief quotes the original text under `## Source`.
