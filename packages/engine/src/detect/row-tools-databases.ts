// The databases a row of a team's declaration is for, and what in a project shows each (ADR
// 0025's amendment of 2026-12-09, item 2026-12-09-001): a fifth table of the shape of
// `ROW_TOOLS`, keyed by the row's page; `row-tool-named.ts` looks a page up. A row at one of these
// pages is told of whatever its state, and the line is no input of that state.

import { ROW_TOOLS, type RowTool } from "./row-tools.ts";
import type { ToolSigns } from "./tools.ts";

type Stacks = Readonly<Record<string, ToolSigns>>;

/** One entry a page, the pages of one database sharing its signs. */
const at = (name: string, stacks: Stacks, ...pages: string[]): RowTool[] =>
  pages.map((page) => ({ page, name, stacks }));

const names = (...dependencies: string[]): ToolSigns => ({ dependencies });

/** ClickHouse's signs, written once: the entry of its skills' page in `ROW_TOOLS`. */
const clickhouse: Stacks = ROW_TOOLS.find((entry) => entry.name === "ClickHouse")?.stacks ?? {};

/**
 * The databases and the vector and search databases of the ETL and agentic-os declarations. A
 * sign of this table is a name of the database's own client a manifest declares, and nothing
 * else: read on 2026-12-09 on an install line of the vendor's own page and matched whole. A short
 * name (`redis`, `mongodb`, `duckdb`, `typesense`, `chroma`) is shown as the database when it is a
 * project's own package or an alias, and a project that reaches a database through a plain driver
 * or an ORM reads "does not show". MotherDuck has no client of its own (its page has the project
 * declare `duckdb`), so its rows are told of as DuckDB. Left out, and so never shown under a row:
 * the page `https://github.com/supabase/agent-skills`, which stands at Supabase's own rows and at
 * the row of PostgreSQL's best practices, a row for any PostgreSQL project; a server for several
 * databases, which no one client stands for (Google's Toolbox, AWS's servers, Azure's server and
 * Data API builder); a database reached through a plain PostgreSQL or MySQL driver, which nothing
 * in a manifest tells apart (Tiger Data, CockroachDB, Prisma Postgres and Postgres MCP Pro, and
 * Neon, Supabase and PlanetScale outside the stacks named here); pganalyze, a collector beside
 * the database; a name not read on an install line (Snowflake's Go module, Meilisearch's and
 * Typesense's community libraries, and a PHP project's Snowflake); the memory tools, which the
 * table of `row-tools-agents.ts` tells of.
 */
export const DATABASE_ROW_TOOLS: readonly RowTool[] = [
  // mongodb.com/docs/drivers and the page of each language; Mongoose is on that page as a library for MongoDB alone.
  ...at(
    "MongoDB",
    {
      node: names("mongodb", "mongoose"),
      python: names("pymongo"),
      go: names("go.mongodb.org/mongo-driver"),
      php: names("mongodb/mongodb"),
      rust: names("mongodb"),
    },
    "https://github.com/mongodb-js/mongodb-mcp-server",
    "https://github.com/mongodb/agent-skills",
  ),
  // redis.io/docs/latest/develop/clients, the page of each client.
  ...at(
    "Redis",
    {
      node: names("redis", "ioredis"),
      python: names("redis"),
      go: names("github.com/redis/go-redis"),
      php: names("predis/predis"),
      rust: names("redis"),
    },
    "https://github.com/redis/mcp-redis",
    "https://github.com/redis/agent-skills",
  ),
  ...at(
    "ClickHouse",
    clickhouse,
    "https://github.com/ClickHouse/mcp-clickhouse",
    "https://clickhouse.com/docs/use-cases/AI/MCP/remote_mcp",
  ),
  // duckdb.org/docs/2.0/clients, the page of each language; the first two pages are MotherDuck's server.
  ...at(
    "DuckDB",
    {
      node: names("@duckdb/node-api"),
      python: names("duckdb"),
      go: names("github.com/duckdb/duckdb-go"),
      rust: names("duckdb"),
    },
    "https://github.com/motherduckdb/mcp-server-motherduck",
    "https://motherduck.com/docs/key-tasks/ai-and-motherduck/mcp-workflows/mcp-setup/",
    "https://github.com/duckdb/duckdb-skills",
  ),
  // mariadb.com/docs/connectors, the Node.js and the Python connector.
  ...at(
    "MariaDB",
    { node: names("mariadb"), python: names("mariadb") },
    "https://github.com/mariadb-corporation/ai-plugins",
  ),
  // docs.cloud.google.com/bigquery/docs/reference/libraries.
  ...at(
    "BigQuery",
    {
      node: names("@google-cloud/bigquery"),
      python: names("google-cloud-bigquery"),
      go: names("cloud.google.com/go/bigquery"),
      php: names("google/cloud-bigquery"),
      rust: names("google-cloud-bigquery"),
    },
    "https://docs.cloud.google.com/bigquery/docs/use-bigquery-mcp",
  ),
  // docs.snowflake.com/en/developer-guide, the Node.js driver's and the Python connector's install pages.
  ...at(
    "Snowflake",
    { node: names("snowflake-sdk"), python: names("snowflake-connector-python") },
    "https://docs.snowflake.com/en/user-guide/snowflake-cortex/cortex-agents-mcp",
  ),
  // learn.microsoft.com/en-us/azure/cosmos-db/nosql, the page of each language.
  ...at(
    "Azure Cosmos DB",
    {
      node: names("@azure/cosmos"),
      python: names("azure-cosmos"),
      go: names("github.com/Azure/azure-sdk-for-go/sdk/data/azcosmos"),
      rust: names("azure_data_cosmos"),
    },
    "https://github.com/AzureCosmosDB/MCPToolKit",
  ),
  // supabase.com/docs/reference, the install page of each language; the names `services.ts` holds for the backend's row. The two
  // declarations write the server's page with and without `.md`.
  ...at(
    "Supabase",
    { node: names("@supabase/supabase-js", "@supabase/ssr"), python: names("supabase") },
    "https://supabase.com/docs/guides/getting-started/mcp",
    "https://supabase.com/docs/guides/getting-started/mcp.md",
  ),
  // neon.com/docs/serverless/serverless-driver; the names `services.ts` holds.
  ...at(
    "Neon",
    { node: names("@neondatabase/serverless", "@prisma/adapter-neon") },
    "https://github.com/neondatabase/mcp-server-neon",
    "https://github.com/neondatabase/agent-skills",
  ),
  // planetscale.com/docs/vitess/tutorials/planetscale-serverless-driver.
  ...at(
    "PlanetScale",
    { node: names("@planetscale/database") },
    "https://planetscale.com/docs/connect/mcp",
  ),
  // qdrant.tech/documentation/interfaces.
  ...at(
    "Qdrant",
    {
      node: names("@qdrant/js-client-rest"),
      python: names("qdrant-client"),
      go: names("github.com/qdrant/go-client"),
      rust: names("qdrant-client"),
    },
    "https://github.com/qdrant/mcp-server-qdrant",
    "https://github.com/qdrant/skills",
  ),
  // docs.weaviate.io/weaviate/client-libraries, the page of each language; `weaviate-client` is the Node package's
  // previous name, which projects still declare.
  ...at(
    "Weaviate",
    {
      node: names("@weaviate/node", "weaviate-client"),
      python: names("weaviate-client"),
      go: names("github.com/weaviate/weaviate-go-client"),
    },
    "https://docs.weaviate.io/weaviate/configuration/mcp-server.md",
    "https://github.com/weaviate/mcp-server-weaviate",
    "https://github.com/weaviate/agent-skills",
  ),
  // The README of each of Meilisearch's own libraries (github.com/meilisearch/meilisearch-js and its like).
  ...at(
    "Meilisearch",
    {
      node: names("meilisearch"),
      python: names("meilisearch"),
      go: names("github.com/meilisearch/meilisearch-go"),
      php: names("meilisearch/meilisearch-php"),
    },
    "https://www.meilisearch.com/docs/getting_started/integrations/mcp.md",
    "https://github.com/meilisearch/meilisearch-mcp",
  ),
  // docs.opensearch.org/latest/clients, the page of each language.
  ...at(
    "OpenSearch",
    {
      node: names("@opensearch-project/opensearch"),
      python: names("opensearch-py"),
      go: names("github.com/opensearch-project/opensearch-go"),
      php: names("opensearch-project/opensearch-php"),
      rust: names("opensearch"),
    },
    "https://github.com/opensearch-project/opensearch-mcp-server-py",
  ),
  // typesense.org/docs/latest/api/api-clients.html, the libraries Typesense keeps itself.
  ...at(
    "Typesense",
    {
      node: names("typesense"),
      python: names("typesense"),
      php: names("typesense/typesense-php"),
    },
    "https://typesense.org/docs/guide/typesense-cloud/mcp-server.md",
  ),
  // docs.trychroma.com/docs/overview/getting-started.
  ...at(
    "Chroma",
    { node: names("chromadb"), python: names("chromadb"), rust: names("chroma") },
    "https://github.com/chroma-core/chroma-mcp",
  ),
  // milvus.io/docs, the install page of each SDK.
  ...at(
    "Milvus",
    {
      node: names("@zilliz/milvus2-sdk-node"),
      python: names("pymilvus"),
      go: names("github.com/milvus-io/milvus/client"),
    },
    "https://github.com/zilliztech/mcp-server-milvus",
  ),
  // elastic.co/docs/reference/elasticsearch/clients, the install page of each language.
  ...at(
    "Elasticsearch",
    {
      node: names("@elastic/elasticsearch"),
      python: names("elasticsearch"),
      go: names("github.com/elastic/go-elasticsearch"),
      php: names("elasticsearch/elasticsearch"),
      rust: names("elasticsearch"),
    },
    "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server.md",
    "https://github.com/elastic/mcp-server-elasticsearch",
  ),
  // docs.lancedb.com/quickstart.
  ...at(
    "LanceDB",
    { node: names("@lancedb/lancedb"), python: names("lancedb"), rust: names("lancedb") },
    "https://github.com/lancedb/lancedb-mcp-server",
  ),
  // docs.pinecone.io/reference/sdks, the overview of each language.
  ...at(
    "Pinecone",
    {
      node: names("@pinecone-database/pinecone"),
      python: names("pinecone"),
      go: names("github.com/pinecone-io/go-pinecone"),
    },
    "https://github.com/pinecone-io/pinecone-mcp",
    "https://github.com/pinecone-io/skills",
  ),
];
