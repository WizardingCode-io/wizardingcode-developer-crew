# Specify

Every change has a spec. Its size follows the route.

A skill these pages name (`wizardingcode-…`) is a file outside Claude's listing: `crew skill <name>` prints its path; read it there (ADR 0036).

## Fast route: criteria only

One or more criteria, each a single sentence that a test can check:

```
crew criteria <id> add "The cart total subtracts an active discount."
```

A refactor or a chore changes no behaviour. Its criterion preserves behaviour and is recorded as such. The same goes for any criterion that says "stays green", "keeps passing" or "the suite passes" on any route: it has no red run, so it is `preserve`, never `behavior`. The gates themselves (lint, typecheck, the full suite) are never a criterion; they run anyway.

```
crew criteria <id> add "Existing cart tests keep passing." --kind preserve
crew start "<request>" --answers '<json>' --preserve "Existing cart tests keep passing."
```

The engine records the before itself when the criterion is created, while the tree stands at the item's base, and says so (`before recorded for AC-n`); a line `no baseline recorded` gives the reason and the command to run before the first edit. `crew tdd after <id> AC-n` follows the change (`references/build.md`).

A criterion that passes after the change but can have no red run (an end-to-end test against a stubbed server, a check the environment cannot fail on purpose) is `observed`, not a skip:

```
crew criteria <id> add "The stubbed checkout flow passes end to end." --kind observed
```

It is proven with `crew tdd observed <id> AC-n --reason "<why no red run can exist>"`, and the report shows the reason apart from skips.

A criterion whose text a later revision made false is never removed once it has a record (evidence stays): `crew criteria supersede AC-n --by AC-m` records that AC-m's text replaces AC-n's. The report shows both, with what AC-n proved on its own; the verdict reads AC-m's proof for AC-n; AC-m must prove at least as much (a behaviour by a behaviour, a preservation by a preservation or a behaviour, an observation by any), and an objection still bound to AC-n is resolved against AC-m first.

## A contract, where one example is not enough

A criterion whose inputs vary, or that names something that must never happen, can carry a contract (ADR 0039). It is optional; a small fix takes none.

```
crew criteria <id> add "Units get a volume discount." --requires "a whole quantity of 1 or more" --ensures "10% off the total from 5 units" --never "a total below zero"
```

- A contract needs `--ensures` or `--never`, on a `behavior` criterion. Each term is one the person can refuse, in their words, with no name from the code.
- Show the contracts to the person in one message. On their yes run `crew approve <id> contracts`; the red is refused before it. A contract added, replaced or taken out afterwards waits for a new yes. With nobody present there is no such yes: write plain criteria.
- The test tries many inputs from a fixed seed and prints the line `crew criteria add` gives it (`2026-12-22-001 AC-2 counterexample: <the input>`) when one fails. Where only a few cases exist, `--check examples --reason "<why>"`, each named the same way. The line stands on its own, and a case that throws is caught and named too: a failure with no such line is no catch. What a type can make impossible is a type first; what only a person can see is an `observed` criterion.
- `--contract <mid>:<n>` is another thing: a contract of a reply in the item's mail.

## Standard route: a short spec

Write `.crew/work/<id>/spec.md` and add each criterion with `crew criteria`:

```markdown
# <title>

## Problem
One paragraph.

## Acceptance criteria
- AC-1: <observable result>
- AC-2: <observable result>

## Out of scope
What this change does not do.
```

## Full route: the complete spec, approved

Same file, written with `wizardingcode-spec-draft`, with these sections: Problem, Goals, Non-Goals, Open Questions, Critical User Journeys, Design (the chosen approach and the Alternatives rejected, with the reason), Acceptance criteria, Risks and rollback, Non-Functional Requirements where they are real risks, Out of scope. The approval follows the gap round (`references/conclave.md`), not a ritual:

- The round found nothing to decide (every decision answered or with a stated default, no blocking objection open): approve under the rule yourself, `crew approve <id> spec --validator complete-gap-round`. The engine checks the four sections, the defaults and the bindings, refuses while one is missing, and records "by the validator (rule: complete-gap-round)". No question to the user.
- The round found a decision: present it in one message (what is being decided, why, the facts, the evidence, the default you propose), wait for the user's positive word, record it with `crew decide`, then `crew approve <id> spec` yourself. Under the default policy no prompt appears and the record says "by the user, relayed by the agent".

Only in a headless session, or in bypassPermissions or dontAsk mode, the hook asks for `--mode <mode>`: the approval is recorded as the agent's or the validator's and satisfies the full route only if `policy.json` sets `unattendedDecisions` to `count` or `validator`.

The engine checks that `spec.md` exists and has a non-empty "Acceptance criteria" section before the build phase; the quality of the spec is your responsibility.

A spec that drives a command (a CLI, a script, a kit the engine runs) names the command's exit statuses among its facts: what 0 means, what each other code means, and what the item does with each (finding 115).

## A criterion on a page

A new site, a new page or a replacement look starts from `wizardingcode-design-brief` (`references/frontend.md` lists the six skills); `crew design <id> surface <mode> --invention <amount>` is recorded on every interface item on the standard and full routes, `extend` is only for a control, a state or a fix inside a page whose look stays as it is; a change to how a page or a section of it looks, a new section, a hero or a new opening, is `surface`, on an established site too.

A criterion whose result a person sees carries its page's lines under it in `spec.md`: `screen: /checkout · states: default, empty, error, success · viewports: 360, 768, 1280 · scheme: light, dark`; `motion: <what animates, its job, the value from the table> · rejected: <candidate, why>` or `motion: none`; `design: DESIGN.md` or `design: none (D-n)`. Each interaction the motion line names has its `captureMotion()` in the capture spec, whatever the route. The `--screen` flag is the record (`crew criteria <id> add "<text>" --screen checkout:error,checkout:empty`, `page:state` pairs; `crew start … --criterion "<text>" --screen …`): the engine derives the expected captures from it and writes `review/ui-plan.json`; the viewports, the scheme and the thesis live in `spec.md`, read by the reviewer and the frontend lead. The values come from the standard (`references/frontend.md`); the fast route takes its defaults and no thesis.
