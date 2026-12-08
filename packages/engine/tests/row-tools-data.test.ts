import { expect, test } from "bun:test";
import { readFileSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { PLATFORMS } from "../src/detect/platforms.ts";
import { rowToolNamed } from "../src/detect/row-tool-named.ts";
import { ROW_TOOLS } from "../src/detect/row-tools.ts";
import { DATA_ROW_TOOLS } from "../src/detect/row-tools-data.ts";
import { TEST_AND_FRONTEND_ROW_TOOLS } from "../src/detect/row-tools-tests.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, sourcesCommand } from "../src/team-sources.ts";
import { cliIo, makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-08-006";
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
type Stack = "node" | "python";

/** A file or a folder of a fixed name is a sign in a target of every stack. */
const everyStack = (python: Signs, rest: Signs): Record<string, Signs> => ({
  node: rest,
  php: rest,
  python: { ...python, ...rest },
  go: rest,
  rust: rest,
});
const LOOKML = { files: ["manifest.lkml"] };

const DBT_SERVER = "https://github.com/dbt-labs/dbt-mcp";
const DAGSTER_SERVER = "https://dagster.io/docs/getting-started/ai-tools/dagster-mcp";
const PREFECT = "https://github.com/PrefectHQ/prefect-mcp-server";
const TEMPORAL = "https://github.com/temporalio/temporal-mcp";
const DLT = "https://github.com/dlt-hub/dlthub-ai-harness";
const MELTANO = "https://github.com/meltano/agent-skills";
const SODA = "https://github.com/sodadata/soda-agentic-tools";
const CONFLUENT = "https://github.com/confluentinc/mcp-confluent";
const DATAHUB_SERVER = "https://github.com/acryldata/mcp-server-datahub";
const METABASE_SERVER = "https://www.metabase.com/docs/latest/ai/mcp";
const LOOKER_TOOLBOX =
  "https://docs.cloud.google.com/looker/docs/connect-ide-to-looker-using-mcp-toolbox";
const DATABRICKS = "https://github.com/databricks/databricks-agent-skills";
const GREAT_EXPECTATIONS =
  "https://docs.greatexpectations.io/docs/core/set_up_a_gx_environment/install_agent_skills";

// The Design's table, as the spec's section 1 holds it: the test's own copy, not read from the code.
const TABLE: Entry[] = [
  {
    name: "dbt",
    pages: [DBT_SERVER, "https://github.com/dbt-labs/dbt-agent-skills"],
    stacks: everyStack({ dependencies: ["dbt", "dbt-core"] }, { files: ["dbt_project.yml"] }),
  },
  {
    name: "Apache Airflow",
    pages: ["https://github.com/astronomer/agents/tree/main/astro-airflow-mcp"],
    stacks: { python: { dependencies: ["apache-airflow"] } },
  },
  {
    name: "Dagster",
    pages: [DAGSTER_SERVER, "https://github.com/dagster-io/skills"],
    stacks: { python: { dependencies: ["dagster"] } },
  },
  {
    name: "Prefect",
    pages: [PREFECT],
    stacks: everyStack(
      { dependencies: ["prefect", "prefect-client"] },
      { files: ["prefect.yaml"] },
    ),
  },
  {
    name: "Temporal",
    pages: [TEMPORAL, "https://github.com/temporalio/claude-temporal-plugin"],
    stacks: {
      python: { dependencies: ["temporalio"] },
      node: {
        dependencies: ["@temporalio/client", "@temporalio/worker", "@temporalio/workflow"],
      },
      go: { dependencies: ["go.temporal.io/sdk"] },
      php: { dependencies: ["temporal/sdk"] },
    },
  },
  {
    name: "dlt",
    pages: [DLT],
    stacks: everyStack({ dependencies: ["dlt"] }, { folders: [".dlt"] }),
  },
  {
    name: "Airbyte",
    pages: [
      "https://docs.airbyte.com/platform/airbyte-mcp/install",
      "https://github.com/airbytehq/airbyte-agent-sdk",
    ],
    stacks: { python: { dependencies: ["airbyte", "airbyte-agent-sdk"] } },
  },
  {
    name: "Meltano",
    pages: [
      "https://github.com/meltano/meltano/tree/main/docs/docs/meltano-ai/meltano-mcp",
      MELTANO,
    ],
    stacks: everyStack({ dependencies: ["meltano"] }, { files: ["meltano.yml"] }),
  },
  {
    name: "Soda",
    pages: [SODA],
    stacks: {
      python: {
        dependencies: [
          "soda-athena",
          "soda-bigquery",
          "soda-databricks",
          "soda-duckdb",
          "soda-fabric",
          "soda-postgres",
          "soda-redshift",
          "soda-snowflake",
          "soda-sparkdf",
          "soda-sqlserver",
          "soda-synapse",
          "soda-trino",
        ],
      },
    },
  },
  {
    name: "Confluent",
    pages: [CONFLUENT, "https://github.com/confluentinc/agent-skills"],
    stacks: {
      python: { dependencies: ["confluent-kafka"] },
      node: { dependencies: ["@confluentinc/kafka-javascript"] },
      go: { dependencies: ["github.com/confluentinc/confluent-kafka-go"] },
    },
  },
  {
    name: "DataHub",
    pages: [DATAHUB_SERVER],
    stacks: { python: { dependencies: ["acryl-datahub"] } },
  },
  {
    name: "Metabase",
    pages: [METABASE_SERVER],
    stacks: { node: { dependencies: ["@metabase/embedding-sdk-react"] } },
  },
  {
    name: "Looker",
    pages: [LOOKER_TOOLBOX],
    stacks: {
      php: LOOKML,
      node: { dependencies: ["@looker/sdk"], ...LOOKML },
      python: { dependencies: ["looker-sdk"], ...LOOKML },
      go: LOOKML,
      rust: LOOKML,
    },
  },
  {
    name: "Databricks",
    pages: ["https://docs.databricks.com/aws/en/generative-ai/mcp/managed-mcp", DATABRICKS],
    stacks: everyStack(
      { dependencies: ["databricks-sql-connector"] },
      { files: ["databricks.yml"] },
    ),
  },
  {
    name: "Great Expectations",
    pages: [GREAT_EXPECTATIONS],
    stacks: { python: { dependencies: ["great-expectations"] } },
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
/** The last line under the one ETL row at a page. */
function etlLine(cwd: string, page: string): string | undefined {
  const lines = form("etl", cwd);
  const at = lines.findIndex((line) => line.startsWith("| ") && cells(line)[2] === page);
  if (at < 0) throw new Error(`no row at ${page}`);
  return below(lines, at).at(-1);
}
const isProject = (line: string) => line.startsWith("  project: ");

const versions = (names: readonly string[]) =>
  Object.fromEntries(names.map((name) => [name, "1.0.0"]));
const node = (names: readonly string[] = []) => ({
  "package.json": JSON.stringify({ name: "x", dependencies: versions(names) }),
});
const python = (names: readonly string[] = []) => ({
  "requirements.txt": `${names.map((name) => `${name}==1.0.0`).join("\n")}\n`,
});
const php = (names: readonly string[] = []) => ({
  "composer.json": JSON.stringify({ name: "x/x", require: versions(names) }),
});
const go = (names: readonly string[] = []) => ({
  "go.mod": `module example.test/x\n\ngo 1.22\n\nrequire (\n${names.map((name) => `\t${name} v1.0.0`).join("\n")}\n)\n`,
});
const project = (...parts: Record<string, string>[]) =>
  makeRepo(Object.assign({ "README.md": "x\n" }, ...parts));

/** A project of one stack that holds the first sign the literal gives each entry for that stack. */
function everySign(stack: Stack): string {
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
    else if (folder !== undefined) files[`${folder}/config.toml`] = "x\n";
  }
  return project(stack === "node" ? node(names) : python(names), files);
}

test(`${ITEM} AC-1: the table holds the fifteen data tools of the Design at twenty-two pages, three of them by the signs ROW_TOOLS gives the tool, no page stands in two of the four tables, and the lookup answers for the three row tools' tables alone`, () => {
  expect(DATA_ROW_TOOLS).toEqual(EXPECTED);
  expect(DATA_ROW_TOOLS).toHaveLength(22);
  expect(new Set(PAGES).size).toBe(22);
  expect(new Set(DATA_ROW_TOOLS.map((entry) => entry.name)).size).toBe(15);
  for (const [name, page] of [
    ["DataHub", DATAHUB_SERVER],
    ["Metabase", METABASE_SERVER],
    ["Looker", LOOKER_TOOLBOX],
  ] as const) {
    const first = ROW_TOOLS.find((entry) => entry.name === name);
    expect(first, name).toBeDefined();
    expect(rowToolNamed(page)?.stacks, name).toEqual(first?.stacks);
    expect(rowToolNamed(page)?.name).toBe(name);
  }
  const all = [
    ...PAGES,
    ...ROW_TOOLS.map((entry) => entry.page),
    ...TEST_AND_FRONTEND_ROW_TOOLS.map((entry) => entry.page),
    ...PLATFORMS.flatMap((entry) => entry.pages),
  ];
  expect(new Set(all).size).toBe(all.length);
  expect(rowToolNamed(DBT_SERVER)?.name).toBe("dbt");
  expect(rowToolNamed("https://github.com/cypress-io/ai-toolkit")?.name).toBe("Cypress");
  expect(rowToolNamed("https://github.com/storybookjs/storybook")?.name).toBe("Storybook");
  expect(rowToolNamed("https://github.com/cloudflare/skills")).toBeUndefined();
  expect(rowToolNamed("https://a.test/no-entry")).toBeUndefined();
});

test(`${ITEM} AC-1: under each of the twenty-two rows of the real ETL declaration at a page of the table the form says shows or does not show, last under the row, and no other declaration has a row at one of those pages`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const forms = {
    node: [form("etl", every.node), form("etl", none.node)],
    python: [form("etl", every.python), form("etl", none.python)],
  } as const;
  const seen = new Set<string>();
  let rows = 0;
  for (const stack of ["python", "node"] as const) {
    const [all = [], nothing = []] = forms[stack];
    all.forEach((line, at) => {
      const page = cells(line)[2] ?? "";
      if (!line.startsWith("| ") || !PAGES.includes(page)) return;
      const entry = entryAt(page);
      if (stackOf(entry) !== stack) return;
      seen.add(page);
      rows += 1;
      const shown = below(all, at);
      expect(shown.at(-1), page).toBe(`  project: shows ${entry.name} (${stack})`);
      expect(below(nothing, at).at(-1), page).toBe(
        `  project: does not show ${entry.name} (${stack})`,
      );
      expect(shown.filter(isProject)).toHaveLength(1);
    });
  }
  expect([...seen].sort()).toEqual([...PAGES].sort());
  expect(rows).toBe(22);
  for (const team of TEAMS) {
    if (team === "etl") continue;
    const pages = form(team, none.python)
      .filter((line) => line.startsWith("| "))
      .map((line) => cells(line)[2] ?? "");
    expect(
      pages.filter((page) => PAGES.includes(page)),
      team,
    ).toEqual([]);
  }
});

test(`${ITEM} AC-1: a tool is shown by its file in a stack with no dependency of it, by its folder and not a file or a link of the name, by a dependency of each further stack, and by a name as the readers give it`, () => {
  const shows = (name: string, stack: string) => `  project: shows ${name} (${stack})`;
  const showsNot = (name: string, stack: string) => `  project: does not show ${name} (${stack})`;
  // dbt: its file in a Node project, and the second name of its Python signs.
  expect(etlLine(project(node(), { "dbt_project.yml": "x\n" }), DBT_SERVER)).toBe(
    shows("dbt", "node"),
  );
  expect(etlLine(project(python(["dbt-core"])), DBT_SERVER)).toBe(shows("dbt", "python"));
  // dlt: a folder of the name, and neither a file nor a link to a folder.
  expect(etlLine(project(python(), { ".dlt/config.toml": "x\n" }), DLT)).toBe(
    shows("dlt", "python"),
  );
  expect(etlLine(project(python(), { ".dlt": "x\n" }), DLT)).toBe(showsNot("dlt", "python"));
  const linked = project(python(), { "elsewhere/config.toml": "x\n" });
  symlinkSync(join(linked, "elsewhere"), join(linked, ".dlt"));
  expect(etlLine(linked, DLT)).toBe(showsNot("dlt", "python"));
  // Temporal: a dependency of each of its three other stacks.
  expect(etlLine(project(node(["@temporalio/client"])), TEMPORAL)).toBe(shows("Temporal", "node"));
  expect(etlLine(project(go(["go.temporal.io/sdk"])), TEMPORAL)).toBe(shows("Temporal", "go"));
  expect(etlLine(project(php(["temporal/sdk"])), TEMPORAL)).toBe(shows("Temporal", "php"));
  expect(etlLine(project(go()), TEMPORAL)).toBe(showsNot("Temporal", "go"));
  // The readers' forms: a Go module path loses its major, a Python name is normalised.
  expect(etlLine(project(go(["github.com/confluentinc/confluent-kafka-go/v2"])), CONFLUENT)).toBe(
    shows("Confluent", "go"),
  );
  expect(
    etlLine(project({ "requirements.txt": "great_expectations==1.0\n" }), GREAT_EXPECTATIONS),
  ).toBe(shows("Great Expectations", "python"));
  // A name of a long list, and three files alone.
  expect(etlLine(project(python(["soda-duckdb"])), SODA)).toBe(shows("Soda", "python"));
  expect(etlLine(project(python(), { "databricks.yml": "x\n" }), DATABRICKS)).toBe(
    shows("Databricks", "python"),
  );
  expect(etlLine(project(python(), { "prefect.yaml": "x\n" }), PREFECT)).toBe(
    shows("Prefect", "python"),
  );
  expect(etlLine(project(python(), { "meltano.yml": "x\n" }), MELTANO)).toBe(
    shows("Meltano", "python"),
  );
});

test(`${ITEM} AC-1: a name that only holds a sign's shows nothing`, () => {
  const cwd = project(python(["dbt-postgres", "dagster-webserver", "prefect-aws", "soda-core"]));
  expect(etlLine(cwd, DBT_SERVER)).toBe("  project: does not show dbt (python)");
  expect(etlLine(cwd, DAGSTER_SERVER)).toBe("  project: does not show Dagster (python)");
  expect(etlLine(cwd, PREFECT)).toBe("  project: does not show Prefect (python)");
  expect(etlLine(cwd, SODA)).toBe("  project: does not show Soda (python)");
});

test(`${ITEM} AC-1: the folder .dlt is seen and never listed or read: what a file in it holds stands in neither stream of the command`, async () => {
  const cwd = project(python(), { ".dlt/secrets.toml": 'note = "zq7marker"\n' });
  const run = await cliIo(cwd, testEnv())("sources", "etl", "--project");
  expect(run.code).toBe(0);
  const lines = run.out.trimEnd().split("\n");
  const at = lines.findIndex((line) => line.startsWith("| ") && cells(line)[2] === DLT);
  expect(below(lines, at).at(-1)).toBe("  project: shows dlt (python)");
  expect(run.out).not.toContain("zq7");
  expect(run.out).not.toContain("secrets.toml");
  expect(run.err).not.toContain("zq7");
});

test(`${ITEM} AC-2: no state, no count and no other line of the eight real forms differs between a project that shows the data tools and one that shows none, in Python and in Node, and of the twenty-two rows told of sixteen are held and six ready`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const plain = (lines: readonly string[]) => lines.filter((line) => !isProject(line));
  let held = 0;
  let ready = 0;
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
      if (team !== "etl") continue;
      // Each row is counted in the stack it is proven in, where its last line says shows.
      all.forEach((line, at) => {
        const page = cells(line)[2] ?? "";
        if (!line.startsWith("| ") || !PAGES.includes(page)) return;
        if (stackOf(entryAt(page)) !== stack) return;
        const lower = below(all, at);
        if (!/^ {2}project: (shows|does not show) /.test(lower.at(-1) ?? "")) return;
        if (lower[0]?.startsWith("  install: held, ")) held += 1;
        else if (lower[0] === "  install: ready") ready += 1;
      });
    }
  // Counted on 2026-12-08: the six ready rows are the skills of dbt, Dagster, Airbyte, Meltano, Confluent and Databricks.
  expect({ held, ready }).toEqual({ held: 16, ready: 6 });
});

test(`${ITEM} AC-4: ADR 0025's amendment names the data tools' table, its fifteen tools at twenty-two pages, where a file is looked for, what is left out and that the ETL declaration's databases are another item's`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-08 (item 2026-12-08-006)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "`DATA_ROW_TOOLS` in `packages/engine/src/detect/row-tools-data.ts`: fifteen tools at twenty-two pages",
    "dbt, Apache Airflow, Dagster, Prefect, Temporal, dlt, Airbyte, Meltano, Soda, Confluent, DataHub, Metabase, Looker, Databricks and Great Expectations",
    "twenty-two rows of the ETL declaration",
    "A file or a folder is looked for in a target's folder alone",
    "The folder `.dlt` is seen and never listed or read",
    "The line is no input of a row's state, and a row shown is no yes to an install and no consent for a hosted row",
    "The two rows whose page was never opened (Confluent's and Looker's managed servers)",
    "Apache Airflow's `dags` folder",
    "datacontract-cli",
    "OpenMetadata, Apache Superset, Preset, Power BI and Fabric",
    "k6",
    "The databases and the providers of the ETL declaration, and the vector and search databases of the agentic-os declaration, are not in it",
  ])
    expect(amendment, sentence).toContain(sentence);
});

test(`${ITEM} AC-5: finding 262 names holdOf as where the word is asked, and stays open`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "### 262. The hosted hold reads the word hosted with no regard for a negation before it";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ");
  const finding = next === -1 ? from : from.slice(0, next);
  expect(finding).toContain("(`packages/engine/src/team-sources.ts`, `holdOf`)");
  expect(finding).not.toContain("recordedInstall");
  expect(finding).toContain("- Outcome: open.");
});
