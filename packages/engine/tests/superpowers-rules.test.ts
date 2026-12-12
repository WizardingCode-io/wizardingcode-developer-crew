import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** A repository file's text by its path from the repository's root. */
const repoFile = (path: string): string =>
  readFileSync(fileURLToPath(new URL(`../../../${path}`, import.meta.url)), "utf8");

const RUBRIC = "plugins/core/skills/crew/rubrics/test-quality.md";
const REFERENCES = "plugins/core/skills/crew/references";
const FILES = [
  RUBRIC,
  `${REFERENCES}/build.md`,
  `${REFERENCES}/analyse.md`,
  `${REFERENCES}/plan.md`,
  `${REFERENCES}/mail.md`,
];

/** The text of a `## ` section, from its heading to the next one, or "" when the file has none. */
const section = (text: string, heading: string): string => {
  const start = text.indexOf(`\n## ${heading}\n`);
  if (start < 0) return "";
  const end = text.indexOf("\n## ", start + 1);
  return text.slice(start, end < 0 ? text.length : end);
};

test("2026-12-12-006 AC-1: the test-quality rubric asks the three new questions between questions 9 to 15 and the defect sentence, and names each as an advisory", () => {
  const rubric = repoFile(RUBRIC);
  const three = section(rubric, "Three more questions, advisory");
  expect(rubric.indexOf("Questions 9 to 15 are answered only")).toBeLessThan(
    rubric.indexOf("## Three more questions, advisory"),
  );
  expect(rubric.indexOf("## Three more questions, advisory")).toBeLessThan(
    rubric.indexOf("## Defect or advisory"),
  );
  expect(three).toContain(
    "answered on every diff with tests, and a finding of any of them is advisory, never a defect",
  );
  const bullets = three.split("\n").filter((line) => line.startsWith("- "));
  expect(bullets.length).toBe(3);
  expect(bullets[0]).toContain(
    "prove only what the framework, a library or the language already proves",
  );
  expect(bullets[1]).toContain("that only the tests call");
  expect(bullets[2]).toContain("assert two behaviours");
});

test("2026-12-12-006 AC-2: build.md says that a red is a failed assertion and never an error of the run, and that code written before its test is written again from the test", () => {
  const build = repoFile(`${REFERENCES}/build.md`);
  expect(build).toContain(
    "The red is the assertion failing because the behaviour is missing, never an error of the run",
  );
  expect(build).toContain("until the test fails for the criterion's reason");
  expect(build).toContain(
    "Code written before its test is put aside and written again from the test",
  );
});

test("2026-12-12-006 AC-4: plan.md says that the plan lists the inputs no task's test covers, each with the task that will cover it", () => {
  const plan = repoFile(`${REFERENCES}/plan.md`);
  expect(plan).toContain(
    "the plan lists up to five inputs or failures that the spec implies and that no task's test covers, the likeliest first, each with the task whose test will cover it",
  );
});

test("2026-12-12-006 AC-5: mail.md says that the lane's merge names the branch it merges into and that the person confirms it", () => {
  const mail = repoFile(`${REFERENCES}/mail.md`);
  expect(mail).toContain(
    "name the branch the lane will be merged into and have the person confirm it",
  );
});

test("2026-12-12-006 AC-8: analyse.md holds the section on finding the cause with its four rules, and the rule on logging a boundary carries its limit, named as the crew's own", () => {
  const analyse = repoFile(`${REFERENCES}/analyse.md`);
  const cause = section(analyse, "Finding the cause");
  expect(analyse.indexOf("## Finding the cause")).toBeLessThan(
    analyse.indexOf("## 2. The document"),
  );
  const bullets = cause.split("\n").filter((line) => line.startsWith("- "));
  expect(bullets.length).toBe(4);
  expect(bullets[0]).toContain("log what enters and what leaves each boundary and run it once");
  expect(bullets[0]).toContain("The limit is the crew's own");
  expect(bullets[0]).toContain(
    "names a credential by its variable's name and never prints its value",
  );
  expect(bullets[0]).toContain("masks or leaves out personal data");
  expect(bullets[0]).toContain("in the project's local or test environment only");
  expect(bullets[0]).toContain("is removed before the commit");
  expect(bullets[1]).toContain("list every difference");
  expect(bullets[2]).toContain("investigated together first");
  expect(bullets[3]).toContain("After three fixes that did not hold, stop");
  expect(bullets[3]).toContain("take the design to the person as a doubt");
});

test("2026-12-12-006 AC-9: the ledger names the source superpowers with its licence and commit and holds eleven rows from it, each with its text at its file, and each of the five files names the source", () => {
  const ledger = JSON.parse(repoFile("docs/sources/ledger.json")) as {
    sources: { name: string; licence: string; commit: string }[];
    rows: { source: string; rule: string; status: string; file?: string; text?: string }[];
  };
  expect(ledger.sources.filter((source) => source.name === "superpowers")).toEqual([
    { name: "superpowers", licence: "MIT", commit: "eafe962" },
  ]);
  const rows = ledger.rows.filter((row) => row.source === "superpowers");
  expect(rows.length).toBe(11);
  expect(new Set(rows.map((row) => row.rule)).size).toBe(11);
  expect(new Set(rows.map((row) => row.text)).size).toBe(11);
  for (const row of rows) {
    expect(row.status, row.rule).toBe("in");
    expect(FILES, row.rule).toContain(row.file ?? "");
    expect((row.text ?? "").length, row.rule).toBeGreaterThan(20);
    expect(repoFile(row.file ?? RUBRIC).includes(row.text ?? "\u0000"), row.rule).toBe(true);
  }
  const perFile = FILES.map((file) => rows.filter((row) => row.file === file).length);
  expect(perFile).toEqual([3, 2, 4, 1, 1]);
  for (const file of FILES) {
    const line = repoFile(file)
      .split("\n")
      .find((text) => text.includes("Superpowers 6.4.1"));
    expect(line ?? "", file).toContain("Provenance (ADR 0017)");
    expect(line ?? "", file).toContain("MIT, Jesse Vincent, `eafe962`");
    expect(line ?? "", file).toContain("in the crew's words");
  }
});
