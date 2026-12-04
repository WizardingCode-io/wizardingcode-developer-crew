// Item 2026-12-04-004: the user's answer of 2026-12-04 to the pack's bullet of the agentic-os team's
// definition (inventory item 22). The twelve subjects the pack does not cover enter it as the names
// of the core's skills, and the pack says of the OWASP agentic list what the definition says.

import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  ROOT,
  repoFile,
  run,
  SKILLS,
  skillFile,
  sourcesFile,
  tableRows,
  under,
} from "./team-skills-kit.ts";

const ITEM = "2026-12-04-004";
const KNOWLEDGE = "packs/agentic-os/knowledge/agentic.md";
const README = "packs/agentic-os/README.md";
const DEFINITION = "docs/specs/2026-11-16-agentic-os-team-design.md";
const ENTRY = "wizardingcode-agentic";
const HOLDER = "wizardingcode-agentic-agents-tools-prompts";
/** The twelve subjects the pack does not cover, each with its skill, in the entry skill's order. */
const PAIRS: [string, string][] = [
  ["Orchestration", "wizardingcode-agentic-routing-measurement"],
  ["Frameworks, SDKs, runtimes and models", "wizardingcode-agentic-watch"],
  ["Skills", "wizardingcode-agentic-skills-plugins"],
  ["Plugins and distribution", "wizardingcode-agentic-skills-plugins"],
  ["MCP servers", "wizardingcode-agentic-mcp-servers"],
  ["Memory", "wizardingcode-agentic-memory"],
  ["Knowledge", "wizardingcode-agentic-knowledge"],
  ["Learning and improvement", "wizardingcode-agentic-improvement-loop"],
  ["Unattended work", "wizardingcode-agentic-proactivity-unattended"],
  ["Proactivity and responsiveness", "wizardingcode-agentic-proactivity-unattended"],
  ["Keeping current", "wizardingcode-agentic-watch"],
  ["The reference assistants' engineering", "wizardingcode-agentic-watch"],
];
/** The seven subjects the definition says the pack covers, as the entry skill names them. */
const COVERED = [
  "Agents and subagents",
  "Tools for agents",
  "Prompts",
  "Evaluation",
  "Prompt injection and excessive agency",
  "Permissions and hooks",
  "Context and cost",
];
/** A line of the knowledge file that gives one subject its skill. */
const PAIR_LINE = /^- ([^:`]+): `([a-z-]+)`\.$/;
const INTRO =
  "- The crew's own skills hold the rules of the twelve subjects this file does not cover (of plugins and distribution it holds one line above), one line each below; they come with the core plugin this pack requires, and the entry skill `wizardingcode-agentic` lists all nineteen subjects.";
const README_BULLET =
  "- **The other subjects.** The knowledge file covers seven of the team's nineteen subjects and names, for each of the twelve others, the core skill that holds the crew's rule; the pack copies no rule of theirs and has no checklist for them.";

const LIST = "OWASP Top 10 for Agentic Applications for 2026";
const READ =
  "read in its PDF on 2026-11-16, by the readings of that day for the agentic-os team's definition";
const HELD =
  "this pack quotes none of its entries, and the core skill `wizardingcode-agentic-agents-tools-prompts` holds in its `sources.md` where it was read.";
const PDF = "https://genai.owasp.org/download/52117/";
/** The two sentences the pack's files held before the item. */
const GONE = [
  "is a download whose entries are not quoted here",
  "is a download; its entries are not quoted in this pack",
];

const HEADING = "### Answered on 2026-12-04 (item 2026-12-04-004)";
const LAST_SECTION = "## 6. What the code needs, not decided here";
const ANSWER = [
  "The pack's bullet of this section was answered by the user on 2026-12-04.",
  "The twelve subjects the pack does not cover enter it as the names of the core's skills:",
  "No rule is copied into the pack and no checklist is added.",
  "say that the OWASP Top 10 for Agentic Applications for 2026 was read in its PDF on 2026-11-16 and that the pack quotes none of its entries",
];

test(`${ITEM} AC-1: the pack's knowledge file names, under its last heading, the core skill of each of the twelve subjects, as the entry skill gives it, and each is a skill's folder`, () => {
  const lines = under(repoFile(KNOWLEDGE), "## Where the documentation is");
  expect(lines).toContain(INTRO);
  const named = lines.flatMap((line) => {
    const match = PAIR_LINE.exec(line);
    return match ? [[match[1], match[2]]] : [];
  });
  expect(named).toEqual(PAIRS);
  expect(lines.indexOf(INTRO)).toBeLessThan(
    lines.indexOf(`- ${PAIRS[0]?.[0]}: \`${PAIRS[0]?.[1]}\`.`),
  );

  const table = tableRows(under(skillFile(ENTRY), "## The nineteen subjects"));
  const entry = table.rows.map((row) => [row[0], row[1]?.replaceAll("`", "")]);
  expect(entry).toHaveLength(19);
  expect(entry.filter(([subject]) => !COVERED.includes(subject ?? ""))).toEqual(PAIRS);
  for (const skill of new Set([ENTRY, ...PAIRS.map(([, skill]) => skill)]))
    expect({ skill, folder: existsSync(join(ROOT, SKILLS, skill, "SKILL.md")) }).toEqual({
      skill,
      folder: true,
    });
  expect(repoFile(README).split("\n")).toContain(README_BULLET);
});

test(`${ITEM} AC-4: the pack's knowledge file and README say the agentic list was read in its PDF on 2026-11-16, that the pack quotes none of its entries and which skill holds where it was read; that skill's sources give the PDF's address; the two old sentences are gone`, () => {
  for (const path of [KNOWLEDGE, README]) {
    const text = run(repoFile(path));
    for (const phrase of [LIST, READ, HELD])
      expect({ path, phrase, said: text.includes(phrase) }).toEqual({ path, phrase, said: true });
    for (const phrase of GONE)
      expect({ path, phrase, said: text.includes(phrase) }).toEqual({ path, phrase, said: false });
    // The PDF's address stays in the core's sources: the pack's files name the page alone.
    expect({ path, pdf: text.includes(PDF) }).toEqual({ path, pdf: false });
  }
  const sources = sourcesFile(HOLDER);
  expect(sources).toContain(`"${LIST}"`);
  expect(sources).toContain(`(${PDF})`);
});

test(`${ITEM} AC-5: the definition ends with the subsection of the user's answer, which says names only, no rule copied, no checklist added and what the pack says of the agentic list; its last section is still the sixth`, () => {
  const text = repoFile(DEFINITION);
  const lines = text.split("\n");
  expect(lines.filter((line) => line.startsWith("## ")).at(-1)).toBe(LAST_SECTION);
  expect(lines.filter((line) => /^#{2,3} /.test(line)).at(-1)).toBe(HEADING);
  expect(lines.filter((line) => line === HEADING)).toHaveLength(1);
  const body = text.slice(text.indexOf(`${HEADING}\n`) + HEADING.length);
  const said = run(body);
  const places = ANSWER.map((sentence) => said.indexOf(sentence));
  expect(places.every((at) => at >= 0)).toBe(true);
  expect(places).toEqual([...places].sort((a, b) => a - b));
  expect(said).toContain("`packs/agentic-os/knowledge/agentic.md`");
  expect(said).toContain("`verifiedAgainst` is unchanged");
  expect(body).not.toContain("(not opened)");
  expect(body.split("\n").some((line) => /^- https?:/.test(line))).toBe(false);
});
