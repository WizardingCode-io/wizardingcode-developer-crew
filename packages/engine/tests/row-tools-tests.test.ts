import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORMS } from "../src/detect/platforms.ts";
import { rowToolNamed } from "../src/detect/row-tool-named.ts";
import { ROW_TOOLS } from "../src/detect/row-tools.ts";
import { TEST_AND_FRONTEND_ROW_TOOLS } from "../src/detect/row-tools-tests.ts";
import { signsShown } from "../src/detect/tools.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-08-005";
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

type Signs = { dependencies?: string[]; files?: string[]; folders?: string[] };
type Entry = { name: string; pages: string[]; stacks: Record<string, Signs> };

const CYPRESS_CLOUD = "https://docs.cypress.io/cloud/integrations/cloud-mcp";
const CHROMATIC_QA = "https://www.chromatic.com/docs/mcp";
const CHROMATIC_FRONTEND = "https://chromatic.com/docs/llms/mcp.txt";
const ALLURE = "https://github.com/allure-framework/skills";
const PLAYWRIGHT = "https://github.com/microsoft/playwright-cli";
const PROMPTFOO_SERVER = "https://www.promptfoo.dev/docs/integrations/mcp-server/";
const MOTION = "https://motion.dev/docs/ai-kit-install.md";
const STORYBOOK = "https://github.com/storybookjs/storybook";
const NEXT = "https://github.com/vercel/next.js/tree/canary/skills";
const PROMPTFOO_FILE = { files: ["promptfooconfig.yaml"] };

// The Design's table, as the spec's section 3 holds it: the test's own copy, not read from the code.
const TABLE: Entry[] = [
  {
    name: "Cypress",
    pages: [CYPRESS_CLOUD],
    stacks: {
      node: {
        dependencies: ["cypress"],
        files: [
          "cypress.config.js",
          "cypress.config.ts",
          "cypress.config.mjs",
          "cypress.config.cjs",
          "cypress.config.mts",
          "cypress.config.cts",
        ],
      },
    },
  },
  {
    name: "Chromatic",
    pages: [CHROMATIC_QA, CHROMATIC_FRONTEND],
    stacks: { node: { dependencies: ["chromatic"], files: ["chromatic.config.json"] } },
  },
  {
    name: "Checkly",
    pages: [
      "https://www.checklyhq.com/docs/ai/mcp-server/tools.md",
      "https://github.com/checkly/checkly-plugin",
    ],
    stacks: {
      node: { dependencies: ["checkly"], files: ["checkly.config.ts", "checkly.config.js"] },
    },
  },
  {
    name: "Currents",
    pages: ["https://github.com/currents-dev/playwright-best-practices-skill"],
    stacks: { node: { dependencies: ["@currents/playwright"], files: ["currents.config.ts"] } },
  },
  {
    name: "Allure Report",
    pages: [ALLURE],
    stacks: {
      node: { dependencies: ["allure-playwright", "allure-vitest"] },
      python: { dependencies: ["allure-pytest"] },
    },
  },
  {
    name: "Playwright",
    pages: [PLAYWRIGHT],
    stacks: {
      node: { dependencies: ["@playwright/test"], files: ["playwright.config.ts"] },
      python: { dependencies: ["pytest-playwright", "playwright"] },
    },
  },
  {
    name: "promptfoo",
    pages: [
      PROMPTFOO_SERVER,
      "https://www.promptfoo.dev/docs/integrations/agent-skill/",
      "https://github.com/promptfoo/promptfoo",
    ],
    stacks: {
      node: { dependencies: ["promptfoo"], files: ["promptfooconfig.yaml"] },
      php: PROMPTFOO_FILE,
      python: PROMPTFOO_FILE,
      go: PROMPTFOO_FILE,
      rust: PROMPTFOO_FILE,
    },
  },
  {
    name: "Inspect",
    pages: ["https://github.com/meridianlabs-ai/inspect-skills"],
    stacks: { python: { dependencies: ["inspect-ai"] } },
  },
  {
    name: "DeepEval",
    pages: ["https://github.com/confident-ai/eval-skills"],
    stacks: { python: { dependencies: ["deepeval"] } },
  },
  {
    name: "Nuxt UI",
    pages: ["https://github.com/nuxt/ui"],
    stacks: { node: { dependencies: ["@nuxt/ui"] } },
  },
  {
    name: "Motion",
    pages: [MOTION, "https://github.com/motiondivision/ai-kit"],
    stacks: { node: { dependencies: ["motion"] } },
  },
  { name: "Storybook", pages: [STORYBOOK], stacks: { node: { folders: [".storybook"] } } },
  { name: "Next.js", pages: [NEXT], stacks: { node: { dependencies: ["next"] } } },
  {
    name: "GSAP",
    pages: ["https://github.com/greensock/gsap-skills"],
    stacks: { node: { dependencies: ["gsap"] } },
  },
  {
    name: "Expo",
    pages: ["https://docs.expo.dev/mcp.md", "https://github.com/expo/skills"],
    stacks: { node: { dependencies: ["expo"] } },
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
/** The stack a page is proven in: Node where the literal has signs for it, else Python. */
const stackOf = (entry: Entry): "node" | "python" => (entry.stacks.node ? "node" : "python");

const form = (root: string, team: string, cwd: string) =>
  sourcesCommand(root, [team], {
    project: { cwd, claudeFolder: null, env: testEnv() },
  }).text.split("\n");
/** The indented lines right under the row at an index. */
function below(lines: readonly string[], at: number): string[] {
  const rest = lines.slice(at + 1);
  const end = rest.findIndex((line) => !line.startsWith("  "));
  return end < 0 ? rest : rest.slice(0, end);
}
/** The lines under each row read at a page, one list per row. */
const under = (lines: readonly string[], page: string): string[][] =>
  lines.flatMap((line, at) =>
    line.startsWith("| ") && cells(line)[2] === page ? [below(lines, at)] : [],
  );
/** The project line of the first row at a page. */
function projectLine(lines: readonly string[], page: string): string | undefined {
  const [first] = under(lines, page);
  if (!first) throw new Error(`no row at ${page}`);
  return first.at(-1);
}
const isProject = (line: string) => line.startsWith("  project: ");

const node = (names: readonly string[] = []) => ({
  "package.json": JSON.stringify({
    name: "x",
    dependencies: Object.fromEntries(names.map((name) => [name, "1.0.0"])),
  }),
});
const python = (names: readonly string[] = []) => ({
  "requirements.txt": `${names.map((name) => `${name}==1.0.0`).join("\n")}\n`,
});
const GO = { "go.mod": "module example.test/x\n\ngo 1.22\n" };
const project = (...parts: Record<string, string>[]) =>
  makeRepo(Object.assign({ "README.md": "x\n" }, ...parts));

/** A project of one stack that holds the first sign the literal gives each entry for that stack. */
function everySign(stack: "node" | "python"): string {
  const names: string[] = [];
  const files: Record<string, string> = {};
  for (const entry of TABLE) {
    const signs = entry.stacks[stack];
    if (!signs) continue;
    const [dependency] = signs.dependencies ?? [];
    const [file] = signs.files ?? [];
    const [folder] = signs.folders ?? [];
    if (dependency !== undefined) names.push(dependency);
    else if (file !== undefined) files[file] = "x\n";
    else if (folder !== undefined) files[`${folder}/main.ts`] = "x\n";
  }
  return project(stack === "node" ? node(names) : python(names), files);
}

test(`${ITEM} AC-1: the table holds the fifteen tools of the Design at twenty-one pages, Cypress by the signs ROW_TOOLS gives it, and no page stands in two of the three tables`, () => {
  expect(TEST_AND_FRONTEND_ROW_TOOLS).toEqual(EXPECTED);
  expect(TEST_AND_FRONTEND_ROW_TOOLS).toHaveLength(21);
  expect(new Set(PAGES).size).toBe(21);
  expect(new Set(TEST_AND_FRONTEND_ROW_TOOLS.map((entry) => entry.name)).size).toBe(15);
  const cypress = ROW_TOOLS.find((entry) => entry.name === "Cypress");
  expect(cypress).toBeDefined();
  expect(rowToolNamed(CYPRESS_CLOUD)?.stacks).toEqual(cypress?.stacks);
  const all = [
    ...PAGES,
    ...ROW_TOOLS.map((entry) => entry.page),
    ...PLATFORMS.flatMap((entry) => entry.pages),
  ];
  expect(new Set(all).size).toBe(all.length);
  // The lookup answers for both row tools' tables and for no other page.
  expect(rowToolNamed(STORYBOOK)?.name).toBe("Storybook");
  expect(rowToolNamed(cypress?.page ?? "")?.name).toBe("Cypress");
  expect(rowToolNamed("https://a.test/no-entry")).toBeUndefined();
  expect(rowToolNamed("https://github.com/cloudflare/skills")).toBeUndefined();
});

test(`${ITEM} AC-1 and AC-3: over the eight real declarations each of the twenty-eight rows at a page of the table says shows or does not show, last under its row, held or ready, and no state, no count and no other line differs between a project that shows every tool and one that shows none`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const told = new Set([
    ...PAGES,
    ...DATA_PAGES,
    ...AGENT_PAGES,
    ...DATABASE_PAGES,
    ...ROW_TOOLS.map((entry) => entry.page),
    ...PLATFORMS.flatMap((entry) => entry.pages),
  ]);
  const seen = new Set<string>();
  let rows = 0;
  let held = 0;
  for (const team of TEAMS) {
    const forms = {
      node: [form(pluginRoot(), team, every.node), form(pluginRoot(), team, none.node)],
      python: [form(pluginRoot(), team, every.python), form(pluginRoot(), team, none.python)],
    } as const;
    for (const stack of ["node", "python"] as const) {
      const [all = [], nothing = []] = forms[stack];
      all.forEach((line, at) => {
        const page = cells(line)[2] ?? "";
        if (!line.startsWith("| ") || !PAGES.includes(page)) return;
        const entry = entryAt(page);
        if (stackOf(entry) !== stack) return;
        seen.add(page);
        rows += 1;
        const shown = below(all, at);
        const notShown = below(nothing, at);
        if (shown[0]?.startsWith("  install: held, ")) held += 1;
        expect(shown.at(-1), `${team} ${page}`).toBe(`  project: shows ${entry.name} (${stack})`);
        expect(notShown.at(-1), `${team} ${page}`).toBe(
          `  project: does not show ${entry.name} (${stack})`,
        );
        expect(shown.filter(isProject)).toHaveLength(1);
      });
      // AC-3: the state is the line right after a row, and it and the count are the other project's.
      const plain = (lines: readonly string[]) => lines.filter((line) => !isProject(line));
      expect(plain(all)).toEqual(plain(nothing));
      for (const lines of [all, nothing])
        lines.forEach((line, at) => {
          if (!line.startsWith("| ")) return;
          expect(lines[at + 1]?.startsWith("  install: ")).toBe(true);
          // A row whose page no table names: a ready one is not told of, a held one has no line.
          if (told.has(cells(line)[2] ?? "")) return;
          const lower = below(lines, at);
          const project = lower.filter(isProject);
          if (lower[0]?.startsWith("  install: held, ")) expect(project).toEqual([]);
          else if (lower[0] === "  install: ready")
            expect(project).toEqual([
              "  project: not told, nothing in a manifest or a file shows what this row is for",
            ]);
        });
      expect(all.at(-3)).toBe(nothing.at(-3));
      expect(all.at(-3)).toMatch(/^ready: \d+ rows?; held: \d+ rows?$/);
    }
    // The count is the same whatever the project's stack.
    expect(forms.node[0].at(-3)).toBe(forms.python[1].at(-3));
  }
  expect([...seen].sort()).toEqual([...PAGES].sort());
  expect(rows).toBe(28);
  // Most of them are held rows: the line is no longer a ready row's alone.
  expect(held).toBeGreaterThan(20);
});

test(`${ITEM} AC-1: a tool is shown by a dependency of a second stack, by its file alone and by its file in a stack with no dependency of it`, () => {
  const line = (cwd: string, page: string) => projectLine(form(pluginRoot(), "qa", cwd), page);
  expect(line(project(python(["allure-pytest"])), ALLURE)).toBe(
    "  project: shows Allure Report (python)",
  );
  expect(line(project(node(["allure-vitest"])), ALLURE)).toBe(
    "  project: shows Allure Report (node)",
  );
  expect(line(project(node(), { "playwright.config.ts": "x\n" }), PLAYWRIGHT)).toBe(
    "  project: shows Playwright (node)",
  );
  expect(line(project(python(["pytest-playwright"])), PLAYWRIGHT)).toBe(
    "  project: shows Playwright (python)",
  );
  expect(line(project(GO, { "promptfooconfig.yaml": "x\n" }), PROMPTFOO_SERVER)).toBe(
    "  project: shows promptfoo (go)",
  );
  expect(line(project(GO), PROMPTFOO_SERVER)).toBe("  project: does not show promptfoo (go)");
  expect(line(project(node(), { "chromatic.config.json": "{}\n" }), CHROMATIC_QA)).toBe(
    "  project: shows Chromatic (node)",
  );
});

test(`${ITEM} AC-1: a name that only holds a sign's, and a sign of another stack, show nothing`, () => {
  const cwd = project(node(["motion-dom", "next-auth", "playwright", "@nuxt/ui-pro"]));
  const frontend = form(pluginRoot(), "frontend", cwd);
  expect(projectLine(frontend, MOTION)).toBe("  project: does not show Motion (node)");
  expect(projectLine(frontend, NEXT)).toBe("  project: does not show Next.js (node)");
  expect(projectLine(frontend, "https://github.com/nuxt/ui")).toBe(
    "  project: does not show Nuxt UI (node)",
  );
  expect(projectLine(form(pluginRoot(), "qa", cwd), PLAYWRIGHT)).toBe(
    "  project: does not show Playwright (node)",
  );
});

// The pages of the data tools' table of item 2026-12-08-006, written here and not read from the engine.
const DATA_PAGES = [
  "https://github.com/dbt-labs/dbt-mcp",
  "https://github.com/dbt-labs/dbt-agent-skills",
  "https://github.com/astronomer/agents/tree/main/astro-airflow-mcp",
  "https://dagster.io/docs/getting-started/ai-tools/dagster-mcp",
  "https://github.com/dagster-io/skills",
  "https://github.com/PrefectHQ/prefect-mcp-server",
  "https://github.com/temporalio/temporal-mcp",
  "https://github.com/temporalio/claude-temporal-plugin",
  "https://github.com/dlt-hub/dlthub-ai-harness",
  "https://docs.airbyte.com/platform/airbyte-mcp/install",
  "https://github.com/airbytehq/airbyte-agent-sdk",
  "https://github.com/meltano/meltano/tree/main/docs/docs/meltano-ai/meltano-mcp",
  "https://github.com/meltano/agent-skills",
  "https://github.com/sodadata/soda-agentic-tools",
  "https://github.com/confluentinc/mcp-confluent",
  "https://github.com/confluentinc/agent-skills",
  "https://github.com/acryldata/mcp-server-datahub",
  "https://www.metabase.com/docs/latest/ai/mcp",
  "https://docs.cloud.google.com/looker/docs/connect-ide-to-looker-using-mcp-toolbox",
  "https://docs.databricks.com/aws/en/generative-ai/mcp/managed-mcp",
  "https://github.com/databricks/databricks-agent-skills",
  "https://docs.greatexpectations.io/docs/core/set_up_a_gx_environment/install_agent_skills",
];

// The pages of the agent tools' table of item 2026-12-08-007, written here and not read from the engine.
const AGENT_PAGES = [
  "https://mcp.reference.langfuse.com",
  "https://langfuse.com/docs/api-and-data-platform/features/mcp-server.md",
  "https://github.com/langfuse/mcp-server-langfuse",
  "https://github.com/langfuse/skills",
  "https://github.com/comet-ml/opik-mcp",
  "https://github.com/comet-ml/opik-skills",
  "https://arize.com/docs/phoenix/integrations/mcp.md",
  "https://github.com/Arize-ai/phoenix/commit/747b518d1231fc5a8547028025dc3b0b08f1ce5a",
  "https://github.com/Arize-ai/phoenix",
  "https://braintrust.dev/docs/integrations/developer-tools/mcp.md",
  "https://github.com/braintrustdata/braintrust-skills",
  "https://github.com/wandb/wandb-mcp-server",
  "https://github.com/wandb/skills",
  "https://docs.langchain.com/langsmith/langsmith-remote-mcp.md",
  "https://github.com/langchain-ai/langsmith-mcp-server",
  "https://github.com/langchain-ai/langsmith-skills",
  "https://docs.langchain.com/use-these-docs.md",
  "https://github.com/langchain-ai/langchain-skills",
  "https://mastra.ai/reference/build-with-ai/llms.txt",
  "https://github.com/mastra-ai/skills",
  "https://github.com/vercel/ai",
  "https://github.com/mem0ai/mem0-mcp",
  "https://github.com/mem0ai/mem0",
  "https://docs.mem0.ai/platform/mem0-mcp.md",
  "https://help.getzep.com/docs-mcp-server.md",
  "https://help.getzep.com/context-mcp-server.md",
  "https://github.com/getzep/building-with-zep-plugin",
  "https://github.com/exa-labs/exa-mcp-server",
  "https://github.com/tavily-ai/tavily-mcp",
  "https://github.com/firecrawl/firecrawl-mcp-server",
];

const HEADER = "| Tool or service | Server or skills | Read at | How it is installed |";
const RULE = "| :- | :- | :- | :- |";
/** A plugin root of the test's own, whose QA declaration holds a hosted row and a row held by its heading at pages of the table. */
function ownRoot(): string {
  const root = tempDir("crew-own-row-tools-");
  mkdirSync(join(root, "teams"));
  for (const team of TEAMS) writeFileSync(join(root, "teams", `${team}.md`), "## 3. Nothing\n");
  writeFileSync(
    join(root, "teams", "qa.md"),
    [
      "### Installed",
      "",
      HEADER,
      RULE,
      `| Chromatic | a server, hosted | ${CHROMATIC_QA} | \`npx skills add a/b\` |`,
      `| Playwright | its skills | ${PLAYWRIGHT} | \`npx skills add a/b\` |`,
      `| No entry, held | a server, hosted | https://a.test/held | \`npx skills add a/b\` |`,
      "",
      "### Held until the building item shows the reading",
      "",
      HEADER,
      RULE,
      `| Storybook | its skills | ${STORYBOOK} | \`npx skills add a/b\` |`,
      "",
    ].join("\n"),
  );
  return root;
}

test(`${ITEM} AC-1 and AC-3: a hosted held row at a page of the table prints install, consent, project in that order, a row held by its heading install, project, and a held row at no table's page its install lines alone`, () => {
  const root = ownRoot();
  const cwd = project(node(["chromatic"]), { ".storybook/main.ts": "x\n" });
  const lines = form(root, "qa", cwd);
  expect(under(lines, CHROMATIC_QA)).toEqual([
    [
      "  install: held, hosted, so what a session asks leaves the machine",
      `    a person's consent for this project lifts this hold: crew sources qa --consented ${CHROMATIC_QA}`,
      "  project: shows Chromatic (node)",
    ],
  ]);
  expect(under(lines, STORYBOOK)).toEqual([
    [
      "  install: held, its table is left out or held by the definition",
      "  project: shows Storybook (node)",
    ],
  ]);
  expect(under(lines, "https://a.test/held")).toEqual([
    [
      "  install: held, hosted, so what a session asks leaves the machine",
      "    a person's consent for this project lifts this hold: crew sources qa --consented https://a.test/held",
    ],
  ]);
  const [ready = []] = under(lines, PLAYWRIGHT);
  expect(ready[0]).toBe("  install: ready");
  expect(ready.at(-1)).toBe("  project: does not show Playwright (node)");
  expect(lines.at(-3)).toBe("ready: 1 row; held: 3 rows");
  // The count is the same in a project that shows none of them.
  expect(form(root, "qa", project(node())).at(-3)).toBe("ready: 1 row; held: 3 rows");
});

test(`${ITEM} AC-2: Storybook is shown under both of the frontend's rows by a folder .storybook in a target's folder, and not by a file, a link to a folder, a folder of a subfolder that is no target, or nothing`, () => {
  const storybook = (cwd: string) =>
    under(form(pluginRoot(), "frontend", cwd), STORYBOOK).map((lines) => lines.at(-1));
  const shows = "  project: shows Storybook (node)";
  const showsNot = "  project: does not show Storybook (node)";
  expect(storybook(project(node(), { ".storybook/main.ts": "x\n" }))).toEqual([shows, shows]);
  expect(storybook(project(node()))).toEqual([showsNot, showsNot]);
  expect(storybook(project(node(), { ".storybook": "x\n" }))).toEqual([showsNot, showsNot]);
  const linked = project(node(), { "elsewhere/main.ts": "x\n" });
  symlinkSync(join(linked, "elsewhere"), join(linked, ".storybook"));
  expect(storybook(linked)).toEqual([showsNot, showsNot]);
  expect(storybook(project(node(), { "docs/.storybook/main.ts": "x\n" }))).toEqual([
    showsNot,
    showsNot,
  ]);
  // In a target's own subfolder it is that target's.
  const nested = makeRepo({
    "README.md": "x\n",
    "apps/web/package.json": JSON.stringify({ name: "web" }),
    "apps/web/.storybook/main.ts": "x\n",
  });
  expect(storybook(nested)).toEqual([shows, shows]);
});

test(`${ITEM} AC-2: a folders sign is a folder by its own stat, one part alone: a file, a link, a name with a separator, a dot and two dots are no sign`, () => {
  const dir = tempDir("crew-folder-sign-");
  const outside = tempDir("crew-folder-sign-outside-");
  const facts = { names: [], tables: [] };
  const shown = (name: string) => signsShown(dir, facts, { folders: [name] });
  mkdirSync(join(dir, "real"));
  write(dir, "file", "x\n");
  mkdirSync(join(outside, "b"));
  symlinkSync(outside, join(dir, "link"));
  mkdirSync(join(dir, "a", "b"), { recursive: true });
  mkdirSync(join(dir, "c\\d"));
  expect(shown("real")).toBe(true);
  expect(shown("file")).toBe(false);
  expect(shown("link")).toBe(false);
  expect(shown("absent")).toBe(false);
  // Each of these is a folder a plain stat of the joined path would find.
  expect(shown("a/b")).toBe(false);
  expect(shown("link/b")).toBe(false);
  expect(shown("c\\d")).toBe(false);
  expect(shown(".")).toBe(false);
  expect(shown("..")).toBe(false);
  // One of several is enough, and the other kinds of sign still answer.
  expect(signsShown(dir, facts, { folders: ["absent", "real"] })).toBe(true);
  expect(signsShown(dir, facts, { files: ["file"] })).toBe(true);
  expect(signsShown(dir, facts, {})).toBe(false);
});

test(`${ITEM} AC-5: ADR 0025's amendment says a held row at a page of the row tools' tables is told of, that a row shown is no yes and no consent, the tools added and those left out, and the reference says the form tells of a held row of a tool the engine knows a sign of`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-08 (item 2026-12-08-005)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "A held row at a page of the row tools' tables is now told of, by the line a ready row has",
    "a held row is not marked, since no session installs it",
    "The line is no input of a row's state",
    "A row shown is no yes to an install and no consent for a hosted row, and a held row is still never run",
    "A folder of a fixed name is a sign, seen by its own stat and never through a link, its name one part alone",
    "fifteen tools at twenty-one pages",
    "Cypress, Chromatic, Checkly, Currents, Allure Report, Playwright, promptfoo, Inspect, DeepEval, Nuxt UI, Motion, Storybook, Next.js, GSAP and Expo",
    "twenty-eight rows of five declarations",
    "Playwright's and Chrome DevTools' servers and the MCP Inspector",
    "Testcontainers",
    "shadcn",
    "Trunk and Magic UI",
    "Flutter, Dart and Android",
    "Langfuse, Opik, Phoenix, Braintrust, W&B, LangSmith and Arize AX",
    "A tool installed for the whole machine and declared in no manifest is not shown by a dependency",
    "Python's optional and group dependencies and Cargo's dev-dependencies are not read",
  ])
    expect(amendment, sentence).toContain(sentence);
  const understand = readFileSync(
    join(pluginRoot(), "skills", "crew", "references", "understand.md"),
    "utf8",
  );
  expect(understand).toContain(
    "and whether the project's manifests and files show its tool, under a ready row and under a held row of a tool the engine knows a sign of;",
  );
  expect(understand).not.toContain("a cloud or a platform the engine knows a sign of");
});

test(`${ITEM} AC-6: finding 262 is on record, open: the hosted hold reads the word with no regard for a negation`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "### 262. The hosted hold reads the word hosted with no regard for a negation before it";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ");
  const finding = next === -1 ? from : from.slice(0, next);
  expect(finding).toContain("it has no hosted address");
  expect(finding).toContain("`plugins/core/teams/agentic-os.md`");
  expect(finding).toContain("- Outcome: open.");
});

// The pages of the databases' table of item 2026-12-09-001 (`row-tools-databases.ts`), written here and not read from the engine.
const DATABASE_PAGES = [
  "https://github.com/mongodb-js/mongodb-mcp-server",
  "https://github.com/mongodb/agent-skills",
  "https://github.com/redis/mcp-redis",
  "https://github.com/redis/agent-skills",
  "https://github.com/ClickHouse/mcp-clickhouse",
  "https://clickhouse.com/docs/use-cases/AI/MCP/remote_mcp",
  "https://github.com/motherduckdb/mcp-server-motherduck",
  "https://motherduck.com/docs/key-tasks/ai-and-motherduck/mcp-workflows/mcp-setup/",
  "https://github.com/duckdb/duckdb-skills",
  "https://github.com/mariadb-corporation/ai-plugins",
  "https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp",
  "https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp",
  "https://github.com/AzureCosmosDB/MCPToolKit",
  "https://supabase.com/docs/guides/getting-started/mcp",
  "https://supabase.com/docs/guides/getting-started/mcp.md",
  "https://github.com/neondatabase/mcp-server-neon",
  "https://github.com/neondatabase/agent-skills",
  "https://planetscale.com/docs/connect/mcp",
  "https://github.com/qdrant/mcp-server-qdrant",
  "https://github.com/qdrant/skills",
  "https://docs.weaviate.io/weaviate/configuration/mcp-server.md",
  "https://github.com/weaviate/mcp-server-weaviate",
  "https://github.com/weaviate/agent-skills",
  "https://www.meilisearch.com/docs/getting_started/integrations/mcp.md",
  "https://github.com/meilisearch/meilisearch-mcp",
  "https://github.com/opensearch-project/opensearch-mcp-server-py",
  "https://typesense.org/docs/guide/typesense-cloud/mcp-server.md",
  "https://github.com/chroma-core/chroma-mcp",
  "https://github.com/zilliztech/mcp-server-milvus",
  "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server.md",
  "https://github.com/elastic/mcp-server-elasticsearch",
  "https://github.com/lancedb/lancedb-mcp-server",
  "https://github.com/pinecone-io/pinecone-mcp",
  "https://github.com/pinecone-io/skills",
];
