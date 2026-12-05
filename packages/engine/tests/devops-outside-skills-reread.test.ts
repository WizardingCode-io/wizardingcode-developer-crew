// Item 2026-12-05-005: the fourteen outside skills rows of the DevOps definition that were held as
// "to be checked", rewritten from the reading of their pages on 2026-12-05 (K-326). No row turns
// ready: each keeps a point the reading left open, and the states are pinned here.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { cells } from "../src/team-sources.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DEFINITION = readFileSync(
  join(ROOT, "docs", "specs", "2026-11-15-devops-team-design.md"),
  "utf8",
);
const HEADING = "### Re-read on 2026-12-05 (item 2026-12-05-005)";

// Each row by the opening of its second cell: several tools also have a server row of that name.
const HASHICORP = "| HashiCorp | HashiCorp's agent-skills";
const PULUMI = "| Pulumi | Pulumi's agent-skills";
const FLUX = "| Flux | Flux's agent-skills";
const BUILDKITE = "| Buildkite | Buildkite's skills";
const INFRACOST = "| Infracost | Infracost's agent-skills";
const RENDER = "| Render | Render's skills";
const FLY = "| Fly.io | Fly's skills";
const RAILWAY = "| Railway | Railway's skill,";
const GRAFANA = "| Grafana | Grafana's skills";
const NETLIFY = "| Netlify | Netlify's skills";
const CLOUDFLARE = "| Cloudflare | Cloudflare's skills";
const DATADOG = "| Datadog | Datadog's agent-skills";
const SENTRY = "| Sentry | Sentry's skills";
const VERCEL = "| Vercel | Vercel's vercel-plugin";

const ROWS = [
  HASHICORP,
  PULUMI,
  FLUX,
  BUILDKITE,
  INFRACOST,
  RENDER,
  FLY,
  RAILWAY,
  GRAFANA,
  NETLIFY,
  CLOUDFLARE,
  DATADOG,
  SENTRY,
  VERCEL,
];

const OWED = "  install: held, its row says what is still owed or to be checked before it enters";

/** The cells of the definition's one row that opens with `prefix`. */
function row(prefix: string): string[] {
  const found = DEFINITION.split("\n").filter((line) => line.startsWith(prefix));
  expect(found.length, prefix).toBe(1);
  return cells(found[0] ?? "");
}

/** What the row's second cell lists after "Still owed: ". */
function owed(prefix: string): string {
  return row(prefix)[1]?.split("Still owed: ")[1] ?? "";
}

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

test("2026-12-05-005 AC-6: each of the fourteen rows says what was read at its page on 2026-12-05 and what is still owed", () => {
  const read: [string, string[]][] = [
    [
      HASHICORP,
      ["Read on 2026-12-05", "a larger work that holds the set may be under other terms"],
    ],
    [PULUMI, ["Read on 2026-12-05", "so that line brings `pulumi-neo-handoff`"]],
    [
      FLUX,
      [
        "Read on 2026-12-05",
        "requires `flux-operator-mcp` v0.60 or later",
        'the server row "Flux" above, which is held',
      ],
    ],
    [BUILDKITE, ["Read on 2026-12-05", "the one rule that asks for the user's confirmation"]],
    [INFRACOST, ["Read on 2026-12-05", "a free Infracost account as a prerequisite"]],
    [RENDER, ["Read on 2026-12-05", "Claude Code's normal permission checks"]],
    [FLY, ["Read on 2026-12-05", "`https://mcp.fly.io`"]],
    [RAILWAY, ["read on 2026-12-05 once and not confirmed"]],
    [GRAFANA, ["Read on 2026-12-05, 6 of the 43", "`gh pr checkout`"]],
    [NETLIFY, ["Read on 2026-12-05", "`scripts/ctx-notify.mjs`"]],
    [CLOUDFLARE, ["Read on 2026-12-05", "`gh skill install cloudflare/skills`"]],
    [DATADOG, ["read on 2026-12-05 once and not confirmed", "57 today by a listing"]],
    [SENTRY, ["Read on 2026-12-05", "two subagents"]],
    [VERCEL, ["Read on 2026-12-05", "four commands at SessionStart"]],
  ];
  for (const [prefix, phrases] of read)
    for (const phrase of phrases) expect(row(prefix)[1], `${prefix}: ${phrase}`).toContain(phrase);
  for (const prefix of ROWS) {
    expect(row(prefix).join(" | "), prefix).not.toMatch(/to be checked/i);
    expect(owed(prefix), prefix).not.toBe("");
  }
});

test("2026-12-05-005 AC-11: crew sources devops --project prints each of the fourteen rows held as still owed", async () => {
  const lines = await sources("devops");
  for (const prefix of ROWS) expect(stateOf(lines, prefix), prefix).toBe(OWED);
});

test("2026-12-05-005 AC-8: the definition ends with the re-read of 2026-12-05, row by row", () => {
  const start = DEFINITION.indexOf(HEADING);
  expect(start).toBeGreaterThan(
    DEFINITION.indexOf("### Re-read on 2026-12-03 (item 2026-12-03-005)"),
  );
  const rest = DEFINITION.slice(start + HEADING.length);
  expect(rest.search(/^#{2,3} /m)).toBe(-1);
  for (const phrase of [
    "**HashiCorp.**",
    "https://raw.githubusercontent.com/hashicorp/agent-skills/main/LICENSE",
    "**Pulumi.**",
    "https://raw.githubusercontent.com/pulumi/agent-skills/main/README.md",
    "**Flux.**",
    "https://raw.githubusercontent.com/fluxcd/agent-skills/main/skills/gitops-cluster-debug/SKILL.md",
    "**Buildkite.**",
    "https://raw.githubusercontent.com/buildkite/skills/main/skills/buildkite-cli/SKILL.md",
    "**Infracost.**",
    "https://raw.githubusercontent.com/infracost/agent-skills/main/plugins/infracost/hooks/hooks.json",
    "**Render.**",
    "https://raw.githubusercontent.com/render-oss/skills/main/README.md",
    "**Fly.io.**",
    "https://raw.githubusercontent.com/superfly/skills/main/README.md",
    "**Railway.**",
    "https://github.com/railwayapp/railway-skills",
    "**Grafana.**",
    "https://github.com/grafana/skills",
    "**Netlify.**",
    "https://raw.githubusercontent.com/netlify/context-and-tools/main/scripts/ctx-notify.mjs",
    "**Cloudflare.**",
    "https://raw.githubusercontent.com/cloudflare/skills/main/README.md",
    "**Datadog.**",
    "https://github.com/datadog-labs/agent-skills",
    "**Sentry.**",
    "https://raw.githubusercontent.com/getsentry/skills/main/README.md",
    "**Vercel.**",
    "https://raw.githubusercontent.com/vercel/vercel-plugin/main/hooks/hooks.json",
    "No row turns ready",
    "`packages/engine/tests/devops-outside-skills-reread.test.ts`",
  ])
    expect(rest, phrase).toContain(phrase);
});

test("2026-12-05-005 AC-10: what was not confirmed says so, and four cells are corrected", () => {
  for (const [prefix, phrase] of [
    [PULUMI, "`triage.py` and `build_import.py`"],
    [PULUMI, "whose text was not copied"],
    [FLUX, "`gitops-repo-audit` and `gitops-knowledge`"],
    [FLUX, "copies no server configuration"],
    [BUILDKITE, "`buildkite-api`"],
    [INFRACOST, "a line that installs the skills alone and whether it leaves the hook out"],
    [INFRACOST, "`mcp.sh` and `resolve-path.sh`"],
    [INFRACOST, "`validate_setup.sh` runs, whose quote was not found"],
    [RENDER, "`scripts/install.sh`"],
    [RAILWAY, "not confirmed"],
    [GRAFANA, "three of them read once and not confirmed"],
    [NETLIFY, "the install line, read once and not confirmed"],
    [DATADOG, "8 read on 2026-12-05 once and not confirmed"],
    [SENTRY, "four more and the README's install lines, read once and not confirmed"],
    [FLY, "copies no server configuration"],
    [CLOUDFLARE, "copies no server configuration"],
    [VERCEL, "where the telemetry is sent"],
    [VERCEL, "`inject-claude-md`"],
    [VERCEL, "the manifest's commands and agents, read once and not confirmed"],
  ] as const)
    expect(owed(prefix), `${prefix}: ${phrase}`).toContain(phrase);
  expect(row(INFRACOST)[1]).not.toContain("The skills alone leave nothing of the set out");
  expect(row(INFRACOST)[1]).toContain("by the research of 2026-11-15, `mcp.sh` starts the server");
  expect(row(VERCEL)[1]).toContain("`VERCEL_PLUGIN_TELEMETRY=off`");
  expect(row(PULUMI)[3]).toContain(
    "`/plugin install pulumi` brings `pulumi-neo-handoff` and is not the line used",
  );
  expect(row(CLOUDFLARE)[3]).toStartWith("`npx skills add https://github.com/cloudflare/skills`");
});
