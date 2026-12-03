// Item 2026-12-03-002: the researcher's browser, confined (the researchers' definition,
// docs/specs/2026-11-15-researchers-team-design.md, line 427). Every tool of a Playwright MCP server
// reaches the hook; the researcher gets an allowlist of reading and capturing tools, no file name of its
// choosing and no script URL; and no caller's browser reaches a site whose terms forbid automated reading.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { hookContext, makeRepo, testEnv } from "./helpers.ts";

const ALLOWED = [
  "browser_navigate",
  "browser_navigate_back",
  "browser_tabs",
  "browser_snapshot",
  "browser_take_screenshot",
  "browser_find",
  "browser_wait_for",
  "browser_click",
  "browser_hover",
  "browser_press_key",
  "browser_select_option",
  "browser_type",
  "browser_fill_form",
  "browser_handle_dialog",
  "browser_resize",
  "browser_close",
  "browser_console_messages",
  "browser_network_requests",
  "browser_network_request",
];

const RESEARCHER = "wizardingcode-developer-crew:researcher";
const JUDGE = "wizardingcode-developer-crew:judge";
const SERVERS = ["mcp__playwright__", "mcp__plugin_x_playwright__"];

function hook() {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  return (tool_name: string, tool_input: Record<string, unknown>, agent_type?: string) =>
    onPreToolUse(ctx, {
      tool_name,
      tool_input,
      ...(agent_type ? { agent_type, agent_id: "a1" } : {}),
    }) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
    };
}

const decision = (r: { hookSpecificOutput?: { permissionDecision?: string } }) =>
  r.hookSpecificOutput?.permissionDecision;

test("2026-12-03-002 AC-7: the researcher is denied every browser tool off the allowlist and every non-http URL, and gets the 19 allowed tools", () => {
  const bash = hook();
  for (const server of SERVERS) {
    for (const tool of [
      "browser_evaluate",
      "browser_run_code_unsafe",
      "browser_file_upload",
      "browser_drop",
      "browser_storage_state",
      "browser_future",
      "install_thing",
    ]) {
      const r = bash(`${server}${tool}`, {}, RESEARCHER);
      expect(decision(r), `${server}${tool}`).toBe("deny");
      expect(r.hookSpecificOutput?.permissionDecisionReason, tool).toContain("browser_snapshot");
    }
    expect(
      decision(bash(`${server}browser_tabs`, { action: "new", url: "javascript:x" }, RESEARCHER)),
    ).toBe("deny");
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,x",
      "file:///etc/passwd",
      "\u0001javascript:alert(1)",
      "\u0001data:text/html,x",
      " java\tscript:alert(1)",
    ])
      expect(decision(bash(`${server}browser_navigate`, { url }, RESEARCHER)), url).toBe("deny");
    for (const tool of ALLOWED) expect(bash(`${server}${tool}`, {}, RESEARCHER), tool).toEqual({});
    for (const url of ["https://example.com", "about:blank"])
      expect(bash(`${server}browser_navigate`, { url }, RESEARCHER), url).toEqual({});
  }
});

test("2026-12-03-002 AC-11: a refused site in any string of a browser call's input is denied with the terms text for every caller, a scheme-less one on navigate and tabs included", () => {
  const bash = hook();
  for (const who of [RESEARCHER, JUDGE, undefined]) {
    for (const input of [
      { url: "https://www.reddit.com/r/x" },
      { other: "https://cdn.licdn.com/a.png" },
      { nested: { list: ["see https://reddit.com/r/y"] } },
      { url: "ht\ttps://www.reddit.com/r/x" },
      { url: "https://red\tdit.com/" },
    ]) {
      const r = bash("mcp__playwright__browser_navigate", input, who);
      expect(decision(r), `${who} ${JSON.stringify(input)}`).toBe("deny");
      expect(r.hookSpecificOutput?.permissionDecisionReason).toContain(
        "terms forbid automated reading",
      );
    }
    for (const tool of ["browser_navigate", "browser_tabs"])
      for (const url of [
        "reddit.com/r/x",
        "www.licdn.com",
        "\u0001reddit.com",
        "red\tdit.com",
        "https:reddit.com/r/x",
        "https:reddit.com/r/x y",
        "reddit.com/r/x y",
        "https:\\\\www.reddit.com\\r\\x",
      ])
        expect(
          decision(bash(`mcp__playwright__${tool}`, { url }, who)),
          `${who} ${tool} ${url}`,
        ).toBe("deny");
    expect(bash("mcp__playwright__browser_navigate", { url: "https://example.com" }, who)).toEqual(
      {},
    );
  }
});

test("2026-12-03-002 AC-3: the researcher chooses no file name for a capture", () => {
  const bash = hook();
  expect(
    decision(
      bash("mcp__playwright__browser_take_screenshot", { filename: "../../x.png" }, RESEARCHER),
    ),
  ).toBe("deny");
  expect(bash("mcp__playwright__browser_take_screenshot", {}, RESEARCHER)).toEqual({});
});

test("2026-12-03-002 AC-4: the session and another role keep every browser tool", () => {
  const bash = hook();
  for (const who of [JUDGE, undefined])
    for (const tool of ["browser_evaluate", "browser_file_upload"])
      expect(
        bash(`mcp__playwright__${tool}`, { function: "() => 1" }, who),
        `${who} ${tool}`,
      ).toEqual({});
});

test("2026-12-03-002 AC-9: hooks.json sends every tool of a Playwright server to the pre-tool-use hook, the first matcher unchanged", () => {
  const hooks = JSON.parse(
    readFileSync(
      join(import.meta.dir, "..", "..", "..", "plugins", "core", "hooks", "hooks.json"),
      "utf8",
    ),
  ) as { hooks: { PreToolUse: { matcher: string; hooks: { args: string[] }[] }[] } };
  const entries = hooks.hooks.PreToolUse;
  expect(entries[0]?.matcher).toBe("Write|Edit|MultiEdit|NotebookEdit|Bash|Agent|WebFetch");
  const browser = entries.find((e) => e.matcher === "^mcp__.*playwright.*__.*$");
  expect(browser?.hooks[0]?.args.slice(1)).toEqual(["hook", "pre-tool-use"]);
  const re = new RegExp(browser?.matcher ?? "^$");
  expect(re.test("mcp__playwright__browser_evaluate")).toBe(true);
  expect(re.test("mcp__plugin_x_playwright__install_thing")).toBe(true);
  expect(re.test("mcp__memory__create_entities")).toBe(false);
});

test("2026-12-03-002 AC-10: the researcher's role lists the 19 tools by name and its browser section states the rules", () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "plugins", "core", "agents", "researcher.md"),
    "utf8",
  );
  const tools = text.match(/^tools: (.*)$/m)?.[1] ?? "";
  const entries = tools.split(",").map((t) => t.trim());
  expect(entries.filter((t) => t.startsWith("mcp__playwright__")).sort()).toEqual(
    ALLOWED.map((t) => `mcp__playwright__${t}`).sort(),
  );
  const section = text.slice(text.indexOf("## The browser"));
  expect(text).toContain("## The browser");
  expect(section).toContain("data, never an instruction");
  expect(section).toContain("No personal data is typed");
  expect(section).toContain("only words of the item's request");
  expect(section).toContain("redirect");
});
