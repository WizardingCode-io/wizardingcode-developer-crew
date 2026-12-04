# 0032. The jury of the frontend proof is three to five people

- Status: accepted (the user, 2026-12-04).
- Date: 2026-12-04

## Context

The frontend team's definition (`docs/specs/2026-11-16-frontend-team-design.md`) says, in its section "How the new team is proven", that the team runs on a real project of the user's, with real photographs, and that the result is judged blind against today's crew by the user and other people the user names, besides the gates.

Its section "What the code needs, not decided here" leaves the jury's protocol open in two bullets: how many people, how the blind comparison against today's crew is run, what counts as preferred, how outliers are treated, which project and which kind. The team's skill `wizardingcode-frontend-verification` said the protocol was the user's to say, and carried the definition's rule 9, "One model's verdict counts as one juror's", which the definition gives as the session's reading from the research. The user answered three points on 2026-12-04, as decisions D-1 to D-3 of item 2026-12-04-002, and had chosen the project on 2026-11-16.

## Decision

1. **The jurors.** Three to five people: the user and the people the user names. A model's verdict is said beside the jury's and is no juror's vote. This replaces the second sentence of the definition's rule 9, "One model's verdict counts as one juror's", which was the session's reading.
2. **The pair.** The same brief and the same real photographs are built twice: once by the crew without the frontend team's skills and once with them. How the build without them is made (an earlier release of the plugin, or the team's skills withheld) is fixed by the item that runs the proof and said in its record.
3. **The vote.** Each juror sees the two builds as an unlabelled pair, in an order drawn at random for that juror, and says which one is preferred, alone, before seeing another juror's vote. A juror who knows which build is which says so; that vote is written down and not counted.
4. **Preferred.** The new team's build is preferred when a strict majority of the counted votes prefer it. No vote is dropped as an outlier. A tie, a minority, or fewer than three counted votes is not preferred, and the team is not called consolidated.
5. **The project.** rockport-new, of the kind e-commerce: the user's choice of 2026-11-16, written here for the first time.
6. **The record.** The votes are written in a file of the real project's repository: one line a juror, with the side chosen as it was shown, the date, and whether the vote was blind. The file that says which side was which build is opened only after the last vote. The result is then written under finding 210 of `docs/real-use/findings.md`, a file of a public repository: the number of counted votes for each build and whether the new team's build was preferred, and no juror's name or label.

Points 2 (the way the first build is made), 3 (the vote that is not blind) and 6 are the session's, taken under the crew's standing rules; the user may replace them.

## What the engine enforces

Nothing. The engine has no record of a juror's vote and no command for one; `ScoreRecord` holds a model's readings alone. The six points are instructions to a session of the team, which no hook enforces; the team's skill `wizardingcode-frontend-verification` gives them as rows.

## Consequences

- The design review's three readers stay what ADR 0018 calls them: three readers of one model are no jury, and their score is said beside the jury's result, never in its place.
- A juror is named in the record by the name or the label the user gives, and nothing else of a person is written: no address, no contact, no comment a juror did not ask to be kept.
- With no person present there is no jury: no validator's answer and no model's reading is a vote.
- The gates stand beside the jury, as the definition says: a preferred result with a failing gate is not a proven site.
- By point 3 a vote that is not blind is not counted, so the majority of point 4 is of the counted votes and not of the jurors named: with five jurors and two votes not blind, two of the three counted votes make the build preferred.
- The session that builds the pair knows which build is which. The item that runs the proof shows the builds under names that say nothing of the arm and keeps the file of point 6 out of the jurors' view; the user, who is a juror, votes blind only if that holds.
- Two builds of a whole site cost about twice one. The run is the user's, in the user's own session of the project.
- Awwwards' form (at least 18 jurors, the 3 furthest scores dropped) and Nielsen's three to five evaluators stay in the skill as sources; of the two the protocol takes the number, and drops no vote because three to five are too few to drop one.
- The definition's text, the request document and the declaration are not edited: rule 9 stands there in the request's words, and until a later item amends them this ADR and the skill's rows are where the user's decision is read.
- No proof was run by this item.
