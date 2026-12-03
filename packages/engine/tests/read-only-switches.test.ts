// Item 2026-12-03-004 (inventory item 15): the security and QA servers' reading switches, re-read at
// their publishers' pages on 2026-12-03. No page gives a command that carries the switch, so every row
// stays held, each by its own cells; the definitions record the re-read and the states are pinned here.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const HEADING = "### Re-read on 2026-12-03 (item 2026-12-03-004)";

const NOT_STABLE = "  install: held, not stable by its own row";
const HOSTED = "  install: held, hosted, so what a session asks leaves the machine";
const VALUE = "  install: held, its line takes a value of the machine, a token or a key";
const NO_FORM = "  install: held, its line is not one of the engine's install forms";
const WORDY = "  install: held, its last cell says more than its lines";

async function sources(team: string): Promise<string[]> {
  const root = makeRepo({ "package.json": "{}" });
  const out: string[] = [];
  const io: CliIo = {
    stdout: (t) => out.push(t),
    stderr: () => {},
    stdin: async () => "",
    env: testEnv(),
    cwd: root,
  };
  expect(await main(["sources", team, "--project"], io)).toBe(0);
  return out.join("").split("\n");
}

/** The state line printed under the row whose line opens with `prefix`. */
function stateOf(lines: string[], prefix: string): string | undefined {
  const at = lines.findIndex((line) => line.startsWith(prefix));
  return at === -1 ? undefined : lines[at + 1];
}

function subsection(definition: string): string {
  const text = readFileSync(join(ROOT, "docs", "specs", definition), "utf8");
  const start = text.indexOf(HEADING);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + HEADING.length);
  const next = rest.search(/^#{2,3} /m);
  return next === -1 ? rest : rest.slice(0, next);
}

test("2026-12-03-004 AC-1: the security definition records the re-read of 2026-12-03, server by server, with its pages", () => {
  const text = subsection("2026-11-15-security-team-design.md");
  for (const phrase of [
    "GitHub",
    "https://raw.githubusercontent.com/github/github-mcp-server/main/docs/server-configuration.md",
    "https://raw.githubusercontent.com/github/github-mcp-server/main/README.md",
    "Semgrep, local",
    "https://raw.githubusercontent.com/semgrep/semgrep/develop/README.md",
    "Semgrep AppSec Platform",
    "https://docs.semgrep.dev/mcp/authentication.md",
    "OSV-Scanner",
    "https://google.github.io/osv-scanner/usage/",
    "Trivy",
    "https://raw.githubusercontent.com/aquasecurity/trivy-mcp/main/README.md",
    "SonarQube",
    "https://raw.githubusercontent.com/SonarSource/sonarqube-mcp-server/master/README.md",
    "Infisical",
    "https://raw.githubusercontent.com/Infisical/infisical-mcp-server/main/README.md",
    "GitGuardian",
    "https://raw.githubusercontent.com/GitGuardian/ggmcp/main/README.md",
    "Prowler",
    "https://docs.prowler.com/user-guide/ai-agents/claude-code.md",
    "Stripe",
    "https://docs.stripe.com/mcp",
    "Starting January 11, 2027",
    "no command is composed",
  ])
    expect(text, phrase).toContain(phrase);
});

test("2026-12-03-004 AC-2: the QA definition records the re-read of 2026-12-03 for GitHub, SonarQube, Buildkite and Sentry", () => {
  const text = subsection("2026-11-15-qa-team-design.md");
  for (const phrase of [
    "GitHub",
    "https://raw.githubusercontent.com/github/github-mcp-server/main/docs/remote-server.md",
    "SonarQube",
    "https://raw.githubusercontent.com/SonarSource/sonarqube-mcp-server/master/README.md",
    "Buildkite",
    "https://buildkite.com/docs/apis/mcp-server",
    'claude mcp add --transport http buildkite-read-only-toolsets https://mcp.buildkite.com/mcp/readonly --header "X-Buildkite-Toolsets: user,pipelines,builds"',
    "Sentry",
    "https://raw.githubusercontent.com/getsentry/sentry-mcp/main/README.md",
    "no command is composed",
  ])
    expect(text, phrase).toContain(phrase);
});

test("2026-12-03-004 AC-5: crew sources prints each of the fourteen re-read rows held, each with its own reason", async () => {
  const security = await sources("security");
  const rows: [string, string][] = [
    ["| Semgrep | Semgrep's local MCP server", WORDY],
    ["| CodeQL, Dependabot | GitHub's official server", HOSTED],
    ["| OSV-Scanner | OSV-Scanner's MCP server", NOT_STABLE],
    ["| Trivy | Trivy's MCP server", NO_FORM],
    ["| Semgrep AppSec Platform |", NOT_STABLE],
    ["| SonarQube | SonarSource's MCP server", VALUE],
    ["| GitGuardian | GitGuardian's MCP server", HOSTED],
    ["| Prowler | Prowler's Claude Code plugin", NOT_STABLE],
    ["| Infisical | Infisical's MCP server", HOSTED],
    ["| Stripe | Stripe's MCP server", HOSTED],
  ];
  for (const [prefix, state] of rows) expect(stateOf(security, prefix), prefix).toBe(state);
  const qa = await sources("qa");
  const qaRows: [string, string][] = [
    ["| SonarQube | SonarSource's server", VALUE],
    ["| GitHub | GitHub's server", NOT_STABLE],
    ["| Buildkite | Buildkite's server", HOSTED],
    ["| Sentry | Sentry's server", NOT_STABLE],
  ];
  for (const [prefix, state] of qaRows) expect(stateOf(qa, prefix), prefix).toBe(state);
});

// Item 2026-12-03-005 (inventory item 16): the same re-read for the DevOps and architects teams.
const HEADING_16 = "### Re-read on 2026-12-03 (item 2026-12-03-005)";
const NO_COMMAND = "  install: held, its row gives no command";
const consentLine = (team: string, page: string) =>
  `    a person's consent for this project lifts this hold: crew sources ${team} --consented ${page}`;

function subsection16(definition: string): string {
  const text = readFileSync(join(ROOT, "docs", "specs", definition), "utf8");
  const start = text.indexOf(HEADING_16);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + HEADING_16.length);
  const next = rest.search(/^#{2,3} /m);
  return next === -1 ? rest : rest.slice(0, next);
}

test("2026-12-03-005 AC-1: the DevOps definition records the re-read of 2026-12-03, server by server, with its pages", () => {
  const text = subsection16("2026-11-15-devops-team-design.md");
  for (const phrase of [
    "Argo CD",
    "https://raw.githubusercontent.com/argoproj-labs/mcp-for-argocd/main/README.md",
    "Flux",
    "https://fluxoperator.dev/docs/mcp/config/",
    "GitHub",
    "Buildkite",
    "https://buildkite.com/docs/apis/mcp-server/remote/configuring-ai-tools.md",
    "Azure DevOps",
    "https://learn.microsoft.com/en-us/azure/devops/mcp-server/remote-mcp-server?view=azure-devops",
    "Harness",
    "https://raw.githubusercontent.com/harness/mcp-server/main/README.md",
    "Rootly",
    "https://raw.githubusercontent.com/rootlyhq/rootly-mcp-server/main/README.md",
    "incident.io",
    "https://docs.incident.io/ai/remote-mcp",
    "Grafana",
    "https://raw.githubusercontent.com/grafana/mcp-grafana/main/README.md",
    "Sentry",
    "Datadog",
    "https://docs.datadoghq.com/bits_ai/mcp_server/setup/",
    "Prometheus",
    "https://raw.githubusercontent.com/prometheus/prometheus-mcp/main/README.md",
    "Kubecost",
    "https://raw.githubusercontent.com/kubecost/mcp-kubecost/main/docs/clients/README.md",
    "claude mcp add --transport http kubecost https://kubecost.example.com/mcp",
    "claude mcp add kubecost --env KUBECOST_BASE_URL=http://localhost:9090",
    "https://raw.githubusercontent.com/kubecost/mcp-kubecost/main/README.md",
    "No page but Buildkite's gives",
    "OpenCost",
    "https://raw.githubusercontent.com/opencost/opencost/develop/README.md",
    "Infracost",
    "Its AI skills page, which the list of this section marks not opened on 2026-11-15",
    "Terraform",
    "https://raw.githubusercontent.com/hashicorp/terraform-mcp-server/main/README.md",
    "Ansible AAP",
    "https://raw.githubusercontent.com/ansible/aap-mcp-server/main/README.md",
    "no command is composed",
  ])
    expect(text, phrase).toContain(phrase);
});

test("2026-12-03-005 AC-2: the architects definition records the re-read of 2026-12-03, server by server, with its pages", () => {
  const text = subsection16("2026-11-15-architects-team-design.md");
  for (const phrase of [
    "SmartBear",
    "https://raw.githubusercontent.com/SmartBear/smartbear-mcp/main/README.md",
    "Miro",
    "https://developers.miro.com/docs/miro-mcp",
    "New Relic",
    "https://docs.newrelic.com/docs/agentic-ai/mcp/setup/",
    "Sentry",
    "Apollo",
    "https://www.apollographql.com/docs/apollo-mcp-server/config-file",
    "mutation_mode",
    "Structurizr",
    "https://docs.structurizr.com/ai/mcp",
    "Jaeger",
    "https://www.jaegertracing.io/docs/latest/ai/mcp-server/",
    "Redocly",
    "https://raw.githubusercontent.com/Redocly/redocly-plugin/main/README.md",
    "Excalidraw",
    "https://raw.githubusercontent.com/excalidraw/excalidraw-mcp/main/README.md",
    "AWS Knowledge",
    "https://raw.githubusercontent.com/awslabs/mcp/main/src/aws-knowledge-mcp-server/README.md",
    "Cloudflare Documentation",
    "https://developers.cloudflare.com/agents/model-context-protocol/mcp-servers-for-cloudflare/",
    "Lucid",
    "https://help.lucid.co/hc/en-us/articles/42578801807508",
    "Laravel Boost",
    "https://laravel.com/docs/boost",
    "claude mcp add -s local -t stdio laravel-boost php artisan boost:mcp",
    "no command is composed",
  ])
    expect(text, phrase).toContain(phrase);
});

test("2026-12-03-005 AC-4: crew sources prints each of the thirty re-read DevOps and architects rows held, each with its own reason", async () => {
  const devops = await sources("devops");
  const devopsRows: [string, string][] = [
    ["| Terraform | HashiCorp's server", HOSTED],
    ["| Prometheus | The Prometheus project's server", NO_COMMAND],
    ["| Kubecost | Kubecost's server", NO_COMMAND],
    ["| OpenCost | The OpenCost project's server", NO_COMMAND],
    ["| Infracost | Infracost's server", NO_COMMAND],
    ["| Ansible AAP | The `ansible` organisation's server", HOSTED],
    ["| Argo CD | The server of argoproj-labs", WORDY],
    ["| Flux | ControlPlane's server", VALUE],
    ["| GitHub | GitHub's server", NOT_STABLE],
    ["| Buildkite | Buildkite's server", HOSTED],
    ["| Azure DevOps | Microsoft's remote server", NOT_STABLE],
    ["| Harness | Harness's server", HOSTED],
    ["| Rootly | Rootly's server", HOSTED],
    ["| incident.io | incident.io's server", HOSTED],
    ["| Grafana | Grafana Labs' server", WORDY],
    ["| Sentry | Sentry's server", NOT_STABLE],
    ["| Datadog | Datadog's server", HOSTED],
  ];
  for (const [prefix, state] of devopsRows) expect(stateOf(devops, prefix), prefix).toBe(state);
  const architects = await sources("architects");
  const architectsRows: [string, string][] = [
    ["| SmartBear (PactFlow and Swagger) | SmartBear's server", NO_COMMAND],
    ["| Miro | Miro's server", HOSTED],
    ["| New Relic | New Relic's server", HOSTED],
    ["| Sentry | Sentry's server", HOSTED],
    ["| Apollo | The Apollo MCP Server", HOSTED],
    ["| Structurizr | Structurizr's MCP server", HOSTED],
    ["| Jaeger | Jaeger's MCP server", VALUE],
    ["| Redocly | Redocly's server", HOSTED],
    ["| Excalidraw | Excalidraw's server", HOSTED],
    ["| AWS | The AWS Knowledge MCP Server", HOSTED],
    ["| Cloudflare | Cloudflare's Documentation server", HOSTED],
    ["| Lucid | Lucid's server", HOSTED],
    ["| Laravel Boost | Laravel's own server", HOSTED],
  ];
  for (const [prefix, state] of architectsRows)
    expect(stateOf(architects, prefix), prefix).toBe(state);
  const after = (prefix: string) =>
    architects[architects.findIndex((l) => l.startsWith(prefix)) + 2];
  expect(after("| Miro | Miro's server")).toBe(
    consentLine("architects", "https://developers.miro.com/docs/miro-mcp"),
  );
  expect(after("| Laravel Boost | Laravel's own server")).toBe(
    consentLine("architects", "https://github.com/laravel/boost"),
  );
});

// Item 2026-12-03-006 (inventory item 17): the same re-read for the ETL, agentic-os and frontend teams.
const HEADING_17 = "### Re-read on 2026-12-03 (item 2026-12-03-006)";
const TABLE_HELD = "  install: held, its table is left out or held by the definition";

function subsection17(definition: string): string {
  const text = readFileSync(join(ROOT, "docs", "specs", definition), "utf8");
  const start = text.indexOf(HEADING_17);
  expect(start).toBeGreaterThanOrEqual(0);
  const rest = text.slice(start + HEADING_17.length);
  const next = rest.search(/^#{2,3} /m);
  return next === -1 ? rest : rest.slice(0, next);
}

const holds = (text: string, phrases: string[]) => {
  for (const phrase of phrases) expect(text, phrase).toContain(phrase);
};

test("2026-12-03-006 AC-1: the ETL definition records the re-read of 2026-12-03, server by server", () => {
  holds(subsection17("2026-11-15-etl-team-design.md"), [
    "Confluent, managed",
    "which section 6 lists as not opened on 2026-11-15",
    'claude mcp add --transport http --client-id claude-cli confluent-mcp-global "https://api.confluent.cloud/mcp/v1"',
    "Looker, managed",
    "Its page, which section 6 lists as not opened on 2026-11-15, names no read-only mode",
    "Azure MCP Server",
    "https://learn.microsoft.com/en-us/azure/developer/azure-mcp-server/tools/",
    "Google's MCP Toolbox",
    "https://raw.githubusercontent.com/googleapis/genai-toolbox/main/README.md",
    "Neon",
    "https://raw.githubusercontent.com/neondatabase/mcp-server-neon/main/README.md",
    "Astronomer",
    "https://raw.githubusercontent.com/astronomer/agents/main/astro-airflow-mcp/README.md",
    "no command is composed",
  ]);
});

test("2026-12-03-006 AC-2: the agentic-os definition records the re-read of 2026-12-03, server by server", () => {
  holds(subsection17("2026-11-16-agentic-os-team-design.md"), [
    "Claude docs",
    "https://code.claude.com/docs/en/mcp-quickstart.md",
    "Mastra docs",
    "https://mastra.ai/reference/build-with-ai/llms.txt",
    "Langfuse docs",
    "https://mcp.reference.langfuse.com",
    "OpenSearch",
    "https://raw.githubusercontent.com/opensearch-project/opensearch-mcp-server-py/main/USER_GUIDE.md",
    "Zep Context",
    "https://help.getzep.com/context-mcp-server.md",
    "Typesense Cloud",
    "https://typesense.org/docs/guide/typesense-cloud/mcp-server.md",
    "Elastic",
    "https://www.elastic.co/docs/explore-analyze/ai-features/agent-builder/mcp-server.md",
    "no command is composed",
  ]);
});

test("2026-12-03-006 AC-3: the frontend definition records the re-read of 2026-12-03, server by server", () => {
  holds(subsection17("2026-11-16-frontend-team-design.md"), [
    "Figma",
    "https://developers.figma.com/docs/figma-mcp-server/",
    "Framer",
    "https://www.framer.com/help/articles/getting-started-with-framer-mcp/",
    "Webflow, local",
    "https://raw.githubusercontent.com/webflow/mcp-server/main/README.md",
    "is being archived",
    "Rive",
    "https://rive.app/docs/editor/ai/mcp.md",
    "LottieFiles Creator",
    "https://docs.lottiefiles.com/en/creator-mcp/connect.md",
    "Expo",
    "https://docs.expo.dev/mcp.md",
    "Xcode",
    "https://developer.apple.com/tutorials/data/documentation/xcode/giving-external-agents-access-to-xcode.json",
    "Dart and Flutter",
    "https://raw.githubusercontent.com/dart-lang/ai/main/pkgs/dart_mcp_server/README.md",
    "no command is composed",
  ]);
});

test("2026-12-03-006 AC-5: crew sources prints each of the twenty-one re-read ETL, agentic-os and frontend rows held, each with its own reason", async () => {
  const table: [string, [string, string][]][] = [
    [
      "etl",
      [
        ["| Confluent | Confluent's managed server", HOSTED],
        ["| Looker | The Looker-managed server", WORDY],
        ["| Azure (SQL, Cosmos DB) | The Azure MCP Server", WORDY],
        ["| PostgreSQL, MySQL and others | Google's MCP Toolbox", NOT_STABLE],
        ["| Neon | Neon's server", HOSTED],
        ["| Apache Airflow | `astro-airflow-mcp`", WORDY],
      ],
    ],
    [
      "agentic-os",
      [
        ["| Claude Platform docs and Claude Code docs |", TABLE_HELD],
        ["| Mastra docs |", TABLE_HELD],
        ["| Langfuse docs |", TABLE_HELD],
        ["| OpenSearch | The OpenSearch project's server", TABLE_HELD],
        ["| Zep Context |", TABLE_HELD],
        ["| Typesense Cloud |", TABLE_HELD],
        ["| Elasticsearch | Elastic's Agent Builder MCP endpoint", NOT_STABLE],
      ],
    ],
    [
      "frontend",
      [
        ["| Figma | Figma's two servers", TABLE_HELD],
        ["| Framer | Framer's own server", TABLE_HELD],
        ["| Webflow, the local server |", TABLE_HELD],
        ["| Rive | Rive's own server", TABLE_HELD],
        ["| LottieFiles Creator |", TABLE_HELD],
        ["| Expo | Expo's own server", TABLE_HELD],
        ["| Xcode | Apple's own server", TABLE_HELD],
        ["| Dart and Flutter |", TABLE_HELD],
      ],
    ],
  ];
  for (const [team, rows] of table) {
    const lines = await sources(team);
    for (const [prefix, state] of rows)
      expect(stateOf(lines, prefix), `${team} ${prefix}`).toBe(state);
  }
});
