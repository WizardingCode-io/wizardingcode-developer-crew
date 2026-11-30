// Item 2026-11-30-008: the knowledge base's freshness windows. A research entry carries its kind,
// its access date and its kind's window (the user's D-1 of 2026-11-30, from BMad Deep Recon at
// e435a22); past its window it shows as old in crew knowledge and in an item's knowledge.md.

import { expect, test } from "bun:test";
import { readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { addEntry, entryLine, entryText, knowledgeText, oldness } from "../src/knowledge.ts";
import { type KnowledgeEntry, RESEARCH_WINDOWS } from "../src/types.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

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
  const run = async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
  return { run, env, cwd };
}

/** An entry as the base holds it, with the fields the lines print. */
const entry = (research?: KnowledgeEntry["research"]): KnowledgeEntry => ({
  id: "K-1",
  kind: "validated-solution",
  title: "Cache lifetime",
  workspace: null,
  project: "p",
  projectRoot: "/p",
  confidential: false,
  item: null,
  commit: null,
  stacks: [],
  paths: [],
  words: ["cache"],
  text: "The cache lives one hour.",
  source: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  confirmedBy: [],
  contradictedBy: [],
  ...(research ? { research } : {}),
});
const BEFORE = `K-1 · validated-solution · "Cache lifetime" · alone · unmarked · confirmed 0, contradicted 0`;

test("2026-11-30-008 AC-1: the eight research kinds and their windows in months, as the user's table gives them", () => {
  expect(RESEARCH_WINDOWS).toEqual({
    code: null,
    documentation: 1,
    news: 1,
    practice: 24,
    market: 3,
    flows: 3,
    voice: 18,
    academic: 12,
  });
});

test("2026-11-30-008 AC-6: a window ends on the access date plus its months, clamped to the month's last day, and the entry is old on a day after", () => {
  const doc = (accessed: string) => entry({ kind: "documentation", accessed, windowMonths: 1 });
  expect(oldness(doc("2026-10-30"), "2026-11-30")?.old).toBe(false);
  expect(oldness(doc("2026-10-30"), "2026-12-01")?.old).toBe(true);
  expect(oldness(doc("2026-01-31"), "2026-02-28")?.old).toBe(false);
  expect(oldness(doc("2026-01-31"), "2026-03-01")?.old).toBe(true);
  expect(
    oldness(entry({ kind: "code", accessed: "2020-01-01", windowMonths: null }), "2026-12-01"),
  ).toBeNull();
  expect(oldness(entry(), "2026-12-01")).toBeNull();
  expect(entryLine(doc("2026-10-30"), "2026-12-01")).toBe(
    `${BEFORE} · old (accessed 2026-10-30, window 1 months)`,
  );
  expect(entryLine(doc("2026-10-30"), "2026-11-30")).toBe(BEFORE);
  expect(entryLine(entry({ kind: "market", accessed: null, windowMonths: 3 }), "2026-11-30")).toBe(
    `${BEFORE} · old (accessed unknown)`,
  );
  const show = (e: KnowledgeEntry, today: string) => entryText(e, today).split("\n")[1];
  expect(show(doc("2026-10-30"), "2026-12-01")).toBe(
    "research: documentation · accessed 2026-10-30 · window 1 months, old",
  );
  expect(show(doc("2026-10-30"), "2026-11-30")).toBe(
    "research: documentation · accessed 2026-10-30 · window 1 months",
  );
  expect(show(entry({ kind: "market", accessed: null, windowMonths: 3 }), "2026-11-30")).toBe(
    "research: market · accessed unknown · window 3 months, old",
  );
  expect(
    show(entry({ kind: "code", accessed: "2020-01-01", windowMonths: null }), "2026-11-30"),
  ).toBe("research: code · accessed 2020-01-01 · window none");
});

test("2026-11-30-008 AC-6: through the CLI, list, show and an item's knowledge.md mark an old entry, and leave a code entry and an entry with no research record as before", async () => {
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const c = io(root);
  const paths = repoPaths(root, c.env);
  const project = { workspace: null, project: "p", projectRoot: realpathSync(root) };
  const draft = (title: string, research?: KnowledgeEntry["research"]) => ({
    ...project,
    kind: "validated-solution" as const,
    title,
    confidential: false,
    item: null,
    commit: null,
    stacks: [],
    paths: [],
    words: ["cache", "lifetime"],
    text: `${title}: the cache lives one hour.`,
    source: null,
    ...(research ? { research } : {}),
  });
  addEntry(
    paths.userDir,
    draft("Old docs", { kind: "documentation", accessed: "2020-01-01", windowMonths: 1 }),
  );
  addEntry(
    paths.userDir,
    draft("Code read", { kind: "code", accessed: "2020-01-01", windowMonths: null }),
  );
  addEntry(paths.userDir, draft("Plain"));
  const list = (await c.run("knowledge", "list")).out.split("\n");
  expect(list.find((l) => l.startsWith("K-1 "))).toEndWith(
    " · old (accessed 2020-01-01, window 1 months)",
  );
  expect(list.find((l) => l.startsWith("K-2 "))).toEndWith("confirmed 0, contradicted 0");
  expect(list.find((l) => l.startsWith("K-3 "))).toEndWith("confirmed 0, contradicted 0");
  expect((await c.run("knowledge", "show", "K-1")).out).toContain(
    "research: documentation · accessed 2020-01-01 · window 1 months, old",
  );
  expect((await c.run("knowledge", "show", "K-3")).out).not.toContain("research:");
  const answers = JSON.stringify({
    work_type: "chore",
    is_vague: 0.1,
    scope: 0,
    touches_auth: 0,
    touches_payments: 0,
    touches_personal_data: 0,
    touches_data_migration: 0,
    touches_infra: 0,
    touches_public_api: 0,
  });
  const started = await c.run(
    "start",
    "Cache lifetime too short",
    "--answers",
    answers,
    "--criterion",
    "x",
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  const lines = readFileSync(join(root, ".crew", "work", id, "knowledge.md"), "utf8").split("\n");
  expect(lines.find((l) => l.startsWith("- K-1 "))).toEndWith(
    " · old: research again before relying on it",
  );
  expect(lines.find((l) => l.startsWith("- K-2 "))).not.toContain("old");
  expect(lines.find((l) => l.startsWith("- K-3 "))).not.toContain("old");
});

test("2026-11-30-008 AC-7: an access date that is not a valid YYYY-MM-DD date reads as unknown, never fresh", () => {
  for (const accessed of ["2026-13-45", "2026-02-30", "2026-2-3", ""]) {
    const e = entry({ kind: "documentation", accessed, windowMonths: 1 });
    expect([accessed, oldness(e, "2026-01-01")?.old]).toEqual([accessed, true]);
    expect([accessed, entryLine(e, "2026-01-01")]).toEqual([
      accessed,
      `${BEFORE} · old (accessed unknown)`,
    ]);
  }
});

test("2026-11-30-008 AC-4: an item's knowledge.md ends an old hit's line with the advice to research it again", () => {
  const old = entry({ kind: "documentation", accessed: "2026-10-30", windowMonths: 1 });
  const hit = (e: KnowledgeEntry) => ({ entry: e, reasons: ["word cache"], jev: null, score: 1 });
  expect(knowledgeText("I-1", [hit(old)], null, "2026-12-01")).toBe(
    `# Knowledge for I-1\n\n- K-1 · validated-solution · "Cache lifetime" · alone · word cache · jev not asked · old: research again before relying on it\n`,
  );
});

test("2026-11-30-008 AC-5: an entry with no research record prints as before", () => {
  const plain = entry();
  expect(entryLine(plain, "2026-12-01")).toBe(BEFORE);
  expect(entryText(plain, "2026-12-01").split("\n")[1]).toBe("project: p (/p)");
  expect(
    knowledgeText(
      "I-1",
      [{ entry: plain, reasons: ["word cache"], jev: null, score: 1 }],
      null,
      "2026-12-01",
    ),
  ).toBe(
    `# Knowledge for I-1\n\n- K-1 · validated-solution · "Cache lifetime" · alone · word cache · jev not asked\n`,
  );
});
