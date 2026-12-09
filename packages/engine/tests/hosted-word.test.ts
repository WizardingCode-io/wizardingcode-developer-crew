// Item 2026-12-09-006 (finding 262): the hosted order's word test passes over an occurrence of
// "hosted" inside a phrase that denies the server's own address, and no other denial.

import { expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, recordSourcesCommand, rowInstall, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, tempDir, testEnv } from "./helpers.ts";

const ITEM = "2026-12-09-006";
const HOSTED = "hosted, so what a session asks leaves the machine";
const HOSTED_LINE = `  install: held, ${HOSTED}`;
const LINE = "`claude plugin install tool@market`";
const state = (second: string, last = LINE) =>
  rowInstall(["A tool", second, "https://a.test/p", last], new Set());
const TEAMS = [
  "security",
  "etl",
  "researchers",
  "qa",
  "architects",
  "devops",
  "agentic-os",
  "frontend",
] as const;
const form = (team: string, cwd: string) =>
  sourcesCommand(pluginRoot(), [team], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
/** The pages of the rows a form holds as hosted, in the form's order. */
const hostedPages = (lines: readonly string[]) =>
  lines.flatMap((line, at) =>
    line.startsWith("| ") && lines[at + 1] === HOSTED_LINE ? [cells(line)[2] ?? ""] : [],
  );

// Counted on 2026-12-09: each team's count line.
const COUNTS: Record<(typeof TEAMS)[number], string> = {
  security: "ready: 3 rows; held: 26 rows",
  etl: "ready: 18 rows; held: 53 rows",
  researchers: "ready: 1 row; held: 24 rows",
  qa: "ready: 5 rows; held: 22 rows",
  architects: "ready: 5 rows; held: 44 rows",
  devops: "ready: 0 rows; held: 32 rows",
  "agentic-os": "ready: 0 rows; held: 80 rows",
  frontend: "ready: 0 rows; held: 54 rows",
};
// Read on 2026-12-09: the pages the agentic-os form holds as hosted, in its order. Before this
// item the page of promptfoo's server stood among them, after opik-mcp's.
const AGENTIC_HOSTED = [
  "https://github.com/upstash/context7",
  "https://developers.openai.com/learn/docs-mcp",
  "https://docs.langchain.com/use-these-docs.md",
  "https://help.getzep.com/docs-mcp-server.md",
  "https://github.com/wandb/wandb-mcp-server",
  "https://docs.langchain.com/langsmith/langsmith-remote-mcp.md",
  "https://github.com/qdrant/mcp-server-qdrant",
  "https://docs.weaviate.io/weaviate/configuration/mcp-server.md",
  "https://supabase.com/docs/guides/getting-started/mcp.md",
  "https://github.com/laravel/boost",
  "https://github.com/modelcontextprotocol/inspector",
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server.md",
  "https://github.com/comet-ml/opik-mcp",
  "https://github.com/topoteretes/cognee",
  "https://github.com/vectorize-io/hindsight",
  "https://github.com/zilliztech/mcp-server-milvus",
  "https://github.com/redis/mcp-redis",
];

test(`${ITEM} AC-2: a cell that states the word, or denies it in any other words than the two phrases, holds its row as hosted; an address in a line holds it whatever the cell says; and over the real declarations the counts and the pages held as hosted are the written ones`, () => {
  for (const second of [
    "hosted at the vendor",
    "the vendor's hosted server",
    "no server hosted by the vendor",
    "not hosted by the vendor",
    "never hosted",
    "self-hosted",
    "without the hosted server",
    "no hosted setup needed; it calls the vendor's cloud",
    "no  hosted address",
    "kino hosted address",
    "no hosted addresses",
    "it has no hosted address; a hosted one exists too",
  ])
    expect({ second, is: state(second) }).toEqual({
      second,
      is: { state: "held", reason: HOSTED },
    });
  // The address test stands by itself.
  expect(state("it has no hosted address", "`claude plugin install x https://a.test/mcp`")).toEqual(
    { state: "held", reason: HOSTED },
  );

  const cwd = makeRepo({
    "README.md": "x\n",
    "package.json": JSON.stringify({ name: "x", dependencies: {} }),
  });
  const forms = Object.fromEntries(TEAMS.map((team) => [team, form(team, cwd)]));
  for (const team of TEAMS)
    expect(
      forms[team]?.find((line) => line.startsWith("ready: ")),
      team,
    ).toBe(COUNTS[team]);
  expect(hostedPages(forms["agentic-os"] ?? [])).toEqual(AGENTIC_HOSTED);
  // The rule can only take a hold away from a cell that holds one of its phrases: one row of the
  // declarations does, so no row of another file can have changed.
  const dir = join(pluginRoot(), "teams");
  const denying = readdirSync(dir)
    .filter((name) => name.endsWith(".md"))
    .flatMap((name) =>
      readFileSync(join(dir, name), "utf8")
        .split("\n")
        .flatMap((line, at) =>
          /no hosted (address|server)/i.test(line) ? [`${name}:${at + 1}`] : [],
        ),
    );
  expect(denying).toEqual(["agentic-os.md:209"]);
});

const READY = "`npx skills add a/b`";
const WORDY = "its last cell says more than its lines";
const PROMPTFOO = "https://github.com/promptfoo/promptfoo";
const NOT_HOSTED = "not recorded: the row is not held for being hosted";
const AT = "2026-12-09T10:00:00.000Z";
const REPO = join(import.meta.dir, "..", "..", "..");

test(`${ITEM} AC-1: a cell that says its server has no hosted address, or no hosted server, does not hold its row as hosted: the row is ready or held by what else its cells say, and the promptfoo row of the agentic-os declaration is held by its last cell's words, with no consent to give`, () => {
  for (const second of [
    "it has no hosted address",
    "on the machine; it has no hosted address. Three tools read",
    "No hosted address",
    "(no hosted server)",
  ])
    expect({ second, is: state(second, READY).state }).toEqual({ second, is: "ready" });
  // The row itself, from the real declaration: held, and no longer as hosted.
  const declaration = readFileSync(join(pluginRoot(), "teams", "agentic-os.md"), "utf8");
  const row = declaration
    .split("\n")
    .find((line) => line.startsWith("| promptfoo | promptfoo's server, MIT, on the machine"));
  if (!row) throw new Error("no row of promptfoo's server");
  expect(cells(row)[1]).toContain("it has no hosted address");
  expect(cells(row)[2]).toBe(PROMPTFOO);
  expect(rowInstall(cells(row), new Set())).toEqual({ state: "held", reason: WORDY });
  // Through the command: its state line, no line about a consent, its project line last.
  const cwd = makeRepo({
    "README.md": "x\n",
    "package.json": JSON.stringify({ name: "x", dependencies: {} }),
  });
  const lines = form("agentic-os", cwd);
  const at = lines.indexOf(row);
  expect(at).toBeGreaterThan(0);
  const under: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("  ")) break;
    under.push(line);
  }
  expect(under).toEqual([`  install: held, ${WORDY}`, "  project: does not show promptfoo (node)"]);
  // A consent at its page is refused before the row's hold is read: two rows of the declaration
  // stand at that page (the server's and the skills'), as before this item.
  expect(
    recordSourcesCommand(
      pluginRoot(),
      ["agentic-os"],
      { consented: PROMPTFOO },
      cwd,
      AT,
      null,
      testEnv(),
    ),
  ).toEqual({
    code: 1,
    text: "more than one row of this team is read at that page, so a record by its page would not say which",
  });
  // A row alone at its page that denies a hosted address: no consent line under it, and a consent
  // for it is refused as for any row that is not held for being hosted.
  const root = tempDir("crew-hosted-word-root-");
  mkdirSync(join(root, "teams"));
  for (const team of [...TEAMS, "backend"])
    writeFileSync(join(root, "teams", `${team}.md`), "## 3. Nothing\n");
  const page = "https://a.test/denies";
  writeFileSync(
    join(root, "teams", "qa.md"),
    [
      "### Installed",
      "",
      "| Tool or service | Server or skills | Read at | How it is installed |",
      "| :- | :- | :- | :- |",
      `| A tool | its server, on the machine; it has no hosted address | ${page} | ${READY} |`,
      "",
    ].join("\n"),
  );
  const own = sourcesCommand(root, ["qa"], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
  const rowAt = own.findIndex((line) => line.startsWith("| A tool "));
  expect(own[rowAt + 1]).toBe("  install: ready");
  const beneath: string[] = [];
  for (const line of own.slice(rowAt + 2)) {
    if (!line.startsWith("  ")) break;
    beneath.push(line);
  }
  expect(beneath.some((line) => line.includes("consent"))).toBe(false);
  expect(recordSourcesCommand(root, ["qa"], { consented: page }, cwd, AT, null, testEnv())).toEqual(
    { code: 1, text: NOT_HOSTED },
  );
});

test(`${ITEM} AC-3: ADR 0025's amendment says what the hosted order's word test passes over and what it does not, and finding 262 is closed by this item`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-09 (item 2026-12-09-006)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    'inside the phrases "no hosted address" and "no hosted server"',
    "and no other denial",
    '"no hosted setup"',
    "What the rule cannot know: a cell that says a server has no hosted address when it is hosted",
    "the row of promptfoo's server in the agentic-os declaration",
    "It stays held",
    '"its last cell says more than its lines"',
    "A consent already recorded for such a row lifts nothing",
    "Every denial the rule does not read errs towards a hold",
  ])
    expect(amendment, sentence).toContain(sentence);
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const start = findings.slice(findings.indexOf("\n### 262. "));
  const finding = start.slice(0, start.indexOf("\n### ", 1));
  for (const sentence of [
    "- Outcome: closed by item `2026-12-09-006`",
    '"no hosted address"',
    "packages/engine/tests/hosted-word.test.ts",
    // What the tests of the items before this one read.
    "it has no hosted address",
    "`plugins/core/teams/agentic-os.md`",
    "(`packages/engine/src/team-sources.ts`, `holdOf`)",
  ])
    expect(finding, sentence).toContain(sentence);
  expect(finding).not.toContain("recordedInstall");
  expect(finding).not.toContain("- Outcome: open.");
});
