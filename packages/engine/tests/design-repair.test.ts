// The design repair (item 2026-12-17-001): the crew's skill for a screen that exists and reads as
// generated, distilled from heydamir/unslop under CC BY 4.0. Each row reads the skill's files as a
// session would. The rows prove that the text holds these rules, not that a session follows them,
// and not that a repaired screen is preferred.
import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DIR = "plugins/core/skills/wizardingcode-design-repair";
const PARTS = ["SKILL.md", "sources.md", "references/scripts.md"];
const repoFile = (path: string): string => readFileSync(join(ROOT, path), "utf8");
const part = (name: string): string =>
  existsSync(join(ROOT, DIR, name)) ? repoFile(`${DIR}/${name}`) : "";

/** The text of a `##` section, from its heading to the next heading of that level. */
function section(text: string, title: string): string {
  const start = text.indexOf(`## ${title}\n`);
  if (start < 0) return "";
  const rest = text.slice(start + title.length + 4);
  const end = rest.search(/^## /m);
  return end < 0 ? rest : rest.slice(0, end);
}

/** The numbered step of the skill with this number, from its number to the next step's. */
function step(n: number): string {
  const body = section(part("SKILL.md"), "Steps");
  const marks = [...body.matchAll(/^(\d+)\. \*\*/gm)];
  const at = marks.findIndex((m) => m[1] === String(n));
  if (at < 0) return "";
  return body.slice(marks[at]?.index, marks[at + 1]?.index ?? body.length);
}

/** The pass of step 5 whose bullet opens with this name, up to the next pass. */
function pass(name: string): string {
  const body = step(5);
  const start = body.indexOf(`   - **${name}`);
  if (start < 0) return "";
  const rest = body.slice(start + 1);
  const end = rest.indexOf("\n   - **");
  return end < 0 ? rest : rest.slice(0, end);
}

function holds(text: string, phrases: string[]): void {
  for (const phrase of phrases) expect(text, phrase).toContain(phrase);
}

const CREDIT = ["Damir Sokolovsky", "https://github.com/heydamir/unslop", "CC BY 4.0"];

/** The order of the five passes, by the words each bullet opens with. */
const PASSES = [
  "Rhythm first",
  "Surfaces",
  "Words, then type",
  "Parts",
  "Pictures and motion last",
];

test("repair AC-9: the skill has the design skills' form, its sources file gives the credit the licence asks, and the strategy skill every frontend change reads sends a session to it", () => {
  for (const name of PARTS) expect(existsSync(join(ROOT, DIR, name)), name).toBe(true);
  const skill = part("SKILL.md");
  expect(skill).toContain("name: wizardingcode-design-repair");
  expect(skill).toContain("disable-model-invocation: true");
  const description = /^description: "(.*)"$/m.exec(skill)?.[1] ?? "";
  expect(description.length).toBeGreaterThan(0);
  expect(description.length).toBeLessThanOrEqual(200);
  for (const heading of ["When", "Inputs", "Steps", "Output", "Done when", "Provenance"])
    expect(skill, heading).toContain(`## ${heading}\n`);
  // What section 3(a)(1) of the licence asks: the creator, the material's address, the licence
  // with its address, the disclaimer, and that the material was modified.
  const sources = part("sources.md");
  holds(sources, [
    ...CREDIT,
    "@heydamir",
    "https://creativecommons.org/licenses/by/4.0/",
    "`896748a`",
    "its rules were modified",
    "disclaimer of warranties",
    "does not endorse",
  ]);
  // The credit stands in each file that holds a rule of the source, with the words that say
  // the rules were changed.
  for (const name of ["SKILL.md", "references/scripts.md"]) {
    holds(part(name), CREDIT);
    expect(part(name), name).toContain("with changes");
  }
  // The method's frontend page is at its cap of 8 KB, so the skill every frontend change reads
  // first, which that page names, sends a session on.
  const strategy = repoFile("plugins/core/skills/wizardingcode-frontend-strategy/SKILL.md");
  expect(strategy).toContain(
    "A change to a screen that exists and reads as generated then reads `wizardingcode-design-repair`",
  );
  expect(repoFile("plugins/core/skills/crew/references/frontend.md")).toContain(
    "`wizardingcode-frontend-strategy`",
  );
});

test("repair AC-2: an audit with where each sign lives, then one of three sizes of change, and a screen with no sign is left", () => {
  holds(step(1), ["before reading the code", "as a person sees it"]);
  holds(step(2), [
    "`design/repair.md`",
    "one line a sign, with the file and the place that holds it",
    "A sign is a default nobody chose",
    "is no sign",
  ]);
  const size = step(3);
  holds(size, [
    "one of three sizes",
    "before any edit",
    "every pass of step 5",
    "only the lines of the audit are fixed",
    "written as a suggestion and not built",
    "No sign: say so",
    "At most three small refinements",
    "applied only at the person's yes",
    "A good screen is never changed to make it different",
  ]);
  expect(size.match(/^ {3}- /gm) ?? []).toHaveLength(3);
});

test("repair AC-3: five passes in one fixed order, with the rules of product screens", () => {
  const body = step(5);
  holds(body, [
    "Five, in this order",
    "each finished over the whole screen before the next starts",
  ]);
  const at = PASSES.map((name) => body.indexOf(`   - **${name}`));
  for (const [i, index] of at.entries()) expect(index, PASSES[i]).toBeGreaterThan(-1);
  expect(at).toEqual([...at].sort((a, b) => a - b));
  expect(body.match(/^ {3}- \*\*/gm) ?? []).toHaveLength(5);
  holds(pass("Rhythm first"), [
    "rows of 32 to 36 px with 2 to 4 px between them",
    "A group's inner gaps are smaller than the gaps between groups",
    "figures align to the end of their column",
  ]);
  holds(pass("Words, then type"), [
    "A change is written with what it is compared to",
    "`+12% vs last month`",
    "never greets",
  ]);
  holds(pass("Parts"), [
    "from one set, the project's, at one size and one stroke",
    "An inner radius is the outer radius less the padding between the two",
    "never under 4 px",
    "A stat card is a label, a figure and its change",
    "no small chart is added to fill it",
    "One chart is the main one and plainly the largest",
    "A chart has one accent",
    "several hues only where series must be told apart",
  ]);
  holds(pass("Pictures and motion last"), [
    "no new decoration takes its place",
    "A transition names its properties and never all of them",
  ]);
  // The direction comes before the passes, and the check after them.
  holds(step(4), [
    "Where the project has `design/direction.md`, it stands",
    "five lines",
    "never a word every template claims",
    "wait for the person's answer",
    "this rule is the crew's own",
  ]);
  holds(step(6), ["read the audit line by line", "another product's name"]);
  holds(section(part("SKILL.md"), "What stays"), [
    "the order of its sections",
    "Nothing is invented",
    "never shrunk into a narrow centred column",
  ]);
});

test("repair AC-4: the reference holds the rules for right-to-left scripts and for Korean, Japanese and Chinese", () => {
  const scripts = part("references/scripts.md");
  expect(part("SKILL.md")).toContain("`references/scripts.md`");
  holds(section(scripts, "Right to left"), [
    '`dir="rtl"`',
    "`lang`",
    "start and end properties",
    "A container is never mirrored with a transform",
    "An icon that shows a direction or an order is mirrored",
    "`<bdi>`",
    '`<bdi dir="ltr">`',
    "One system of digits a screen",
    "Letter spacing is 0 at every size",
    "No italic",
    "1.6 to 1.8",
    "a noun or an infinitive",
    "is copied exactly, with its marks",
    "never written by the session",
  ]);
  holds(section(scripts, "Korean, Japanese and Chinese"), [
    "A family made for the script",
    "a check that the web font loads",
    "Han characters are shared by the three languages",
    "Headings of 600 to 700 are normal",
    "1.5 to 1.7",
    "`word-break: keep-all`",
    "`overflow-wrap: anywhere`",
    "`line-break: strict`",
    "Punctuation of one system a screen",
  ]);
  holds(scripts, ["checked by no native reader", "this rule is the crew's own"]);
});

test("repair AC-5: the repair is no gate, a list of signs is a hypothesis, and the crew's standard stands over the source's values", () => {
  const not = section(part("SKILL.md"), "What the repair is not");
  holds(not, [
    "no gate",
    "proves nothing",
    "are owed after it as before",
    "A list of signs is a hypothesis",
    "No study read measures",
    "step 4 comes before step 5",
    "the crew's stand",
    "body text of 16 px or more where the source gives 14 to 15",
    "the project's icon set where the source names one by default",
    "a monospace label only where the direction asks for it",
    "records no video, saves no live site and offers no paid service",
  ]);
  // The skill names no icon set and gives no body size under the crew's floor.
  for (const name of ["SKILL.md", "references/scripts.md"]) {
    expect(part(name).length, name).toBeGreaterThan(0);
    expect(part(name).toLowerCase(), name).not.toContain("lucide");
    expect(part(name), name).not.toMatch(/\b1[45] ?px\b/);
  }
  holds(part("sources.md"), ["What was not taken", "What is the crew's own"]);
});

test("repair AC-6: the ledger holds the source and one row a rule, the ADR records the exception, and the wiki lists the skill", () => {
  const ledger = JSON.parse(repoFile("docs/sources/ledger.json")) as {
    sources: { name: string; licence: string; commit: string }[];
    rows: {
      source: string;
      rule: string;
      status: string;
      file?: string;
      text?: string;
      proof?: string;
    }[];
  };
  expect(ledger.sources.find((s) => s.name === "unslop")).toEqual({
    name: "unslop",
    licence: "CC-BY-4.0",
    commit: "896748a",
  });
  const rows = ledger.rows.filter((r) => r.source === "unslop");
  expect(rows).toHaveLength(55);
  expect(new Set(rows.map((r) => r.rule)).size).toBe(55);
  expect(new Set(rows.map((r) => r.text)).size).toBe(55);
  const files = PARTS.map((name) => `${DIR}/${name}`);
  for (const row of rows) {
    expect(row.status, row.rule).toBe("in");
    expect(files, row.rule).toContain(row.file ?? "");
    expect(row.file, row.rule).not.toBe(`${DIR}/sources.md`);
    expect(row.proof, row.rule).toBe("design-repair.test.ts");
    expect((row.text ?? "").length, row.rule).toBeGreaterThanOrEqual(12);
    expect(repoFile(row.file ?? ""), row.rule).toContain(row.text ?? "\u0000");
  }
  expect(rows.filter((r) => r.file === `${DIR}/SKILL.md`)).toHaveLength(40);
  expect(rows.filter((r) => r.file === `${DIR}/references/scripts.md`)).toHaveLength(15);
  holds(part("sources.md"), [
    "Fifty-five rules",
    "forty in `SKILL.md`",
    "fifteen in `references/scripts.md`",
  ]);
  const adr = repoFile("docs/adr/0017-outside-sources-enter-the-core-distilled.md");
  holds(adr, [
    "## Note of 2026-12-17 (item 2026-12-17-001",
    "`wizardingcode-design-repair`",
    "CC BY 4.0 stands outside decision 5",
    "`896748a`",
    "is no ruling that another source under CC BY 4.0 may enter",
    "Damir Sokolovsky",
  ]);
  const wiki = repoFile("docs/wiki/Skills.md");
  const description = /^description: "(.*)"$/m.exec(part("SKILL.md"))?.[1] ?? "\u0000";
  expect(wiki).toContain(`| \`wizardingcode-design-repair\` | ${description} |`);
});

test("repair AC-8: the definition's row names the commit read, and its declaration follows", () => {
  for (const file of [
    "docs/specs/2026-11-16-frontend-team-design.md",
    "plugins/core/teams/frontend.md",
  ]) {
    const row = repoFile(file)
      .split("\n")
      .find((line) => line.startsWith("| unslop |"));
    expect(row, file).toBeDefined();
    holds(row ?? "", [
      "read at commit `620163e`",
      "read again at commit `896748a` on 2026-12-17",
      "`wizardingcode-design-repair`",
      "Still owed: the licence file beyond its section 3",
    ]);
    expect(row ?? "", file).not.toContain("the two other scripts beyond the lines read");
  }
});
