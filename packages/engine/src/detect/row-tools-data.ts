// The data tools a row of a team's declaration is for, and what in a project shows each (ADR
// 0025's amendment of 2026-12-08, item 2026-12-08-006): a third table of the shape of
// `ROW_TOOLS`, keyed by the row's page; `row-tool-named.ts` looks a page up. A row at one of these
// pages is told of whatever its state, and the line is no input of that state.

import { ROW_TOOLS, type RowTool } from "./row-tools.ts";
import type { ToolSigns } from "./tools.ts";

type Stacks = Readonly<Record<string, ToolSigns>>;

/** One entry a page, the pages of one tool sharing its signs. */
const at = (name: string, stacks: Stacks, ...pages: string[]): RowTool[] =>
  pages.map((page) => ({ page, name, stacks }));

/**
 * A file or a folder of a fixed name is a sign in a target of every stack the engine reads, since
 * the tool's project need not be a Python package; the names a manifest declares are Python's.
 */
const everyStack = (python: ToolSigns, rest: ToolSigns): Stacks => ({
  node: rest,
  php: rest,
  python: { ...python, ...rest },
  go: rest,
  rust: rest,
});

/** The signs `ROW_TOOLS` holds for a tool, read from it and not written twice. */
const signsOf = (name: string): Stacks =>
  ROW_TOOLS.find((entry) => entry.name === name)?.stacks ?? {};

/**
 * Fifteen tools at twenty-two pages, in the order of the ETL declaration. Each sign was read on
 * 2026-12-08 on the page named over its entry. A file or a folder is looked for in a target's
 * folder alone, seen and never opened or listed. Left out, and so never shown under a row: the two
 * rows whose page cell says the page was not opened; Apache Airflow's `dags` folder (its place is
 * under `AIRFLOW_HOME`); `kafka-python` and Confluent's `gopkg.in` path (not on a page read, or of
 * a form the Go reader was not checked for); datacontract-cli (installed as a tool of the machine,
 * its file "the older format"); OpenMetadata, Apache Superset, Preset, Power BI and Fabric (an
 * instance or a service, no library a project declares); k6 (its page was not read); the three
 * sets of skills of the user's links; the databases and the providers, which are another item's.
 */
export const DATA_ROW_TOOLS: readonly RowTool[] = [
  // docs.getdbt.com/docs/local/install-dbt, /reference/dbt_project.yml; `dbt-core` on Airflow's install page.
  ...at(
    "dbt",
    everyStack({ dependencies: ["dbt", "dbt-core"] }, { files: ["dbt_project.yml"] }),
    "https://github.com/dbt-labs/dbt-mcp",
    "https://github.com/dbt-labs/dbt-agent-skills",
  ),
  // airflow.apache.org/docs/apache-airflow/stable/installation/installing-from-pypi.html.
  ...at(
    "Apache Airflow",
    { python: { dependencies: ["apache-airflow"] } },
    "https://github.com/astronomer/agents/tree/main/astro-airflow-mcp",
  ),
  // dagster.io/docs/getting-started/installation.
  ...at(
    "Dagster",
    { python: { dependencies: ["dagster"] } },
    "https://dagster.io/docs/getting-started/ai-tools/dagster-mcp",
    "https://github.com/dagster-io/skills",
  ),
  // prefect.io/docs/v3/get-started/install, /how-to-guides/deployments/prefect-yaml.
  ...at(
    "Prefect",
    everyStack({ dependencies: ["prefect", "prefect-client"] }, { files: ["prefect.yaml"] }),
    "https://github.com/PrefectHQ/prefect-mcp-server",
  ),
  // docs.temporal.io/develop: python, typescript, go, php.
  ...at(
    "Temporal",
    {
      python: { dependencies: ["temporalio"] },
      node: {
        dependencies: ["@temporalio/client", "@temporalio/worker", "@temporalio/workflow"],
      },
      go: { dependencies: ["go.temporal.io/sdk"] },
      php: { dependencies: ["temporal/sdk"] },
    },
    "https://github.com/temporalio/temporal-mcp",
    "https://github.com/temporalio/claude-temporal-plugin",
  ),
  // dlthub.com/docs/reference/installation, /general-usage/credentials/setup.
  ...at(
    "dlt",
    everyStack({ dependencies: ["dlt"] }, { folders: [".dlt"] }),
    "https://github.com/dlt-hub/dlthub-ai-harness",
  ),
  // docs.airbyte.com/platform/using-airbyte/pyairbyte/getting-started, github.com/airbytehq/airbyte-agent-sdk.
  ...at(
    "Airbyte",
    { python: { dependencies: ["airbyte", "airbyte-agent-sdk"] } },
    "https://docs.airbyte.com/platform/airbyte-mcp/install",
    "https://github.com/airbytehq/airbyte-agent-sdk",
  ),
  // docs.meltano.com/getting-started/installation, /concepts/project.
  ...at(
    "Meltano",
    everyStack({ dependencies: ["meltano"] }, { files: ["meltano.yml"] }),
    "https://github.com/meltano/meltano/tree/main/docs/docs/meltano-ai/meltano-mcp",
    "https://github.com/meltano/agent-skills",
  ),
  // github.com/sodadata/soda-core: one package a data source.
  ...at(
    "Soda",
    {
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
    "https://github.com/sodadata/soda-agentic-tools",
  ),
  // docs.confluent.io/kafka-clients: python, javascript, go.
  ...at(
    "Confluent",
    {
      python: { dependencies: ["confluent-kafka"] },
      node: { dependencies: ["@confluentinc/kafka-javascript"] },
      go: { dependencies: ["github.com/confluentinc/confluent-kafka-go"] },
    },
    "https://github.com/confluentinc/mcp-confluent",
    "https://github.com/confluentinc/agent-skills",
  ),
  ...at("DataHub", signsOf("DataHub"), "https://github.com/acryldata/mcp-server-datahub"),
  ...at("Metabase", signsOf("Metabase"), "https://www.metabase.com/docs/latest/ai/mcp"),
  ...at(
    "Looker",
    signsOf("Looker"),
    "https://docs.cloud.google.com/looker/docs/connect-ide-to-looker-using-mcp-toolbox",
  ),
  // docs.databricks.com/aws/en/dev-tools/python-sql-connector, /dev-tools/bundles/settings.
  ...at(
    "Databricks",
    everyStack({ dependencies: ["databricks-sql-connector"] }, { files: ["databricks.yml"] }),
    "https://docs.databricks.com/aws/en/generative-ai/mcp/managed-mcp",
    "https://github.com/databricks/databricks-agent-skills",
  ),
  // docs.greatexpectations.io/docs/core/set_up_a_gx_environment/install_gx: `great_expectations`, as the reader gives it.
  ...at(
    "Great Expectations",
    { python: { dependencies: ["great-expectations"] } },
    "https://docs.greatexpectations.io/docs/core/set_up_a_gx_environment/install_agent_skills",
  ),
];
