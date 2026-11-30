// The two browser servers' rows become ready, bound to the project's environment (item 2026-11-30-001).
import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureProfile, saveProfile } from "../src/profile.ts";
import { pluginRoot } from "../src/runtimes.ts";
import { cells, rowInstall, sourcesCommand } from "../src/team-sources.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

const PLAYWRIGHT =
  "claude mcp add --scope local playwright -- npx -y @playwright/mcp@0.0.86 --isolated --no-webmcp --allowed-origins ENVIRONMENT_ORIGIN";
const DEVTOOLS =
  "claude mcp add --scope local chrome-devtools -- npx -y chrome-devtools-mcp@1.14.0 --isolated --redact-network-headers --no-usage-statistics --no-performance-crux --allowed-url-pattern 'ENVIRONMENT_ORIGIN/*'";
const PLAYWRIGHT_NOTE =
  "    claude mcp add: adds Playwright's server, which drives a browser, to the person's Claude Code for this project alone, in their `~/.claude.json`, bound to the project's environment by `--allowed-origins`, which by Playwright's README is not a security boundary and does not affect redirects; the pages' text reaches the model as the tools' answers";
const DEVTOOLS_NOTE =
  "    claude mcp add: adds Chrome DevTools' server, which drives a browser, to the person's Claude Code for this project alone, in their `~/.claude.json`, bound to the project's environment by `--allowed-url-pattern`, which blocks navigations and subresources outside it and needs Chrome 149 or later; the pages' text reaches the model as the tools' answers";
const NO_URL = "  install: held, the profile names no environment.url to bind it to";
const BAD_URL =
  "  install: held, environment.url is not an http or https address the engine can bind it to";
const NO_FORM = "its line is not one of the engine's install forms";
const ROOT = join(import.meta.dir, "..", "..", "..");

const runsFor = (line: string, origin: string) =>
  `    runs: ${line.replace("ENVIRONMENT_ORIGIN", origin)}`;

/** The environment each project of the tests was made with, where its profile's integrity record is. */
const ENVS = new Map<string, NodeJS.ProcessEnv>();

/** A project whose profile names the given environment address, or none. */
function project(url?: string): string {
  const root = makeRepo({ "README.md": "# t\n", "package.json": '{"name":"t"}\n' });
  const env = testEnv();
  ENVS.set(root, env);
  const paths = repoPaths(root, env);
  const { profile } = ensureProfile(paths);
  saveProfile(paths, {
    ...profile,
    ...(url === undefined
      ? {}
      : {
          environment: {
            start: { command: "true", source: "confirmed" },
            health: { command: "true", source: "confirmed" },
            url,
            timeoutMs: 1000,
          },
        }),
  });
  return root;
}

const form = (team: string, cwd: string) =>
  sourcesCommand(pluginRoot(), [team], {
    project: { cwd, claudeFolder: null, env: ENVS.get(cwd) ?? testEnv() },
  }).text.split("\n");

/** The lines printed under the row that opens with `| <name> |`, up to the next row or heading. */
function under(lines: readonly string[], name: string): string[] {
  const at = lines.findIndex((line) => line.startsWith(`| ${name} |`));
  if (at < 0) throw new Error(`no row ${name}`);
  const out: string[] = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith("  ")) break;
    out.push(line);
  }
  return out;
}

const lastCell = (file: string, name: string) => {
  const line = readFileSync(join(ROOT, file), "utf8")
    .split("\n")
    .find((l) => l.startsWith(`| ${name} |`));
  if (line === undefined) throw new Error(`no row ${name} in ${file}`);
  return cells(line).at(-1);
};

test("AC-1: the five rows' last cells hold exactly the one pinned line, in the definitions and the generated declarations", () => {
  const rows: [string, string, string][] = [
    ["docs/specs/2026-11-16-frontend-team-design.md", "Playwright MCP", PLAYWRIGHT],
    ["docs/specs/2026-11-16-frontend-team-design.md", "Chrome DevTools MCP", DEVTOOLS],
    ["docs/specs/2026-11-15-qa-team-design.md", "Playwright", PLAYWRIGHT],
    ["docs/specs/2026-11-15-architects-team-design.md", "Chrome DevTools", DEVTOOLS],
    ["plugins/core/teams/frontend.md", "Playwright MCP", PLAYWRIGHT],
    ["plugins/core/teams/frontend.md", "Chrome DevTools MCP", DEVTOOLS],
    ["plugins/core/teams/architects.md", "Chrome DevTools", DEVTOOLS],
  ];
  for (const [file, name, line] of rows)
    expect([file, name, lastCell(file, name)]).toEqual([file, name, `\`${line}\``]);
  const qa = (file: string) =>
    readFileSync(join(ROOT, file), "utf8")
      .split("\n")
      .filter((l) => l.startsWith("| Playwright |") || l.startsWith("| Chrome DevTools |"))
      .map((l) => cells(l).at(-1))
      .filter((last) => last?.includes("claude mcp add"));
  for (const file of ["docs/specs/2026-11-15-qa-team-design.md", "plugins/core/teams/qa.md"])
    expect(qa(file)).toEqual([`\`${PLAYWRIGHT}\``, `\`${DEVTOOLS}\``]);
});

test("AC-15: with http://shop.test the frontend's Playwright row is ready with its runs line", () => {
  const lines = under(form("frontend", project("http://shop.test")), "Playwright MCP");
  expect(lines.slice(0, 3)).toEqual([
    "  install: ready",
    PLAYWRIGHT_NOTE,
    runsFor(PLAYWRIGHT, "http://shop.test"),
  ]);
  expect(lines[2]).toBe(
    "    runs: claude mcp add --scope local playwright -- npx -y @playwright/mcp@0.0.86 --isolated --no-webmcp --allowed-origins http://shop.test",
  );
});

test("AC-18: the Chrome DevTools row's quoted pattern, an origin stripped of path and query, and https with a port and no credential", () => {
  const plain = under(form("frontend", project("http://shop.test")), "Chrome DevTools MCP");
  expect(plain.slice(0, 3)).toEqual([
    "  install: ready",
    DEVTOOLS_NOTE,
    runsFor(DEVTOOLS, "http://shop.test"),
  ]);
  expect(plain[2]?.endsWith("--allowed-url-pattern 'http://shop.test/*'")).toBe(true);
  const local = form("frontend", project("http://localhost:3000/shop?x=1"));
  expect(under(local, "Chrome DevTools MCP")[2]).toBe(runsFor(DEVTOOLS, "http://localhost:3000"));
  const secure = form(
    "frontend",
    project("https://qa-fixture-login:qa-fixture-secret@shop.test:8443/a"),
  );
  const pw = under(secure, "Playwright MCP")[2] ?? "";
  const dt = under(secure, "Chrome DevTools MCP")[2] ?? "";
  expect(pw.endsWith("--allowed-origins https://shop.test:8443")).toBe(true);
  expect(dt.endsWith("--allowed-url-pattern 'https://shop.test:8443/*'")).toBe(true);
  for (const word of ["qa-fixture-login", "qa-fixture-secret"])
    expect(secure.join("\n")).not.toContain(word);
});

test("AC-4: no environment.url, or one that is not an http or https origin, holds both rows", () => {
  const none = form("frontend", project());
  for (const name of ["Playwright MCP", "Chrome DevTools MCP"])
    expect(under(none, name)).toEqual([NO_URL]);
  for (const url of ["file:///tmp/x", "ftp://host", "http://[::1]:3000", "not a url"]) {
    const lines = form("frontend", project(url));
    for (const name of ["Playwright MCP", "Chrome DevTools MCP"])
      expect([url, under(lines, name)]).toEqual([url, [BAD_URL]]);
  }
});

test("AC-5: a line one word off the pinned one is no install form", () => {
  const variants = [
    PLAYWRIGHT.replace("@0.0.86", "@latest"),
    PLAYWRIGHT.replace("--scope local", "--scope project"),
    PLAYWRIGHT.replace(" --isolated", ""),
    `${PLAYWRIGHT} --headless`,
    PLAYWRIGHT.replace("local playwright", "local browser"),
    DEVTOOLS.replace("@1.14.0", "@latest"),
    DEVTOOLS.replace(" --redact-network-headers", ""),
  ];
  const exact = rowInstall(
    ["A server", "drives a browser", "https://a.test/p", `\`${PLAYWRIGHT}\``],
    new Set(),
    false,
    {
      origin: "http://shop.test",
    },
  );
  expect(exact.state).toBe("ready");
  // Beside another line in its row, the pinned line is no form either.
  const beside = rowInstall(
    [
      "A server",
      "drives a browser",
      "https://a.test/p",
      `\`${PLAYWRIGHT}\` and \`npx skills add a/b\``,
    ],
    new Set(),
    false,
    { origin: "http://shop.test" },
  );
  expect(beside).toEqual({ state: "held", reason: NO_FORM });
  for (const line of variants) {
    const install = rowInstall(
      ["A server", "drives a browser", "https://a.test/p", `\`${line}\``],
      new Set(),
      false,
      {
        origin: "http://shop.test",
      },
    );
    expect([line, install]).toEqual([line, { state: "held", reason: NO_FORM }]);
  }
});

test("AC-17: the QA and architects rows read as the frontend's, though the researchers' and the skills rows at those pages stay held", () => {
  const cwd = project("http://shop.test");
  const frontend = form("frontend", cwd);
  const qa = form("qa", cwd);
  const architects = form("architects", cwd);
  const ready = (lines: string[], name: string) => under(lines, name).slice(0, 3);
  expect(ready(qa, "Playwright")).toEqual(ready(frontend, "Playwright MCP"));
  expect(ready(qa, "Chrome DevTools")).toEqual(ready(frontend, "Chrome DevTools MCP"));
  expect(ready(architects, "Chrome DevTools")).toEqual(ready(frontend, "Chrome DevTools MCP"));
  expect(ready(frontend, "Playwright MCP")[0]).toBe("  install: ready");
  expect(under(form("researchers", cwd), "Playwright MCP")[0]?.startsWith("  install: held,")).toBe(
    true,
  );
  expect(under(frontend, "Chrome DevTools")[0]?.startsWith("  install: held,")).toBe(true);
});

test("AC-10: the word in any other line is never filled in", () => {
  const line =
    "claude mcp add --scope local other -- npx -y other@1.0.0 --allowed-origins ENVIRONMENT_ORIGIN";
  const install = rowInstall(
    ["A server", "x", "https://a.test/p", `\`${line}\``],
    new Set(),
    false,
    {
      origin: "http://shop.test",
    },
  );
  expect(install).toEqual({ state: "held", reason: NO_FORM });
  expect(JSON.stringify(install)).not.toContain("shop.test");
  const pinned = rowInstall(
    ["A server", "x", "https://a.test/p", `\`${DEVTOOLS}\``],
    new Set(),
    false,
    {
      origin: "http://shop.test",
    },
  );
  expect(pinned.state === "ready" ? pinned.runs : null).toEqual([
    DEVTOOLS.replace("ENVIRONMENT_ORIGIN", "http://shop.test"),
  ]);
});

test("AC-14: ADR 0025 holds the amendment of 2026-11-30, with each of its terms", () => {
  const adr = readFileSync(
    join(ROOT, "docs/adr/0025-the-session-installs-a-row-at-the-persons-yes.md"),
    "utf8",
  );
  const at = adr.indexOf("## Amendment of 2026-11-30 (item 2026-11-30-001)");
  expect(at).toBeGreaterThan(0);
  // The amendment's own section, to the next heading of its level.
  const [body = ""] = adr.slice(at).split("\n## ");
  for (const term of [
    "claude mcp add",
    "`ENVIRONMENT_ORIGIN`",
    "order 4",
    "reading mode",
    "another team",
    "whatever its reason",
    "no form that takes a command to run",
    "point 8",
    "point 2",
    "each option it passes",
  ])
    expect([term, body.includes(term)]).toEqual([term, true]);
});

test("AC-12: the notes under the two ready rows are the Design's", () => {
  const lines = form("frontend", project("http://shop.test"));
  expect(under(lines, "Playwright MCP")[1]).toBe(PLAYWRIGHT_NOTE);
  expect(under(lines, "Chrome DevTools MCP")[1]).toBe(DEVTOOLS_NOTE);
});

test("AC-13: the session's check for a browser server's row, in references/understand.md", () => {
  const text = readFileSync(
    join(ROOT, "plugins/core/skills/crew/references/understand.md"),
    "utf8",
  );
  for (const phrase of [
    "A ready row of a browser server prints, under `runs`, its pinned line with the project's origin filled in",
    "must still give the line's package and each option it passes",
    "a later version is said to the person and never run in its place",
    "the session runs the `runs` line as printed",
  ])
    expect([phrase, text.includes(phrase)]).toEqual([phrase, true]);
});

test("AC-4: a profile changed outside the engine is read as one with no environment.url", () => {
  const root = project("http://shop.test");
  const file = join(root, ".crew", "profile.json");
  writeFileSync(file, readFileSync(file, "utf8").replace("shop.test", "elsewhere"));
  const lines = form("frontend", root);
  for (const name of ["Playwright MCP", "Chrome DevTools MCP"])
    expect(under(lines, name)).toEqual([NO_URL]);
});
