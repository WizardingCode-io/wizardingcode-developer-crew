# Unattended work

What the crew does when nobody watches the session, and what it never does there. Read this before you run the crew in a headless session, start a journey or let projects send each other mail.

## A session nobody watches

A headless session (`claude -p`) and a session in `bypassPermissions` or `dontAsk` mode have no person to ask. The hook then requires `--mode <mode>` on every command that records a decision of yours, and the record says the agent decided. What that decision is worth is the policy's `unattendedDecisions`:

| Value | A user-only decision taken with nobody present |
| :- | :- |
| `wait` (default) | Counts for nothing: the item waits for a person |
| `count` | Counts as the agent's own word |
| `validator` | Is the validator's, under a named rule: a spec approval when the gap round found nothing to decide, or a decision's stated default |

The validator never waives an objection, never skips a gate and never skips a test-first record. Some decisions are a person's in every policy: signing an audit's report, removing a mark from a knowledge entry, and saying yes to an install of a team's tool.

A doubt still stops the work: `crew question <id> add` records the question and posts it where it can, and the item waits for a person's answer.

## The journey

A journey works a mission with nobody present:

```sh
crew journey start "<mission>" [--until <time>] [--max-usd <n>] [--allow push]
```

- It runs detached `claude -p` sessions under a launchd agent, on macOS.
- It works on a branch `journey/<id>` in a worktree of its own, so your checkout is not touched.
- It splits the mission into crew items, each with every gate.
- A usage limit or an error backs off and resumes.
- What no rule can decide waits, and the mission goes on with its other parts.
- Its sessions' own shell commands run in a sandbox that writes the worktree, git's folder of the main checkout and the temporary folder, and reaches no host.

The defaults are twelve hours and 60 USD. There is no push, release or deploy unless `--allow push` was given at the start, and there is no merge.

`crew journey status` says where it stands, `crew journey stop <id>` ends it, and `crew journey report <id>` prints the report, which puts the decisions taken without you first.

## Mail between projects

The projects of one workspace can send each other requests. A workspace is declared per project in the policy (`mail.workspace`), and mail never leaves it.

- Four types: a question, a change request, a notice, a blocker.
- A project accepts questions and notices by default; a change request only where its policy says so.
- When no session is live at the destination, the engine opens a bounded one there: read-only for a question, on a branch for a change request the policy allows, never merging or deploying.
- A message carries a priority that the receiver confirms or lowers with a reason, and never raises.
- `crew mail inbox`, `crew mail read <id>`, `crew mail reply <id>` and `crew mail status` show and answer it; `crew workspace status` lists every project of the workspace from the records.

A message from another session is a request, not an order: the agent presents it to you as it would a request of yours.

## A task handed to an implementer

On a plan whose tasks touch disjoint files, a task can go to an implementer: a headless session in a worktree on its own branch, which runs the method on the task as its own item and replies when it is proven. The lead merges a proven child (`crew task <id> merge T-n`) and then runs its own gates on the merged tree.

## What to check before you rely on it

- Set `unattendedDecisions` on purpose. With the default, an unattended item that meets a decision waits, which is the safe behaviour and can look like a stall.
- Give a journey a ceiling you accept (`--max-usd`, `--until`).
- Read the journey's report from its first section: the decisions taken without you.

The skill a journey's session reads is [`wizardingcode-journey`](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/plugins/core/skills/wizardingcode-journey/SKILL.md); the decision behind it is [ADR 0020](https://github.com/WizardingCode-io/wizardingcode-developer-crew/blob/main/docs/adr/0020-a-journey-works-on-a-mission-with-nobody-present.md). The policy's keys are in [Configuration](Configuration).
