# 0041. After a defect the reviews go in turns

- Status: accepted (item 2026-12-22-003; the user approved the option and its contract on 2026-12-22).
- Date: 2026-12-22

## Context

The verdict asks for every review, the judge's ruling and the full test gate on the code as it stands, so any edit makes them all stale. The gate run then named the whole team again after each fix. Over the last five items reviewed on OpenCode 2 there were 164 reviews. 81 of them repeated a reviewer whose last round had no defect, and 15 of those 81 found one. In item 2026-12-18-001 the full suite finished 24 times, 7.5 hours.

## Decision

1. An approval of earlier code is never kept: 15 finds in 81 repeats say it would lose defects.
2. The order changes. Once a review of the item found a defect, the engine names one step at a time: fix it, have the reviewers with a defect open see the new code, and, when none is open, have every reviewer who has not seen the final code see it. The judge rules after that, and the full test gate runs last.
3. What a gate's last review found is kept in `review/inputs.json`, taken from the judge's recorded ruling, or from the reviewer's findings file when there is none. An answer that cannot be read counts as a review still due.
4. The gate run, `crew status`, `crew judgement record` and the Stop hook print the step (`Reviews now: …`). Nothing refuses a session that does more than the step asks.

## Consequences

- Replaying the real rounds of the five items gives about 91 reviews in place of 164. This is an estimate: another order would have changed the rounds themselves. Items with few rounds gain little or nothing.
- A defect a waiting reviewer would have found shows later, in the closing round, and its fix asks for another closing round.
- A failure in a far part of the project shows at the end, when the full test gate runs.
- The verdict's rules are not touched, so an item is proven by what proved it before.
- A todo's own review (`review/T-n/`) keeps its order.
