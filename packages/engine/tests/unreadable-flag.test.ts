// Item 2026-12-06-006 (finding 258): a crew command whose words hold a flag name the hook cannot
// read is the user's decision, wherever the flag stands: before the verb it would take the verb as
// its value in the hook's parse, and the shell may turn it into any flag at run time.

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { createWork, saveWork } from "../src/work.ts";
import { hookContext, makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-06-006";

function setup() {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  mkdirSync(join(root, ".crew"), { recursive: true });
  writeFileSync(
    join(root, ".crew", "policy.json"),
    JSON.stringify({ attendedDecisions: "prompt" }),
  );
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const work = createWork(ctx.paths, "feature");
  saveWork(ctx.paths, work);
  const answer = (command: string, permission_mode?: string) => {
    const r = onPreToolUse(ctx, { tool_name: "Bash", tool_input: { command }, permission_mode });
    const out = (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput;
    return out?.permissionDecision ?? "free";
  };
  return { answer, id: work.id };
}

test(`${ITEM} AC-1: an unreadable flag name, before or after the verb, is never let through: asked where the command is the user's without it, sent back to the agent otherwise; an unreadable flag value alone is free`, () => {
  const { answer, id } = setup();
  // Sent back since item 2026-12-22-002: before the verb the flag takes the verb as its value.
  for (const [command, present] of [
    [`crew --$X approve ${id} spec`, "deny"],
    [`crew --$X resume ${id}`, "deny"],
    [`crew --$X knowledge mark K-1 --reason r`, "deny"],
    [`crew approve ${id} spec --$X`, "ask"],
    [`crew --"$(cat f)" status`, "deny"],
    [`crew status --x*`, "deny"],
  ] as const) {
    expect({ command, answer: answer(command) }).toEqual({ command, answer: present });
    for (const mode of ["bypassPermissions", "dontAsk"])
      expect({ command, mode, answer: answer(command, mode) }).toEqual({
        command,
        mode,
        answer: "deny",
      });
  }
  for (const command of [
    `crew status ${id}`,
    `crew criteria ${id} add "a" --kind "$K"`,
    `crew tdd red ${id} AC-1 --reason "$R"`,
    `crew phase ${id} next`,
  ])
    expect({ command, answer: answer(command) }).toEqual({ command, answer: "free" });
});

test(`${ITEM} AC-2: finding 258 is filed and reads closed by this item`, () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = text.indexOf("### 258.");
  expect(start).toBeGreaterThan(-1);
  const end = text.indexOf("\n### ", start + 1);
  const finding = text.slice(start, end < 0 ? undefined : end);
  expect(finding).toContain("- Outcome: closed by item `2026-12-06-006`");
});

test(`${ITEM} AC-4: crew refuses a --name=value word for every command but hook before it runs, so the hook and the command read the same words`, async () => {
  const { main } = await import("../src/cli.ts");
  const { repoPaths } = await import("./helpers.ts");
  const { readBase } = await import("../src/knowledge.ts");
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const env = testEnv();
  const run = async (...argv: string[]) => {
    const err: string[] = [];
    const code = await main(argv, {
      stdout: () => {},
      stderr: (t) => err.push(t),
      stdin: async () => "",
      env,
      cwd: root,
    });
    return { code, err: err.join("").trim() };
  };
  const before = JSON.stringify(readBase(repoPaths(root, env).userDir));
  for (const argv of [
    ["knowledge", "--x=1", "y", "unmark", "K-1"],
    ["spec-review", "2026-01-01-001-a", "--x=1", "y", "accept"],
    ["status", "--json=1"],
  ]) {
    const done = await run(...argv);
    expect({ argv, code: done.code }).toEqual({ argv, code: 1 });
    expect(done.err).toContain("--name=value is not read: write --name value");
  }
  expect(JSON.stringify(readBase(repoPaths(root, env).userDir))).toBe(before);
});
