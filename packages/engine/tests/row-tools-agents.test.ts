import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORMS } from "../src/detect/platforms.ts";
import { rowToolNamed } from "../src/detect/row-tool-named.ts";
import { ROW_TOOLS } from "../src/detect/row-tools.ts";
import { AGENT_ROW_TOOLS } from "../src/detect/row-tools-agents.ts";
import { DATA_ROW_TOOLS } from "../src/detect/row-tools-data.ts";
import { TEST_AND_FRONTEND_ROW_TOOLS } from "../src/detect/row-tools-tests.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-08-007";
const REPO = join(import.meta.dir, "..", "..", "..");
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
type Team = (typeof TEAMS)[number];
const OWN: readonly Team[] = ["agentic-os", "researchers"];

type Signs = { dependencies: string[] };
type Entry = { name: string; pages: string[]; stacks: Record<string, Signs> };
type Stack = "node" | "python";
const names = (...dependencies: string[]): Signs => ({ dependencies });

const LANGFUSE_SKILLS = "https://github.com/langfuse/skills";
const OPIK = "https://github.com/comet-ml/opik-skills";
const PHOENIX = "https://github.com/Arize-ai/phoenix";
const LANGCHAIN = "https://github.com/langchain-ai/langchain-skills";
const MASTRA = "https://github.com/mastra-ai/skills";
const AI_SDK = "https://github.com/vercel/ai";
const MEM0 = "https://github.com/mem0ai/mem0-mcp";
const MEM0_HOSTED = "https://docs.mem0.ai/platform/mem0-mcp.md";
const ZEP = "https://github.com/getzep/building-with-zep-plugin";
const EXA = "https://github.com/exa-labs/exa-mcp-server";
const TAVILY = "https://github.com/tavily-ai/tavily-mcp";
const FIRECRAWL = "https://github.com/firecrawl/firecrawl-mcp-server";
const SHARED_SKILLS = "https://github.com/anthropics/claude-plugins-official";
const BOOST = "https://github.com/laravel/boost";

// The Design's table, as the spec's section 1 holds it: the test's own copy, not read from the code.
const TABLE: Entry[] = [
  {
    name: "Langfuse",
    pages: [
      "https://mcp.reference.langfuse.com",
      "https://langfuse.com/docs/api-and-data-platform/features/mcp-server.md",
      "https://github.com/langfuse/mcp-server-langfuse",
      LANGFUSE_SKILLS,
    ],
    stacks: {
      python: names("langfuse"),
      node: names("@langfuse/tracing", "@langfuse/otel", "@langfuse/openai", "@langfuse/langchain"),
    },
  },
  {
    name: "Opik",
    pages: ["https://github.com/comet-ml/opik-mcp", OPIK],
    stacks: { python: names("opik"), node: names("opik") },
  },
  {
    name: "Phoenix",
    pages: [
      "https://arize.com/docs/phoenix/integrations/mcp.md",
      "https://github.com/Arize-ai/phoenix/commit/747b518d1231fc5a8547028025dc3b0b08f1ce5a",
      PHOENIX,
    ],
    stacks: {
      python: names("arize-phoenix", "arize-phoenix-otel"),
      node: names("@arizeai/phoenix-otel"),
    },
  },
  {
    name: "Braintrust",
    pages: [
      "https://braintrust.dev/docs/integrations/developer-tools/mcp.md",
      "https://github.com/braintrustdata/braintrust-skills",
    ],
    stacks: { python: names("braintrust") },
  },
  {
    name: "Weights & Biases",
    pages: ["https://github.com/wandb/wandb-mcp-server", "https://github.com/wandb/skills"],
    stacks: { python: names("weave"), node: names("weave") },
  },
  {
    name: "LangSmith",
    pages: [
      "https://docs.langchain.com/langsmith/langsmith-remote-mcp.md",
      "https://github.com/langchain-ai/langsmith-mcp-server",
      "https://github.com/langchain-ai/langsmith-skills",
    ],
    stacks: { python: names("langsmith"), node: names("langsmith") },
  },
  {
    name: "LangChain",
    pages: ["https://docs.langchain.com/use-these-docs.md", LANGCHAIN],
    stacks: {
      python: names("langchain", "langgraph"),
      node: names("langchain", "@langchain/core", "@langchain/langgraph"),
    },
  },
  {
    name: "Mastra",
    pages: ["https://mastra.ai/reference/build-with-ai/llms.txt", MASTRA],
    stacks: { node: names("@mastra/core", "mastra") },
  },
  { name: "Vercel AI SDK", pages: [AI_SDK], stacks: { node: names("ai") } },
  {
    name: "Mem0",
    pages: [MEM0, "https://github.com/mem0ai/mem0", MEM0_HOSTED],
    stacks: { python: names("mem0ai"), node: names("mem0ai") },
  },
  {
    name: "Zep",
    pages: [
      "https://help.getzep.com/docs-mcp-server.md",
      "https://help.getzep.com/context-mcp-server.md",
      ZEP,
    ],
    stacks: {
      python: names("zep-cloud"),
      node: names("@getzep/zep-cloud"),
      go: names("github.com/getzep/zep-go"),
    },
  },
  { name: "Exa", pages: [EXA], stacks: { python: names("exa-py"), node: names("exa-js") } },
  {
    name: "Tavily",
    pages: [TAVILY],
    stacks: { python: names("tavily-python"), node: names("@tavily/core") },
  },
  {
    name: "Firecrawl",
    pages: [FIRECRAWL],
    stacks: { python: names("firecrawl"), node: names("firecrawl") },
  },
];
const EXPECTED = TABLE.flatMap((entry) =>
  entry.pages.map((page) => ({ page, name: entry.name, stacks: entry.stacks })),
);
const PAGES = EXPECTED.map((entry) => entry.page);
const entryAt = (page: string) => {
  const entry = TABLE.find((one) => one.pages.includes(page));
  if (!entry) throw new Error(`no entry at ${page}`);
  return entry;
};
/** The stack a page is proven in: Python where the literal has signs for it, else Node. */
const stackOf = (entry: Entry): Stack => (entry.stacks.python ? "python" : "node");

const form = (team: string, cwd: string) =>
  sourcesCommand(pluginRoot(), [team], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
/** The indented lines right under the row at an index. */
function below(lines: readonly string[], at: number): string[] {
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => !line.startsWith("  "));
  return end < 0 ? rest : rest.slice(0, end);
}
const isRowAt = (line: string, page: string) => line.startsWith("| ") && cells(line)[2] === page;
/** The last line under each row of a team's form at a page. */
function lastLines(team: Team, cwd: string, page: string): (string | undefined)[] {
  const lines = form(team, cwd);
  const found = lines.flatMap((line, at) => (isRowAt(line, page) ? [below(lines, at).at(-1)] : []));
  if (found.length === 0) throw new Error(`no row at ${page}`);
  return found;
}
/** The last line under the one or the several rows at a page, which must all say the same. */
function lastLine(team: Team, cwd: string, page: string): string | undefined {
  const [first, ...rest] = lastLines(team, cwd, page);
  for (const other of rest) expect(other).toBe(first);
  return first;
}
const isProject = (line: string) => line.startsWith("  project: ");

const versions = (list: readonly string[]) =>
  Object.fromEntries(list.map((name) => [name, "1.0.0"]));
const node = (list: readonly string[] = []) => ({
  "package.json": JSON.stringify({ name: "x", dependencies: versions(list) }),
});
const python = (list: readonly string[] = []) => ({
  "requirements.txt": `${list.map((name) => `${name}==1.0.0`).join("\n")}\n`,
});
const php = (list: readonly string[] = []) => ({
  "composer.json": JSON.stringify({ name: "x/x", require: versions(list) }),
});
const go = (list: readonly string[] = []) => ({
  "go.mod": `module example.test/x\n\ngo 1.22\n\nrequire (\n${list.map((name) => `\t${name} v1.0.0`).join("\n")}\n)\n`,
});
const project = (...parts: Record<string, string>[]) =>
  makeRepo(Object.assign({ "README.md": "x\n" }, ...parts));

/** A project of one stack that declares the first sign the literal gives each entry for that stack. */
function everySign(stack: Stack): string {
  const list = TABLE.flatMap((entry) => entry.stacks[stack]?.dependencies.slice(0, 1) ?? []);
  return project(stack === "node" ? node(list) : python(list));
}
const shows = (name: string, stack: string) => `  project: shows ${name} (${stack})`;
const showsNot = (name: string, stack: string) => `  project: does not show ${name} (${stack})`;

test(`${ITEM} AC-1: the table holds the fourteen agent tools of the Design at thirty pages, by names a manifest declares alone, no page stands in two of the five tables, and the lookup answers for the four row tools' tables alone`, () => {
  expect(AGENT_ROW_TOOLS).toEqual(EXPECTED);
  expect(AGENT_ROW_TOOLS).toHaveLength(30);
  expect(new Set(PAGES).size).toBe(30);
  expect(new Set(AGENT_ROW_TOOLS.map((entry) => entry.name)).size).toBe(14);
  const all = [
    ...PAGES,
    ...ROW_TOOLS.map((entry) => entry.page),
    ...TEST_AND_FRONTEND_ROW_TOOLS.map((entry) => entry.page),
    ...DATA_ROW_TOOLS.map((entry) => entry.page),
    ...PLATFORMS.flatMap((entry) => entry.pages),
  ];
  expect(new Set(all).size).toBe(all.length);
  expect(rowToolNamed(LANGFUSE_SKILLS)?.name).toBe("Langfuse");
  expect(rowToolNamed(MEM0_HOSTED)?.stacks).toEqual({
    python: { dependencies: ["mem0ai"] },
    node: { dependencies: ["mem0ai"] },
  });
  expect(rowToolNamed("https://github.com/dbt-labs/dbt-mcp")?.name).toBe("dbt");
  expect(rowToolNamed("https://github.com/cypress-io/ai-toolkit")?.name).toBe("Cypress");
  expect(rowToolNamed("https://github.com/storybookjs/storybook")?.name).toBe("Storybook");
  expect(rowToolNamed("https://github.com/cloudflare/skills")).toBeUndefined();
  expect(rowToolNamed("https://a.test/no-entry")).toBeUndefined();
  expect(rowToolNamed(SHARED_SKILLS)).toBeUndefined();
});

test(`${ITEM} AC-1: under each of the twenty-eight rows of the real agentic-os declaration and the four of the researchers' at a page of the table the form says shows or does not show, last under the row, and no other declaration has a row at one of those pages`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const seen = new Set<string>();
  const rows: Record<string, number> = { "agentic-os": 0, researchers: 0 };
  for (const team of OWN)
    for (const stack of ["python", "node"] as const) {
      const all = form(team, every[stack]);
      const nothing = form(team, none[stack]);
      all.forEach((line, at) => {
        const page = cells(line)[2] ?? "";
        if (!line.startsWith("| ") || !PAGES.includes(page)) return;
        const entry = entryAt(page);
        if (stackOf(entry) !== stack) return;
        seen.add(page);
        rows[team] = (rows[team] ?? 0) + 1;
        const shown = below(all, at);
        expect(shown.at(-1), page).toBe(shows(entry.name, stack));
        expect(below(nothing, at).at(-1), page).toBe(showsNot(entry.name, stack));
        expect(shown.filter(isProject)).toHaveLength(1);
      });
    }
  expect([...seen].sort()).toEqual([...PAGES].sort());
  expect(rows).toEqual({ "agentic-os": 28, researchers: 4 });
  for (const team of TEAMS) {
    if (OWN.includes(team)) continue;
    const pages = form(team, none.python)
      .filter((line) => line.startsWith("| "))
      .map((line) => cells(line)[2] ?? "");
    expect(
      pages.filter((page) => PAGES.includes(page)),
      team,
    ).toEqual([]);
  }
});

test(`${ITEM} AC-1: a tool is shown by a further name of its signs, by a name of each further stack, and under a row of each of the two declarations`, () => {
  const os = (cwd: string, page: string) => lastLine("agentic-os", cwd, page);
  const research = (cwd: string, page: string) => lastLine("researchers", cwd, page);
  // A Go module path loses its major.
  expect(os(project(go(["github.com/getzep/zep-go/v4"])), ZEP)).toBe(shows("Zep", "go"));
  expect(os(project(go()), ZEP)).toBe(showsNot("Zep", "go"));
  // A stack the table gives Zep no sign for is said so, not said not to show it.
  expect(os(project(php()), ZEP)).toBe("  project: not told, no sign of Zep is known for php");
  // The Node names of tools the loop proves in Python.
  expect(os(project(node(["@langfuse/tracing"])), LANGFUSE_SKILLS)).toBe(shows("Langfuse", "node"));
  expect(os(project(node(["@langchain/langgraph"])), LANGCHAIN)).toBe(shows("LangChain", "node"));
  // A second name of a list.
  expect(os(project(python(["langgraph"])), LANGCHAIN)).toBe(shows("LangChain", "python"));
  expect(os(project(python(["arize-phoenix-otel"])), PHOENIX)).toBe(shows("Phoenix", "python"));
  expect(os(project(node(["mastra"])), MASTRA)).toBe(shows("Mastra", "node"));
  expect(os(project(node(["ai"])), AI_SDK)).toBe(shows("Vercel AI SDK", "node"));
  // The page two declarations share says the same under each.
  const mem = project(python(["mem0ai"]));
  expect(os(mem, MEM0_HOSTED)).toBe(shows("Mem0", "python"));
  expect(research(mem, MEM0_HOSTED)).toBe(shows("Mem0", "python"));
  // The researchers' search services, in a Node project.
  expect(research(project(node(["exa-js"])), EXA)).toBe(shows("Exa", "node"));
  expect(research(project(node(["@tavily/core"])), TAVILY)).toBe(shows("Tavily", "node"));
  expect(research(project(node(["firecrawl"])), FIRECRAWL)).toBe(shows("Firecrawl", "node"));
});

test(`${ITEM} AC-1: a name that only holds a sign's, or a name other tools install, shows nothing, and a row at a page several tools share keeps what it printed`, () => {
  const os = (cwd: string, page: string) => lastLine("agentic-os", cwd, page);
  const js = project(node(["@ai-sdk/openai", "openai", "@anthropic-ai/claude-agent-sdk"]));
  expect(os(js, AI_SDK)).toBe(showsNot("Vercel AI SDK", "node"));
  const py = project(python(["opik-optimizer", "mem0", "langfuse-haystack", "openai"]));
  expect(os(py, OPIK)).toBe(showsNot("Opik", "python"));
  expect(os(py, MEM0)).toBe(showsNot("Mem0", "python"));
  expect(os(py, LANGFUSE_SKILLS)).toBe(showsNot("Langfuse", "python"));
  // The shared pages: four skills at one, two rows at the other, all held and told nothing of.
  const shared = lastLines("agentic-os", js, SHARED_SKILLS);
  expect(shared).toHaveLength(4);
  const boost = lastLines("agentic-os", project(php(["laravel/boost"])), BOOST);
  expect(boost).toHaveLength(2);
  for (const line of [...shared, ...boost]) expect(isProject(line ?? "")).toBe(false);
});

test(`${ITEM} AC-2: no state, no count and no other line of the eight real forms differs between a project that shows the agent tools and one that shows none, in Python and in Node, and the thirty-two rows told of are all held`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const plain = (lines: readonly string[]) => lines.filter((line) => !isProject(line));
  let held = 0;
  let others = 0;
  for (const team of TEAMS)
    for (const stack of ["python", "node"] as const) {
      const all = form(team, every[stack]);
      const nothing = form(team, none[stack]);
      expect(plain(all)).toEqual(plain(nothing));
      expect(all.at(-3)).toBe(nothing.at(-3));
      expect(all.at(-3)).toMatch(/^ready: \d+ rows?; held: \d+ rows?$/);
      for (const lines of [all, nothing])
        lines.forEach((line, at) => {
          if (line.startsWith("| ")) expect(lines[at + 1]?.startsWith("  install: ")).toBe(true);
        });
      // Each row is counted in the stack it is proven in, where its last line says shows.
      all.forEach((line, at) => {
        const page = cells(line)[2] ?? "";
        if (!line.startsWith("| ") || !PAGES.includes(page)) return;
        if (stackOf(entryAt(page)) !== stack) return;
        const lower = below(all, at);
        if (!/^ {2}project: (shows|does not show) /.test(lower.at(-1) ?? "")) return;
        if (lower[0]?.startsWith("  install: held, ")) held += 1;
        else others += 1;
      });
    }
  // Counted on 2026-12-08: every row of the two declarations at a page of the table is held.
  expect({ held, others }).toEqual({ held: 32, others: 0 });
});

test(`${ITEM} AC-4: ADR 0025's amendment names the agent tools' table, its fourteen tools at thirty pages, the rows of each declaration, what a sign is, what is left out and that the vector and search databases are another item's`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-08 (item 2026-12-08-007)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "`AGENT_ROW_TOOLS` in `packages/engine/src/detect/row-tools-agents.ts`: fourteen tools at thirty pages",
    "Langfuse, Opik, Phoenix, Braintrust, Weights & Biases, LangSmith, LangChain, Mastra, the Vercel AI SDK, Mem0, Zep, Exa, Tavily and Firecrawl",
    "thirty-two rows stood at those pages, twenty-eight of the agentic-os declaration and four of the researchers', all held",
    "A sign of this table is a name a manifest declares and nothing else",
    "The line is no input of a row's state, and a row shown is no yes to an install and no consent for a hosted row",
    "A page several tools share",
    "`https://github.com/anthropics/claude-plugins-official`",
    "A name other tools' projects declare too",
    "`openai`, `anthropic` and `@anthropic-ai/sdk`",
    "Graphiti, Letta, Arize AX, Pydantic",
    "Context7, the MCP Inspector and Playwright's server",
    "The researchers' sets of skills and the memory documents, which are no tool a project declares",
    "Laravel MCP, Vercel's mcp-handler and Vercel's server: not agent tools of this detection's list",
    "The vector and search databases of the agentic-os declaration are not in it",
  ])
    expect(amendment, sentence).toContain(sentence);
});

test(`${ITEM} AC-5: finding 263 is filed open, names the second filing with no runtime witness and the finding it may be a return of`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "### 263. A reviewer's one answer is filed twice, the second with no runtime witness";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ");
  const finding = next === -1 ? from : from.slice(0, next);
  expect(finding).toContain("answers with no runtime witness: review-code-quality");
  expect(finding).toContain("finding 247");
  expect(finding).toContain("- Outcome: open.");
});
