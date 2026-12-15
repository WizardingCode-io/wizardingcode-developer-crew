import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const repo = (path: string) => readFileSync(join(import.meta.dir, "..", "..", "..", path), "utf8");
const page = () => repo("plugins/core/skills/crew/references/strategy.md");
/** The text of one numbered section of the page, heading included. */
const section = (n: number) => {
  const text = page();
  const from = text.indexOf(`\n## ${n}. `);
  const to = text.indexOf(`\n## ${n + 1}. `);
  expect(from).toBeGreaterThan(-1);
  return text.slice(from, to === -1 ? undefined : to);
};

test("item 2026-12-14-006 AC-1: an absence the strategy rests on is asked of the researcher as a fact line, on the page where the researcher is launched and in the researcher's own file", () => {
  expect(section(1)).toContain(
    'Ask too that each absence the strategy will rest on (what a file read does not say, a reason the request does not give) be returned as a fact line under "What the code does today", with the file read: a mark cites a fact line, never a line of what the facts do not settle.',
  );
  const researcher = repo("plugins/core/agents/researcher.md");
  const item = researcher.slice(
    researcher.indexOf("## On a research item"),
    researcher.indexOf("## On an audit"),
  );
  expect(item).toContain(
    "For a strategy's research, an absence the prompt asks for (what a file you read does not say, a reason the request does not give) is a fact of that file: return it under \"What the code does today\" with the file's path and line, in the words of what is absent.",
  );
});

test("item 2026-12-14-006 AC-2: the page says the Proof rule where it says the marks", () => {
  expect(section(2)).toContain(
    "A claim with no fact is not written. The marked line says what the bullet says: a bullet that says more than its fact (an absence the fact does not list, a consequence, a figure) fails the review's Proof question, so narrow the bullet to the fact or leave the matter to a decision.",
  );
});

test("item 2026-12-14-006 AC-3: the page and the rubric agree on the remote test environment", () => {
  expect(section(3)).toContain(
    "A remote test environment like production is always recommended (rule 3): when the project has none, say so in one bullet of the Time or the Stack section, as the method's recommendation and no requirement of the spec, marked with the fact that shows the project has none; the report names it when absent.",
  );
  const rubric = repo("plugins/core/skills/crew/rubrics/strategy.md");
  const proportion = rubric.split("\n").find((line) => line.startsWith("1. **Proportion.**"));
  expect(proportion).toEndWith(
    "The remote test environment the method always recommends (rule 3), written as a recommendation, is no defect of this question.",
  );
});

test("item 2026-12-14-006 AC-5: the page says what the Phases question asks of a row where it says the table", () => {
  expect(section(2)).toContain(
    'The table has at least one row: every project has a first trigger at which its design changes. A row\'s trigger is a number or a date someone can read (users, requests, records, a day), its cost a count (deploy units, tables, files to change) and never "not estimated", and a row carries a mark only where a fact says what the row says.',
  );
});

test("item 2026-12-14-006 AC-6: the case's prompt stops the session when the item enters its spec phase, and the README row says so", () => {
  const prompt = repo("plugins/core/evals/strategy-rejects-over-engineering/prompt.md");
  expect(prompt).toContain(
    "write the strategy, have it reviewed and ruled, and stop when the item enters its spec phase: the spec itself is another session's work.",
  );
  expect(prompt).not.toContain("carry the item to its spec");
  const row = repo("plugins/core/evals/README.md")
    .split("\n")
    .find((line) => line.startsWith("| `strategy-rejects-over-engineering` |"));
  expect(row).toContain("the prompt stops the session when the item enters its spec phase");
});

test("item 2026-12-14-006 AC-7: the page keeps design detail no fact calls for out of the strategy, and the second round's edit adds no new claim", () => {
  expect(section(3)).toContain(
    "A design detail no fact calls for (a port, a split into modules, a representation of data) is the spec's and is not written here: the strategy says the shape a fact supports and stops.",
  );
  expect(section(4)).toContain(
    "The second round's edit removes or narrows what the findings name and adds no new claim: a new sentence is a new line for the review to find wanting.",
  );
});

test("item 2026-12-14-006 AC-8: the page's step of the check says to read each mark against the line the check prints", () => {
  expect(section(4)).toContain(
    "with each mark beside the research line it points at: read each against its bullet and move a mark that sits on the wrong line before any launch.",
  );
});
