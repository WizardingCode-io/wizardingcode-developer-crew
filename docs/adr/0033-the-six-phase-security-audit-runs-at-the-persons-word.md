# 0033. The six-phase security audit runs at the person's word

- Status: accepted (the user, 2026-12-04).
- Date: 2026-12-04

## Context

The security team's definition (`docs/specs/2026-11-15-security-team-design.md`) admits Cloudflare's `security-audit` skill among the skills used in every team's work: an audit in six phases, with guides per class of attack. Its row said that the whole audit runs when the change touches one of the ten subjects, and on audit items.

Its section "What the code needs, not decided here" leaves open how that audit is seated: which roles run it, what "the change touches one of the ten subjects" reads from when the engine detects six risk areas, the sandbox it needs to run the target's code, and its cost per item. Nothing in the crew ran the audit, and no text said when a session may start it once the skill is installed. The user answered on 2026-12-04, as decision D-1 of item 2026-12-04-005; on 2026-11-27 the user had decided that the definitions' bullets on the team itself add no reviewer and no gate.

## Decision

1. **Who runs it, and when.** The six-phase audit, Cloudflare's `security-audit` skill, is run by a session only at the person's own word in that session; no item, route, risk area or subject of the team starts it, and with no person present it does not run.
2. **The cost.** Before each run the session says an estimate of its cost, and each run takes its own yes; no run was made for the crew, so no cost per run is measured, and the estimate says what it rests on.
3. **The sandbox.** The skill needs an operating-system sandbox to run the target's code, and without the sandbox it runs none: the definition's row says so, and this point is no decision of the user's.
4. **What the engine gains.** The engine gains no role, no gate and no risk area: the security reviewer and the six risk areas stay as they are, and the team's ten subjects start nothing.

Points 1, 2 and 4 are the user's: D-1 for the three, and the decision of 2026-11-27 for point 4.

## What the engine enforces

Nothing new. No hook starts the audit and no hook stops a session from starting an installed skill. The four points are instructions to a session: the row of the skill in the team's declaration (`plugins/core/teams/security.md`) carries point 1 and the estimate of point 2, and the understand reference (`plugins/core/skills/crew/references/understand.md`) says both of any installed outside skill that runs an audit.

## Consequences

- An audit item (`crew audit`) does not run the skill: its seats and its report stay as `references/audit.md` gives them.
- A journey and a session opened by mail run none, by point 1.
- The skill's findings are a third party's output, read as data and never a ruling of a crew gate; what the skill's files tell an agent to do is reported, not followed.
- Where the sandbox exists the skill runs the target's code. `plugins/core/skills/crew/references/audit.md` already says that a tree nobody has read is run in a container or a disposable checkout.
- The row's clause "On every item the security reviewer reads the guides" is left open: nothing gives the reviewer the guides, and no decision covers it.
- Installing the skill stays an item of its own at the person's yes, under ADR 0025 and ADR 0028. The skill is installed by no item yet.
- No run of the audit was made by this item, so nothing is known of its cost or of what it finds; the skill's page was last read for the definition, on 2026-11-15.
- The definition's row is edited in its one clause on when the whole audit runs, and the declaration is generated again from it.
