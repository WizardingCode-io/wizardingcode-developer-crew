# Receive

Goal: turn the request into a brief the engine can route, and ask only what changes the plan.

## 1. Answer the typed questions

The nine questions are on the skill page (`SKILL.md`, "The nine typed questions"); answer them before anything else.

Two optional answers may join them: `kind` (choice: `client-request`, `cross-project`, `new-project`, `feature`, `issue`, `audit`) and `priority` (a level: 0 low, 1 normal, 2 high, 3 blocker). `work_type: audit` is an end-to-end audit of an existing codebase: the kind is `audit` by the type alone, the route full, the phases `receive, recognize, audit, deliver`, no criterion at start, and the report is signed by a person (`crew approve <id> audit`, never with `--mode`); the audit's run and report are `references/audit.md` (SP8). A feature that turns out to be a new project while its spec is open is raised with `crew kind <id> raise --reason "<why>"`: the strategy comes next (`references/strategy.md`). Without `kind` the engine derives it and says from what (`kind issue (from work_type fix)` at `crew start`): a fix is an issue and a new product a new project whatever the channel; an item started with `--origin` is cross-project; a request that entered from a task manager or a document is a client request; anything else is a feature. An answer is taken where the type leaves it open and refused where it would lower a fix or a new product. `priority` sets the item's priority when neither `--priority` nor an origin message gives one. An issue walks through Analyse before Understand (or before Build on the fast route): `references/analyse.md`.

## 2. Start the work item

```
crew start "<the request, as the user wrote it>" --answers '{"work_type":"fix","is_vague":0.1,"scope":0,"touches_auth":0,"touches_payments":0,"touches_personal_data":0,"touches_data_migration":0,"touches_infra":0,"touches_public_api":0}'
```

The answers are required: `crew start` refuses without them.

**A request in several parts** (two changes, "as two todos", a list of things to do in this checkout): one item, `--part "<text>"` per part at start (two to ten, one line each); the item is proven only when each part's todo is noted (`crew task <id> note T-n --part P-k`), gated and briefed (`references/plan.md`, the todo loop).

**From a task manager** (ClickUp first, through the MCP tools the session holds; Jira and Notion later): read the ticket with those tools, pass its text as the request, and record where it came from with `--source '{"channel":"task-manager","connector":"clickup","externalId":"<id>","url":"<url>","proposedPriority":"<blocker|high|normal|low>"}'`: the brief quotes the text under `## Source`, the kind is `client-request`, and the ticket's own urgency is a proposal (everything is critical in a task manager; the business decides). **From a document** in the repository: `--source '{"channel":"document","documentPath":"docs/requests/<file>.md"}'` (or the path alone, `--source docs/requests/<file>.md`, when it has no space in it) reads the document whole into the brief; a document is one item by default, and a split into several is a decision you propose with `crew decision <id> add`, never assume. The engine never calls a task manager: you read, it records.

**The triage.** A source's proposed priority is judged against the business priorities the user signed once (`crew workspace priorities` says where they stand; `crew workspace priorities accept --file <path>` copies the user's file in and signs it: a user's decision, like `crew accept`). With them signed, `crew start` confirms the proposal, or lowers it with `--priority <lower> --reason "<why>"`; a raise is refused. Without a signed file the proposal stays unconfirmed on record (`priority high (proposed, unconfirmed: no signed business priorities)`), the report says so, and `--priority` is refused until the user signs. When nobody is present and the source is a ticket, echo the triage as a comment on the ticket with the session's tools.

**A doubt about the request** is a question on record: `crew question <id> add "<text>"` (with `--mode <mode>` when nobody is present, as for every decision; the hook demands it). The engine posts it where it can and says so: to the conversation when a person is present, to `<documentPath>.questions.md` beside a request document, as a notice to the project's own mail when the policy names a workspace; a ticket is yours to post with the session's tools, then `crew question <id> posted Q-n --channel ticket --ref <comment url>`. The item waits for the user as `crew await <id> user` makes it wait. The answer is a person's: `crew question <id> answer Q-n "<answer>"`, recorded with who and when; `crew status` prints the open questions first and `crew question <id> list` all of them.

A request that came by mail carries a priority: confirm or lower it on record before the item starts (`crew mail accept <message id> [--priority <p>] --reason "<why>"`, `references/mail.md`), and the item takes the confirmed level; `--priority blocker|high|normal|low` sets an item's own, `normal` otherwise. `crew status` prints it after the route. The engine prints the id and the route with its reasons; with Jev configured and `route` among the policy's asks (`references/jev.md`), Jev reads the nine questions over the request's text first and a disagreement that tightens is applied at once, read among the reasons as `route standard → full (jev: touches_auth 0.90 (the session's 0.00))`, never one that loosens. It prints how many entries the project's decision register holds (`crew decisions` lists them; on standard and full, read it in Understand). Keep the id; every later command needs it. `--criterion "<text>"` (repeatable) records acceptance criteria at the start; on the fast route that is the whole Specify phase.

## 3. Ask what is missing

When `is_vague` was 0.5 or more, mark the work as waiting (`crew await <id> user`), ask the questions whose answers would change what you build, and nothing else. Fit the questions on one screen. When the answers come, rewrite `.crew/work/<id>/brief.md`:

```markdown
# Brief

## Goal
What the user gets when this is done, in one or two sentences.

## Context
What exists today and why it is not enough.

## Constraints
What must not change; what the user ruled out.

## Acceptance
The observable results, one per line. These become the criteria.
```

On the fast route, the brief stays as the engine wrote it.

An item the user drops is closed on their word: `crew abandon <id> --reason "<why>"` (asked like an approval; relayed under `relay`; `--mode` where nobody watches) records their decision, takes the item out of the open items and the active slot, and refuses every later change to it; every file and record stays readable. Its uncommitted changes are theirs to commit, revert or carry into a new item.
