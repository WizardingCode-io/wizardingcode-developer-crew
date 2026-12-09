import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PLATFORMS } from "../src/detect/platforms.ts";
import { rowToolNamed } from "../src/detect/row-tool-named.ts";
import { ROW_TOOLS } from "../src/detect/row-tools.ts";
import { AGENT_ROW_TOOLS } from "../src/detect/row-tools-agents.ts";
import { DATA_ROW_TOOLS } from "../src/detect/row-tools-data.ts";
import { DATABASE_ROW_TOOLS } from "../src/detect/row-tools-databases.ts";
import { TEST_AND_FRONTEND_ROW_TOOLS } from "../src/detect/row-tools-tests.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-09-001";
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
const OWN: readonly Team[] = ["etl", "agentic-os"];

type Signs = { dependencies: string[] };
type Entry = { name: string; pages: string[]; stacks: Record<string, Signs> };
type Stack = "node" | "python";
const names = (...dependencies: string[]): Signs => ({ dependencies });

const MONGODB = "https://github.com/mongodb-js/mongodb-mcp-server";
const REDIS = "https://github.com/redis/mcp-redis";
const REDIS_SKILLS = "https://github.com/redis/agent-skills";
const CLICKHOUSE = "https://github.com/ClickHouse/mcp-clickhouse";
const MOTHERDUCK =
  "https://motherduck.com/docs/key-tasks/ai-and-motherduck/mcp-workflows/mcp-setup/";
const COSMOS = "https://github.com/AzureCosmosDB/MCPToolKit";
const SUPABASE_ETL = "https://supabase.com/docs/guides/getting-started/mcp";
const SUPABASE_OS = "https://supabase.com/docs/guides/getting-started/mcp.md";
const NEON = "https://github.com/neondatabase/mcp-server-neon";
const PLANETSCALE = "https://planetscale.com/docs/connect/mcp";
const WEAVIATE = "https://github.com/weaviate/agent-skills";
const PINECONE = "https://github.com/pinecone-io/skills";
// Pages the table leaves out.
const SUPABASE_SKILLS = "https://github.com/supabase/agent-skills";
const TOOLBOX = "https://github.com/googleapis/genai-toolbox";
const TIGER = "https://github.com/timescale/tiger-cli";
const COCKROACH_PLUGIN = "https://github.com/cockroachdb/claude-plugin";
const NO_ENTRY = "  project: not told, nothing in a manifest or a file shows what this row is for";

// ClickHouse's signs as `ROW_TOOLS` holds them for its skills' page, written out.
const CLICKHOUSE_SIGNS = {
  node: names("@clickhouse/client", "@clickhouse/client-web"),
  python: names("clickhouse-connect", "chdb"),
  go: names("github.com/ClickHouse/clickhouse-go"),
  rust: names("clickhouse"),
};

// The Design's table, as the spec's section 1 holds it: the test's own copy, not read from the code.
const TABLE: Entry[] = [
  {
    name: "MongoDB",
    pages: [MONGODB, "https://github.com/mongodb/agent-skills"],
    stacks: {
      node: names("mongodb", "mongoose"),
      python: names("pymongo"),
      go: names("go.mongodb.org/mongo-driver"),
      php: names("mongodb/mongodb"),
      rust: names("mongodb"),
    },
  },
  {
    name: "Redis",
    pages: [REDIS, REDIS_SKILLS],
    stacks: {
      node: names("redis", "ioredis"),
      python: names("redis"),
      go: names("github.com/redis/go-redis"),
      php: names("predis/predis"),
      rust: names("redis"),
    },
  },
  {
    name: "ClickHouse",
    pages: [CLICKHOUSE, "https://clickhouse.com/docs/use-cases/AI/MCP/remote_mcp"],
    stacks: CLICKHOUSE_SIGNS,
  },
  {
    name: "DuckDB",
    pages: [
      "https://github.com/motherduckdb/mcp-server-motherduck",
      MOTHERDUCK,
      "https://github.com/duckdb/duckdb-skills",
    ],
    stacks: {
      node: names("@duckdb/node-api"),
      python: names("duckdb"),
      go: names("github.com/duckdb/duckdb-go"),
      rust: names("duckdb"),
    },
  },
  {
    name: "MariaDB",
    pages: ["https://github.com/mariadb-corporation/ai-plugins"],
    stacks: { node: names("mariadb"), python: names("mariadb") },
  },
  {
    name: "BigQuery",
    pages: ["https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp"],
    stacks: {
      node: names("@google-cloud/bigquery"),
      python: names("google-cloud-bigquery"),
      go: names("cloud.google.com/go/bigquery"),
      php: names("google/cloud-bigquery"),
      rust: names("google-cloud-bigquery"),
    },
  },
  {
    name: "Snowflake",
    pages: ["https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp"],
    stacks: { node: names("snowflake-sdk"), python: names("snowflake-connector-python") },
  },
  {
    name: "Azure Cosmos DB",
    pages: [COSMOS],
    stacks: {
      node: names("@azure/cosmos"),
      python: names("azure-cosmos"),
      go: names("github.com/Azure/azure-sdk-for-go/sdk/data/azcosmos"),
      rust: names("azure_data_cosmos"),
    },
  },
  {
    name: "Supabase",
    pages: [SUPABASE_ETL, SUPABASE_OS],
    stacks: {
      node: names("@supabase/supabase-js", "@supabase/ssr"),
      python: names("supabase"),
    },
  },
  {
    name: "Neon",
    pages: [NEON, "https://github.com/neondatabase/agent-skills"],
    stacks: { node: names("@neondatabase/serverless", "@prisma/adapter-neon") },
  },
  {
    name: "PlanetScale",
    pages: [PLANETSCALE],
    stacks: { node: names("@planetscale/database") },
  },
  {
    name: "Qdrant",
    pages: ["https://github.com/qdrant/mcp-server-qdrant", "https://github.com/qdrant/skills"],
    stacks: {
      node: names("@qdrant/js-client-rest"),
      python: names("qdrant-client"),
      go: names("github.com/qdrant/go-client"),
      rust: names("qdrant-client"),
    },
  },
  {
    name: "Weaviate",
    pages: [
      "https://docs.weaviate.io/weaviate/configuration/mcp-server.md",
      "https://github.com/weaviate/mcp-server-weaviate",
      WEAVIATE,
    ],
    stacks: {
      node: names("@weaviate/node", "weaviate-client"),
      python: names("weaviate-client"),
      go: names("github.com/weaviate/weaviate-go-client"),
    },
  },
  {
    name: "Meilisearch",
    pages: [
      "https://www.meilisearch.com/docs/getting_started/integrations/mcp.md",
      "https://github.com/meilisearch/meilisearch-mcp",
    ],
    stacks: {
      node: names("meilisearch"),
      python: names("meilisearch"),
      go: names("github.com/meilisearch/meilisearch-go"),
      php: names("meilisearch/meilisearch-php"),
    },
  },
  {
    name: "OpenSearch",
    pages: ["https://github.com/opensearch-project/opensearch-mcp-server-py"],
    stacks: {
      node: names("@opensearch-project/opensearch"),
      python: names("opensearch-py"),
      go: names("github.com/opensearch-project/opensearch-go"),
      php: names("opensearch-project/opensearch-php"),
      rust: names("opensearch"),
    },
  },
  {
    name: "Typesense",
    pages: ["https://typesense.org/docs/guide/typesense-cloud/mcp-server.md"],
    stacks: {
      node: names("typesense"),
      python: names("typesense"),
      php: names("typesense/typesense-php"),
    },
  },
  {
    name: "Chroma",
    pages: ["https://github.com/chroma-core/chroma-mcp"],
    stacks: { node: names("chromadb"), python: names("chromadb"), rust: names("chroma") },
  },
  {
    name: "Milvus",
    pages: ["https://github.com/zilliztech/mcp-server-milvus"],
    stacks: {
      node: names("@zilliz/milvus2-sdk-node"),
      python: names("pymilvus"),
      go: names("github.com/milvus-io/milvus/client"),
    },
  },
  {
    name: "Elasticsearch",
    pages: [
      "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server.md",
      "https://github.com/elastic/mcp-server-elasticsearch",
    ],
    stacks: {
      node: names("@elastic/elasticsearch"),
      python: names("elasticsearch"),
      go: names("github.com/elastic/go-elasticsearch"),
      php: names("elasticsearch/elasticsearch"),
      rust: names("elasticsearch"),
    },
  },
  {
    name: "LanceDB",
    pages: ["https://github.com/lancedb/lancedb-mcp-server"],
    stacks: {
      node: names("@lancedb/lancedb"),
      python: names("lancedb"),
      rust: names("lancedb"),
    },
  },
  {
    name: "Pinecone",
    pages: ["https://github.com/pinecone-io/pinecone-mcp", PINECONE],
    stacks: {
      node: names("@pinecone-database/pinecone"),
      python: names("pinecone"),
      go: names("github.com/pinecone-io/go-pinecone"),
    },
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
/** The last line under the one row of a team's form at a page. */
function lastLine(team: Team, cwd: string, page: string): string | undefined {
  const found = lastLines(team, cwd, page);
  expect(found).toHaveLength(1);
  return found[0];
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
const rust = (list: readonly string[] = []) => ({
  "Cargo.toml": `[package]\nname = "x"\nversion = "0.1.0"\n\n[dependencies]\n${list.map((name) => `${name} = "1"`).join("\n")}\n`,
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

test(`${ITEM} AC-6: the table holds the twenty-one databases of the Design at thirty-four pages, by names a manifest declares alone, ClickHouse's as ROW_TOOLS gives them, no page stands in two of the six tables, and the lookup answers for the five row tools' tables alone`, () => {
  expect(DATABASE_ROW_TOOLS).toEqual(EXPECTED);
  expect(DATABASE_ROW_TOOLS).toHaveLength(34);
  expect(new Set(PAGES).size).toBe(34);
  expect(new Set(DATABASE_ROW_TOOLS.map((entry) => entry.name)).size).toBe(21);
  expect(ROW_TOOLS.find((entry) => entry.name === "ClickHouse")?.stacks).toEqual(CLICKHOUSE_SIGNS);
  expect(rowToolNamed(CLICKHOUSE)?.stacks).toEqual(CLICKHOUSE_SIGNS);
  const all = [
    ...PAGES,
    ...ROW_TOOLS.map((entry) => entry.page),
    ...TEST_AND_FRONTEND_ROW_TOOLS.map((entry) => entry.page),
    ...DATA_ROW_TOOLS.map((entry) => entry.page),
    ...AGENT_ROW_TOOLS.map((entry) => entry.page),
    ...PLATFORMS.flatMap((entry) => entry.pages),
  ];
  expect(new Set(all).size).toBe(all.length);
  expect(rowToolNamed(MONGODB)?.name).toBe("MongoDB");
  expect(rowToolNamed(MOTHERDUCK)?.name).toBe("DuckDB");
  expect(rowToolNamed("https://github.com/langfuse/skills")?.name).toBe("Langfuse");
  expect(rowToolNamed("https://github.com/dbt-labs/dbt-mcp")?.name).toBe("dbt");
  expect(rowToolNamed("https://github.com/cypress-io/ai-toolkit")?.name).toBe("Cypress");
  expect(rowToolNamed("https://github.com/prisma/skills")?.name).toBe("Prisma");
  expect(rowToolNamed("https://github.com/cloudflare/skills")).toBeUndefined();
  expect(rowToolNamed("https://a.test/no-entry")).toBeUndefined();
  expect(rowToolNamed(TOOLBOX)).toBeUndefined();
  expect(rowToolNamed(SUPABASE_SKILLS)).toBeUndefined();
});

test(`${ITEM} AC-6: under each of the seventeen rows of the real ETL declaration and the twenty of the agentic-os declaration at a page of the table the form says shows or does not show, last under the row, and no other declaration has a row at one of those pages`, () => {
  const every = { node: everySign("node"), python: everySign("python") };
  const none = { node: project(node()), python: project(python()) };
  const seen = new Set<string>();
  const rows: Record<string, number> = { etl: 0, "agentic-os": 0 };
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
  expect(rows).toEqual({ etl: 17, "agentic-os": 20 });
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

test(`${ITEM} AC-6: a database is shown by a further name of its signs, by a name of each further stack, and under a row of each of the two declarations`, () => {
  const etl = (cwd: string, page: string) => lastLine("etl", cwd, page);
  const os = (cwd: string, page: string) => lastLine("agentic-os", cwd, page);
  // MongoDB: its community library alone, and a name of each of three further stacks.
  expect(etl(project(node(["mongoose"])), MONGODB)).toBe(shows("MongoDB", "node"));
  expect(etl(project(go(["go.mongodb.org/mongo-driver/v2"])), MONGODB)).toBe(
    shows("MongoDB", "go"),
  );
  expect(etl(project(php(["mongodb/mongodb"])), MONGODB)).toBe(shows("MongoDB", "php"));
  expect(etl(project(rust(["mongodb"])), MONGODB)).toBe(shows("MongoDB", "rust"));
  expect(etl(project(rust()), MONGODB)).toBe(showsNot("MongoDB", "rust"));
  // A second name of a list, and the ready row of Redis's skills.
  const io = project(node(["ioredis"]));
  expect(etl(io, REDIS_SKILLS)).toBe(shows("Redis", "node"));
  // A page two declarations share says the same under each.
  expect(etl(io, REDIS)).toBe(shows("Redis", "node"));
  expect(os(io, REDIS)).toBe(shows("Redis", "node"));
  // MotherDuck's row is told of as DuckDB.
  expect(etl(project(python(["duckdb"])), MOTHERDUCK)).toBe(shows("DuckDB", "python"));
  // A Rust name with underscores, as Cargo holds it.
  expect(etl(project(rust(["azure_data_cosmos"])), COSMOS)).toBe(shows("Azure Cosmos DB", "rust"));
  // Supabase's server page, as each declaration writes it.
  const supabase = project(node(["@supabase/ssr"]));
  expect(etl(supabase, SUPABASE_ETL)).toBe(shows("Supabase", "node"));
  expect(os(supabase, SUPABASE_OS)).toBe(shows("Supabase", "node"));
  // The name Weaviate's page calls the previous one.
  expect(os(project(node(["weaviate-client"])), WEAVIATE)).toBe(shows("Weaviate", "node"));
});

test(`${ITEM} AC-6: a plain driver or a name that only holds a sign's shows nothing, and the rows the table leaves out have no line of it`, () => {
  const etl = (cwd: string, page: string) => lastLine("etl", cwd, page);
  const js = project(node(["pg", "@prisma/client", "mysql2", "redis-om", "@supabase/supabase-js"]));
  expect(etl(js, NEON)).toBe(showsNot("Neon", "node"));
  expect(etl(js, PLANETSCALE)).toBe(showsNot("PlanetScale", "node"));
  expect(etl(js, REDIS)).toBe(showsNot("Redis", "node"));
  const py = project(python(["psycopg2", "pinecone-client"]));
  expect(etl(py, SUPABASE_ETL)).toBe(showsNot("Supabase", "python"));
  expect(lastLine("agentic-os", py, PINECONE)).toBe(showsNot("Pinecone", "python"));
  // Left out: a server for several databases, and a database reached through a plain driver.
  for (const page of [TOOLBOX, TIGER]) expect(isProject(etl(js, page) ?? "")).toBe(false);
  // Left out: the page Supabase's skills share with the row of PostgreSQL's best practices.
  const shared = lastLines("etl", js, SUPABASE_SKILLS);
  expect(shared).toHaveLength(2);
  const sharedOs = lastLines("agentic-os", js, SUPABASE_SKILLS);
  expect(sharedOs).toHaveLength(1);
  for (const line of [...shared, ...sharedOs]) expect(isProject(line ?? "")).toBe(false);
  // Left out and ready: the row says what a ready row at no table's page says.
  expect(etl(js, COCKROACH_PLUGIN)).toBe(NO_ENTRY);
});

test(`${ITEM} AC-2: no state, no count and no other line of the eight real forms differs between a project that shows the databases and one that shows none, in Python and in Node, and of the thirty-seven rows told of thirty-five are held and two ready`, () => {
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
  // Counted on 2026-12-09: the two ready rows are the skills of Redis and of Neon.
  expect({ held, ready }).toEqual({ held: 35, ready: 2 });
});

test(`${ITEM} AC-4: ADR 0025's amendment names the databases' table, its twenty-one databases at thirty-four pages, the rows of each declaration, what a sign is and its limits, each group left out, and that detection 3 has nothing left`, () => {
  const adr = readFileSync(
    join(REPO, "docs", "adr", "0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const heading = "## Amendment of 2026-12-09 (item 2026-12-09-001)";
  const from = adr.slice(adr.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n## ");
  const amendment = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "`DATABASE_ROW_TOOLS` in `packages/engine/src/detect/row-tools-databases.ts`: twenty-one databases at thirty-four pages",
    "MongoDB, Redis, ClickHouse, DuckDB, MariaDB, BigQuery, Snowflake, Azure Cosmos DB, Supabase, Neon, PlanetScale, Qdrant, Weaviate, Meilisearch, OpenSearch, Typesense, Chroma, Milvus, Elasticsearch, LanceDB and Pinecone",
    "thirty-seven rows stood at those pages, seventeen of the ETL declaration and twenty of the agentic-os declaration, thirty-five held and two ready",
    "A sign of this table is a name of the database's own client a manifest declares, and nothing else",
    "MotherDuck's rows are told of as DuckDB",
    "A short name (`redis`, `mongodb`, `duckdb`, `typesense`, `chroma`) is shown as the database when it is a project's own package or an alias",
    'a project that reaches a database of the table through a plain driver or an ORM reads "does not show"',
    "The line is no input of a row's state, and a row shown is no yes to an install and no consent for a hosted row",
    // The six groups left out, each by its members.
    "`https://github.com/supabase/agent-skills` stands at Supabase's own rows and at the row of PostgreSQL's best practices",
    "Google's Toolbox, AWS's servers, Azure's server and Data API builder",
    "Tiger Data, CockroachDB, Prisma Postgres and Postgres MCP Pro",
    "Neon, Supabase and PlanetScale outside the stacks named",
    "pganalyze",
    "Snowflake's Go module, Meilisearch's and Typesense's community libraries, and a PHP project's Snowflake",
    "The memory tools",
    "detection 3 has nothing left for a row of a database",
  ])
    expect(amendment, sentence).toContain(sentence);
});

test(`${ITEM} AC-5: finding 263 names the judge's record with no witness and the order the records stand in, is of medium severity and stays open`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "### 263. A reviewer's one answer is filed twice, the second with no runtime witness";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ");
  const finding = next === -1 ? from : from.slice(0, next);
  expect(finding).toContain("judge stopped with no answer");
  expect(finding).toContain("before the witnessed record of the same run");
  expect(finding).toContain("a judge's run is now among the records with no witness");
  expect(finding).toContain("Severity: medium.");
  expect(finding).not.toContain("Severity: low.");
  expect(finding).toContain("- Outcome: open.");
});
