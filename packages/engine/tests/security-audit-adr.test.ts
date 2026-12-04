// Item 2026-12-04-005: the user's decision of 2026-12-04 on how the six-phase audit of the security
// team's definition is seated (inventory item 24), recorded as ADR 0033 and given to a session by
// the row of the skill and by one sentence of the understand reference.

import { expect, test } from "bun:test";
import { type CliIo, main } from "../src/cli.ts";
import { makeRepo, testEnv } from "./helpers.ts";
import { repoFile, run } from "./team-skills-kit.ts";

const ITEM = "2026-12-04-005";
const ADR = "docs/adr/0033-the-six-phase-security-audit-runs-at-the-persons-word.md";
const DEFINITION = "docs/specs/2026-11-15-security-team-design.md";
const DECLARATION = "plugins/core/teams/security.md";
const UNDERSTAND = "plugins/core/skills/crew/references/understand.md";
/** The ADR's four points, in its order. */
const POINTS = [
  "1. **Who runs it, and when.** The six-phase audit, Cloudflare's `security-audit` skill, is run by a session only at the person's own word in that session; no item, route, risk area or subject of the team starts it, and with no person present it does not run.",
  "2. **The cost.** Before each run the session says an estimate of its cost, and each run takes its own yes; no run was made for the crew, so no cost per run is measured, and the estimate says what it rests on.",
  "3. **The sandbox.** The skill needs an operating-system sandbox to run the target's code, and without the sandbox it runs none: the definition's row says so, and this point is no decision of the user's.",
  "4. **What the engine gains.** The engine gains no role, no gate and no risk area: the security reviewer and the six risk areas stay as they are, and the team's ten subjects start nothing.",
];
/** What the ADR says beside its points, case folded. */
const PHRASES = [
  "accepted (the user, 2026-12-04)",
  "docs/specs/2026-11-15-security-team-design.md",
  "## what the engine enforces",
  "nothing new",
  "an audit item (`crew audit`) does not run the skill",
  "a journey and a session opened by mail run none",
  "never a ruling of a crew gate",
  "is reported, not followed",
  "a container or a disposable checkout",
  "is left open",
  "adr 0025",
  "adr 0028",
  "no run of the audit was made by this item",
  "the skill is installed by no item yet",
];
/** The row of the skill, as both files open it. */
const ROW = "| Cloudflare | The `security-audit` skill";
const CLAUSE =
  "the whole audit runs in a session only at the person's word, its cost estimate said before each run (ADR 0033)";
const OLD = "the whole audit runs when the change touches one of the ten subjects";
const SENTENCE =
  "An installed outside skill that runs an audit, Cloudflare's `security-audit` among them, is run only at the person's own word in this session, its cost estimate said first and a yes for each run, never with nobody present (ADR 0033).";
/** The sentence of the reference the new one stands after, and the one it stands before. */
const BEFORE = "a tool that sends telemetry and cannot turn it off is said before the yes.";
const AFTER = "Never run a held row";
const HEADING = "### Answered on 2026-12-04 (item 2026-12-04-005)";
const LAST_SECTION = "## 6. What the code needs, not decided here";
const ANSWER = [
  "The bullet of this section on how the six-phase audit is seated was answered by the user on 2026-12-04, as ADR 0033",
  "is run by a session only at the person's own word",
  "an estimate of its cost said before each run and a yes for each",
  "without the operating-system sandbox it runs none of the target's code",
  "The engine gains no role, no gate and no risk area",
];

/** The lines `crew sources security --project` prints in a project with one manifest. */
async function projectForm(): Promise<string[]> {
  const out: string[] = [];
  const io: CliIo = {
    stdout: (t) => out.push(t),
    stderr: () => {},
    stdin: async () => "",
    env: testEnv(),
    cwd: makeRepo({ "package.json": "{}" }),
  };
  expect(await main(["sources", "security", "--project"], io)).toBe(0);
  return out.join("").split("\n");
}

test(`${ITEM} AC-1: ADR 0033 is accepted by the user, holds its four points as written, in order, and says what the engine enforces and what follows`, () => {
  const text = run(repoFile(ADR));
  const places = POINTS.map((point) => text.indexOf(point));
  expect(places.every((place) => place >= 0)).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  const folded = text.toLowerCase();
  for (const phrase of PHRASES) expect(folded, phrase).toContain(phrase);
});

test(`${ITEM} AC-2: the skill's row says in the definition and in the declaration that the whole audit runs only at the person's word, never that a subject starts it, and the project form prints it ready`, async () => {
  for (const path of [DEFINITION, DECLARATION]) {
    const rows = repoFile(path)
      .split("\n")
      .filter((line) => line.startsWith(ROW));
    expect({ path, rows: rows.length }).toEqual({ path, rows: 1 });
    expect({ path, says: rows[0]?.includes(CLAUSE) }).toEqual({ path, says: true });
    expect({ path, old: repoFile(path).includes(OLD) }).toEqual({ path, old: false });
  }
  const lines = await projectForm();
  const at = lines.findIndex((line) => line.startsWith(ROW));
  expect(lines[at]).toContain(CLAUSE);
  expect(lines[at + 1]).toBe("  install: ready");
});

test(`${ITEM} AC-3: the understand reference says, after the install of an outside skill and before the held rows, that a skill that runs an audit is run only at the person's word`, () => {
  const text = repoFile(UNDERSTAND);
  expect(text).toContain(`${BEFORE} ${SENTENCE} ${AFTER}`);
  expect(text.split(SENTENCE)).toHaveLength(2);
});

test(`${ITEM} AC-4: the definition ends with the subsection of the user's answer, which names ADR 0033 and gives its four points; its last section is still the sixth`, () => {
  const text = repoFile(DEFINITION);
  const lines = text.split("\n");
  expect(lines.filter((line) => line.startsWith("## ")).at(-1)).toBe(LAST_SECTION);
  expect(lines.filter((line) => /^#{2,3} /.test(line)).at(-1)).toBe(HEADING);
  expect(lines.filter((line) => line === HEADING)).toHaveLength(1);
  const body = text.slice(text.indexOf(`${HEADING}\n`) + HEADING.length);
  const said = run(body);
  const places = ANSWER.map((sentence) => said.indexOf(sentence));
  expect(places.every((place) => place >= 0)).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(body).not.toContain("(not opened)");
  expect(body.split("\n").some((line) => /^- https?:/.test(line))).toBe(false);
});
