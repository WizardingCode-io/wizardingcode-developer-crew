// Item 2026-12-05-002: the seven outside skills rows of the QA definition that were held as "to be
// checked", rewritten from the reading of their pages on 2026-12-05 (K-323). Two rows read ready
// since item 2026-12-05-006; behind the other five stand the engine's reasons, pinned here.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { cells } from "../src/team-sources.ts";
import { makeRepo, testEnv } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const DEFINITION = readFileSync(
  join(ROOT, "docs", "specs", "2026-11-15-qa-team-design.md"),
  "utf8",
);
const HEADING = "### Re-read on 2026-12-05 (item 2026-12-05-002)";

// Each row by the opening of its second cell: Playwright, Checkly and promptfoo also name a server row.
const WEBAPP = "| Anthropic, webapp-testing | The skill `webapp-testing`";
const PLAYWRIGHT = "| Playwright | The skill `playwright-cli`";
const CHECKLY = "| Checkly | Checkly's plugin";
const ALLURE = "| Allure | Allure's skills";
const PROMPTFOO = "| promptfoo | promptfoo's four skills";
const CONFIDENT = "| Confident AI | Confident AI's eval-skills";
const SUPERPOWERS = "| superpowers | obra's superpowers";

const WORDY = "  install: held, its last cell says more than its lines";
const READY = "  install: ready";
const OWED = "  install: held, its row says what is still owed or to be checked before it enters";

const OWED_WORDS = /to be checked|still owed/i;

/** The cells of the definition's one row that opens with `prefix`. */
function row(prefix: string): string[] {
  const found = DEFINITION.split("\n").filter((line) => line.startsWith(prefix));
  expect(found.length, prefix).toBe(1);
  return cells(found[0] ?? "");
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

test("2026-12-05-002 AC-1: each of the seven rows says what was read at its page on 2026-12-05", () => {
  const read: [string, number, string[]][] = [
    [WEBAPP, 1, ["Read on 2026-12-05", "under the plugin `example-skills`"]],
    [WEBAPP, 3, ["installs the whole plugin `example-skills`", "never names `webapp-testing`"]],
    [PLAYWRIGHT, 1, ["read once on 2026-12-05", "installing into `.claude/skills`"]],
    [
      CHECKLY,
      1,
      [
        "Read on 2026-12-05",
        "none of them inside `skills/`",
        "https://api.checklyhq.com/mcp",
        "`checkly:checks:write`",
        "`checkly:account:invite`",
      ],
    ],
    [ALLURE, 1, ["Read on 2026-12-05", "Install all skills for Claude Code:"]],
    [
      ALLURE,
      3,
      [
        "`npx -y skills add allure-framework/skills --agent claude-code --skill '*' --yes --full-depth`",
      ],
    ],
    [
      PROMPTFOO,
      1,
      ["Read on 2026-12-05", "91, 101, 130 and 112 lines", "only when `--output` is given"],
    ],
    [
      CONFIDENT,
      1,
      [
        "Read on 2026-12-05, ten of the 70",
        "https://api.confident-ai.com",
        "`CONFIDENT_API_KEY`",
        "traces stay local even when a managed API key exists",
      ],
    ],
    [
      SUPERPOWERS,
      1,
      ["Read on 2026-12-05", "`find-polluter.sh` has 72 lines", "item 2026-11-30-007"],
    ],
    [SUPERPOWERS, 3, ["the page's two routes are alternatives"]],
  ];
  for (const [prefix, cell, phrases] of read)
    for (const phrase of phrases)
      expect(row(prefix)[cell], `${prefix}: ${phrase}`).toContain(phrase);
});

test("2026-12-05-002 AC-1: the four rows the reading answered whole name nothing owed", () => {
  for (const prefix of [WEBAPP, PLAYWRIGHT, ALLURE, SUPERPOWERS])
    expect(row(prefix).join(" | "), prefix).not.toMatch(OWED_WORDS);
});

test("2026-12-05-002 AC-1: the three rows with a point left say which is still owed", () => {
  for (const prefix of [CHECKLY, PROMPTFOO, CONFIDENT])
    expect(row(prefix)[1], prefix).toContain("Still owed: ");
});

test("2026-12-05-002 AC-2: crew sources qa --project prints the seven rows' states", async () => {
  const lines = await sources("qa");
  expect(stateOf(lines, WEBAPP)).toBe(WORDY);
  expect(stateOf(lines, SUPERPOWERS)).toBe(WORDY);
  // 2026-12-05-006: npm install -g, playwright-cli install --skills and npx -y skills add are forms.
  expect(stateOf(lines, PLAYWRIGHT)).toBe(READY);
  expect(stateOf(lines, ALLURE)).toBe(READY);
  expect(stateOf(lines, CHECKLY)).toBe(OWED);
  expect(stateOf(lines, PROMPTFOO)).toBe(OWED);
  expect(stateOf(lines, CONFIDENT)).toBe(OWED);
});

test("2026-12-05-002 AC-3: the definition ends section 6 with the re-read of 2026-12-05, row by row", () => {
  const start = DEFINITION.indexOf(HEADING);
  expect(start).toBeGreaterThan(DEFINITION.indexOf("### Re-read on 2026-12-03"));
  const rest = DEFINITION.slice(start + HEADING.length);
  expect(rest.search(/^#{2,3} /m)).toBe(-1);
  for (const phrase of [
    "**webapp-testing.**",
    "https://raw.githubusercontent.com/anthropics/skills/main/.claude-plugin/marketplace.json",
    "**playwright-cli.**",
    "https://raw.githubusercontent.com/microsoft/playwright-cli/main/README.md",
    "**Checkly.**",
    "https://raw.githubusercontent.com/checkly/checkly-plugin/main/.mcp.json",
    "**Allure.**",
    "https://raw.githubusercontent.com/allure-framework/skills/main/README.md",
    "**promptfoo.**",
    "https://github.com/promptfoo/promptfoo/tree/main/plugins/promptfoo/skills",
    "**Confident AI.**",
    "https://raw.githubusercontent.com/confident-ai/eval-skills/main/skills/eval-run/templates/upload_results.py",
    "**superpowers.**",
    "https://raw.githubusercontent.com/obra/superpowers/main/skills/systematic-debugging/find-polluter.sh",
    "`packages/engine/tests/qa-outside-skills-reread.test.ts`",
  ])
    expect(rest, phrase).toContain(phrase);
});

test("2026-12-07-004 AC-1: the re-read ends with the states the engine reads today", () => {
  const rest = DEFINITION.slice(DEFINITION.indexOf(HEADING));
  expect(rest).not.toContain("No row turns ready");
  expect(rest).not.toContain("are not among the engine's install forms");
  for (const phrase of [
    "Two rows read ready since item 2026-12-05-006: playwright-cli's and Allure's",
    "Checkly, promptfoo and Confident AI stay held by what they still owe",
    "webapp-testing and superpowers stay held because the last cell of each says more than its lines",
  ])
    expect(rest, phrase).toContain(phrase);
});

test("2026-12-05-002 AC-5: a reading that was not confirmed says so in its own cell", () => {
  expect(row(PLAYWRIGHT)[1]).toContain(
    "from a listing of the repository's tree, and not confirmed",
  );
  expect(row(PROMPTFOO)[1]).toContain("Read once from listings and not confirmed: ");
  expect(row(CHECKLY)[1]).toContain("that it gives no other was not confirmed");
  const owed = row(CONFIDENT)[1]?.split("Still owed: ")[1] ?? "";
  expect(owed).toContain("the tracing's local mode");
});
