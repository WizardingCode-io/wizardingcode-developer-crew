// Item 2026-12-04-002: the user's decisions of 2026-12-04 on the jury of the frontend team's proof
// on a real project (inventory item 41), recorded as ADR 0032 and given to a session by six rows
// of the team's skill of verification.

import { expect, test } from "bun:test";
import { repoFile, sections } from "./frontend-skill-rows.ts";

const ITEM = "2026-12-04-002";
const ADR = "docs/adr/0032-the-jury-of-the-frontend-proof-is-three-to-five-people.md";
const SKILL = "plugins/core/skills/wizardingcode-frontend-verification/SKILL.md";
const DECIDED = "The crew's own file, ADR 0032, the user's decision of 2026-12-04";
/** The two rows that rest on the vote that is not counted say whose point that is. */
const WITH_THE_SESSIONS_POINT = `${DECIDED}; that a vote not blind is not counted is the session's own point, which the user may replace`;
const PHRASES = [
  "accepted (the user, 2026-12-04)",
  "docs/specs/2026-11-16-frontend-team-design.md",
  "three to five people: the user and the people the user names",
  "is no juror's vote",
  "replaces the second sentence of the definition's rule 9",
  "built twice: once by the crew without the frontend team's skills and once with them",
  "fixed by the item that runs the proof",
  "an order drawn at random for that juror",
  "before seeing another juror's vote",
  "that vote is written down and not counted",
  "a strict majority of the counted votes",
  "no vote is dropped as an outlier",
  "fewer than three counted votes is not preferred",
  // Held to point 4: the Context may quote the definition's "the team is not called consolidated".
  "preferred, and the team is not called consolidated",
  "rockport-new, of the kind e-commerce",
  "opened only after the last vote",
  "finding 210",
  "no juror's name or label",
  "the user may replace them",
  "no hook enforces",
  "three readers of one model are no jury",
  "nothing else of a person is written",
  "no validator's answer and no model's reading is a vote",
  "a preferred result with a failing gate is not a proven site",
  "the declaration are not edited",
];
/** The row the skill held before the six, as its file gave it. */
const BEFORE =
  "| The finish review of a new site judges only the captures and holds the change to its contract, promise by promise | `hypothesis` | `plugins/core/skills/crew/rubrics/design-finish.md` | The crew's own file, the finish rubric |";
/** The start of the row the skill held after them. */
const AFTER =
  "| A single evaluator found about 35 percent of the usability problems, over six projects, and three to five evaluators are recommended | `published-study` |";
/** The six rows: the rule and what the source is. */
const ROWS: [string, string][] = [
  [
    "A model's verdict is no juror's vote: it is said beside the jury's result",
    `${DECIDED}, which replaces the session's reading in rule 9 of the team's definition`,
  ],
  [
    "The jury of the proof on a real project is three to five people: the user and the people the user names; with no person present there is no jury",
    DECIDED,
  ],
  [
    "The same brief and the same real photographs are built twice, without the frontend team's skills and with them",
    DECIDED,
  ],
  [
    "Each juror sees the pair unlabelled, in an order drawn at random, and votes alone before seeing another's vote; a juror who knows which build is which says so, and that vote is not counted",
    WITH_THE_SESSIONS_POINT,
  ],
  [
    "The new team's build is preferred when a strict majority of the counted votes prefer it; no vote is dropped, and a tie, a minority or fewer than three counted votes is not preferred",
    WITH_THE_SESSIONS_POINT,
  ],
  [
    "The votes are written in a file of the real project's repository, one line a juror, named by the name or the label the user gives and nothing else of a person; the file that says which side was which build is opened only after the last vote, and the result written outside that repository is the count for each build and whether the new team's build was preferred, with no juror's name or label",
    "The crew's own file, ADR 0032, the session's own point, which the user may replace",
  ],
];

const fold = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();
const section = (title: string) => sections(repoFile(SKILL)).get(title) ?? [];

test(`${ITEM} AC-5: ADR 0032 holds the protocol's six points, what the engine enforces and what follows`, () => {
  const folded = fold(repoFile(ADR));
  for (const phrase of PHRASES) expect(folded, phrase).toContain(phrase);
});

test(`${ITEM} AC-2: the skill's six rows of the jury stand one after another between the finish review's row and Nielsen's, and no row counts a model's verdict as a juror's`, () => {
  const lines = section("New sites").filter((line) => line.startsWith("| "));
  const at = lines.indexOf(BEFORE);
  expect(at).toBeGreaterThanOrEqual(0);
  expect(lines.slice(at + 1, at + 1 + ROWS.length)).toEqual(
    ROWS.map(([rule, what]) => `| ${rule} | \`hypothesis\` | \`${ADR}\` | ${what} |`),
  );
  expect(lines[at + 1 + ROWS.length] ?? "").toStartWith(AFTER);
  expect(repoFile(SKILL)).not.toMatch(/\|[^|\n]*counts as one juror's/i);
});

test(`${ITEM} AC-3: the jury's protocol is no longer among what is not decided, and the first claim the team never makes is the new one`, () => {
  const open = section("What is not decided").filter((line) => line.startsWith("- "));
  expect(open).toHaveLength(4);
  expect(open.some((line) => /jury/i.test(line))).toBe(false);
  const never = section("What the team never claims").filter((line) => line.startsWith("- "));
  expect(never[0]).toBe(
    "- A model's verdict is no juror's vote, and the review's three readers are never called a jury.",
  );
});
