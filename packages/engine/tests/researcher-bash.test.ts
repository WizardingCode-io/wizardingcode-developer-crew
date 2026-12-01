// Item 2026-12-01-005: the researcher's read-only commands (the researchers' definition, section 6,
// and the open item at line 425). The researcher runs one simple command of an allowlist, every option
// read from its command's own list; anything else is denied.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { RESEARCHER_REFUSAL, researcherCommandRefusal } from "../src/hooks/researcher-bash.ts";
import { hookContext, makeRepo, testEnv } from "./helpers.ts";

const allowed = (c: string) => [c, researcherCommandRefusal(c)];

test("2026-12-01-005 AC-1: the researcher's allowed shapes pass, and any other command is refused with the text", () => {
  for (const c of [
    "git log",
    "git log --oneline -n 5 -- src",
    "git log -p --stat --since 2026-01-01 --author ann -S cache",
    "git log --format=%h --grep=fix -20",
    "gh release list -R o/r -L 5",
    "gh release view v1.2.0 -R o/r --json name,body",
    "gh issue list -R o/r --state open --label bug",
    "gh issue view 12 -R o/r -c",
    "gh search code 'fetchSource' --owner o --language ts",
    "gh search issues 'cache' --repo o/r --state open",
    "gh api repos/o/r -i --paginate",
    "gh api repos/o/r/releases --jq '.[0].tag_name'",
  ])
    expect(allowed(c)).toEqual([c, null]);
  for (const c of [
    "rm -rf x",
    "git push",
    "git commit -m x",
    "gh release download v1",
    "gh issue create -t x",
    "gh auth token",
    "curl https://x",
    "git",
    "gh api",
  ])
    expect(allowed(c)).toEqual([c, RESEARCHER_REFUSAL]);
});

test("2026-12-01-005 AC-5: every option is read from its command's allowlist; attached, grouped and abbreviated flags deny", () => {
  for (const c of [
    "gh api repos/o/r/dispatches -XPOST",
    "gh api repos/o/r/issues -ftitle=x",
    "gh api repos/o/r/issues -Ftitle=x",
    "gh api repos/o/r/issues -Fstate=closed",
    "gh api repos/o/r -iXPOST",
    "gh api -XDELETE repos/o/r/git/refs/heads/main",
    "gh api repos/o/r -X POST",
    "gh api repos/o/r --method=POST",
    "gh api repos/o/r --input body.json",
    "gh api repos/o/r -H 'X-HTTP-Method-Override: POST'",
    "gh api graphql -f query=x",
    "gh issue view 1 -cw",
    "gh issue view 1 --web",
    "gh release view v1 -w",
    "git log --outp=x",
    "git log --output=x",
    "git log -p --ext-diff",
    "git log --textconv",
    "git log -n5",
    "FOO=1 git log",
    "git -c core.pager=x log",
  ])
    expect(allowed(c)).toEqual([c, RESEARCHER_REFUSAL]);
  // A value-taking option's next word is its value, even when it starts with a dash.
  expect(allowed("git log --grep -XPOST")).toEqual(["git log --grep -XPOST", null]);
});

test("2026-12-01-005 AC-6: a metacharacter, a backslash, a line break, a carriage return or a NUL denies", () => {
  for (const c of [
    "git log | cat",
    "git log > x",
    "git log $(x)",
    "git log; rm x",
    "git log && rm x",
    "git log `x`",
    "git log {a,b}",
    "git log < x",
    "git log \\; rm",
    "git log\nrm x",
    "git log\rrm x",
    "git log\u0000rm",
    "git log (x)",
  ])
    expect(allowed(c)).toEqual([c, RESEARCHER_REFUSAL]);
});

test("2026-12-01-005 AC-1: the hook denies the researcher's other commands and lets its allowed ones through; the session and another role are read as before", () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const bash = (command: string, agent_type?: string) =>
    onPreToolUse(ctx, {
      tool_name: "Bash",
      tool_input: { command },
      ...(agent_type ? { agent_type, agent_id: "a1" } : {}),
    });
  const researcher = "wizardingcode-developer-crew:researcher";
  const denied = bash("ls -la", researcher) as {
    hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
  };
  expect(denied.hookSpecificOutput?.permissionDecision).toBe("deny");
  expect(denied.hookSpecificOutput?.permissionDecisionReason).toContain(RESEARCHER_REFUSAL);
  expect(bash("git log --oneline -n 5", researcher)).toEqual({});
  // The session, and another role, are read as before: ls is no concern of the hook's.
  expect(bash("ls -la")).toEqual({});
  expect(bash("ls -la", "wizardingcode-developer-crew:judge")).toEqual({});
});

test("2026-12-01-005 AC-3: the researcher agent file gives it Bash and says which commands it may run", () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "plugins", "core", "agents", "researcher.md"),
    "utf8",
  );
  expect(text).toMatch(/^tools: .*\bBash\b/m);
  expect(text).toContain("You never write files, and you run only the read-only commands listed");
  expect(text).not.toContain("You never write files or run commands");
  expect(text).toContain("## Read-only commands");
  expect(text).toContain("write each option and its value as separate words");
});
