# 0030. A learned item enters use with its record and a person's approval

- Status: accepted (the user, 2026-12-03).
- Date: 2026-12-03

## Context

Rule 11 of the agentic-os team's definition (`docs/specs/2026-11-16-agentic-os-team-design.md`) says: "What the system learns enters use with provenance, version and a person's approval, and no agent rewrites its own instructions without that."

The definition's section "What the code needs, not decided here" leaves open where the provenance, the version and the person's approval of a learned item are recorded, and what stops an agent from changing its own instructions before the approval. The user answered the four open points on 2026-12-03, as decisions D-1 to D-4 of item 2026-12-03-009.

## Decision

1. **Whom the rule binds.** Rule 11 binds the product the team builds and the crew's own agent while it works in a client's project: the agent proposes a change to an instruction file as a diff, and the change enters only on the person's approval.
2. **The record.** A learned item has an entry in a file of the client's repository that says where it came from, its version, which is the commit that brought it in, and who approved it and when; nothing the system learned enters use without its entry. The entry holds no secret's value and no person's data beyond the name of who approved, and points to its source without copying it.
3. **The approval.** The approval is always a person's: a judge's ruling may inform it and is never the approval.
4. **What stops the change.** In the product, the instruction files stand outside what its agents may write, by a permission rule and never by a line of a prompt. Where the product's platform has no such rule, the session says so to the person before the design is accepted.

## What the engine enforces

Nothing new. The engine's guard names no instruction file of a client's project, and by the user's decision it gains no rule for one. On the standard and full routes it refuses a source edit before the build phase, and a change of the crew's agent is held by the item's gates and its leads; neither is the approval of point 1. The four points are instructions to a session of the team, which no hook enforces; the team's skill `wizardingcode-agentic-improvement-loop` gives each as a row.

## Consequences

- An instruction file is a file that tells an agent what to do: a prompt, an agent's definition, a skill, a hook, a project's instructions file. The project's person says which files these are where it is not plain.
- The record is the client's, in the client's repository, in a file the project names. The approver's name is kept because the record needs it, and nothing more of a person is; where a lesson came from a person's words, the entry points to where they are kept and does not copy them.
- With no person present no learned item enters use and no instruction file of the product is changed: no validator's answer is the approval.
- A permission rule is the product's own access control (what its agents may write), as the definition's rule 2 leaves to the product.
- The crew's own improvement loop is not changed: it edits the crew's own skill and agents under ADR 0013 and ADR 0015, where a judge rules. Point 3 rules a client's product and the crew's agent in a client's project, not that loop.
- The crew's own base (`crew learn`) is not a client product's record: its entries are the crew's, held by a proven item. This ADR adds no field to it.
- Whether what an agent writes at run time to a memory that later steers it is a learned item is not decided here. It is left to the memory's skill (`wizardingcode-agentic-memory`), which holds no rule of the crew's on it today. Until it is decided, the risk OWASP ASI06 names for a memory stands open; for an instruction file, points 1 and 4 answer it.
- The runtime adapters `crew projects update` writes into a project are the crew's own files, written by its command, and not a learned item.
- Fine-tuning stays out, save the user's decision on a concrete case, as the definition says.
- The definition's text is not edited, so no declaration is regenerated.
