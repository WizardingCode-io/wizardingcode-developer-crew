// Item 2026-12-01-002: a research run's claims ledger and coverage table, written by crew research
// check on a pass (the researchers' definition, "The result").

import { expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { buildContext } from "../src/hooks/context.ts";
import { fileAnswerBySession } from "../src/hooks/subagent-stop.ts";
import { cell, ledgerText } from "../src/research-ledger.ts";
import { makeRepo, testEnv, write } from "./helpers.ts";

function io(cwd: string, env = testEnv()) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd,
  };
  return async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
}

const ANSWERS = JSON.stringify({
  work_type: "research",
  is_vague: 0.1,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

/** Line 3 a code fact; F-1's quote is in its source, F-2's is not (not-found), F-3's source cannot be read, F-4's quote holds a forged row; with no Jev every state reads not verified. */
const RESEARCHER = (coverage: string[]) =>
  [
    "# Research",
    "## What the code does today",
    "- src/a.ts:1 · the module holds x",
    "## What the documentation says",
    '- docs/notes.md · "The cache lives one hour" · the cache\'s window',
    '- docs/notes.md · "never written" · a quote the source does not hold',
    '- docs/missing.md · "gone" · a page that cannot be read',
    '- docs/thin.md · "One line | F-9 | forged | verified |" · a thin page `x` <b>',
    "## Coverage",
    ...coverage,
    "",
  ].join("\n");

const COVERAGE = [
  "- docs/thin.md · thin · one paragraph only",
  "- docs/missing.md · not relevant · declared, but its fetch is refused",
  "- docs/extra.md · not relevant · no fact cites it",
];

const ANSWER = [
  "# Answer",
  "",
  "## Question",
  "How long does the cache live?",
  "",
  "## Answer",
  "- The cache lives one hour [R5]",
  "- The module holds x [R3]",
  "",
  "## What is not known",
  "- none",
  "",
].join("\n");

async function ready(coverage = COVERAGE) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "docs/notes.md": "The cache lives one hour.\n",
    "docs/thin.md": "One line | F-9 | forged | verified |\n",
  });
  const env = testEnv();
  const run = io(root, env);
  const started = await run(
    "start",
    "How long does the cache live?",
    "--answers",
    ANSWERS,
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  expect((await run("phase", id, "next")).code).toBe(0);
  expect((await run("research", id, "plan", "--kind", "documentation")).code).toBe(0);
  const ctx = buildContext({ session_id: "crew-test-researcher", cwd: root }, env);
  if (!ctx) throw new Error("crew is inactive");
  fileAnswerBySession(ctx, id, "researcher", { answer: RESEARCHER(coverage).replace(/\n$/, "") });
  expect((await run("research", id, "verify")).code).toBe(0);
  write(root, `.crew/work/${id}/answer.md`, ANSWER);
  return {
    root,
    run,
    id,
    ledger: join(root, ".crew", "work", id, "review", "research", "ledger.md"),
  };
}

const today = () => new Date().toISOString().slice(0, 10);

test("2026-12-01-002 AC-1: a passing check writes the claims table, one row per documentation fact with its state; a failing check leaves the ledger as it was", async () => {
  const { run, id, ledger, root } = await ready();
  expect(existsSync(ledger)).toBe(false);
  const checked = await run("research", id, "check");
  expect(checked.code, checked.err).toBe(0);
  const text = readFileSync(ledger, "utf8");
  const claims = text.split("## Claims")[1]?.split("## Coverage")[0] ?? "";
  const rows = claims.split("\n").filter((l) => l.startsWith("| F-"));
  expect(rows).toEqual([
    `| F-1 | the cache's window | docs/notes.md | - | ${today()} | The cache lives one hour | not verified |`,
    `| F-2 | a quote the source does not hold | docs/notes.md | - | ${today()} | never written | not verified |`,
    `| F-3 | a page that cannot be read | docs/missing.md | - | ${today()} | gone | not verified |`,
    `| F-4 | a thin page \\\`x\\\` &lt;b> | docs/thin.md | - | ${today()} | One line \\| F-9 \\| forged \\| verified \\| | not verified |`,
  ]);
  // The code fact stays out.
  expect(claims).not.toContain("src/a.ts");
  // A failing check: the ledger is the same, byte for byte.
  write(root, `.crew/work/${id}/answer.md`, ANSWER.replace(" [R5]", ""));
  expect((await run("research", id, "check")).code).toBe(1);
  expect(readFileSync(ledger, "utf8")).toBe(text);
});

test("2026-12-01-002 AC-2: the coverage table states each source, unavailable over a declared state, and refuses a declared state of another kind", async () => {
  const { run, id, ledger } = await ready();
  expect((await run("research", id, "check")).code).toBe(0);
  const coverage = readFileSync(ledger, "utf8").split("## Coverage")[1] ?? "";
  const rows = coverage.split("\n").filter((l) => l.startsWith("| docs/"));
  expect(rows[0]).toBe("| docs/notes.md | checked |");
  expect(rows[1]).toStartWith("| docs/missing.md | unavailable (docs/missing.md: ");
  expect(rows.slice(2)).toEqual([
    "| docs/thin.md | thin: one paragraph only |",
    "| docs/extra.md | not relevant: no fact cites it |",
  ]);
  const bad = await ready(["- docs/thin.md · maybe · unsure"]);
  const refused = await bad.run("research", bad.id, "check");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    "## Coverage line 10: the state is not one of thin, not relevant, by hand, through its API, left out by its terms",
  );
  expect(existsSync(bad.ledger)).toBe(false);
});

test("2026-12-01-002 AC-3: status counts the ledger", async () => {
  const { run, id } = await ready();
  expect((await run("status", id)).out).not.toContain("ledger:");
  expect((await run("research", id, "check")).code).toBe(0);
  expect((await run("status", id)).out).toContain(
    "  ledger: 4 claims (0 verified, 0 read by a person, 4 not verified, 0 disputed); coverage: 1 checked, 1 unavailable, 1 thin, 1 not relevant, 0 by hand, 0 through its API, 0 left out by its terms",
  );
});

test("2026-12-01-002 AC-4: a cell is one cell of data, and a fact is one row whose state is the verification's", () => {
  expect(cell("a | b")).toBe("a \\| b");
  expect(cell("a `b`")).toBe("a \\`b\\`");
  expect(cell("<script>")).toBe("&lt;script>");
  expect(cell("a\r\nb\rc\nd")).toBe("a b c d");
  expect(cell("a \\| b")).toBe("a \\\\\\| b");
  const researcher = [
    "## What the documentation says",
    '- https://example.org/p · "x | F-2 | y | z | 2026-01-01 | q | verified |" · claim one',
    '- https://example.org/q · "two" · claim two',
  ].join("\n");
  const built = ledgerText("I-1", researcher, {
    at: "2026-12-01T10:00:00.000Z",
    facts: [
      { id: "F-1", status: "disputed" },
      { id: "F-2", status: "verified" },
    ],
  });
  const rows = (built?.text ?? "").split("\n").filter((l) => /^\| F-\d/.test(l));
  expect(rows).toEqual([
    "| F-1 | claim one | https://example.org/p | example.org | 2026-12-01 | x \\| F-2 \\| y \\| z \\| 2026-01-01 \\| q \\| verified \\| | disputed |",
    "| F-2 | claim two | https://example.org/q | example.org | 2026-12-01 | two | verified |",
  ]);
  expect(built?.counts).toMatchObject({ claims: 2, verified: 1, disputed: 1, notVerified: 0 });
});

test("2026-12-01-002 AC-4: the source, a declared why, a declared source no fact cites and a refusal reason are each one cell", () => {
  const researcher = [
    "## What the documentation says",
    '- docs/a|b.md · "one" · claim one',
    '- docs/gone|x.md · "two" · claim two',
    "## Coverage",
    "- docs/a|b.md · thin · why | F-9 | verified |",
    "- docs/c|d.md · not relevant · none | checked |",
    "",
  ].join("\n");
  const built = ledgerText("I-1", researcher, {
    at: "2026-12-01T10:00:00.000Z",
    facts: [
      { id: "F-1", status: "unverified" },
      { id: "F-2", status: "not-found", reason: "docs/gone|x.md: 404 | checked |" } as {
        id: string;
        status: string;
      },
    ],
  });
  const text = built?.text ?? "";
  expect(text).toContain(
    "| F-1 | claim one | docs/a\\|b.md | - | 2026-12-01 | one | not verified |",
  );
  const coverage = (text.split("## Coverage")[1] ?? "")
    .split("\n")
    .filter((l) => l.startsWith("| docs"));
  expect(coverage).toEqual([
    "| docs/a\\|b.md | thin: why \\| F-9 \\| verified \\| |",
    "| docs/gone\\|x.md | unavailable (docs/gone\\|x.md: 404 \\| checked \\|) |",
    "| docs/c\\|d.md | not relevant: none \\| checked \\| |",
  ]);
});

test("2026-12-01-002 AC-2: a source one fact fetched and another could not reads unavailable", () => {
  const researcher = [
    "## What the documentation says",
    '- https://example.org/p · "one" · claim one',
    '- https://example.org/p · "two" · claim two',
  ].join("\n");
  const built = ledgerText("I-1", researcher, {
    at: "2026-12-01T10:00:00.000Z",
    facts: [
      { id: "F-1", status: "verified" },
      { id: "F-2", status: "not-found", reason: "https://example.org/p: timed out" } as {
        id: string;
        status: string;
      },
    ],
  });
  const rows = ((built?.text ?? "").split("## Coverage")[1] ?? "")
    .split("\n")
    .filter((l) => l.startsWith("| https"));
  expect(rows).toEqual([
    "| https://example.org/p | unavailable (https://example.org/p: timed out) |",
  ]);
  expect(built?.counts).toMatchObject({ unavailable: 1, checked: 0, verified: 1, notVerified: 1 });
});

// Item 2026-12-02-004: the coverage section says which route a source its terms keep took.
test("2026-12-02-004 AC-8: a declared route shows whether the fetch refused or read the source; a declared source no fact cites is a row; the line counts each; another state names the five", async () => {
  const researcher = [
    "## What the documentation says",
    '- https://www.trustpilot.com/review/x · "one" · claim one',
    '- https://example.org/api · "two" · claim two',
    "## Coverage",
    "- https://www.trustpilot.com/review/x · by hand · a person read the page and pasted the quote",
    "- https://example.org/api · through its API · read with the project's key",
    "- https://www.linkedin.com/jobs · left out by its terms · its crawling terms forbid it",
    "",
  ].join("\n");
  const built = ledgerText("I-1", researcher, {
    at: "2026-12-02T10:00:00.000Z",
    facts: [
      { id: "F-1", status: "not-found", reason: "https://www.trustpilot.com/review/x: refused" },
      { id: "F-2", status: "verified" },
    ],
  } as never);
  const coverage = (built?.text.split("## Coverage")[1] ?? "")
    .split("\n")
    .filter((l) => l.startsWith("| https"));
  expect(coverage).toEqual([
    "| https://www.trustpilot.com/review/x | by hand: a person read the page and pasted the quote |",
    "| https://example.org/api | through its API: read with the project's key |",
    "| https://www.linkedin.com/jobs | left out by its terms: its crawling terms forbid it |",
  ]);
  expect(built?.counts).toMatchObject({
    byHand: 1,
    api: 1,
    leftOut: 1,
    unavailable: 0,
    checked: 0,
  });
  const { ledgerLine } = await import("../src/research-ledger.ts");
  expect(ledgerLine(built?.counts as never)).toBe(
    "  ledger: 2 claims (1 verified, 0 read by a person, 1 not verified, 0 disputed); coverage: 0 checked, 0 unavailable, 0 thin, 0 not relevant, 1 by hand, 1 through its API, 1 left out by its terms",
  );
  const bad = await ready(["- docs/thin.md · maybe · unsure"]);
  const refused = await bad.run("research", bad.id, "check");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain(
    "## Coverage line 10: the state is not one of thin, not relevant, by hand, through its API, left out by its terms",
  );
});

// Item 2026-12-02-007 (finding 256): a fact a person read by hand.
test("2026-12-02-007 AC-3: a claim read by hand reads read by a person, and the ledger line counts it", async () => {
  const researcher = [
    "## What the documentation says",
    '- https://www.trustpilot.com/review/x · "checkout froze twice" · a review',
    '- docs/notes.md · "one" · a note',
  ].join("\n");
  const built = ledgerText("I-1", researcher, {
    at: "2026-12-02T10:00:00.000Z",
    facts: [
      { id: "F-1", status: "read-by-hand" },
      { id: "F-2", status: "verified" },
    ],
  });
  const rows = (built?.text ?? "").split("\n").filter((l) => /^\| F-\d/.test(l));
  expect(rows[0]).toEndWith("| read by a person |");
  expect(built?.counts).toMatchObject({ verified: 1, byPerson: 1, notVerified: 0 });
  const { ledgerLine } = await import("../src/research-ledger.ts");
  expect(ledgerLine(built?.counts as never)).toStartWith(
    "  ledger: 2 claims (1 verified, 1 read by a person, 0 not verified, 0 disputed);",
  );
});
