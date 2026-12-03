// Item 2026-12-03-009: the user's decisions of 2026-12-03 on rule 11 of the agentic-os team's
// definition (inventory item 35), recorded as ADR 0030 and given to a session by four rows of the
// team's skill of the improvement loop.

import { expect, test } from "bun:test";
import { repoFile, run, skillFile, tableRows, under } from "./team-skills-kit.ts";

const ITEM = "2026-12-03-009";
const ADR = "docs/adr/0030-a-learned-item-enters-use-with-its-record-and-a-persons-approval.md";
const SKILL = "wizardingcode-agentic-improvement-loop";
/** The table's heading line and the line under it stand before its rows. */
const HEAD_LINES = 2;
/** The ADR's four quotations, in its order: what the skill's rows quote. */
const SENTENCES = [
  "Rule 11 binds the product the team builds and the crew's own agent while it works in a client's project: the agent proposes a change to an instruction file as a diff, and the change enters only on the person's approval.",
  "A learned item has an entry in a file of the client's repository that says where it came from, its version, which is the commit that brought it in, and who approved it and when; nothing the system learned enters use without its entry. The entry holds no secret's value and no person's data beyond the name of who approved, and points to its source without copying it.",
  "The approval is always a person's: a judge's ruling may inform it and is never the approval.",
  "In the product, the instruction files stand outside what its agents may write, by a permission rule and never by a line of a prompt. Where the product's platform has no such rule, the session says so to the person before the design is accepted.",
];
/** The first cells of the four rows, in the same order. */
const FIRST_CELLS = [
  "The rule holds for the product and for the crew's own agent in a client's project: a change to an instruction file is proposed as a diff and enters only on the person's approval.",
  "A learned item enters use only with its entry in a file of the client's repository: where it came from, its version, the commit that brought it in, and who approved it and when; the entry holds no secret's value and no person's data beyond the approver's name, and points to its source without copying it.",
  "The approval is a person's always; a judge's ruling may inform it and is never the approval.",
  "The product's agents cannot write their own instruction files, by a permission rule and never by a line of a prompt; where the platform has no such rule, the session says so to the person before the design is accepted.",
];
const PHRASES = [
  "accepted (the user, 2026-12-03)",
  "docs/specs/2026-11-16-agentic-os-team-design.md",
  "it gains no rule for one",
  "neither is the approval of point 1",
  "no hook enforces",
  "the project's person says which files these are",
  "the approver's name is kept because the record needs it",
  "does not copy them",
  "is not decided here",
  "asi06",
  "not a learned item",
  "no validator's answer is the approval",
  "the product's own access control",
  "adr 0013",
  "adr 0015",
  "not that loop",
  "adds no field to it",
  "the definition's text is not edited",
];
/** The five rows the skill held before the item, as its file gave them. */
const STANDING = [
  "| What the system learns enters use with provenance, version and a person's approval, and no agent rewrites its own instructions without that. | `plugins/core/teams/agentic-os.md` | What the system learns enters use with provenance, version and a person's approval, and no agent rewrites its own instructions without that. |",
  "| Among what the team runs: OpenTelemetry with the GenAI conventions' version pinned and message content out of traces by default. | `plugins/core/teams/agentic-os.md` | OpenTelemetry with the GenAI conventions' version pinned and message content out of traces by default |",
  "| Fine-tuning is out, save the user's decision on a concrete case. | `plugins/core/teams/agentic-os.md` | Fine-tuning is out, save the user's decision on a concrete case. |",
  "| A prompt is versioned with the eval that pins it, and the eval is rerun after every change. | `packs/agentic-os/checklists/prompt.md` | The prompt versioned with the eval that pins it, and the eval rerun after every change. |",
  "| There is an eval per behaviour, each case run several times and compared with and without the change. | `packs/agentic-os/knowledge/agentic.md` | An eval per behaviour, each case run several times and compared with and without the change |",
];

test(`${ITEM} AC-1: ADR 0030 holds the four quotations as written, in order, and says what the engine enforces and what follows`, () => {
  const text = run(repoFile(ADR));
  const places = SENTENCES.map((sentence) => text.indexOf(sentence));
  expect(places.every((place) => place >= 0)).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  const folded = text.toLowerCase();
  for (const phrase of PHRASES) expect(folded, phrase).toContain(phrase);
});

test(`${ITEM} AC-2: the skill's last four rows quote the ADR's four quotations in its order under the four first cells, after the five rows it held`, () => {
  const rules = under(skillFile(SKILL), "## The crew's rules");
  const lines = rules.filter((line) => line.startsWith("| "));
  expect(lines.slice(HEAD_LINES, HEAD_LINES + STANDING.length)).toEqual(STANDING);
  const { rows } = tableRows(rules);
  expect(rows).toHaveLength(STANDING.length + SENTENCES.length);
  expect(rows.slice(STANDING.length)).toEqual(
    SENTENCES.map((sentence, at) => [FIRST_CELLS[at] ?? "", `\`${ADR}\``, sentence]),
  );
});
