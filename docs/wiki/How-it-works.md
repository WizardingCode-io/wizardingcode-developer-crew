# How it works

The crew has three parts, and each does one thing:

- **The engine** is the `crew` command: dependency-free TypeScript bundled into one file. It keeps the state of the work, records the runs, runs the gates and computes the verdict. It costs no tokens.
- **The hooks** connect the engine to the session: they give the session its context at the start, deny a write to the engine's own files, ask you before a decision that is yours, and hold the end of a turn while a change is unproven.
- **The skill** is the method the agent reads: which phase comes next, which command records it, which rules do not bend.

The agent works; the engine decides whether the work is proven.

## One request, one work item

Every change starts with `crew start "<request>" --answers '<json>'`. The answers are nine typed questions the agent fills in about your request:

| Question | Type |
| :- | :- |
| The kind of work: fix, feature, refactor, chore, new product, question, research | choice |
| Is information missing without which two competent engineers would build different things? | 0 to 1 |
| Scope: one spot, one module, several modules, the whole system | 0 to 3 |
| Does it touch authentication, payments, personal data, a data migration, infrastructure, a public API? | 0 to 1, one per area |

The item gets a folder, `.crew/work/<id>/`, which holds everything that follows: the brief, the spec, the evidence, the report.

## The route

The engine picks the route from the answers and from the files the change touches. It can raise a route when the diff touches a risk path; it never lowers one.

| Route | When | What it adds |
| :- | :- | :- |
| Fast | A clear request, one spot, no risk area: a fix, a chore, a research item, a feature or a refactor | Nothing: a criterion, a failing test, the change, the gates, the report |
| Standard | Medium risk, or a vague request | A short spec, the gap round, reviewers and a judge on the change; the QA and security leads' validation when a risk area is named or the policy seats their team |
| Full | A risk area, or a new product | A full spec approved before the build (by you when the gap round found a decision), a written plan, a review of the document before the code, the tech leads' validation of the spec and of the delivery, every reviewer |

## The phases

| Phase | What happens |
| :- | :- |
| Receive | The typed answers, the brief; a ticket or a document is recorded as the request's source |
| Recognize | The profile of the project is read; the knowledge base is looked up for what bears on the request |
| Analyse | An issue only, on every route: where the defect came from, its cause and what else it touches, before any fix |
| Understand | Standard and full: the problem, the outcome, the assumptions you can refuse |
| Strategy | A new project only: viability, cost, time, stack and scaling phases, each claim tied to a researched fact |
| Specify | The acceptance criteria; a spec document on standard and full |
| Conclave | The gap round, and a debate when a decision has consequences |
| Plan | Tasks by criterion; a written plan on the full route |
| Spec review | Full route: readers with no context review the spec and the plan, in at most two rounds |
| Build | Per criterion: the failing test, the red run, the code, the green run |
| Gate | The deterministic gates, then the judgement gates |
| Deliver | The report: what is proven and what is not |
| Learn | The proven solution enters the knowledge base |

## Criteria and test-first

A criterion is one sentence a test can check. It has one of three kinds:

| Kind | Proven by |
| :- | :- |
| Behaviour | `crew tdd red` (the test fails before the code), then `crew tdd green` (it passes after) |
| Preserve | `crew tdd before` and `crew tdd after`: existing tests pass on both sides of the change |
| Observed | `crew tdd observed` with a stated reason: a result no failing run can exist for, such as a document |

A red run that passes is refused: a test that passes before the code exists proves nothing. A green with no earlier red is refused as well.

## The gap round

On the standard and full routes, before a line is written, the agent returns four lists on one screen:

- **Assumed by good practice**: what it will do without asking, stated so you can refuse.
- **Decisions only you can make**: what two competent engineers would build differently.
- **Proposals**: optional improvements, each with its reason.
- **Warnings**: what the request asks for that goes against good practice. Each is an objection in the engine's ledger, and a blocking one keeps the item unproven until a criterion answers it or you waive it.

When a decision has consequences, a debate opens: a researcher, up to three experts with different lenses, a devil's advocate and a fault-finder, each in its own context, closed by a judge who sees the proposals, the objections and the evidence.

## The gates

**Deterministic gates** run on the change and cost no tokens:

| Gate | What runs |
| :- | :- |
| `build`, `test`, `lint`, `typecheck` | The project's own commands, as the profile holds them |
| `secrets` | A scan of the change for keys and tokens |
| `prose` | A scan of the change for the artefacts a chat model leaves in text |
| `deps` | The dependency audit, when a manifest or a lockfile changed; only advisories new since the item's base fail |
| `e2e` | The project's end-to-end command around its environment, when the change touches an interface or a public API path |
| `design-lint`, `design-detect` | Checks of an interface change against the frontend standard and the project's design contract |

Lint and type checks are judged by the files they name: problems in files the item never touched are named as the repository's debt and do not fail the item.

**Judgement gates** are reviewers with a rubric and a judge who rules on their findings: code quality, test quality, security, UI/UX, risk, architecture, data and infra. The engine plans them from the route, the risk areas and the changed files. A planned gate ends proven, not proven with findings tied to a file and a line, or not run with a reason. It is never passed by default.

A gate that cannot run is reported as not proven, never as passed.

## The verdict

`crew gate run` prints `Proven` or `Not proven` with every reason. The work is proven when each criterion has its record, every required gate passed on the current code, every planned judgement is proven, no blocking objection is open, and, on a route with leads, each lead validated the spec and the delivery. The report then says what changed, what is proven, what is not, and who decided what.

## Decisions are yours

Some commands record a decision that belongs to you: approving a spec, answering a gap-round decision, waiving an objection, skipping a step, confirming a gate command, accepting state changed by hand. The agent presents each in one message and runs the command after your yes. The record says "by the user, relayed by the agent". When nobody is present the record says the agent or the validator decided, and whether that counts is your team's policy ([Unattended work](Unattended-work)).

## What you never have to trust

- The agent cannot write the engine's files: the hook denies it.
- The agent cannot say "done": it says what the report says.
- A gate command, a test or the profile is never changed to make a check pass.
- A hook that cannot decide lets the call through, so a bug in the engine never blocks your session.

## Read more

- The method as the agent reads it: [`SKILL.md`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/plugins/core/skills/crew/SKILL.md) and its [references](https://github.com/WizardingCode-io/wizardingcode-developer-crew/tree/main/plugins/core/skills/crew/references).
- The twenty rules of the organization, each with what enforces it: [`rules.md`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/plugins/core/skills/crew/references/rules.md).
- Why the system exists: the [vision](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/vision.md).
