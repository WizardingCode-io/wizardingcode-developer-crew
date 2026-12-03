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
