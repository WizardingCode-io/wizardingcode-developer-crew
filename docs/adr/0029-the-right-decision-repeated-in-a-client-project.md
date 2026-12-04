# 0029. The right decision, repeated, in a client project

- Status: accepted (the user, 2026-12-03).
- Date: 2026-12-03

## Context

The agentic-os team's definition (`docs/specs/2026-11-16-agentic-os-team-design.md`) holds the user's decision of 2026-11-16 on how an assistant's routing is measured, "the right decision, repeated": per project, a set of the client's real cases and a closed set of tools and flows; the assistant chooses the right tool or flow in more than 90% of the cases; each case is run several times and counted right only if right every time; the task's final outcome is measured apart.

Its section "What the code needs, not decided here" leaves five things open: where the client's cases live and who supplies them; who closes the set of tools and flows; how many times a case is run; how a judge is calibrated against people where one is used; what the cost bound of a run is and where it is said. Where the cases live is answered by the definition itself: the suite is in files in the client's repository. The user answered four of the others on 2026-12-03, as decisions D-1 to D-4 of item 2026-12-03-008. The fifth, who closes the set, was taken by the session and confirmed by the user the same day.

## Decision

1. **The cases.** The project's person supplies or approves each case. The team may draft a case from a real failure the project already recorded, and no case counts until the person approved it. The cases stay in files in the client's repository, as the definition says.
2. **The closed set.** The set of tools and flows is closed by the project's person, on the team's proposal, before the first run. The session took this point under the crew's rule that a decision is the user's, in words, and the user confirmed it on 2026-12-03, after the item that wrote this ADR closed.
3. **The runs.** Each case is run five times and counts as right only if it is right all five times. The user chose five over the three the crew's own suite runs.
4. **The judge.** Where a model is the judge, the person labels a sample of at least 20 cases, and the judge's grades count only where it agrees with the person on 90% or more of the sample; below that the grades are said as not calibrated.
5. **The cost.** No figure is fixed: the session says the estimate before every run, runs only on the person's yes for that run, and sets the runner's own cap to the figure said; with no person present no run starts.

## What the engine enforces

Nothing. The engine has no gate, no profile field and no record of a client's eval. The five points are instructions to a session of the team, which no hook enforces; the team's skill `wizardingcode-agentic-routing-measurement` gives each as a row.

ADR 0026's table reads three shapes of promptfoo: `share`, `redteam run|eval|discover`, and `eval` with `--share` or `--remote`. Where a project sets `actingCommands` to `ask` they are asked, and in a session opened by mail or by a journey they are denied. By ADR 0026's own words `--remote` on a command other than `eval`, and sharing turned on by promptfoo's configuration, pass, and the rule is a reminder and no security boundary: rule 5 of the definition is held by the session, not by the hook.

## Consequences

- "More than 90% of the cases" and "the task's final outcome is measured apart" stand as the definition gives them. This ADR adds nothing to them.
- Five runs make a client's eval cost about five times one pass of its cases. The estimate said before the run carries it.
- A runner with no cap of its own cannot be held to the figure said: the session says so before the yes.
- The crew's own suite keeps three runs and its own judge rule (`scripts/eval.ts`). This ADR rules a client project's eval alone.
- With no person present no eval of a client runs: the yes of point 5 is a person's own, in that session, and no validator's answer is that yes.
- The yes of point 5 is on the cost alone. It lifts nothing of the definition's rules 4 and 5: an eval runs in the project's own local or test environment, never against the client's real data, and nothing of the client leaves for Promptfoo's service.
- A case drafted from a recorded failure may hold the client's data or a person's. It is written only in the client's repository, no secret's value is copied into it, and the person's approval of point 1 covers what it holds. The sample the person labels for point 4 is the client's data too and lives with the suite.
- The definition's text is not edited, so no declaration is regenerated.
