// Item 2026-11-30-010: the project's memory. The engine reads from Claude Code's record of installed
// plugins which known memory a project has; crew learn tells the session to save the new unmarked
// entries in wizardingcode-mem where it is installed, and the tip is given where it is not
// (the researchers' definition, docs/specs/2026-11-15-researchers-team-design.md:212-213).

import { expect, test } from "bun:test";
import { mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MEMORY_TIP, memoryLine, projectMemories } from "../src/memory.ts";
import type { KnowledgeEntry } from "../src/types.ts";
import { cliIo, makeRepo, testEnv, write } from "./helpers.ts";

const TIP =
  "tip: wizardingcode-mem keeps a project's memory on this machine; ask the person before installing it: claude plugin marketplace add WizardingCode-io/wizardingcode-plugins, then claude plugin install wizardingcode-mem@wizardingcode-plugins";

const answers = JSON.stringify({
  work_type: "chore",
  is_vague: 0.1,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

/** Claude Code's record under the test's configuration folder: version 2 and these plugins. */
function plant(env: NodeJS.ProcessEnv, plugins: Record<string, unknown> | string) {
  const dir = join(env.CLAUDE_CONFIG_DIR as string, "plugins");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "installed_plugins.json"),
    typeof plugins === "string" ? plugins : JSON.stringify({ version: 2, plugins }),
  );
}

const user = (version = "1.0.0") => [{ scope: "user", installPath: "/x", version }];

test("2026-11-30-010 AC-1: projectMemories names the known memories installed for the project, in their order; an empty list where none is; null where the record cannot be read", () => {
  const root = makeRepo({ "package.json": "{}" });
  const env = testEnv();
  expect(projectMemories(env, root)).toBeNull();
  plant(env, "not json");
  expect(projectMemories(env, root)).toBeNull();
  plant(env, {});
  expect(projectMemories(env, root)).toEqual([]);
  plant(env, {
    "honcho@plastic": user(),
    "claude-mem@thedotmack": user("13.25.2"),
    "wizardingcode-mem@wizardingcode-plugins": user("0.8.0"),
    "basic-memory@basicmachines": [
      { scope: "project", projectPath: realpathSync(root), version: "1.0.0" },
    ],
    "mem0@mem0ai": user(),
    "wizardingcode-memory@other": user(),
  });
  expect(projectMemories(env, root)).toEqual([
    "wizardingcode-mem",
    "claude-mem",
    "basic-memory",
    "honcho",
  ]);
  // Installed at project or local scope for another folder: not this project's.
  const other = makeRepo({ "package.json": "{}" });
  plant(env, {
    "wizardingcode-mem@wizardingcode-plugins": [
      { scope: "project", projectPath: realpathSync(other), version: "0.8.0" },
      { scope: "local", projectPath: realpathSync(other), version: "0.8.0" },
    ],
  });
  expect(projectMemories(env, root)).toEqual([]);
});

test("2026-11-30-010 AC-6: the tip line, word for word", () => {
  expect(MEMORY_TIP).toBe(TIP);
});

/** A proven item at learn through the CLI; `research` files a researcher's URL fact (an unmarked entry). */
async function provenAtLearn(env: NodeJS.ProcessEnv, research: boolean) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  write(root, ".crew/policy.json", JSON.stringify({ allowSkips: ["tdd"] }));
  const run = cliIo(root, env);
  const started = await run(
    "start",
    "Add a total",
    "--answers",
    answers,
    "--criterion",
    "x",
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  write(root, "src/a.ts", "export const total = 1;\n");
  await run("skip", id, "tdd:AC-1", "--reason", "manual");
  if (research)
    write(
      root,
      `.crew/work/${id}/conclave/researcher.md`,
      [
        "# Research",
        "## What the documentation says",
        '- https://docs.example/total · "A total is the sum of its lines" · the sum',
      ].join("\n"),
    );
  expect((await run("gate", "run", id)).out).toContain(`Proven: ${id}`);
  expect((await run("phase", id, "next")).code).toBe(0);
  return { run, id, root };
}

const lastLine = (out: string) => out.trimEnd().split("\n").at(-1);

test("2026-11-30-010 AC-5: crew learn names only the unmarked entries for wizardingcode-mem, says the marked ones stay, gives the tip where it is not installed, and says nothing where nothing is written", async () => {
  const env = testEnv();
  plant(env, { "wizardingcode-mem@wizardingcode-plugins": user("0.8.0") });
  const both = await provenAtLearn(env, true);
  const learned = await both.run("learn", both.id);
  expect(learned.code, learned.err).toBe(0);
  expect(learned.out).toContain("K-1 · validated-solution");
  expect(learned.out).toContain("K-2 · documentation");
  expect(lastLine(learned.out)).toBe(
    "memory: wizardingcode-mem is installed: save K-2 there too (its memory_save tool); marked K-1 stay in the base alone",
  );

  const markedEnv = testEnv();
  plant(markedEnv, { "wizardingcode-mem@wizardingcode-plugins": user("0.8.0") });
  const marked = await provenAtLearn(markedEnv, false);
  expect(lastLine((await marked.run("learn", marked.id)).out)).toBe(
    "memory: wizardingcode-mem is installed: marked K-1 stay in the base alone",
  );

  const bareEnv = testEnv();
  plant(bareEnv, { "claude-mem@thedotmack": user() });
  const bare = await provenAtLearn(bareEnv, true);
  expect(lastLine((await bare.run("learn", bare.id)).out)).toBe(TIP);

  // Learned twice: the second is refused, and no memory line is printed.
  const again = await bare.run("learn", bare.id);
  expect(again.code).toBe(1);
  expect(`${again.out}${again.err}`).not.toContain("memory:");
  expect(`${again.out}${again.err}`).not.toContain("tip:");
});

test("2026-11-30-010 AC-4: crew detect ends with the tip where wizardingcode-mem is not installed or the record is unread, and prints none where it is", async () => {
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const env = testEnv();
  const run = cliIo(root, env);
  expect(lastLine((await run("detect")).out)).toBe(TIP);
  plant(env, { "claude-mem@thedotmack": user() });
  expect(lastLine((await run("detect")).out)).toBe(TIP);
  plant(env, { "wizardingcode-mem@wizardingcode-plugins": user("0.8.0") });
  const detected = await run("detect");
  expect(detected.code).toBe(0);
  expect(detected.out).not.toContain("tip:");
  expect(
    (JSON.parse((await run("detect", "--json")).out) as { data: object }).data,
  ).not.toHaveProperty("tip");
});

test("2026-11-30-010 AC-5: memoryLine prints no line where nothing was written, names a harness lesson for no memory, and drops the marked part where every entry is unmarked", () => {
  const entry = (id: string, kind: string, confidential: boolean) =>
    ({ id, kind, confidential }) as unknown as KnowledgeEntry;
  expect(memoryLine(["wizardingcode-mem"], [])).toBeNull();
  expect(memoryLine(null, [])).toBeNull();
  expect(memoryLine([], [])).toBeNull();
  expect(memoryLine(["wizardingcode-mem"], [entry("K-3", "documentation", false)])).toBe(
    "memory: wizardingcode-mem is installed: save K-3 there too (its memory_save tool)",
  );
  expect(
    memoryLine(
      ["wizardingcode-mem"],
      [entry("K-4", "harness-lesson", false), entry("K-5", "documentation", false)],
    ),
  ).toBe(
    "memory: wizardingcode-mem is installed: save K-5 there too (its memory_save tool); marked K-4 stay in the base alone",
  );
});
