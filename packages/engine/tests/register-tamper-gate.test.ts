// Item 2026-12-06-007 (finding 246): while the decision register reads changed outside the engine,
// crew refuses every command but the exact forms that only read and the accepts that record
// nothing, before it acts, and appendDecision never writes over it.

import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { appendDecision } from "../src/decisions.ts";
import { nowIso } from "../src/fs.ts";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { knowledgePath } from "../src/paths.ts";
import { hookContext, makeRepo, repoPaths, tempDir, testEnv } from "./helpers.ts";
import { writePack } from "./pack-fixtures.ts";

const ITEM = "2026-12-06-007";
const MESSAGE =
  "state changed outside the engine: .crew/decisions.json; the user can accept it with crew accept decisions";
const ANSWERS = JSON.stringify({
  work_type: "fix",
  is_vague: 0,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

function cli(root: string, env: NodeJS.ProcessEnv) {
  return async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
      stdin: async () => "",
      env,
      cwd: root,
    };
    const code = await main(argv, io);
    return { code, out: out.join("").trim(), err: err.join("").trim() };
  };
}

async function project(env: NodeJS.ProcessEnv) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "docs/note.md": "A note.\n",
  });
  const run = cli(root, env);
  await run("detect");
  return { root, run };
}

const register = (root: string) => join(root, ".crew", "decisions.json");
const tamper = (root: string) =>
  writeFileSync(register(root), `${readFileSync(register(root), "utf8")}\n`);

test(`${ITEM} AC-1: on a register changed by hand every form but the exact read forms and the accepts is refused before it acts; the read forms answer; the commands with their own check keep it`, async () => {
  const env = testEnv();
  const { root, run } = await project(env);
  const other = await project(env);
  const started = await run("start", "A change", "--answers", ANSWERS, "--criterion", "a");
  const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
  const added = await run(
    "knowledge",
    "add",
    "--kind",
    "general",
    "--title",
    "A note",
    "--file",
    "docs/note.md",
  );
  const k = /(K-\d+)/.exec(added.out)?.[1] ?? "";
  expect(k).not.toBe("");
  tamper(root);
  const policy = () => {
    const file = join(root, ".crew", "policy.json");
    return existsSync(file) ? readFileSync(file, "utf8") : null;
  };
  const userDir = repoPaths(root, env).userDir;
  const base = () => readFileSync(knowledgePath(userDir), "utf8");
  const bytes = { register: readFileSync(register(root), "utf8"), policy: policy(), base: base() };
  for (const argv of [
    ["policy", "set", "riskPathExclusions", "docs/**"],
    ["accept", "mail", "inbox"],
    ["workspace", "priorities", "accept"],
    ["knowledge", "unmark", k],
    ["knowledge", "mark", k, "--reason", "x"],
    ["knowledge", "list", "lookup"],
    ["detect", "--refresh"],
    ["sources", "backend", "--installed", "https://example.test/page"],
    ["pack", "list"],
    ["skip", id, "lint", "--reason", "x"],
    ["tdd", "red", id, "AC-1"],
  ]) {
    const done = await run(...argv);
    expect({ argv, code: done.code, err: done.err }).toEqual({ argv, code: 1, err: MESSAGE });
  }
  expect(readFileSync(register(root), "utf8")).toBe(bytes.register);
  expect(policy()).toBe(bytes.policy);
  expect(base()).toBe(bytes.base);
  for (const argv of [["status"], ["status", id]]) {
    const done = await run(...argv);
    expect(done.code).toBe(0);
    expect(done.out.split("\n")[0]).toBe(MESSAGE);
  }
  for (const argv of [
    ["metrics"],
    ["metrics", "--workspace", "none-such"],
    ["knowledge", "list"],
    ["knowledge", "show", k],
    ["detect"],
    ["accept", "profile"],
    ["accept", "policy"],
  ]) {
    const done = await run(...argv);
    expect({ argv, refused: done.err.includes(MESSAGE) }).toEqual({ argv, refused: false });
  }
  const decisions = await run("decisions");
  expect(decisions.code).toBe(1);
  expect(decisions.err).toBe(MESSAGE);
  const workDir = join(root, ".crew", "work", id);
  const kept = ["evidence.json", "report.md"].map((f) =>
    existsSync(join(workDir, f)) ? readFileSync(join(workDir, f), "utf8") : null,
  );
  const evidence = await run("evidence", id);
  expect(evidence.code).toBe(1);
  expect(`${evidence.out}\n${evidence.err}`).toContain(MESSAGE);
  expect(`${evidence.out}\n${evidence.err}`).toContain("# Report: A change");
  expect(
    ["evidence.json", "report.md"].map((f) =>
      existsSync(join(workDir, f)) ? readFileSync(join(workDir, f), "utf8") : null,
    ),
  ).toEqual(kept);
  const acceptItem = await run("accept", id);
  expect(acceptItem.code).toBe(1);
  expect(acceptItem.err).toBe(`${MESSAGE}; then crew accept ${id}`);
  // The fleet's two commands reach their own per-project check, which leaves a tampered register's
  // project out (cli.test.ts, the fleet row); here the scratch rule answers first for both roots.
  for (const argv of [
    ["projects", "update"],
    ["projects", "standingE2eSkip", "--reason", "x", "--dry-run"],
  ]) {
    const done = await run(...argv);
    expect({ argv, refused: done.err.includes(MESSAGE) }).toEqual({ argv, refused: false });
    for (const dir of [root, other.root])
      expect(done.out.split("\n").some((l) => l.includes(dir) && l.includes("left out"))).toBe(
        true,
      );
  }
  expect(readFileSync(register(root), "utf8")).toBe(bytes.register);
  expect((await run("accept", "decisions")).code).toBe(0);
  const after = await run("policy", "set", "riskPathExclusions", "docs/**");
  expect(after.code, after.err).toBe(0);
});

test(`${ITEM} AC-2: appendDecision never writes over a register changed by hand, and the session-start hook's pack discovery still answers and leaves its bytes`, () => {
  const env = testEnv();
  const root = makeRepo({ "package.json": "{}", "src/a.ts": "x" });
  const paths = repoPaths(root, env);
  appendDecision(paths, { at: nowIso(), item: "x", kind: "decision", text: "a", by: "user" });
  tamper(root);
  const before = readFileSync(register(root), "utf8");
  expect(() =>
    appendDecision(paths, { at: nowIso(), item: "x", kind: "decision", text: "b", by: "user" }),
  ).toThrow(MESSAGE);
  expect(readFileSync(register(root), "utf8")).toBe(before);
  // A pack the discovery registers: its line would be appended at the session's start.
  const home = tempDir("home-");
  const registry = join(home, ".claude", "plugins", "installed_plugins.json");
  mkdirSync(dirname(registry), { recursive: true });
  writeFileSync(
    registry,
    JSON.stringify({
      version: 1,
      plugins: {
        "wizardingcode-pack-laravel@m": [
          { scope: "user", installPath: writePack(), version: "0.1.0" },
        ],
      },
    }),
  );
  const hookEnv = {
    ...env,
    HOME: home,
    CLAUDE_CONFIG_DIR: join(home, ".claude"),
    CLAUDE_PLUGIN_ROOT: "/x",
  };
  const answer = onSessionStart(hookContext({ session_id: "s", cwd: root }, hookEnv), {
    source: "startup",
  });
  expect(answer.hookSpecificOutput).toBeDefined();
  expect(readFileSync(register(root), "utf8")).toBe(before);
});

test(`${ITEM} AC-3: finding 246 reads closed by this item`, () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = text.indexOf("### 246.");
  const finding = text.slice(start, text.indexOf("\n### ", start + 1));
  expect(finding).toContain("- Outcome: closed by item `2026-12-06-007`");
});
