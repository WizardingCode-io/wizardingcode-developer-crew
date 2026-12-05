// Item 2026-12-03-007: the user's four decisions of 2026-12-03 on installing outside skills as they
// are (inventory item 11), recorded as ADR 0028. The engine carries the one it can read from a
// row's own line: a line of `npx skills add` is run with its carrier's telemetry off.

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pluginRoot } from "../src/runtimes.ts";
import { rowInstall, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, tempDir, testEnv } from "./helpers.ts";

const ITEM = "2026-12-03-007";
const TEAMS = [
  "security",
  "etl",
  "qa",
  "architects",
  "devops",
  "researchers",
  "agentic-os",
  "frontend",
];
const HEADER = "| Tool or service | Server or skills | Read at | How it is installed |";
const RULE = "| :- | :- | :- | :- |";
const SKILLS_NOTE =
  "    npx skills add: downloads and runs the npm package `skills` first, which the row does not say is its publisher's; the package sends usage data to skills.sh unless `DISABLE_TELEMETRY` is set, so the session runs the line under `runs`, which also turns off the package's security-audit requests (ADR 0028)";
const row = (name: string, page: string, last: string) =>
  `| ${name} | its skills | ${page} | ${last} |`;
const state = (last: string) =>
  rowInstall(["A tool", "its skills", "https://a.test/p", last], new Set());

/** A plugin root of the test's own: the eight teams' files, the ETL's with one install table of the rows given. */
function ownRoot(rows: readonly string[]): string {
  const root = tempDir("crew-outside-skills-");
  mkdirSync(join(root, "teams"));
  for (const team of TEAMS) {
    const text =
      team === "etl"
        ? ["### Installed", "", HEADER, RULE, ...rows, ""].join("\n")
        : "## 3. Nothing\n";
    writeFileSync(join(root, "teams", `${team}.md`), text);
  }
  return root;
}

test(`${ITEM} AC-1: the form prints a ready row of npx skills add with the note of its telemetry and the line to run with it off, a line each in the row's order`, () => {
  const project = makeRepo({ "README.md": "x\n" });
  const root = ownRoot([
    row("One", "https://a.test/one", "`npx skills add a/b`"),
    row("Two", "https://a.test/two", "`npx skills add c/d`, then `npx skills add e/f --skill g`"),
  ]);
  const answer = sourcesCommand(root, ["etl"], {
    project: { cwd: project, claudeFolder: null, env: testEnv() },
  });
  expect(answer.code).toBe(0);
  const lines = answer.text.split("\n");
  const one = lines.findIndex((line) => line.includes("https://a.test/one"));
  expect(lines.slice(one + 1, one + 4)).toEqual([
    "  install: ready",
    SKILLS_NOTE,
    "    runs: DISABLE_TELEMETRY=1 npx skills add a/b",
  ]);
  const two = lines.findIndex((line) => line.includes("https://a.test/two"));
  expect(lines.slice(two + 1, two + 5)).toEqual([
    "  install: ready",
    SKILLS_NOTE,
    "    runs: DISABLE_TELEMETRY=1 npx skills add c/d",
    "    runs: DISABLE_TELEMETRY=1 npx skills add e/f --skill g",
  ]);
});

test(`${ITEM} AC-6: beside a prompt line the skills line alone is prefixed, in the row's order; library-skills has no runs (a control); a held row has none`, () => {
  const mixed = state("`/plugin install a@b`, then `npx skills add c/d`");
  expect(mixed.state).toBe("ready");
  expect(mixed.state === "ready" ? mixed.runs : null).toEqual([
    "claude plugin install a@b --scope project",
    "DISABLE_TELEMETRY=1 npx skills add c/d",
  ]);
  const reversed = state("`npx skills add c/d`, then `/plugin install a@b`");
  expect(reversed.state === "ready" ? reversed.runs : null).toEqual([
    "DISABLE_TELEMETRY=1 npx skills add c/d",
    "claude plugin install a@b --scope project",
  ]);
  // The control: it passes before the code and holds that no other form is prefixed.
  const other = state("`uvx library-skills install --skill a --yes --claude`");
  expect(other.state).toBe("ready");
  expect("runs" in other).toBe(false);
  const held = state("`npx skills add c/d --token $TOKEN`");
  expect(held).toEqual({
    state: "held",
    reason: "its line takes a value of the machine, a token or a key",
  });
});

const ADR = join(
  import.meta.dir,
  "..",
  "..",
  "..",
  "docs",
  "adr",
  "0028-outside-skills-are-installed-as-they-are-under-four-rules.md",
);
const PHRASES = [
  "accepted (the user, 2026-12-03)",
  "adr 0010",
  "adr 0017",
  "adr 0025",
  "only by a line its publisher's page gives for that part alone",
  "the row stays held",
  "are read again",
  "the commit read is pinned",
  "before their yes",
  "under a bsd licence, mit or apache-2.0",
  "under mpl-2.0 or the lgpl",
  "never copied into the crew's own skills",
  "already holds its licence",
  "disable_telemetry=1",
  "do_not_track=1",
  "cannot turn it off",
  "security-audit requests",
  "remain limited to confirmed-public github repositories",
  "48b26c6",
  "nothing in their place",
  "no hook enforces",
  "lifts no hold",
  "nothing holds an install to the commit read",
  "installs the whole set",
  "were not established",
  "decision 4",
  "decision 5",
  "the definitions' text is not edited",
];

test(`${ITEM} AC-3: ADR 0028 records the user's four decisions on outside skills, what the engine enforces and what it does not`, () => {
  const text = readFileSync(ADR, "utf8").toLowerCase();
  for (const phrase of PHRASES) expect(text, phrase).toContain(phrase);
});

const SENTENCES =
  "A ready row whose line opens with `npx skills add` or `npx -y skills add` prints, under `runs`, that line with `DISABLE_TELEMETRY=1` before it: the page, read again, must still give the line without those words, the ask says that the package's telemetry and its security-audit requests are off, and the session runs the `runs` line as printed. At any install of an outside skill (ADR 0028): a part of a library is installed only by a line its page gives for that part alone; a set by a community or by one person has its page and its skills' files read again, the commit read said to the person and what changed since the last read said before the yes; a tool that sends telemetry and cannot turn it off is said before the yes.";

test(`${ITEM} AC-4: the understand reference tells a session what ADR 0028 asks of it at an install`, () => {
  const text = readFileSync(
    join(pluginRoot(), "skills", "crew", "references", "understand.md"),
    "utf8",
  );
  expect(text).toContain(SENTENCES);
});
