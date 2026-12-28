import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { HookPayload, HookResponse } from "../src/hooks/types.ts";
import { opencodeTracePath } from "../src/paths.ts";
import { opencodePlugin, TRACE_MAX } from "../src/runtimes/opencode-plugin.ts";
import {
  adapterLinkProblem,
  checkRuntime,
  ENGINE_EVENTS,
  type EngineEvent,
  type Guarantee,
  guaranteeLines,
  type InstallDirs,
  InstallFailed,
  installRuntime,
  patchPaths,
  RUNTIME_NAMES,
  RUNTIMES,
  type Runtime,
  type RuntimeName,
  readAgentPage,
  runtimeOf,
  TIMEOUTS,
} from "../src/runtimes.ts";
import { VERSION } from "../src/version.ts";
import { git, makeRepo, seeded, tempDir, write } from "./helpers.ts";

// SP6 Task 4: the runtime adapters over the recorded payloads (AC-1, AC-4, AC-8's unit rows).

/**
 * A loaded plugin whose trace goes to a temporary file unless the test names one: no test writes
 * the trace under the person's own WizardingCode home (item 2026-12-17-003).
 */
function isolated<M extends { default: { setup: (...args: never[]) => unknown } }>(mod: M): M {
  const setup = mod.default.setup as unknown as (
    ctx: unknown,
    exec?: unknown,
    root?: unknown,
    seams?: Record<string, unknown>,
  ) => unknown;
  return {
    default: {
      ...mod.default,
      setup: (ctx: unknown, exec?: unknown, root?: unknown, seams?: Record<string, unknown>) =>
        setup(ctx, exec, root, {
          tracePath: join(tempDir("opencode-trace-"), "crew-opencode", "trace.log"),
          ...seams,
        }),
    },
  } as unknown as M;
}

const FIXTURES = fileURLToPath(new URL("./fixtures/runtimes/", import.meta.url));
const PREFIX = "wizardingcode-developer-crew:";
const fixture = (runtime: RuntimeName, name: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(FIXTURES, runtime, `${name}.json`), "utf8"));
const read = (
  runtime: RuntimeName,
  event: EngineEvent,
  name: string = event,
  cwd = "/cwd",
): HookPayload => RUNTIMES[runtime].readPayload(event, fixture(runtime, name), cwd);
const written = (runtime: RuntimeName, event: EngineEvent, response: HookResponse) =>
  RUNTIMES[runtime].writeResponse(event, response);

const DENY: HookResponse = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: "R",
  },
};
const ASK: HookResponse = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "ask",
    permissionDecisionReason: "R",
  },
};
const context = (hookEventName: string): HookResponse => ({
  hookSpecificOutput: { hookEventName, additionalContext: "C" },
});
const BLOCK: HookResponse = { decision: "block", reason: "B" };
const SYS: HookResponse = { systemMessage: "S" };
const DENY_SYS: HookResponse = { ...DENY, systemMessage: "S" };

test("SP6-T4 AC-1: the table names six runtimes in order, their events by the engine's names, and runtimeOf knows them alone", () => {
  expect(RUNTIME_NAMES).toEqual(["claude", "codex", "cursor", "copilot", "gemini", "opencode"]);
  expect(ENGINE_EVENTS).toEqual([
    "session-start",
    "prompt",
    "pre-tool-use",
    "post-tool-use",
    "stop",
    "subagent-stop",
  ]);
  const events = Object.fromEntries(RUNTIME_NAMES.map((n) => [n, RUNTIMES[n].events]));
  expect(events).toEqual({
    claude: {
      "session-start": "SessionStart",
      prompt: "UserPromptSubmit",
      "pre-tool-use": "PreToolUse",
      "post-tool-use": "PostToolUse",
      stop: "Stop",
      "subagent-stop": "SubagentStop",
    },
    codex: {
      "session-start": "SessionStart",
      prompt: "UserPromptSubmit",
      "pre-tool-use": "PreToolUse",
      "post-tool-use": "PostToolUse",
      stop: "Stop",
      "subagent-stop": "SubagentStop",
    },
    cursor: {
      "session-start": "sessionStart",
      prompt: "beforeSubmitPrompt",
      "pre-tool-use": "preToolUse",
      "post-tool-use": "postToolUse",
      stop: "stop",
      "subagent-stop": "subagentStop",
    },
    copilot: {
      "session-start": "SessionStart",
      prompt: "UserPromptSubmit",
      "pre-tool-use": "PreToolUse",
      "post-tool-use": "PostToolUse",
      stop: "Stop",
      "subagent-stop": "SubagentStop",
    },
    gemini: {
      "session-start": "SessionStart",
      prompt: "BeforeAgent",
      "pre-tool-use": "BeforeTool",
      "post-tool-use": "AfterTool",
      stop: "AfterAgent",
      "subagent-stop": null,
    },
    opencode: {
      "session-start": "prompt",
      prompt: "prompt",
      "pre-tool-use": "execute.before",
      "post-tool-use": "execute.after",
      stop: "session.execution.succeeded",
      "subagent-stop": "session.execution.succeeded",
    },
  });
  expect(runtimeOf("cursor")?.name).toBe("cursor");
  expect(runtimeOf("antigravity")).toBeNull();
  expect(runtimeOf("")).toBeNull();
  // The samples check runs on are the fixtures, byte for byte as JSON.
  for (const runtime of RUNTIME_NAMES)
    for (const event of ENGINE_EVENTS) {
      if (RUNTIMES[runtime].events[event] === null) {
        expect(RUNTIMES[runtime].samples[event], `${runtime} ${event}`).toBeUndefined();
        continue;
      }
      expect(RUNTIMES[runtime].samples[event], `${runtime} ${event}`).toEqual(
        fixture(runtime, event),
      );
    }
  // Every fixture file is a sample or a short payload of its runtime.
  for (const runtime of RUNTIME_NAMES)
    for (const file of readdirSync(join(FIXTURES, runtime))) {
      const event = file.replace(/\.json$/, "").replace(/\.short-.*$/, "") as EngineEvent;
      expect(ENGINE_EVENTS, `${runtime}/${file}`).toContain(event);
      expect(RUNTIMES[runtime].events[event], `${runtime}/${file}`).not.toBeNull();
    }
});

test("SP6-T4 AC-1: the tool maps", () => {
  expect(RUNTIMES.claude.tools).toEqual({});
  expect(RUNTIMES.codex.tools).toEqual({ apply_patch: "Write" });
  expect(RUNTIMES.cursor.tools).toEqual({
    Shell: "Bash",
    Write: "Write",
    Delete: "Write",
    Read: "Read",
    Task: "Agent",
  });
  expect(RUNTIMES.gemini.tools).toEqual({
    run_shell_command: "Bash",
    write_file: "Write",
    replace: "Edit",
  });
  expect(RUNTIMES.copilot.tools).toEqual({
    bash: "Bash",
    powershell: "Bash",
    create: "Write",
    edit: "Edit",
    str_replace_editor: "Edit",
    apply_patch: "Edit",
    view: "Read",
    task: "Agent",
  });
  expect(RUNTIMES.opencode.tools).toEqual({
    shell: "Bash",
    write: "Write",
    edit: "Edit",
    patch: "Write",
  });
});

test("SP6-T4 AC-1: the patch parser names every path a hunk names, absolute against the cwd", () => {
  const patch =
    "*** Begin Patch\n*** Update File: src/a.ts\n*** Move to: src/b.ts\n@@\n-x\n+y\n*** Add File: ../docs/new.md\n+# new\n*** Delete File: /abs/old.txt\n*** End Patch\n";
  expect(patchPaths(patch, "/repo/pkg")).toEqual([
    "/repo/pkg/src/a.ts",
    "/repo/pkg/src/b.ts",
    "/repo/docs/new.md",
    "/abs/old.txt",
  ]);
  expect(patchPaths("*** Begin Patch\n*** End Patch\n", "/repo")).toEqual([]);
  expect(patchPaths("not a patch", "/repo")).toEqual([]);
});

test("SP6-T4 AC-1: the readers (claude and codex)", () => {
  for (const event of ENGINE_EVENTS) {
    expect(read("claude", event)).toEqual(fixture("claude", event));
    if (event !== "subagent-stop") expect(read("codex", event)).toEqual(fixture("codex", event));
  }
  // Codex: a generated agent's name becomes the engine's prefixed role.
  expect(read("codex", "subagent-stop")).toEqual({
    ...fixture("codex", "subagent-stop"),
    agent_type: `${PREFIX}review-security`,
  });
  // A patch is a Write on every path it names, relative paths made absolute against the payload's cwd.
  const patched = read("codex", "pre-tool-use", "pre-tool-use.short-apply-patch");
  expect(patched.tool_name).toBe("Write");
  expect(patched.tool_input).toEqual({
    file_path: "/repo/pkg/src/a.ts",
    paths: ["/repo/pkg/src/a.ts", "/repo/docs/new.md"],
  });
  expect(patched.cwd).toBe("/repo/pkg");
  // A patch with no hunk: a Write the engine allows.
  const empty = read("codex", "pre-tool-use", "pre-tool-use.short-apply-patch-empty");
  expect(empty.tool_name).toBe("Write");
  expect(empty.tool_input).toEqual({});
  // A payload without cwd takes the command's.
  expect(RUNTIMES.codex.readPayload("prompt", { session_id: "s" }, "/here").cwd).toBe("/here");
  // Garbage never throws.
  expect(RUNTIMES.codex.readPayload("stop", null, "/here")).toEqual({ cwd: "/here" });
  expect(RUNTIMES.claude.readPayload("stop", "x", "/here")).toEqual({ cwd: "/here" });
});

test("SP6-T4 AC-1: the Cursor reader", () => {
  expect(read("cursor", "session-start")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "sessionStart",
  });
  expect(read("cursor", "prompt")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "beforeSubmitPrompt",
    prompt: "Fix the cart total",
  });
  expect(read("cursor", "pre-tool-use")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "preToolUse",
    tool_name: "Bash",
    tool_input: { command: "npm install", working_directory: "/repo" },
  });
  expect(read("cursor", "post-tool-use")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "postToolUse",
    tool_name: "Bash",
    tool_input: { command: "ls", working_directory: "/repo" },
  });
  expect(read("cursor", "stop")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "stop",
    stop_hook_active: false,
  });
  expect(read("cursor", "subagent-stop")).toEqual({
    session_id: "c1",
    cwd: "/repo",
    hook_event_name: "subagentStop",
    agent_type: `${PREFIX}review-security`,
    agent_transcript_path: "/tmp/sub-c1.txt",
    last_assistant_message: fixture("cursor", "subagent-stop").summary as string,
  });
  // A short payload: no roots and no cwd, the command's cwd; Write and Delete take the path the reader tries.
  expect(read("cursor", "pre-tool-use", "pre-tool-use.short-no-roots", "/here")).toEqual({
    session_id: "c1",
    cwd: "/here",
    hook_event_name: "preToolUse",
    tool_name: "Bash",
    tool_input: { command: "npm test" },
  });
  const write = RUNTIMES.cursor.readPayload(
    "pre-tool-use",
    { conversation_id: "c1", cwd: "/repo", tool_name: "Delete", tool_input: { path: "a.txt" } },
    "/x",
  );
  expect(write.tool_name).toBe("Write");
  expect(write.tool_input).toEqual({ path: "a.txt", file_path: "/repo/a.txt" });
  const camel = RUNTIMES.cursor.readPayload(
    "pre-tool-use",
    { conversation_id: "c1", cwd: "/repo", tool_name: "Write", tool_input: { filePath: "b.txt" } },
    "/x",
  );
  expect(camel.tool_input).toEqual({ filePath: "b.txt", file_path: "/repo/b.txt" });
  // Task is the Agent tool; a tool outside the map keeps its name; a subagent type outside the registry is not a role.
  expect(
    RUNTIMES.cursor.readPayload("pre-tool-use", { tool_name: "Task", tool_input: {} }, "/x")
      .tool_name,
  ).toBe("Agent");
  expect(
    RUNTIMES.cursor.readPayload("pre-tool-use", { tool_name: "Grep", tool_input: {} }, "/x")
      .tool_name,
  ).toBe("Grep");
  expect(
    RUNTIMES.cursor.readPayload("subagent-stop", { subagent_type: "my-helper" }, "/x").agent_type,
  ).toBe("my-helper");
});

test("SP6-T4 AC-1: the Gemini reader", () => {
  expect(read("gemini", "session-start")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "SessionStart",
    source: "startup",
  });
  expect(read("gemini", "prompt")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "BeforeAgent",
    prompt: "Fix the cart total",
  });
  expect(read("gemini", "pre-tool-use")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "BeforeTool",
    tool_name: "Bash",
    tool_input: { command: "npm test", description: "Run the tests", dir_path: "/repo" },
  });
  expect(read("gemini", "post-tool-use")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "AfterTool",
    tool_name: "Write",
    tool_input: { file_path: "/repo/src/a.ts", content: "export const x = 2;\n" },
  });
  expect(read("gemini", "stop")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "AfterAgent",
    stop_hook_active: false,
    last_assistant_message: "Done.",
  });
  expect(read("gemini", "pre-tool-use", "pre-tool-use.short-unknown-tool")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "BeforeTool",
    tool_name: "google_web_search",
    tool_input: { query: "laravel" },
  });
  const replaced = RUNTIMES.gemini.readPayload(
    "pre-tool-use",
    { tool_name: "replace", tool_input: { file_path: "a.ts", old_string: "x", new_string: "y" } },
    "/x",
  );
  expect(replaced.tool_name).toBe("Edit");
  expect(replaced.tool_input?.file_path).toBe("/x/a.ts");
});

test("SP6-T4 AC-1 (judgement round 2): every reader but Claude's makes a write's relative path absolute against the session's folder, as the patch paths are, so a path climbing out of a subfolder is judged where the runtime writes it", () => {
  const owned = "../.crew/policy.json";
  // Gemini: write_file from a subfolder of the repository.
  const gemini = RUNTIMES.gemini.readPayload(
    "pre-tool-use",
    {
      session_id: "s1",
      cwd: "/repo/app",
      hook_event_name: "BeforeTool",
      tool_name: "write_file",
      tool_input: { file_path: owned, content: "{}" },
    },
    "/elsewhere",
  );
  expect(gemini.tool_input).toEqual({ file_path: "/repo/.crew/policy.json", content: "{}" });
  // Cursor: Write and Delete by `path`, resolved against the first workspace root.
  const cursor = RUNTIMES.cursor.readPayload(
    "pre-tool-use",
    {
      conversation_id: "c1",
      workspace_roots: ["/repo/app"],
      hook_event_name: "preToolUse",
      tool_name: "Delete",
      tool_input: { path: owned },
    },
    "/elsewhere",
  );
  expect(cursor.tool_input).toEqual({ path: owned, file_path: "/repo/.crew/policy.json" });
  // Copilot: `filePath`, a JSON string and a plain string.
  const copilot = (toolInput: unknown) =>
    RUNTIMES.copilot.readPayload(
      "pre-tool-use",
      {
        session_id: "s1",
        cwd: "/repo/app",
        hook_event_name: "PreToolUse",
        tool_name: "create",
        tool_input: toolInput,
      },
      "/elsewhere",
    ).tool_input;
  expect(copilot({ filePath: owned })?.file_path).toBe("/repo/.crew/policy.json");
  expect(copilot(JSON.stringify({ filePath: owned }))?.file_path).toBe("/repo/.crew/policy.json");
  expect(copilot(owned)?.file_path).toBe("/repo/.crew/policy.json");
  // OpenCode: `filePath` on the plugin's wire shape.
  expect(
    RUNTIMES.opencode.readPayload(
      "pre-tool-use",
      { session_id: "s1", cwd: "/repo/app", tool_name: "write", tool_input: { filePath: owned } },
      "/elsewhere",
    ).tool_input?.file_path,
  ).toBe("/repo/.crew/policy.json");
  // OpenCode 2 names the field `path` and the shell tool `shell`.
  expect(
    RUNTIMES.opencode.readPayload(
      "pre-tool-use",
      { session_id: "s1", cwd: "/repo/app", tool_name: "edit", tool_input: { path: owned } },
      "/elsewhere",
    ).tool_input?.file_path,
  ).toBe("/repo/.crew/policy.json");
  expect(
    RUNTIMES.opencode.readPayload(
      "pre-tool-use",
      { session_id: "s1", cwd: "/repo", tool_name: "shell", tool_input: { command: "ls" } },
      "/elsewhere",
    ),
  ).toEqual({ session_id: "s1", cwd: "/repo", tool_name: "Bash", tool_input: { command: "ls" } });
  // An absolute path stays; Claude's is never touched.
  expect(copilot({ filePath: "/abs/x.ts" })?.file_path).toBe("/abs/x.ts");
  expect(
    RUNTIMES.claude.readPayload(
      "pre-tool-use",
      { cwd: "/repo/app", tool_name: "Write", tool_input: { file_path: "x.ts" } },
      "/elsewhere",
    ).tool_input,
  ).toEqual({ file_path: "x.ts" });
});

test("SP6-T4 AC-1: the Copilot reader", () => {
  expect(read("copilot", "session-start")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "SessionStart",
    source: "startup",
  });
  expect(read("copilot", "prompt")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "UserPromptSubmit",
    prompt: "Fix the cart total",
  });
  expect(read("copilot", "pre-tool-use")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "PreToolUse",
    tool_name: "Bash",
    tool_input: { command: "npm test" },
  });
  expect(read("copilot", "stop")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "Stop",
    stop_hook_active: false,
  });
  expect(read("copilot", "subagent-stop")).toEqual({
    session_id: "s1",
    cwd: "/repo",
    hook_event_name: "SubagentStop",
    agent_id: "a1",
    agent_type: `${PREFIX}review-security`,
    agent_transcript_path: "/tmp/sub-a1.json",
    last_assistant_message: fixture("copilot", "subagent-stop").response as string,
  });
  // The native names, case-insensitively; a JSON string parsed; a plain string read as the command or the path.
  expect(read("copilot", "pre-tool-use", "pre-tool-use.short-json-string").tool_input).toEqual({
    command: "npm test",
  });
  const plain = read("copilot", "pre-tool-use", "pre-tool-use.short-plain-string");
  expect(plain.tool_name).toBe("Write");
  expect(plain.tool_input).toEqual({ file_path: "/repo/src/new.ts" });
  const at = (tool_name: string, tool_input: unknown) =>
    RUNTIMES.copilot.readPayload("pre-tool-use", { cwd: "/repo", tool_name, tool_input }, "/x");
  expect(at("powershell", { command: "Get-ChildItem" })).toEqual({
    cwd: "/repo",
    tool_name: "Bash",
    tool_input: { command: "Get-ChildItem", shell: "powershell" },
  });
  expect(at("EDIT", { path: "a.ts" }).tool_name).toBe("Edit");
  expect(at("EDIT", { path: "a.ts" }).tool_input).toEqual({
    path: "a.ts",
    file_path: "/repo/a.ts",
  });
  expect(at("str_replace_editor", {}).tool_name).toBe("Edit");
  expect(at("apply_patch", {}).tool_name).toBe("Edit");
  expect(at("view", {}).tool_name).toBe("Read");
  expect(at("task", {}).tool_name).toBe("Agent");
  expect(at("Write", { file_path: "a" }).tool_name).toBe("Write");
  // Patch text in an Edit, as a string or in a field: every path, absolute against the cwd.
  const patch = "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-x\n+y\n*** End Patch\n";
  expect(at("Edit", patch).tool_input).toEqual({
    file_path: "/repo/src/a.ts",
    paths: ["/repo/src/a.ts"],
  });
  expect(at("apply_patch", { input: patch }).tool_input).toEqual({
    input: patch,
    file_path: "/repo/src/a.ts",
    paths: ["/repo/src/a.ts"],
  });
  // The agent name first, the type as the fallback; an unknown name is no role.
  expect(
    RUNTIMES.copilot.readPayload("subagent-stop", { agent_type: "crew-judge" }, "/x").agent_type,
  ).toBe(`${PREFIX}judge`);
  expect(
    RUNTIMES.copilot.readPayload(
      "subagent-stop",
      { agent_name: "helper", agent_type: "custom" },
      "/x",
    ).agent_type,
  ).toBe("helper");
});

test("SP6-T4 AC-1: the OpenCode reader (the plugin's own wire shape)", () => {
  expect(read("opencode", "session-start")).toEqual({
    session_id: "ses_01",
    cwd: "/repo",
    source: "resume",
  });
  expect(read("opencode", "pre-tool-use")).toEqual({
    session_id: "ses_01",
    cwd: "/repo",
    tool_name: "Bash",
    tool_input: { command: "npm test", description: "Run the tests" },
  });
  const at = (tool_name: string, tool_input: unknown) =>
    RUNTIMES.opencode.readPayload("pre-tool-use", { cwd: "/repo", tool_name, tool_input }, "/x");
  expect(at("write", { filePath: "a.ts", content: "x" })).toEqual({
    cwd: "/repo",
    tool_name: "Write",
    tool_input: { filePath: "a.ts", content: "x", file_path: "/repo/a.ts" },
  });
  expect(at("edit", { filePath: "a.ts", oldString: "x", newString: "y" }).tool_name).toBe("Edit");
  const patch = "*** Begin Patch\n*** Delete File: old.txt\n*** End Patch\n";
  expect(at("patch", { patchText: patch })).toEqual({
    cwd: "/repo",
    tool_name: "Write",
    tool_input: { patchText: patch, file_path: "/repo/old.txt", paths: ["/repo/old.txt"] },
  });
  expect(at("read", { filePath: "a.ts" }).tool_name).toBe("read");
});

test("SP6-T4 AC-1: the writers per runtime and event, with the exit code and the dropped message", () => {
  const w = (runtime: RuntimeName, event: EngineEvent, response: HookResponse) => {
    const out = written(runtime, event, response);
    expect(out.exitCode, `${runtime} ${event}`).toBe(0);
    return { out: JSON.parse(out.stdout), dropped: out.dropped };
  };
  // Claude: the engine's JSON as it is.
  expect(w("claude", "pre-tool-use", ASK)).toEqual({ out: ASK, dropped: null });
  expect(w("claude", "stop", SYS)).toEqual({ out: SYS, dropped: null });
  // Codex: the same JSON, an ask turned into a deny with the reason kept.
  expect(w("codex", "pre-tool-use", DENY)).toEqual({ out: DENY, dropped: null });
  expect(w("codex", "pre-tool-use", ASK)).toEqual({ out: DENY, dropped: null });
  expect(w("codex", "pre-tool-use", DENY_SYS)).toEqual({ out: DENY_SYS, dropped: null });
  expect(w("codex", "session-start", context("SessionStart"))).toEqual({
    out: context("SessionStart"),
    dropped: null,
  });
  expect(w("codex", "stop", BLOCK)).toEqual({ out: BLOCK, dropped: null });
  expect(w("codex", "stop", SYS)).toEqual({ out: SYS, dropped: null });
  expect(w("codex", "subagent-stop", SYS)).toEqual({ out: SYS, dropped: null });
  // Cursor.
  expect(w("cursor", "pre-tool-use", DENY)).toEqual({
    out: { permission: "deny", agent_message: "R" },
    dropped: null,
  });
  expect(w("cursor", "pre-tool-use", ASK)).toEqual({
    out: { permission: "deny", agent_message: "R" },
    dropped: null,
  });
  expect(w("cursor", "pre-tool-use", DENY_SYS)).toEqual({
    out: { permission: "deny", agent_message: "R", user_message: "S" },
    dropped: null,
  });
  expect(w("cursor", "session-start", context("SessionStart"))).toEqual({
    out: { additional_context: "C" },
    dropped: null,
  });
  expect(w("cursor", "prompt", context("UserPromptSubmit"))).toEqual({
    out: {},
    dropped: null,
  });
  expect(w("cursor", "prompt", { ...context("UserPromptSubmit"), systemMessage: "S" })).toEqual({
    out: { user_message: "S" },
    dropped: null,
  });
  expect(w("cursor", "post-tool-use", context("PostToolUse"))).toEqual({
    out: { additional_context: "C" },
    dropped: null,
  });
  expect(w("cursor", "stop", BLOCK)).toEqual({ out: { followup_message: "B" }, dropped: null });
  expect(w("cursor", "stop", SYS)).toEqual({ out: {}, dropped: "S" });
  expect(w("cursor", "subagent-stop", SYS)).toEqual({ out: {}, dropped: "S" });
  // Gemini.
  expect(w("gemini", "pre-tool-use", DENY)).toEqual({
    out: { decision: "deny", reason: "R" },
    dropped: null,
  });
  expect(w("gemini", "pre-tool-use", ASK)).toEqual({
    out: { decision: "deny", reason: "R" },
    dropped: null,
  });
  expect(w("gemini", "pre-tool-use", DENY_SYS)).toEqual({
    out: { decision: "deny", reason: "R", systemMessage: "S" },
    dropped: null,
  });
  expect(w("gemini", "session-start", context("SessionStart"))).toEqual({
    out: { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: "C" } },
    dropped: null,
  });
  expect(w("gemini", "prompt", context("UserPromptSubmit"))).toEqual({
    out: { hookSpecificOutput: { hookEventName: "BeforeAgent", additionalContext: "C" } },
    dropped: null,
  });
  expect(w("gemini", "post-tool-use", context("PostToolUse"))).toEqual({
    out: { hookSpecificOutput: { hookEventName: "AfterTool", additionalContext: "C" } },
    dropped: null,
  });
  expect(w("gemini", "stop", BLOCK)).toEqual({
    out: { decision: "deny", reason: "B" },
    dropped: null,
  });
  expect(w("gemini", "stop", { ...BLOCK, systemMessage: "S" })).toEqual({
    out: { decision: "deny", reason: "B", systemMessage: "S" },
    dropped: null,
  });
  expect(w("gemini", "stop", SYS)).toEqual({ out: { systemMessage: "S" }, dropped: null });
  // Copilot.
  expect(w("copilot", "pre-tool-use", DENY)).toEqual({
    out: { permissionDecision: "deny", permissionDecisionReason: "R" },
    dropped: null,
  });
  expect(w("copilot", "pre-tool-use", ASK)).toEqual({
    out: { permissionDecision: "deny", permissionDecisionReason: "R" },
    dropped: null,
  });
  expect(w("copilot", "pre-tool-use", DENY_SYS)).toEqual({
    out: { permissionDecision: "deny", permissionDecisionReason: "R" },
    dropped: "S",
  });
  expect(w("copilot", "session-start", context("SessionStart"))).toEqual({
    out: { additionalContext: "C" },
    dropped: null,
  });
  expect(w("copilot", "prompt", context("UserPromptSubmit"))).toEqual({ out: {}, dropped: null });
  expect(w("copilot", "post-tool-use", context("PostToolUse"))).toEqual({
    out: { additionalContext: "C" },
    dropped: null,
  });
  expect(w("copilot", "stop", BLOCK)).toEqual({ out: BLOCK, dropped: null });
  expect(w("copilot", "stop", SYS)).toEqual({ out: {}, dropped: "S" });
  expect(w("copilot", "subagent-stop", SYS)).toEqual({ out: {}, dropped: "S" });
  // OpenCode: the engine's JSON for the plugin, an ask passed through (the plugin raises a form),
  // a systemMessage dropped.
  expect(w("opencode", "pre-tool-use", DENY)).toEqual({ out: DENY, dropped: null });
  expect(w("opencode", "pre-tool-use", ASK)).toEqual({ out: ASK, dropped: null });
  expect(w("opencode", "pre-tool-use", DENY_SYS)).toEqual({ out: DENY, dropped: "S" });
  expect(w("opencode", "session-start", context("SessionStart"))).toEqual({
    out: context("SessionStart"),
    dropped: null,
  });
  // An empty answer is {} everywhere.
  for (const runtime of RUNTIME_NAMES)
    for (const event of ENGINE_EVENTS)
      expect(written(runtime, event, {}), `${runtime} ${event}`).toEqual({
        stdout: "{}",
        exitCode: 0,
        dropped: null,
      });
});

const GUARANTEES: Record<RuntimeName, Guarantee[]> = {
  claude: [
    { what: "context at start", tier: "enforced", why: null },
    { what: "the status line per prompt", tier: "enforced", why: null },
    { what: "the denial of engine files", tier: "enforced", why: null },
    { what: "the denial of forbidden commands", tier: "enforced", why: null },
    { what: "the hold at Stop", tier: "enforced", why: null },
    { what: "the roles' answers filed", tier: "enforced", why: null },
    { what: "the roles read-only", tier: "enforced", why: null },
  ],
  codex: [
    { what: "context at start", tier: "enforced", why: null },
    { what: "the status line per prompt", tier: "enforced", why: null },
    { what: "the denial of engine files", tier: "enforced", why: null },
    { what: "the denial of forbidden commands", tier: "enforced", why: null },
    { what: "the hold at Stop", tier: "enforced", why: null },
    {
      what: "the roles' answers filed",
      tier: "requested",
      why: "the page does not say that agent_type names a custom agent",
    },
    {
      what: "the roles read-only",
      tier: "requested",
      why: "no tools field is documented for a Codex agent",
    },
  ],
  cursor: [
    { what: "context at start", tier: "enforced", why: null },
    {
      what: "the status line per prompt",
      tier: "requested",
      why: "beforeSubmitPrompt carries no context field",
    },
    {
      what: "the denial of engine files",
      tier: "requested",
      why: "the Write and Delete path fields are not documented; Shell is denied",
    },
    { what: "the denial of forbidden commands", tier: "enforced", why: null },
    { what: "the hold at Stop", tier: "enforced", why: null },
    {
      what: "the roles' answers filed",
      tier: "requested",
      why: "subagentStop gives a summary, not the transcript's last message, and the transcript format is not documented",
    },
    { what: "the roles read-only", tier: "enforced", why: null },
  ],
  copilot: [
    { what: "context at start", tier: "enforced", why: null },
    {
      what: "the status line per prompt",
      tier: "requested",
      why: "UserPromptSubmit carries no context field",
    },
    {
      what: "the denial of engine files",
      tier: "requested",
      why: "the create, edit and apply_patch input fields are not documented; file_path, path and filePath are tried and patch text is parsed; bash is denied",
    },
    {
      what: "the denial of forbidden commands",
      tier: "requested",
      why: "the powershell tool's lines are read by text and rewritten for the POSIX reader, so a crew command built without the word crew on the line may pass, and a line that names the word outside a crew command, or a crew command with an unquoted comma list, is denied, since Copilot answers every ask of the engine as a deny; bash is enforced",
    },
    { what: "the hold at Stop", tier: "enforced", why: null },
    { what: "the roles' answers filed", tier: "enforced", why: null },
    { what: "the roles read-only", tier: "enforced", why: null },
  ],
  gemini: [
    { what: "context at start", tier: "enforced", why: null },
    { what: "the status line per prompt", tier: "enforced", why: null },
    { what: "the denial of engine files", tier: "enforced", why: null },
    { what: "the denial of forbidden commands", tier: "enforced", why: null },
    { what: "the hold at Stop", tier: "enforced", why: null },
    { what: "the roles' answers filed", tier: "requested", why: "no subagent event" },
    { what: "the roles read-only", tier: "enforced", why: null },
  ],
  opencode: [
    {
      what: "context at start",
      tier: "requested",
      why: "the plugin puts the engine's context as an instruction entry at a session's first prompt, through an API OpenCode lists as experimental",
    },
    {
      what: "the status line per prompt",
      tier: "requested",
      why: "the plugin puts the status line as an instruction entry at each prompt, through an API OpenCode lists as experimental",
    },
    {
      what: "the denial of engine files",
      tier: "requested",
      why: "the tools page names path and patchText and no header for a patch that moves a file",
    },
    { what: "the denial of forbidden commands", tier: "enforced", why: null },
    {
      what: "the hold at Stop",
      tier: "requested",
      why: "the plugin reopens the turn by a synthetic message when the stream delivers the turn's end; an end during a disconnection is not held",
    },
    {
      what: "the roles' answers filed",
      tier: "requested",
      why: "the plugin files the answer when the stream delivers the end of the role's child session; the session files one the stream missed",
    },
    { what: "the roles read-only", tier: "enforced", why: null },
  ],
};

test("SP6-T4 AC-3: the guarantee table per runtime, pinned whole, and its lines as check prints them; the trust steps", () => {
  for (const runtime of RUNTIME_NAMES)
    expect(RUNTIMES[runtime].guarantees, runtime).toEqual(GUARANTEES[runtime]);
  expect(guaranteeLines(RUNTIMES.cursor)).toEqual([
    "context at start: enforced",
    "the status line per prompt: requested (beforeSubmitPrompt carries no context field)",
    "the denial of engine files: requested (the Write and Delete path fields are not documented; Shell is denied)",
    "the denial of forbidden commands: enforced",
    "the hold at Stop: enforced",
    "the roles' answers filed: requested (subagentStop gives a summary, not the transcript's last message, and the transcript format is not documented)",
    "the roles read-only: enforced",
  ]);
  expect(RUNTIMES.codex.trust).toBe(
    "review and trust the hook in /hooks before it runs; a changed hook is skipped until trusted again",
  );
  expect(RUNTIMES.gemini.trust).toBe(
    "the first run warns about the new hook; a changed command is warned about again",
  );
  for (const name of ["claude", "cursor", "copilot", "opencode"] as const)
    expect(RUNTIMES[name].trust, name).toBeNull();
});

test("SP6-T4 AC-3: the config paths, the skills and agents folders", () => {
  const paths = Object.fromEntries(
    RUNTIME_NAMES.map((n) => [
      n,
      [
        RUNTIMES[n].config.project,
        RUNTIMES[n].config.user,
        RUNTIMES[n].skillsDir.project,
        RUNTIMES[n].skillsDir.user,
        RUNTIMES[n].agentsDir?.project ?? null,
        RUNTIMES[n].agentsDir?.user ?? null,
      ],
    ]),
  );
  expect(paths).toEqual({
    claude: [
      "hooks/hooks.json",
      "hooks/hooks.json",
      ".claude/skills",
      "~/.claude/skills",
      ".claude/agents",
      "~/.claude/agents",
    ],
    codex: [
      ".codex/hooks.json",
      "~/.codex/hooks.json",
      ".agents/skills",
      "~/.agents/skills",
      ".codex/agents",
      "~/.codex/agents",
    ],
    cursor: [
      ".cursor/hooks.json",
      "~/.cursor/hooks.json",
      ".agents/skills",
      "~/.agents/skills",
      ".cursor/agents",
      "~/.cursor/agents",
    ],
    copilot: [
      ".github/hooks/crew.json",
      "~/.copilot/hooks/crew.json",
      ".agents/skills",
      "~/.agents/skills",
      ".github/agents",
      "~/.copilot/agents",
    ],
    gemini: [
      ".gemini/settings.json",
      "~/.gemini/settings.json",
      ".agents/skills",
      "~/.agents/skills",
      ".gemini/agents",
      "~/.gemini/agents",
    ],
    opencode: [
      ".opencode/plugins/wizardingcode-crew.js",
      "~/.config/opencode/plugins/wizardingcode-crew.js",
      ".agents/skills",
      "~/.agents/skills",
      ".opencode/agents",
      "~/.config/opencode/agents",
    ],
  });
});

test("SP6-T4 AC-3: the config entries per runtime from a root, and the merge that keeps every foreign entry", () => {
  const root = "/opt/crew";
  const cmd = (event: EngineEvent, runtime: RuntimeName) =>
    `node ${root}/dist/crew.mjs hook ${event} --runtime ${runtime}`;
  // Codex: three levels, timeout in seconds, the matcher on the tool events.
  const codex = RUNTIMES.codex.config.entries(root) as { hooks: Record<string, unknown[]> };
  expect(Object.keys(codex.hooks)).toEqual([
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "Stop",
    "SubagentStop",
  ]);
  expect(codex.hooks.PreToolUse).toEqual([
    {
      matcher: "Bash|apply_patch|Write|Edit|Agent|spawn_agent",
      hooks: [{ type: "command", command: cmd("pre-tool-use", "codex"), timeout: 5 }],
    },
  ]);
  expect(codex.hooks.SessionStart).toEqual([
    { hooks: [{ type: "command", command: cmd("session-start", "codex"), timeout: 15 }] },
  ]);
  expect(codex.hooks.Stop).toEqual([
    { hooks: [{ type: "command", command: cmd("stop", "codex"), timeout: 10 }] },
  ]);
  // Cursor: version 1, a flat entry per event, loop_limit null on the holds.
  const cursor = RUNTIMES.cursor.config.entries(root) as {
    version: number;
    hooks: Record<string, unknown[]>;
  };
  expect(cursor.version).toBe(1);
  expect(cursor.hooks.preToolUse).toEqual([
    { command: cmd("pre-tool-use", "cursor"), timeout: 5, matcher: "Shell|Write|Delete|Task" },
  ]);
  expect(cursor.hooks.stop).toEqual([
    { command: cmd("stop", "cursor"), timeout: 10, loop_limit: null },
  ]);
  expect(cursor.hooks.subagentStop).toEqual([
    { command: cmd("subagent-stop", "cursor"), timeout: 10, loop_limit: null },
  ]);
  expect(cursor.hooks.beforeSubmitPrompt).toEqual([
    { command: cmd("prompt", "cursor"), timeout: 5 },
  ]);
  // Gemini: the hooks key, timeout in milliseconds, named entries, the matcher on the tool events.
  const gemini = RUNTIMES.gemini.config.entries(root) as { hooks: Record<string, unknown[]> };
  expect(Object.keys(gemini.hooks)).toEqual([
    "SessionStart",
    "BeforeAgent",
    "BeforeTool",
    "AfterTool",
    "AfterAgent",
  ]);
  expect(gemini.hooks.BeforeTool).toEqual([
    {
      matcher: "run_shell_command|write_file|replace",
      hooks: [
        {
          name: "wizardingcode-crew",
          type: "command",
          command: cmd("pre-tool-use", "gemini"),
          timeout: 5000,
        },
      ],
    },
  ]);
  expect(gemini.hooks.AfterAgent).toEqual([
    {
      hooks: [
        {
          name: "wizardingcode-crew",
          type: "command",
          command: cmd("stop", "gemini"),
          timeout: 10000,
        },
      ],
    },
  ]);
  // Copilot: version 1, PascalCase events, bash and timeoutSec.
  const copilot = RUNTIMES.copilot.config.entries(root) as {
    version: number;
    hooks: Record<string, unknown[]>;
  };
  expect(copilot.version).toBe(1);
  expect(Object.keys(copilot.hooks)).toEqual([
    "SessionStart",
    "UserPromptSubmit",
    "PreToolUse",
    "PostToolUse",
    "Stop",
    "SubagentStop",
  ]);
  expect(copilot.hooks.PreToolUse).toEqual([
    { type: "command", bash: cmd("pre-tool-use", "copilot"), timeoutSec: 5 },
  ]);
  expect(copilot.hooks.Stop).toEqual([
    { type: "command", bash: cmd("stop", "copilot"), timeoutSec: 10 },
  ]);
  // OpenCode: the plugin text.
  expect(RUNTIMES.opencode.config.entries(root)).toBe(opencodePlugin(root, TIMEOUTS));
  // The merge: a foreign entry kept in its place, crew's replaced, a reinstall identical, other keys kept.
  const mine = { matcher: "Bash", hooks: [{ type: "command", command: "./mine.sh", timeout: 5 }] };
  const stale = {
    hooks: [
      { type: "command", command: "node /old/dist/crew.mjs hook pre-tool-use --runtime codex" },
    ],
  };
  const merged = RUNTIMES.codex.config.merge(
    { description: "mine", hooks: { PreToolUse: [stale, mine], SessionEnd: [mine] } },
    codex,
  ) as { description: string; hooks: Record<string, unknown[]> };
  expect(merged.description).toBe("mine");
  expect(merged.hooks.SessionEnd).toEqual([mine]);
  expect(merged.hooks.PreToolUse).toEqual([mine, ...(codex.hooks.PreToolUse ?? [])]);
  expect(RUNTIMES.codex.config.merge(merged, codex)).toEqual(merged);
  const cursorMine = { command: "./audit.sh", loop_limit: 10 };
  const cursorMerged = RUNTIMES.cursor.config.merge(
    {
      version: 1,
      hooks: {
        stop: [cursorMine, { command: "node /old/dist/crew.mjs hook stop --runtime cursor" }],
      },
    },
    cursor,
  ) as { hooks: Record<string, unknown[]> };
  expect(cursorMerged.hooks.stop).toEqual([cursorMine, ...(cursor.hooks.stop ?? [])]);
  const geminiMerged = RUNTIMES.gemini.config.merge(
    { theme: "dark", hooks: { BeforeTool: [mine] } },
    gemini,
  ) as { theme: string; hooks: Record<string, unknown[]> };
  expect(geminiMerged.theme).toBe("dark");
  expect(geminiMerged.hooks.BeforeTool).toEqual([mine, ...(gemini.hooks.BeforeTool ?? [])]);
  const copilotMine = { type: "command", bash: "./mine.sh", timeoutSec: 30 };
  const copilotMerged = RUNTIMES.copilot.config.merge(
    { version: 1, hooks: { PreToolUse: [copilotMine] } },
    copilot,
  ) as { hooks: Record<string, unknown[]> };
  expect(copilotMerged.hooks.PreToolUse).toEqual([
    copilotMine,
    ...(copilot.hooks.PreToolUse ?? []),
  ]);
  // Nothing existing: the entries themselves.
  expect(RUNTIMES.codex.config.merge(null, codex)).toEqual(codex);
  expect(RUNTIMES.opencode.config.merge("old text", "new text")).toBe("new text");
});

test("SP6-T4 AC-3: the agent file per format, from the tech lead's page", () => {
  const pageText = readFileSync(
    fileURLToPath(new URL("../../../plugins/core/agents/tech-lead.md", import.meta.url)),
    "utf8",
  );
  const page = readAgentPage(pageText);
  expect(page.name).toBe("tech-lead");
  expect(page.tools).toEqual(["Read", "Grep", "Glob"]);
  expect(page.model).toBe("fable");
  expect(page.description.startsWith("A team's tech lead, read-only.")).toBe(true);
  expect(page.body.startsWith("# ")).toBe(true);
  expect(pageText.endsWith(page.body)).toBe(true);
  const desc = JSON.stringify(page.description);
  const codex = RUNTIMES.codex.agentFile(page);
  expect(codex?.name).toBe("crew-tech-lead.toml");
  expect(codex?.text).toBe(
    `name = "crew-tech-lead"\ndescription = ${desc}\ndeveloper_instructions = """\n${page.body.replace(/"""/g, '\\"\\"\\"')}"""\n`,
  );
  const cursor = RUNTIMES.cursor.agentFile(page);
  expect(cursor?.name).toBe("crew-tech-lead.md");
  expect(cursor?.text).toBe(
    `---\nname: crew-tech-lead\ndescription: ${desc}\nreadonly: true\n---\n\n${page.body}`,
  );
  expect(RUNTIMES.gemini.agentFile(page)).toEqual({
    name: "crew-tech-lead.md",
    text: `---\nname: crew-tech-lead\ndescription: ${desc}\ntools:\n  - read_file\n  - grep_search\n---\n\n${page.body}`,
  });
  expect(RUNTIMES.copilot.agentFile(page)).toEqual({
    name: "crew-tech-lead.agent.md",
    text: `---\nname: crew-tech-lead\ndescription: ${desc}\ntools: ["view", "grep", "glob"]\n---\n\n${page.body}`,
  });
  expect(RUNTIMES.opencode.agentFile(page)).toEqual({
    name: "crew-tech-lead.md",
    text: `---\ndescription: ${desc}\nmode: subagent\npermission:\n  edit: deny\n  write: deny\n  bash: deny\n  apply_patch: deny\n---\n\n${page.body}`,
  });
  expect(RUNTIMES.claude.agentFile(page)).toBeNull();
  // A page with a write tool is not read-only: no readonly, no tools list, no permission block.
  const writer = { ...page, name: "builder", tools: ["Read", "Write"] };
  expect(RUNTIMES.cursor.agentFile(writer)?.text).toBe(
    `---\nname: crew-builder\ndescription: ${desc}\n---\n\n${page.body}`,
  );
  expect(RUNTIMES.gemini.agentFile(writer)?.text).not.toContain("tools:");
  expect(RUNTIMES.copilot.agentFile(writer)?.text).not.toContain("tools:");
  expect(RUNTIMES.opencode.agentFile(writer)?.text).not.toContain("permission:");
});

test("AC-2 (finding 121's debt): readAgentPage decodes a double-quoted description once, so the generated files of a quoted page are byte-identical to the unquoted page's", () => {
  const pageText = readFileSync(
    fileURLToPath(new URL("../../../plugins/core/agents/tech-lead.md", import.meta.url)),
    "utf8",
  );
  const page = readAgentPage(pageText);
  const quotedText = pageText.replace(
    /^description: (.*)$/m,
    (_, d: string) => `description: ${JSON.stringify(d)}`,
  );
  expect(quotedText).not.toBe(pageText);
  const quoted = readAgentPage(quotedText);
  expect(quoted).toEqual(page);
  for (const name of RUNTIME_NAMES) {
    expect(RUNTIMES[name].agentFile(quoted), name).toEqual(RUNTIMES[name].agentFile(page));
  }
  // An escape inside the quotes is decoded once by the reader and encoded once by a generator.
  const escaped = readAgentPage(
    '---\nname: x\ndescription: "a \\"b\\" c"\ntools: Read\n---\n\nbody\n',
  );
  expect(escaped.description).toBe('a "b" c');
  expect(RUNTIMES.copilot.agentFile(escaped)?.text).toContain('description: "a \\"b\\" c"');
  // A value that is not a JSON string stays raw, as today.
  expect(
    readAgentPage('---\nname: x\ndescription: "unclosed\ntools: Read\n---\n\nbody\n').description,
  ).toBe('"unclosed');
});

test("AC-3 (finding 121's debt): crew runtime install refuses a skill page a strict loader drops, naming the line, and writes nothing; crew runtime check reports the installed page's front matter", () => {
  const root = tempDir("crew-root-");
  const page = (description: string) =>
    `---\nname: crew-method\ndescription: ${description}\n---\n\n# Crew\n`;
  mkdirSync(join(root, "skills", "crew", "references"), { recursive: true });
  mkdirSync(join(root, "agents"), { recursive: true });
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "crew.mjs"), "");
  writeFileSync(join(root, "skills", "crew", "references", "rules.md"), "# Rules\n");
  writeFileSync(
    join(root, "agents", "tech-lead.md"),
    readFileSync(
      fileURLToPath(new URL("../../../plugins/core/agents/tech-lead.md", import.meta.url)),
      "utf8",
    ),
  );
  writeFileSync(
    join(root, "skills", "crew", "SKILL.md"),
    page("Use when the user asks: a fix, a feature"),
  );
  const dirs = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
  const refused = installRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(refused).toEqual({
    refused:
      'skills/crew/SKILL.md line 3: a plain value holds ": " (quote it); a strict YAML loader drops the page: fix the front matter',
  });
  expect(existsSync(join(dirs.project, ".cursor", "hooks.json"))).toBe(false);
  expect(existsSync(join(dirs.project, ".agents", "skills", "crew-method"))).toBe(false);
  // The page fixed: installed, and the check says the front matter is fine, right after the copy's line.
  writeFileSync(
    join(root, "skills", "crew", "SKILL.md"),
    page('"Use when the user asks: a fix, a feature"'),
  );
  expect("files" in installRuntime(RUNTIMES.cursor, "project", dirs, root)).toBe(true);
  const checked = checkRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(checked.ok, checked.lines.join("\n")).toBe(true);
  expect(checked.lines.indexOf("skill front matter: ok")).toBe(
    checked.lines.indexOf("skill: ok") + 1,
  );
  // The installed copy edited to the dropped shape: the check names the line and is not ok.
  writeFileSync(
    join(dirs.project, ".agents", "skills", "crew-method", "SKILL.md"),
    page("Use when the user asks: a fix, a feature"),
  );
  const broken = checkRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(broken.ok).toBe(false);
  expect(broken.lines).toContain(
    'skill front matter: SKILL.md line 3: a plain value holds ": " (quote it)',
  );
  // Every problem named, in line order (finding 128): one attempt is enough to fix a page.
  writeFileSync(
    join(dirs.project, ".agents", "skills", "crew-method", "SKILL.md"),
    page("Use when: a #b"),
  );
  expect(checkRuntime(RUNTIMES.cursor, "project", dirs, root).lines).toContain(
    'skill front matter: SKILL.md line 3: a plain value holds ": " (quote it); line 3: a plain value holds " #" (quote it)',
  );
  writeFileSync(join(root, "skills", "crew", "SKILL.md"), page("Use when: a #b"));
  expect(installRuntime(RUNTIMES.cursor, "project", dirs, root)).toEqual({
    refused:
      'skills/crew/SKILL.md line 3: a plain value holds ": " (quote it); line 3: a plain value holds " #" (quote it); a strict YAML loader drops the page: fix the front matter',
  });
  // The copy gone: the skill line says so once, and no front-matter line is printed.
  rmSync(join(dirs.project, ".agents", "skills", "crew-method", "SKILL.md"));
  const gone = checkRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(gone.ok).toBe(false);
  expect(gone.lines.some((l) => l.startsWith("skill front matter"))).toBe(false);
  expect(gone.lines.find((l) => l.startsWith("skill: "))).not.toBe("skill: ok");
});

test("SP6-T4 AC-4: the OpenCode plugin text is a V2 definition, runs crew hook with the mapped payload, throws the reason on a deny and returns on anything else", async () => {
  const root = "/opt/crew";
  const text = opencodePlugin(root, TIMEOUTS);
  // OpenCode 2 loads a default definition with an id and a setup function and runs no V1 function
  // export; the plugin is for OpenCode 2 alone (item 2026-12-17-003).
  expect(text).toContain("export default {");
  expect(text).toContain('id: "wizardingcode-crew"');
  expect(text).not.toContain("export const WizardingCodeCrew");
  expect(text).not.toContain("export function");
  // The root stays where the adapters read it, and nothing overrides the runtime.
  expect(text).toContain(`const ROOT = ${JSON.stringify(root)};`);
  expect(text).not.toContain("runtime = RUNTIME");
  for (const hook of ["execute.before", "execute.after", "session.execution.succeeded"])
    expect(text).toContain(hook);
  const dir = tempDir("opencode-plugin-");
  const file = join(dir, "wizardingcode-crew.mjs");
  writeFileSync(file, text);
  type Hook = (event: unknown) => Promise<unknown> | unknown;
  type Exec = (root: string, event: string, payload: unknown, cwd: string) => Promise<string>;
  const mod = isolated(await import(pathToFileURL(file).href)) as {
    default: {
      id: string;
      setup: (ctx: unknown, exec?: Exec, root?: string) => Promise<() => void>;
    };
  };
  expect(Object.keys(mod)).toEqual(["default"]);
  expect(Object.keys(mod.default).sort()).toEqual(["id", "setup"]);
  expect(mod.default.id).toBe("wizardingcode-crew");
  type Call = { root: string; event: string; payload: unknown; cwd: string };
  const calls: Call[] = [];
  const stub =
    (stdout: string | Error): Exec =>
    async (r, event, payload, cwd) => {
      calls.push({ root: r, event, payload, cwd });
      if (stdout instanceof Error) throw stdout;
      return stdout;
    };
  const deny = JSON.stringify({
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "deny",
      permissionDecisionReason: "Crew: no",
    },
  });
  // The V2 context: the hooks registered by name, the events as a stream the test feeds.
  const context = (directory: string) => {
    const hooks: Record<string, Hook> = {};
    const events: unknown[] = [];
    const subscribed: { types?: string[]; signal?: AbortSignal }[] = [];
    let release: () => void = () => {};
    const drained = new Promise<void>((r) => {
      release = r;
    });
    return {
      hooks,
      events,
      subscribed,
      drained,
      ctx: {
        location: { directory },
        tool: {
          hook: async (name: string, callback: Hook) => {
            hooks[name] = callback;
            return { dispose: async () => {} };
          },
        },
        event: {
          subscribe(options: { types?: string[]; signal?: AbortSignal }) {
            subscribed.push(options);
            return (async function* () {
              for (const event of events) yield event;
              release();
            })();
          },
        },
        session: {
          hook: async (name: string, callback: Hook) => {
            hooks[name] = callback;
            return { dispose: async () => {} };
          },
        },
      },
    };
  };
  // The event OpenCode 2.6.1 hands execute.before, as a session recorded it.
  const event = {
    tool: "shell",
    info: { name: "shell" },
    codemode: false,
    sessionID: "ses_01",
    agent: "build",
    messageID: "msg_01",
    id: "toolu_01",
    input: { command: "rm -rf x" },
  };
  const denying = context("/work/dir");
  const cleanup = await mod.default.setup(denying.ctx, stub(deny), root);
  expect(Object.keys(denying.hooks).sort()).toEqual(["execute.after", "execute.before", "prompt"]);
  await expect((async () => denying.hooks["execute.before"]?.(event))()).rejects.toThrow(
    "Crew: no",
  );
  expect(calls[0]).toEqual({
    root,
    event: "pre-tool-use",
    payload: {
      session_id: "ses_01",
      cwd: "/work/dir",
      tool_name: "shell",
      tool_input: { command: "rm -rf x" },
    },
    cwd: "/work/dir",
  });
  // The plugin's own payload through the reader reaches the engine's names.
  const readBack = RUNTIMES.opencode.readPayload("pre-tool-use", calls[0]?.payload, "/x");
  expect(readBack.tool_name).toBe("Bash");
  expect(readBack.cwd).toBe("/work/dir");
  // After: the event named, never a throw.
  calls.length = 0;
  await expect(
    (async () => denying.hooks["execute.after"]?.({ ...event, status: "completed" }))(),
  ).resolves.toBeUndefined();
  expect(calls[0]?.event).toBe("post-tool-use");
  // The stream is asked for a session's creation, deletion and ends, and ends with the cleanup setup returns.
  expect(denying.subscribed).toHaveLength(1);
  expect(denying.subscribed[0]?.types).toEqual([
    "session.created",
    "session.deleted",
    "session.execution.started",
    "session.step.started",
    "session.compaction.started",
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
  ]);
  expect(denying.subscribed[0]?.signal?.aborted).toBe(false);
  cleanup();
  expect(denying.subscribed[0]?.signal?.aborted).toBe(true);
  for (const [stdout, name] of [
    ["{}", "allow"],
    [new Error("spawn failed"), "broken"],
    ["not json", "garbage"],
  ] as const) {
    const c = context("/work/dir");
    await mod.default.setup(c.ctx, stub(stdout), root);
    const run = (async () => c.hooks["execute.before"]?.(event))();
    await expect(run, name).resolves.toBeUndefined();
  }
  // A creation starts nothing: the start is the prompt hook's (item 2026-12-17-003).
  calls.length = 0;
  const starting = context("/work/dir");
  starting.events.push({
    type: "session.created",
    location: { directory: "/work/dir" },
    data: { sessionID: "ses_02", location: { directory: "/work/dir" } },
  });
  await mod.default.setup(starting.ctx, stub(deny), root);
  await starting.drained;
  await new Promise((r) => setTimeout(r, 0));
  expect(calls).toEqual([]);
  // A stream that fails holds nothing: the plugin still loads.
  const failing = context("/work/dir");
  failing.ctx.event.subscribe = () => {
    throw new Error("no stream");
  };
  await expect(mod.default.setup(failing.ctx, stub("{}"), root)).resolves.toBeInstanceOf(Function);
});

test("the OpenCode plugin's own runner reaches the bundle: node, the root's crew.mjs, the hook's event and the payload on stdin", async () => {
  // A root whose bundle echoes what it was run with, so the text's default runner is the one run.
  const root = tempDir("crew-root-echo-");
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(
    join(root, "dist", "crew.mjs"),
    [
      'let stdin = "";',
      'process.stdin.on("data", (d) => { stdin += d; });',
      'process.stdin.on("end", () => {',
      "  const payload = JSON.parse(stdin);",
      '  const deny = String(payload.tool_input?.command ?? "").includes("forbidden");',
      "  console.error(JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd() }));",
      '  console.log(JSON.stringify(deny ? { hookSpecificOutput: { permissionDecision: "deny", permissionDecisionReason: `Crew: ${process.argv.slice(2).join(" ")}` } } : {}));',
      "});",
    ].join("\n"),
  );
  const dir = tempDir("opencode-plugin-run-");
  const file = join(dir, "wizardingcode-crew.mjs");
  writeFileSync(file, opencodePlugin(root, TIMEOUTS));
  const mod = isolated(await import(pathToFileURL(file).href)) as {
    default: { setup: (ctx: unknown) => Promise<() => void> };
  };
  const hooks: Record<string, (event: unknown) => Promise<unknown> | unknown> = {};
  const cleanup = await mod.default.setup({
    location: { directory: dir },
    tool: {
      hook: async (name: string, callback: (event: unknown) => unknown) => {
        hooks[name] = callback;
      },
    },
    event: { subscribe: () => (async function* () {})() },
    session: { hook: async () => {} },
  });
  const at = (command: string) =>
    (async () =>
      hooks["execute.before"]?.({ tool: "shell", sessionID: "ses_01", input: { command } }))();
  await expect(at("rm forbidden")).rejects.toThrow("Crew: hook pre-tool-use --runtime opencode");
  await expect(at("ls")).resolves.toBeUndefined();
  cleanup();
  // A root with no bundle: node fails, and the plugin holds nothing (the engine fails open).
  const gone = join(dir, "gone.mjs");
  writeFileSync(gone, opencodePlugin(join(dir, "no-such-root"), TIMEOUTS));
  const absent = isolated(await import(pathToFileURL(gone).href)) as typeof mod;
  const none: typeof hooks = {};
  await absent.default.setup({
    location: { directory: dir },
    tool: {
      hook: async (name: string, callback: (event: unknown) => unknown) => {
        none[name] = callback;
      },
    },
    event: { subscribe: () => (async function* () {})() },
    session: { hook: async () => {} },
  });
  await expect(
    (async () =>
      none["execute.before"]?.({
        tool: "shell",
        sessionID: "s",
        input: { command: "forbidden" },
      }))(),
  ).resolves.toBeUndefined();
});

// 2026-11-08-002 Task 2: the install's write order, the prune of what git can bring back, the link
// refusal at project scope, and the check's parts as data (AC-18, AC-28, AC-9, AC-19, AC-23, AC-13).

/** A plugin root with a bundle, a skill page, one reference and one agent page, by its real path. */
function fakeRoot(): string {
  const root = tempDir("crew-root-");
  mkdirSync(join(root, "skills", "crew", "references"), { recursive: true });
  mkdirSync(join(root, "agents"), { recursive: true });
  mkdirSync(join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "dist", "crew.mjs"), "");
  writeFileSync(
    join(root, "skills", "crew", "SKILL.md"),
    '---\nname: crew-method\ndescription: "Use when the user asks: a fix, a feature"\n---\n\n# Crew\n',
  );
  writeFileSync(join(root, "skills", "crew", "references", "a.md"), "# A\n");
  writeFileSync(
    join(root, "agents", "tech-lead.md"),
    readFileSync(
      fileURLToPath(new URL("../../../plugins/core/agents/tech-lead.md", import.meta.url)),
      "utf8",
    ),
  );
  return realpathSync(root);
}

/** A repository with the adapter installed and committed, so its files are tracked and clean. */
function gitFixture(runtime: Runtime, root: string): { project: string; dirs: InstallDirs } {
  const project = realpathSync(makeRepo());
  const dirs = { project, home: tempDir("crew-home-") };
  const done = installRuntime(runtime, "project", dirs, root);
  if ("refused" in done) throw new Error(done.refused);
  git(project, "add", "-A");
  git(project, "commit", "-q", "-m", "adapter");
  return { project, dirs };
}

/** Every file under a folder with its bytes' hash, by relative path, to show nothing changed. */
function hashesBelow(dir: string, base = dir): Record<string, string> {
  if (!existsSync(dir)) return {};
  const out: Record<string, string> = {};
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (lstatSync(path).isDirectory()) Object.assign(out, hashesBelow(path, base));
    else if (lstatSync(path).isFile())
      out[path.slice(base.length + 1)] = createHash("sha256")
        .update(readFileSync(path))
        .digest("hex");
  }
  return out;
}

test("2026-11-08-002 AC-18: the install writes the configuration last and prunes only what git can bring back", () => {
  const root = fakeRoot();
  const copilot = RUNTIMES.copilot;
  const { project, dirs } = gitFixture(copilot, root);
  const agents = join(project, ".github", "agents");
  const old = join(project, ".agents", "skills", "crew-method", "references", "old.md");
  write(project, ".agents/skills/crew-method/references/old.md", "old\n");
  write(project, ".github/agents/crew-retired.agent.md", "retired\n");
  write(project, ".github/agents/crew-edited.agent.md", "edited\n");
  write(project, ".github/agents/crew-é d.agent.md", "accent\n");
  git(project, "add", "-A");
  git(project, "commit", "-q", "-m", "leftovers");
  write(project, ".github/agents/crew-edited.agent.md", "edited twice\n");
  write(project, ".github/agents/crew-é d.agent.md", "accent twice\n");
  write(project, ".github/agents/crew-mine.agent.md", "mine\n");
  write(project, ".github/agents/mine.agent.md", "mine\n");
  const done = installRuntime(copilot, "project", dirs, root);
  if ("refused" in done) throw new Error(done.refused);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(join(agents, "crew-retired.agent.md"))).toBe(false);
  expect([...done.removed].sort()).toEqual([old, join(agents, "crew-retired.agent.md")].sort());
  const left = ["crew-edited.agent.md", "crew-é d.agent.md", "crew-mine.agent.md"].map((n) =>
    join(agents, n),
  );
  for (const path of left) expect(existsSync(path), path).toBe(true);
  expect([...done.left].sort()).toEqual([...left].sort());
  expect(existsSync(join(agents, "mine.agent.md"))).toBe(true);
  expect(done.left).not.toContain(join(agents, "mine.agent.md"));
  expect(readFileSync(join(agents, "crew-edited.agent.md"), "utf8")).toBe("edited twice\n");
  // Under crew-method/ too: a tracked leftover edited since its commit, and one git ignores, are
  // left; the agent leftovers, committed since, go.
  const references = join(project, ".agents", "skills", "crew-method", "references");
  write(project, ".agents/skills/crew-method/references/edited.md", "edited\n");
  write(project, ".gitignore", "*.scratch\n");
  git(project, "add", "-A");
  git(project, "commit", "-q", "-m", "more leftovers");
  write(project, ".agents/skills/crew-method/references/edited.md", "edited twice\n");
  write(project, ".agents/skills/crew-method/references/notes.scratch", "scratch\n");
  const more = installRuntime(copilot, "project", dirs, root);
  if ("refused" in more) throw new Error(more.refused);
  expect([...more.removed].sort()).toEqual([...left].sort());
  expect([...more.left].sort()).toEqual(
    [join(references, "edited.md"), join(references, "notes.scratch")].sort(),
  );
  expect(readFileSync(join(references, "edited.md"), "utf8")).toBe("edited twice\n");
  // Outside a git repository the same leftovers are all left.
  const plain = { project: tempDir("crew-plain-"), home: tempDir("crew-home-") };
  expect("files" in installRuntime(copilot, "project", plain, root)).toBe(true);
  write(plain.project, ".agents/skills/crew-method/references/old.md", "old\n");
  write(plain.project, ".github/agents/crew-retired.agent.md", "retired\n");
  const again = installRuntime(copilot, "project", plain, root);
  if ("refused" in again) throw new Error(again.refused);
  expect(again.removed).toEqual([]);
  expect([...again.left].sort()).toEqual(
    [
      join(plain.project, ".agents", "skills", "crew-method", "references", "old.md"),
      join(plain.project, ".github", "agents", "crew-retired.agent.md"),
    ].sort(),
  );
  // User scope: a skill leftover goes, an agent leftover stays and is named.
  const home = tempDir("crew-home-");
  const userDirs = { project: tempDir("crew-project-"), home };
  expect("files" in installRuntime(copilot, "user", userDirs, root)).toBe(true);
  write(home, ".agents/skills/crew-method/old.md", "old\n");
  write(home, ".copilot/agents/crew-mine.agent.md", "mine\n");
  const user = installRuntime(copilot, "user", userDirs, root);
  if ("refused" in user) throw new Error(user.refused);
  expect(existsSync(join(home, ".agents", "skills", "crew-method", "old.md"))).toBe(false);
  expect(user.removed).toEqual([join(home, ".agents", "skills", "crew-method", "old.md")]);
  expect(existsSync(join(home, ".copilot", "agents", "crew-mine.agent.md"))).toBe(true);
  expect(user.left).toEqual([join(home, ".copilot", "agents", "crew-mine.agent.md")]);
});

test.skipIf(process.getuid?.() === 0)(
  "2026-11-08-002 AC-18 (write order): a copy that fails leaves the configuration as it was",
  () => {
    const root = fakeRoot();
    const unreadable = join(root, "skills", "crew", "references", "a.md");
    chmodSync(unreadable, 0o000);
    try {
      // A first install: the configuration is never written.
      const fresh = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
      expect(() => installRuntime(RUNTIMES.copilot, "project", fresh, root)).toThrow(InstallFailed);
      try {
        installRuntime(RUNTIMES.copilot, "project", fresh, root);
      } catch (error) {
        expect((error as InstallFailed).written).toBeGreaterThan(0);
      }
      expect(existsSync(join(fresh.project, ".github", "hooks", "crew.json"))).toBe(false);
      // A second install from another root: the configuration keeps its earlier bytes.
      const good = fakeRoot();
      const project = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
      expect("files" in installRuntime(RUNTIMES.copilot, "project", project, good)).toBe(true);
      const config = join(project.project, ".github", "hooks", "crew.json");
      const before = readFileSync(config, "utf8");
      expect(() => installRuntime(RUNTIMES.copilot, "project", project, root)).toThrow(
        InstallFailed,
      );
      expect(readFileSync(config, "utf8")).toBe(before);
    } finally {
      chmodSync(unreadable, 0o644);
    }
  },
);

test("2026-11-08-002 AC-28: an unchanged configuration is not rewritten", () => {
  const root = fakeRoot();
  const dirs = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
  const first = installRuntime(RUNTIMES.cursor, "project", dirs, root);
  if ("refused" in first) throw new Error(first.refused);
  expect(first.configWritten).toBe(true);
  const config = join(dirs.project, ".cursor", "hooks.json");
  const mtime = statSync(config).mtimeMs;
  const second = installRuntime(RUNTIMES.cursor, "project", dirs, root);
  if ("refused" in second) throw new Error(second.refused);
  expect(second.configWritten).toBe(false);
  expect(statSync(config).mtimeMs).toBe(mtime);
  expect(second.files).not.toContain(config);
  // A person's own entry added by hand stays, and the file is still not rewritten.
  const parsed = JSON.parse(readFileSync(config, "utf8")) as { hooks: Record<string, unknown[]> };
  parsed.hooks.stop = [{ command: "./mine.sh" }, ...(parsed.hooks.stop ?? [])];
  writeFileSync(config, `${JSON.stringify(parsed, null, 2)}\n`);
  const withMine = statSync(config).mtimeMs;
  const third = installRuntime(RUNTIMES.cursor, "project", dirs, root);
  if ("refused" in third) throw new Error(third.refused);
  expect(third.configWritten).toBe(false);
  expect(statSync(config).mtimeMs).toBe(withMine);
  expect((JSON.parse(readFileSync(config, "utf8")) as typeof parsed).hooks.stop?.[0]).toEqual({
    command: "./mine.sh",
  });
  // A crew entry changed by hand: written again, the entry restored.
  const edited = JSON.parse(readFileSync(config, "utf8")) as {
    hooks: Record<string, { command?: string; timeout?: number }[]>;
  };
  const crewStop = edited.hooks.stop?.find((e) => e.command?.includes("crew.mjs"));
  if (!crewStop) throw new Error("no crew stop entry");
  crewStop.timeout = 99;
  writeFileSync(config, `${JSON.stringify(edited, null, 2)}\n`);
  const fourth = installRuntime(RUNTIMES.cursor, "project", dirs, root);
  if ("refused" in fourth) throw new Error(fourth.refused);
  expect(fourth.configWritten).toBe(true);
  const restored = JSON.parse(readFileSync(config, "utf8")) as typeof edited;
  expect(restored.hooks.stop?.find((e) => e.command?.includes("crew.mjs"))?.timeout).toBe(10);
  // OpenCode's file, compared by its text.
  const oc = installRuntime(RUNTIMES.opencode, "project", dirs, root);
  if ("refused" in oc) throw new Error(oc.refused);
  const plugin = join(dirs.project, ".opencode", "plugins", "wizardingcode-crew.js");
  const ocTime = statSync(plugin).mtimeMs;
  const ocAgain = installRuntime(RUNTIMES.opencode, "project", dirs, root);
  if ("refused" in ocAgain) throw new Error(ocAgain.refused);
  expect(ocAgain.configWritten).toBe(false);
  expect(statSync(plugin).mtimeMs).toBe(ocTime);
});

test("2026-11-08-002 AC-23: a user-scope install through a linked home folder", () => {
  const root = fakeRoot();
  const home = tempDir("crew-home-");
  const elsewhere = tempDir("crew-dotfiles-");
  symlinkSync(elsewhere, join(home, ".agents"));
  const done = installRuntime(RUNTIMES.copilot, "user", { project: tempDir(), home }, root);
  expect("refused" in done).toBe(false);
  expect(existsSync(join(elsewhere, "skills", "crew-method", "SKILL.md"))).toBe(true);
});

test("2026-11-08-002 AC-9: the check sees leftovers and links, and not a left user agent", () => {
  const root = fakeRoot();
  const dirs = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.copilot, "project", dirs, root)).toBe(true);
  const extra = join(dirs.project, ".agents", "skills", "crew-method", "extra.md");
  writeFileSync(extra, "extra\n");
  let checked = checkRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect(checked.parts.skill).toEqual({ state: "stale", differ: 1 });
  expect(checked.ok).toBe(false);
  rmSync(extra);
  const outside = join(tempDir("crew-outside-"), "o.md");
  writeFileSync(outside, "o\n");
  symlinkSync(outside, extra);
  checked = checkRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect(checked.parts.skill.state).toBe("stale");
  rmSync(extra);
  symlinkSync(join(tempDir("crew-gone-"), "nowhere.md"), extra);
  checked = checkRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect(checked.parts.skill.state).toBe("stale");
  rmSync(extra);
  expect(checkRuntime(RUNTIMES.copilot, "project", dirs, root).ok).toBe(true);
  const agents = join(dirs.project, ".github", "agents");
  writeFileSync(join(agents, "crew-gone.agent.md"), "gone\n");
  checked = checkRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect(checked.parts.agents).toEqual({ state: "stale", differ: 1 });
  rmSync(join(agents, "crew-gone.agent.md"));
  writeFileSync(join(agents, "mine.agent.md"), "mine\n");
  checked = checkRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect(checked.parts.agents).toEqual({ state: "ok", differ: 0 });
  expect(checked.ok).toBe(true);
  // User scope: an agent the install leaves never fails the check.
  const home = tempDir("crew-home-");
  const userDirs = { project: tempDir("crew-project-"), home };
  expect("files" in installRuntime(RUNTIMES.copilot, "user", userDirs, root)).toBe(true);
  write(home, ".copilot/agents/crew-mine.agent.md", "mine\n");
  expect("files" in installRuntime(RUNTIMES.copilot, "user", userDirs, root)).toBe(true);
  expect(checkRuntime(RUNTIMES.copilot, "user", userDirs, root).ok).toBe(true);
  // Folder names that read like a failed line never make the check fail: the parts are data.
  const odd = join(tempDir("crew-odd-"), "missing-docs", "failed-build");
  mkdirSync(odd, { recursive: true });
  const oddDirs = { project: odd, home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.copilot, "project", oddDirs, root)).toBe(true);
  const oddCheck = checkRuntime(RUNTIMES.copilot, "project", oddDirs, root);
  expect(oddCheck.ok, oddCheck.lines.join("\n")).toBe(true);
  expect(oddCheck.problems).toEqual([]);
});

test("2026-11-08-002 AC-19: the check compares the configuration", () => {
  const root = fakeRoot();
  const dirs = { project: tempDir("crew-project-"), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.cursor, "project", dirs, root)).toBe(true);
  const config = join(dirs.project, ".cursor", "hooks.json");
  const parsed = JSON.parse(readFileSync(config, "utf8")) as {
    hooks: Record<string, { command?: string; timeout?: number }[]>;
  };
  const crewStop = parsed.hooks.stop?.find((e) => e.command?.includes("crew.mjs"));
  if (!crewStop) throw new Error("no crew stop entry");
  crewStop.timeout = 99;
  writeFileSync(config, `${JSON.stringify(parsed, null, 2)}\n`);
  let checked = checkRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(checked.parts.config).toEqual({ state: "stale", differ: 1 });
  expect(checked.ok).toBe(false);
  expect(
    checked.lines.indexOf("config: stale (differs from what crew runtime install writes)"),
  ).toBe(checked.lines.indexOf(`config: ${config}`) + 1);
  expect("files" in installRuntime(RUNTIMES.cursor, "project", dirs, root)).toBe(true);
  checked = checkRuntime(RUNTIMES.cursor, "project", dirs, root);
  expect(checked.ok, checked.lines.join("\n")).toBe(true);
  // The same value, another layout: not stale.
  writeFileSync(config, `${JSON.stringify(JSON.parse(readFileSync(config, "utf8")), null, 4)}\n`);
  expect(checkRuntime(RUNTIMES.cursor, "project", dirs, root).ok).toBe(true);
  // A person's own entry beside crew's, installed again: ok.
  const withMine = JSON.parse(readFileSync(config, "utf8")) as typeof parsed;
  withMine.hooks.stop = [{ command: "./mine.sh" }, ...(withMine.hooks.stop ?? [])];
  writeFileSync(config, `${JSON.stringify(withMine, null, 2)}\n`);
  expect("files" in installRuntime(RUNTIMES.cursor, "project", dirs, root)).toBe(true);
  expect(checkRuntime(RUNTIMES.cursor, "project", dirs, root).ok).toBe(true);
  // OpenCode's plugin file, compared by its text.
  expect("files" in installRuntime(RUNTIMES.opencode, "project", dirs, root)).toBe(true);
  const plugin = join(dirs.project, ".opencode", "plugins", "wizardingcode-crew.js");
  writeFileSync(plugin, `${readFileSync(plugin, "utf8")} `);
  expect(checkRuntime(RUNTIMES.opencode, "project", dirs, root).parts.config.state).toBe("stale");
});

test("2026-11-08-002 AC-13 (install): crew runtime install refuses a link at project scope", () => {
  const root = fakeRoot();
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.copilot, "project", dirs, root)).toBe(true);
  const references = join(dirs.project, ".agents", "skills", "crew-method", "references");
  rmSync(references, { recursive: true });
  const outside = tempDir("crew-outside-");
  writeFileSync(join(outside, "keep.md"), "keep\n");
  symlinkSync(outside, references);
  const before = hashesBelow(dirs.project);
  const refused = installRuntime(RUNTIMES.copilot, "project", dirs, root);
  expect("refused" in refused).toBe(true);
  if ("refused" in refused)
    expect(refused.refused).toContain(".agents/skills/crew-method/references is a symbolic link");
  expect(readFileSync(join(outside, "keep.md"), "utf8")).toBe("keep\n");
  expect(hashesBelow(dirs.project)).toEqual(before);
});

// Item 2026-11-09-001, Task 4: the link check's resolver and crew runtime check's quoted lines (AC-15, AC-18).

test("2026-11-09-001 AC-15: an entry that resolves outside the project is refused, and the install refuses each link case", () => {
  const root = fakeRoot();
  // The resolver seam: no link among the parents, and one entry's real path outside the project.
  const seam = gitFixture(RUNTIMES.copilot, root);
  expect(adapterLinkProblem(RUNTIMES.copilot, seam.dirs, root)).toBeNull();
  expect(
    adapterLinkProblem(RUNTIMES.copilot, seam.dirs, root, (path) =>
      path.endsWith("/crew-method/SKILL.md") ? "/elsewhere/SKILL.md" : realpathSync(path),
    ),
  ).toBe(".agents/skills/crew-method/SKILL.md leaves the project");
  // Each case on a fresh installed project: refused with its text, nothing written, the target kept.
  const refuses = (text: string, make: (project: string, outside: string) => void) => {
    const { project, dirs } = gitFixture(RUNTIMES.copilot, root);
    const outside = tempDir("crew-outside-");
    make(project, outside);
    const before = hashesBelow(project);
    const outsideBefore = hashesBelow(outside);
    const refused = installRuntime(RUNTIMES.copilot, "project", dirs, root);
    expect("refused" in refused, text).toBe(true);
    if ("refused" in refused) expect(refused.refused).toContain(text);
    expect(hashesBelow(project), text).toEqual(before);
    expect(hashesBelow(outside), text).toEqual(outsideBefore);
  };
  /** The entry replaced by a link to a copy of itself outside the project. */
  const linked = (rel: string) => (project: string, outside: string) => {
    const copy = join(outside, "copy");
    writeFileSync(copy, readFileSync(join(project, rel)));
    rmSync(join(project, rel));
    symlinkSync(copy, join(project, rel));
  };
  const agent = ".github/agents/crew-tech-lead.agent.md";
  refuses(".github/hooks/crew.json is a symbolic link", linked(".github/hooks/crew.json"));
  refuses(
    ".agents/skills/crew-method/SKILL.md is a symbolic link",
    linked(".agents/skills/crew-method/SKILL.md"),
  );
  refuses(`${agent} is a symbolic link`, linked(agent));
  refuses(".agents is a symbolic link", (project, outside) => {
    renameSync(join(project, ".agents"), join(outside, "agents"));
    symlinkSync(join(outside, "agents"), join(project, ".agents"));
  });
  refuses(`${agent} is not a file`, (project) => {
    rmSync(join(project, agent));
    mkdirSync(join(project, agent));
  });
});

test("2026-11-09-001 AC-18: crew runtime check prints the root and the configuration's path quoted", () => {
  const root = fakeRoot();
  const clean = (lines: string[]) => {
    for (const line of lines) {
      expect(line).not.toContain("\x1b");
      expect(line).not.toContain("\n");
      expect(line).not.toContain("‮");
    }
  };
  // A root with an escape sequence and 300 characters more, named by a configuration written by hand.
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  const escRoot = `/tmp/y\x1b[2J${"y".repeat(300)}`;
  write(
    dirs.project,
    ".cursor/hooks.json",
    `{"version":1,"hooks":{"stop":[{"command":"node ${escRoot}/dist/crew.mjs hook stop --runtime cursor"}]}}\n`,
  );
  const cursor = checkRuntime(RUNTIMES.cursor, "project", dirs, root).lines;
  clean(cursor);
  const missing = " missing dist/crew.mjs";
  const rootLine = cursor.find((l) => l.startsWith("root: ")) ?? "";
  expect(rootLine.endsWith(missing)).toBe(true);
  expect(rootLine.slice("root: ".length, -missing.length).length).toBeLessThanOrEqual(200);
  // A bidi-override character in the root.
  write(
    dirs.project,
    ".gemini/settings.json",
    JSON.stringify({
      hooks: {
        Stop: [
          {
            hooks: [
              {
                type: "command",
                command: "node /tmp/‮z/dist/crew.mjs hook stop --runtime gemini",
              },
            ],
          },
        ],
      },
    }),
  );
  const gemini = checkRuntime(RUNTIMES.gemini, "project", dirs, root).lines;
  clean(gemini);
  expect(gemini.some((l) => l.startsWith("root: /tmp/"))).toBe(true);
  // A project folder whose parent's name holds a newline and an escape sequence.
  const hostile = join(realpathSync(tempDir("crew-evil-")), "evil\n\x1b[2J", "project");
  mkdirSync(hostile, { recursive: true });
  const hostileDirs = { project: hostile, home: tempDir("crew-home-") };
  const done = installRuntime(RUNTIMES.copilot, "project", hostileDirs, root);
  if ("refused" in done) throw new Error(done.refused);
  const installed = checkRuntime(RUNTIMES.copilot, "project", hostileDirs, root).lines;
  clean(installed);
  expect(installed.some((l) => l.startsWith("config: "))).toBe(true);
  expect(installed.some((l) => l.startsWith("root: ") && l.endsWith(" ok"))).toBe(true);
  // A configuration that is absent, in the same folder.
  const absent = checkRuntime(RUNTIMES.codex, "project", hostileDirs, root).lines;
  clean(absent);
  expect(absent.some((l) => l.startsWith("missing: "))).toBe(true);
  // A configuration that holds no crew hook, in the same folder.
  write(hostile, ".codex/hooks.json", "{}\n");
  const hookless = checkRuntime(RUNTIMES.codex, "project", hostileDirs, root).lines;
  clean(hookless);
  expect(hookless.some((l) => l.endsWith(" holds no crew hook"))).toBe(true);
  // A configuration the install would refuse (its closing brace cut), in the same folder: the
  // refusal names the path.
  const copilotConfig = join(hostile, ".github", "hooks", "crew.json");
  writeFileSync(copilotConfig, readFileSync(copilotConfig, "utf8").trimEnd().replace(/\}$/, ""));
  const refusedLines = checkRuntime(RUNTIMES.copilot, "project", hostileDirs, root).lines;
  clean(refusedLines);
  expect(refusedLines.some((l) => l.startsWith("config: stale ("))).toBe(true);
  // A root that holds a bundle and whose path holds a newline, an escape sequence and a bidi
  // override, named by OpenCode's plugin file (the one configuration whose root is a JSON string,
  // so a newline survives in it): the check reaches the root's `ok` line.
  const hostileRoot = join(realpathSync(tempDir("crew-evil-root-")), "evil\n\x1b[2J\u202eroot");
  cpSync(root, hostileRoot, { recursive: true });
  const opencodeDirs = {
    project: realpathSync(tempDir("crew-project-")),
    home: tempDir("crew-home-"),
  };
  const viaHostile = installRuntime(RUNTIMES.opencode, "project", opencodeDirs, hostileRoot);
  if ("refused" in viaHostile) throw new Error(viaHostile.refused);
  const opencode = checkRuntime(RUNTIMES.opencode, "project", opencodeDirs, root).lines;
  clean(opencode);
  const okLine = opencode.find((l) => l.startsWith("root: ") && l.endsWith(" ok")) ?? "";
  expect(okLine).toContain("evil");
});

// Item 2026-12-17-004: on OpenCode 2 the plugin files a role's answer when its child session ends.

test("2026-12-17-004 AC-1: the OpenCode reader passes a subagent-stop payload's agent, role and answer, and the table names the child session's end as the event", () => {
  expect(RUNTIMES.opencode.events["subagent-stop"]).toBe("session.execution.succeeded");
  expect(RUNTIMES.opencode.samples["subagent-stop"]).toEqual(fixture("opencode", "subagent-stop"));
  expect(read("opencode", "subagent-stop")).toEqual({
    session_id: "ses_01",
    cwd: "/repo",
    agent_id: "ses_02",
    agent_type: `${PREFIX}review-security`,
    last_assistant_message: fixture("opencode", "subagent-stop").last_assistant_message as string,
    stop_hook_active: false,
  });
  // A later end of the same child, and a name that is no role's, kept as it came.
  const later = RUNTIMES.opencode.readPayload(
    "subagent-stop",
    { session_id: "p", agent_id: "c", agent_type: "explore", stop_hook_active: true },
    "/x",
  );
  expect(later).toEqual({
    session_id: "p",
    cwd: "/x",
    agent_id: "c",
    agent_type: "explore",
    stop_hook_active: true,
  });
});

type PluginExec = (
  root: string,
  event: string,
  payload: unknown,
  cwd: string,
  bound?: number,
) => Promise<string>;
type PluginSeams = { pause?: (ms: number) => Promise<void>; bounds?: Record<string, number> };
type PluginModule = {
  default: {
    setup: (
      ctx: unknown,
      exec?: PluginExec,
      root?: string,
      seams?: PluginSeams,
    ) => Promise<() => void>;
  };
};
const loadPlugin = async (root: string): Promise<PluginModule> => {
  const dir = tempDir("opencode-plugin-v2-");
  const file = join(dir, "wizardingcode-crew.mjs");
  writeFileSync(file, opencodePlugin(root, TIMEOUTS));
  return isolated((await import(pathToFileURL(file).href)) as PluginModule);
};
/** An OpenCode 2 context as 2.6.1 showed it (item 2026-12-17-003, probe C): each list of `rounds` is one subscription's events. */
const v2Context = (
  directory: string,
  rounds: unknown[][],
  sessions: Record<string, { info?: unknown; messages?: unknown }> = {},
) => {
  const subscribed: { types?: string[]; signal?: AbortSignal }[] = [];
  const gets: string[] = [];
  const pauses: number[] = [];
  let finish: () => void = () => {};
  const done = new Promise<void>((r) => {
    finish = r;
  });
  const never = new Promise<void>(() => {});
  return {
    subscribed,
    gets,
    pauses,
    done,
    // The pause between two subscriptions: recorded, and never over once the rounds are spent.
    pause: (ms: number) => {
      pauses.push(ms);
      if (subscribed.length < rounds.length) return Promise.resolve();
      finish();
      return never;
    },
    ctx: {
      location: { directory },
      tool: { hook: async () => ({ dispose: async () => {} }) },
      event: {
        subscribe(options: { types?: string[]; signal?: AbortSignal }) {
          const round = rounds[subscribed.length] ?? [];
          subscribed.push(options);
          return (async function* () {
            for (const event of round) {
              if (event instanceof Error) throw event;
              yield event;
            }
          })();
        },
      },
      session: {
        hook: async () => ({ dispose: async () => {} }),
        get: async ({ sessionID }: { sessionID: string }) => {
          gets.push(sessionID);
          const info = sessions[sessionID]?.info;
          if (info === undefined) throw new Error("no such session");
          return info;
        },
        context: async ({ sessionID }: { sessionID: string }) => {
          const messages = sessions[sessionID]?.messages;
          if (messages === undefined) throw new Error("no context");
          return messages;
        },
      },
    },
  };
};
const createdAt = (
  directory: string,
  sessionID: string,
  child?: { parent: string; agent: string },
) => ({
  type: "session.created",
  location: { directory },
  data: {
    sessionID,
    location: { directory },
    ...(child ? { parentID: child.parent, agent: child.agent } : {}),
  },
});
const ended = (sessionID: string) => ({
  type: "session.execution.succeeded",
  data: { sessionID },
});
const said = (...texts: string[]) => [
  { type: "user", content: [{ type: "text", text: "the task" }] },
  ...texts.map((text) => ({ type: "assistant", content: [{ type: "text", text }] })),
  { type: "assistant", content: [{ type: "tool", name: "shell" }] },
  { type: "idle" },
];
/** Waits for the plugin to have spent its subscriptions (or half a second, where it never asks to pause), then for what it started. */
const settle = async (c: { done: Promise<void> }) => {
  await Promise.race([c.done, new Promise((r) => setTimeout(r, 500))]);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
};
type PluginCall = { event: string; payload: unknown; cwd: string };
const recording = (calls: PluginCall[], fails?: (event: string) => boolean): PluginExec => {
  return async (_root, event, payload, cwd) => {
    calls.push({ event, payload, cwd });
    if (fails?.(event)) throw new Error("spawn failed");
    return "{}";
  };
};
const stops = (calls: PluginCall[]) => calls.filter((c) => c.event === "subagent-stop");

test("2026-12-17-004 AC-2: the OpenCode 2 plugin runs subagent-stop at the end of a crew role's child session, with the parent's id, the child's id, the agent's name and its last text", async () => {
  const mod = await loadPlugin("/opt/crew");
  const calls: PluginCall[] = [];
  const c = v2Context(
    "/work/dir",
    [
      [
        createdAt("/work/dir", "ses_parent"),
        createdAt("/work/dir", "ses_child", { parent: "ses_parent", agent: "crew-researcher" }),
        ended("ses_child"),
        ended("ses_child"),
      ],
    ],
    { ses_child: { messages: said("a first note", "the answer") } },
  );
  await mod.default.setup(c.ctx, recording(calls), "/opt/crew", { pause: c.pause });
  await settle(c);
  const payload = (active: boolean) => ({
    session_id: "ses_parent",
    cwd: "/work/dir",
    agent_id: "ses_child",
    agent_type: "crew-researcher",
    last_assistant_message: "the answer",
    stop_hook_active: active,
  });
  // The first end, then a later one marked as such; each at the plugin's own directory.
  expect(stops(calls)).toEqual([
    { event: "subagent-stop", payload: payload(false), cwd: "/work/dir" },
    { event: "subagent-stop", payload: payload(true), cwd: "/work/dir" },
  ]);
  // The child was seen created, so its session is never asked for.
  expect(c.gets).toEqual([]);
  // The plugin's payload through the reader is the engine's.
  expect(RUNTIMES.opencode.readPayload("subagent-stop", payload(false), "/x")).toEqual({
    ...payload(false),
    agent_type: `${PREFIX}researcher`,
  });
});

test("2026-12-17-004 AC-3: the OpenCode 2 plugin runs no subagent-stop for a top-level session, another agent's child, another directory's or a child with no text, reads a child it never saw created, and a failing call stops no later event", async () => {
  const mod = await loadPlugin("/opt/crew");
  const calls: PluginCall[] = [];
  const role = { parentID: "ses_parent", agent: "crew-judge" };
  const c = v2Context(
    "/work/dir",
    [
      [
        createdAt("/work/dir", "ses_parent"),
        createdAt("/work/dir", "ses_explore", { parent: "ses_parent", agent: "explore" }),
        createdAt("/work/dir", "ses_silent", { parent: "ses_parent", agent: "crew-judge" }),
        createdAt("/work/dir", "ses_broken", { parent: "ses_parent", agent: "crew-judge" }),
        ended("ses_parent"),
        ended("ses_explore"),
        ended("ses_silent"),
        ended("ses_broken"),
        ended("ses_unknown"),
        ended("ses_elsewhere"),
        ended("ses_top"),
        { type: "session.execution.succeeded" },
        ended("ses_resumed"),
        ended("ses_resumed"),
        ended("ses_top"),
      ],
    ],
    {
      ses_parent: { messages: said("done") },
      ses_explore: { messages: said("found it") },
      // No assistant text at all, and a context that cannot be read.
      ses_silent: { messages: [{ type: "user", content: [] }, { type: "idle" }] },
      ses_broken: {},
      ses_elsewhere: {
        info: { location: { directory: "/another/project" }, ...role },
        messages: said("not ours"),
      },
      ses_top: { info: { location: { directory: "/work/dir" } }, messages: said("done") },
      ses_resumed: {
        info: { location: { directory: "/work/dir" }, ...role },
        messages: said("the ruling"),
      },
    },
  );
  await mod.default.setup(c.ctx, recording(calls), "/opt/crew", { pause: c.pause });
  await settle(c);
  expect(stops(calls).map((x) => x.payload)).toEqual([
    {
      session_id: "ses_parent",
      cwd: "/work/dir",
      agent_id: "ses_resumed",
      agent_type: "crew-judge",
      last_assistant_message: "the ruling",
      stop_hook_active: false,
    },
    {
      session_id: "ses_parent",
      cwd: "/work/dir",
      agent_id: "ses_resumed",
      agent_type: "crew-judge",
      last_assistant_message: "the ruling",
      stop_hook_active: true,
    },
  ]);
  // A session the plugin never saw created is asked for once, whatever it turns out to be.
  expect(c.gets).toEqual(["ses_unknown", "ses_elsewhere", "ses_top", "ses_resumed"]);
  // A hook that cannot run holds nothing, and the next child is still filed.
  const failing: PluginCall[] = [];
  const f = v2Context(
    "/work/dir",
    [
      [
        createdAt("/work/dir", "ses_a", { parent: "ses_parent", agent: "crew-judge" }),
        createdAt("/work/dir", "ses_b", { parent: "ses_parent", agent: "crew-researcher" }),
        ended("ses_a"),
        ended("ses_b"),
      ],
    ],
    { ses_a: { messages: said("a") }, ses_b: { messages: said("b") } },
  );
  await mod.default.setup(
    f.ctx,
    recording(failing, () => true),
    "/opt/crew",
    { pause: f.pause },
  );
  await settle(f);
  expect(stops(failing).map((x) => (x.payload as { agent_id: string }).agent_id)).toEqual([
    "ses_a",
    "ses_b",
  ]);
});

test("2026-12-17-004 AC-4: the OpenCode 2 plugin subscribes again after the stream ends or fails, until its cleanup runs, and starts no session from its creation", async () => {
  const mod = await loadPlugin("/opt/crew");
  const calls: PluginCall[] = [];
  const c = v2Context(
    "/work/dir",
    [
      [createdAt("/work/dir", "ses_01")],
      [new Error("the stream failed")],
      [createdAt("/work/dir", "ses_01"), createdAt("/work/dir", "ses_02")],
      [
        createdAt("/work/dir", "ses_child", { parent: "ses_01", agent: "crew-judge" }),
        ended("ses_child"),
      ],
    ],
    { ses_child: { messages: said("the ruling") } },
  );
  const cleanup = await mod.default.setup(c.ctx, recording(calls), "/opt/crew", { pause: c.pause });
  await settle(c);
  expect(c.subscribed).toHaveLength(4);
  for (const s of c.subscribed)
    expect(s.types).toEqual([
      "session.created",
      "session.deleted",
      "session.execution.started",
      "session.step.started",
      "session.compaction.started",
      "session.execution.succeeded",
      "session.execution.failed",
      "session.execution.interrupted",
    ]);
  // The start is the prompt hook's since item 2026-12-17-003: a creation starts nothing.
  expect(calls.filter((x) => x.event === "session-start")).toEqual([]);
  // The roles' filing works on a later subscription as on the first.
  expect(stops(calls)).toHaveLength(1);
  // The wait grows while nothing arrives and starts again once an event did.
  // (after the failed subscription, which carried no event, the wait is the doubled one).
  expect(c.pauses).toEqual([1000, 2000, 1000, 1000]);
  const quiet = v2Context("/work/dir", [[], [], [], [], [], [], [], []]);
  await mod.default.setup(quiet.ctx, recording([]), "/opt/crew", { pause: quiet.pause });
  await settle(quiet);
  expect(quiet.pauses).toEqual([1000, 2000, 4000, 8000, 16000, 30000, 30000, 30000]);
  // After the cleanup no subscription follows.
  const stopping = v2Context("/work/dir", [[], [], []]);
  let release: () => void = () => {};
  const held = new Promise<void>((r) => {
    release = r;
  });
  const off = await mod.default.setup(stopping.ctx, recording([]), "/opt/crew", {
    pause: () => held,
  });
  await new Promise((r) => setTimeout(r, 0));
  expect(stopping.subscribed).toHaveLength(1);
  off();
  release();
  await new Promise((r) => setTimeout(r, 0));
  expect(stopping.subscribed).toHaveLength(1);
  expect(stopping.subscribed[0]?.signal?.aborted).toBe(true);
  cleanup();
});

test("2026-12-17-004 AC-5: a child process the OpenCode plugin starts for a hook is killed at its bound, and the hook answers as one that could not run", async () => {
  // A bundle that never answers and never ends, which says its pid before it hangs.
  const root = tempDir("crew-root-hang-");
  mkdirSync(join(root, "dist"), { recursive: true });
  const pidFile = join(root, "pid");
  writeFileSync(
    join(root, "dist", "crew.mjs"),
    [
      'import { writeFileSync } from "node:fs";',
      `writeFileSync(${JSON.stringify(pidFile)}, String(process.pid));`,
      "setInterval(() => {}, 1000);",
    ].join("\n"),
  );
  const mod = await loadPlugin(root);
  const hooks: Record<string, (event: unknown) => Promise<unknown> | unknown> = {};
  const cleanup = await mod.default.setup(
    {
      location: { directory: root },
      tool: {
        hook: async (name: string, callback: (event: unknown) => unknown) => {
          hooks[name] = callback;
        },
      },
      event: { subscribe: () => (async function* () {})() },
      session: { hook: async () => {} },
    },
    undefined,
    root,
    { bounds: { "pre-tool-use": 1500 }, pause: () => new Promise<void>(() => {}) },
  );
  const started = Date.now();
  const hung = new Promise<string>((r) => setTimeout(() => r("still running"), 4000));
  const call = (async () =>
    hooks["execute.before"]?.({ tool: "shell", sessionID: "s", input: { command: "ls" } }))();
  expect(await Promise.race([call, hung])).toBeUndefined();
  expect(Date.now() - started).toBeGreaterThanOrEqual(1400);
  expect(Date.now() - started).toBeLessThan(10000);
  const pid = Number(readFileSync(pidFile, "utf8"));
  const alive = () => {
    try {
      process.kill(pid, 0);
      return true;
    } catch {
      return false;
    }
  };
  for (let i = 0; i < 50 && alive(); i++) await new Promise((r) => setTimeout(r, 20));
  expect(alive()).toBe(false);
  cleanup();
  // The bounds the plugin runs with when none is given are the engine's (item 2026-12-17-003).
  expect(opencodePlugin(root, TIMEOUTS)).toContain('"subagent-stop":10000');
});

test("2026-12-17-004 AC-7: OpenCode's line for the roles' answers says who files them, the same words in the table, the reference and the README", () => {
  const line =
    "the roles' answers filed: requested (the plugin files the answer when the stream delivers the end of the role's child session; the session files one the stream missed)";
  expect(guaranteeLines(RUNTIMES.opencode)).toContain(line);
  const repo = fileURLToPath(new URL("../../../", import.meta.url));
  const section = (path: string) => {
    const text = readFileSync(join(repo, path), "utf8");
    const from = text.indexOf("### OpenCode\n");
    expect(from, path).toBeGreaterThan(-1);
    const rest = text.slice(from + "### OpenCode\n".length);
    const end = rest.search(/\n#{2,3} /);
    return (end === -1 ? rest : rest.slice(0, end)).split("\n");
  };
  for (const path of ["README.md", "plugins/core/skills/crew/references/runtimes.md"])
    expect(section(path), path).toContain(`- ${line}`);
});

// Item 2026-12-17-003: the OpenCode 2 plugin wires the runtime's own hooks (the prompt hook, the
// hold at the turn's end, an ask as a form, the trace).

type Obj = Record<string, unknown>;
type OcExec = (
  root: string,
  event: string,
  payload: unknown,
  cwd: string,
  bound?: number,
) => Promise<string>;
type OcSeams = {
  pause?: (ms: number) => Promise<void>;
  tokensWait?: number;
  setTimer?: (run: () => void, ms: number) => unknown;
  clearTimer?: (timer: unknown) => void;
  bounds?: Record<string, number>;
  ctxWait?: number;
  formWait?: number;
  formPoll?: number;
  tracePath?: string;
};
type OcModule = {
  default: {
    id: string;
    setup: (ctx: unknown, exec?: OcExec, root?: string, seams?: OcSeams) => Promise<() => void>;
  };
};
const ocLoad = async (root = "/opt/crew"): Promise<OcModule> => {
  const dir = tempDir("opencode-plugin-003-");
  const file = join(dir, "wizardingcode-crew.mjs");
  writeFileSync(file, opencodePlugin(root, TIMEOUTS));
  return isolated((await import(pathToFileURL(file).href)) as OcModule);
};
/** The context of a session at its first prompt: no assistant message yet. */
const NEW = [{ type: "user", content: [{ type: "text", text: "the task" }] }];
const tick = (ms = 25) => new Promise<void>((r) => setTimeout(r, ms));
const untilTrue = async (what: () => boolean, ms = 2000) => {
  const from = Date.now();
  while (!what() && Date.now() - from < ms) await tick(5);
  expect(what()).toBe(true);
};
/** How many children the fixture lists on a page. */
const LIST_PAGE = 2;
/** An OpenCode 2 context in the shapes 2.6.1 showed (the item's probes): every call recorded, each able to fail or never settle, the stream fed while the plugin runs. */
const oc = (
  directory: string,
  sessions: Record<string, { info?: unknown; messages?: unknown }> = {},
) => {
  const hooks: Record<string, (event: unknown) => unknown> = {};
  const calls: { name: string; args: Obj }[] = [];
  const fail: Record<string, boolean | "hang"> = {};
  const subscribed: { types?: string[]; signal?: AbortSignal }[] = [];
  const queue: unknown[] = [];
  let wake: () => void = () => {};
  // The stream's generation: a subscription ends when it changes (item 2026-12-18-002).
  let epoch = 0;
  // What form.get answers, one state per read, the last one for every read after it.
  const formStates: unknown[] = [{ status: "pending" }];
  const op = async <T>(name: string, args: Obj, result: () => T): Promise<T> => {
    calls.push({ name, args });
    if (fail[name] === "hang") return new Promise<T>(() => {});
    if (fail[name]) throw new Error(`${name} failed`);
    return result();
  };
  const session = {
    hook: async (name: string, callback: (event: unknown) => unknown) => {
      hooks[name] = callback;
      return { dispose: async () => {} };
    },
    get: (args: { sessionID: string }) =>
      op("session.get", args, () => {
        const info = sessions[args.sessionID]?.info;
        if (info === undefined) throw new Error("no such session");
        return info;
      }),
    context: (args: { sessionID: string }) =>
      op("session.context", args, () => {
        const messages = sessions[args.sessionID]?.messages;
        if (messages === undefined) throw new Error("no context");
        return messages;
      }),
    synthetic: (args: Obj) => op("session.synthetic", args, () => ({ type: "synthetic" })),
    // The children of a session, as the plugin's context of 2.6.1 lists them (probed on
    // 2026-12-22): a page of `data` and a `cursor` whose `next` asks for the page after it.
    list: (args: { parentID?: string; cursor?: string }) =>
      op("session.list", args, () => {
        const all = Object.entries(sessions)
          .filter(([, v]) => (v.info as Obj | undefined)?.parentID === args.parentID)
          .map(([id, v]) => ({ id, ...(v.info as Obj) }));
        const from = Number(args.cursor ?? 0);
        const data = all.slice(from, from + LIST_PAGE);
        return {
          data,
          cursor: { previous: null, next: data.length ? String(from + LIST_PAGE) : null },
        };
      }),
    instructions: {
      entry: {
        put: (args: Obj) => op("session.instructions.entry.put", args, () => undefined),
        remove: (args: Obj) => op("session.instructions.entry.remove", args, () => undefined),
      },
    },
    form: {
      create: (args: Obj) => op("session.form.create", args, () => ({ id: "frm_1" })),
      get: (args: Obj) =>
        op("session.form.get", args, () => ({
          id: "frm_1",
          state: formStates.length > 1 ? formStates.shift() : formStates[0],
        })),
      cancel: (args: Obj) => op("session.form.cancel", args, () => undefined),
    },
  };
  return {
    hooks,
    calls,
    fail,
    subscribed,
    formStates,
    named: (name: string) => calls.filter((c) => c.name === name).map((c) => c.args),
    push: (...events: unknown[]) => {
      queue.push(...events);
      wake();
    },
    /** The stream ends: the plugin's subscription returns, and it subscribes again. */
    endStream: () => {
      epoch += 1;
      wake();
    },
    prompt: (sessionID: string) => (async () => hooks.prompt?.({ sessionID }))(),
    before: (event: Obj) => (async () => hooks["execute.before"]?.(event))(),
    after: (event: Obj) => (async () => hooks["execute.after"]?.(event))(),
    ctx: {
      location: { directory },
      tool: {
        hook: async (name: string, callback: (event: unknown) => unknown) => {
          hooks[name] = callback;
          return { dispose: async () => {} };
        },
      },
      event: {
        subscribe(options: { types?: string[]; signal?: AbortSignal }) {
          subscribed.push(options);
          options.signal?.addEventListener("abort", () => wake());
          const mine = epoch;
          return (async function* () {
            while (!options.signal?.aborted && mine === epoch) {
              while (queue.length && mine === epoch) yield queue.shift();
              if (mine !== epoch) return;
              await new Promise<void>((r) => {
                wake = r;
              });
            }
          })();
        },
      },
      session,
    },
  };
};
const TOP = (directory: string) => ({ agent: "build", location: { directory } });
type OcCall = { event: string; payload: Obj; bound?: number };
/** A runner that records each hook and answers what `answers` gives for the event: a text, a list spent one per call (the last kept), an error, or a function. */
const ocExec = (
  runs: OcCall[],
  answers: Record<string, unknown> = {},
  gate?: Record<string, Promise<void>>,
): OcExec => {
  return async (_root, event, payload, _cwd, bound) => {
    runs.push({ event, payload: payload as Obj, bound });
    if (gate?.[event]) await gate[event];
    let answer = answers[event];
    if (Array.isArray(answer)) answer = answer.length > 1 ? answer.shift() : answer[0];
    if (answer instanceof Error) throw answer;
    if (answer === undefined) return "{}";
    return typeof answer === "string" ? answer : JSON.stringify(answer);
  };
};
const withContext = (text: string) => ({
  hookSpecificOutput: { hookEventName: "X", additionalContext: text },
});
const OC_BLOCK = { decision: "block", reason: "Crew: not proven" };
const OC_ASK = {
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "ask",
    permissionDecisionReason: "Crew: this decision is the person's",
  },
};
const ocTrace = () => join(tempDir("opencode-trace-"), "crew-opencode", "trace.log");
const traced = (path: string): Obj[] =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as Obj)
    : [];
const ocEnded = (sessionID: string, how = "succeeded", reason?: string) => ({
  type: `session.execution.${how}`,
  data: { sessionID, ...(reason ? { reason } : {}) },
});
const fastPause = () => tick(1);
const ocSetup = async (
  c: ReturnType<typeof oc>,
  runs: OcCall[],
  answers: Record<string, unknown> = {},
  seams: OcSeams = {},
  gate?: Record<string, Promise<void>>,
) => {
  const mod = await ocLoad();
  const path = seams.tracePath ?? ocTrace();
  const cleanup = await mod.default.setup(c.ctx, ocExec(runs, answers, gate), "/opt/crew", {
    pause: fastPause,
    ctxWait: 40,
    formWait: 300,
    formPoll: 2,
    tracePath: path,
    ...seams,
  });
  return { cleanup, path };
};

test("2026-12-17-003 AC-1: the OpenCode plugin's default export has id and setup alone, and its text names no server entry and no V1 hook", async () => {
  const text = opencodePlugin("/opt/crew", TIMEOUTS);
  expect(text).not.toContain("server(");
  expect(text).not.toContain("tool.execute.before");
  expect(text).not.toContain("tool.execute.after");
  const mod = await ocLoad();
  expect(Object.keys(mod)).toEqual(["default"]);
  expect(Object.keys(mod.default).sort()).toEqual(["id", "setup"]);
  expect(mod.default.id).toBe("wizardingcode-crew");
});

test("2026-12-17-003 AC-48: the OpenCode plugin hands its runner each event's bound from the engine's TIMEOUTS, and its text holds no other bound of a child process", async () => {
  const text = opencodePlugin("/opt/crew", TIMEOUTS);
  const literal = /const BOUNDS = (\{[^;]+\});/.exec(text)?.[1];
  expect(literal).toBeDefined();
  expect(JSON.parse(literal ?? "{}")).toEqual(
    Object.fromEntries(ENGINE_EVENTS.map((e) => [e, TIMEOUTS[e] * 1000])),
  );
  expect(text).not.toContain("BOUND_MS");
  // Other timeouts reach the text as given: the bounds are generated, never written twice.
  expect(opencodePlugin("/opt/crew", { ...TIMEOUTS, stop: 77 })).toContain('"stop":77000');
  const c = oc("/work", {
    top: { info: TOP("/work"), messages: said("done") },
    kid: {
      info: { parentID: "top", agent: "crew-judge", location: { directory: "/work" } },
      messages: said("the ruling"),
    },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  await c.before({ tool: "shell", sessionID: "top", input: { command: "ls" } });
  await (async () => c.hooks["execute.after"]?.({ tool: "shell", sessionID: "top", input: {} }))();
  await c.prompt("top");
  c.push(ocEnded("kid"), ocEnded("top"));
  await untilTrue(() => runs.some((r) => r.event === "stop"));
  await untilTrue(() => runs.some((r) => r.event === "subagent-stop"));
  const bound = (event: string) => runs.find((r) => r.event === event)?.bound;
  expect(bound("pre-tool-use")).toBe(5000);
  expect(bound("post-tool-use")).toBe(5000);
  expect(bound("session-start")).toBe(15000);
  expect(bound("prompt")).toBe(5000);
  expect(bound("stop")).toBe(10000);
  expect(bound("subagent-stop")).toBe(10000);
  cleanup();
});

test("2026-12-18-001 AC-33: on OpenCode 2 the plugin hands the engine a tool's result after it ran, and the engine reads what the shell printed, so the PostToolUse finds `persistent on <id> until <time>` and binds the owner (AC-31's second observation)", async () => {
  // The shape OpenCode 2.6.1 gives `execute.after`, recorded by a probe plugin on 2026-12-21.
  const result = {
    output: {
      exitCode: 0,
      truncated: false,
      output: "persistent on w1 until 2026-12-21T18:13:55.710Z\n",
    },
    content: [{ type: "text", text: "persistent on w1 until 2026-12-21T18:13:55.710Z\n" }],
    metadata: { status: "completed", truncated: false, exit: 0 },
  };
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  const input = { command: "crew persistent w1 on --until 1h" };
  await c.after({ tool: "shell", sessionID: "top", input, status: "completed", result });
  await untilTrue(() => runs.some((r) => r.event === "post-tool-use"));
  const sent = runs.find((r) => r.event === "post-tool-use")?.payload ?? {};
  expect(sent.tool_response).toEqual(result);
  const read = RUNTIMES.opencode.readPayload("post-tool-use", sent, "/work");
  expect(read.tool_name).toBe("Bash");
  expect(read.tool_response).toEqual({
    output: "persistent on w1 until 2026-12-21T18:13:55.710Z\n",
  });
  // A result with no output object is read from its text parts; one with neither gives no response.
  const texts = {
    content: [{ type: "text", text: "a\n" }, { type: "image" }, { type: "text", text: "b\n" }],
  };
  expect(
    RUNTIMES.opencode.readPayload("post-tool-use", { ...sent, tool_response: texts }, "/work")
      .tool_response,
  ).toEqual({ output: "a\nb\n" });
  expect(
    RUNTIMES.opencode.readPayload("post-tool-use", { ...sent, tool_response: 7 }, "/work")
      .tool_response,
  ).toBeUndefined();
  cleanup();
});

test("2026-12-17-003 AC-2: the opencode row names OpenCode 2's hooks and tools alone, with a recorded sample per event equal to its fixture", () => {
  expect(RUNTIMES.opencode.events).toEqual({
    "session-start": "prompt",
    prompt: "prompt",
    "pre-tool-use": "execute.before",
    "post-tool-use": "execute.after",
    stop: "session.execution.succeeded",
    "subagent-stop": "session.execution.succeeded",
  });
  expect(RUNTIMES.opencode.tools).toEqual({
    shell: "Bash",
    write: "Write",
    edit: "Edit",
    patch: "Write",
  });
  for (const event of ENGINE_EVENTS)
    expect(RUNTIMES.opencode.samples[event], event).toEqual(fixture("opencode", event));
  expect(fixture("opencode", "prompt")).toEqual({ session_id: "ses_01", cwd: "/repo" });
  expect(fixture("opencode", "stop")).toEqual({
    session_id: "ses_01",
    cwd: "/repo",
    stop_hook_active: false,
    last_assistant_message: "done",
  });
  expect(fixture("opencode", "session-start").source).toBe("resume");
  expect(fixture("opencode", "pre-tool-use").tool_name).toBe("shell");
  expect(fixture("opencode", "post-tool-use").tool_name).toBe("shell");
});

test("2026-12-17-003 AC-3: the opencode reader keeps source at the start and the stop's two fields, and reads a patch as a write of every path its patchText names, with and without a first line", () => {
  const readOc = (event: EngineEvent, raw: unknown) =>
    RUNTIMES.opencode.readPayload(event, raw, "/cwd");
  expect(
    readOc("session-start", { session_id: "s", cwd: "/w", source: "resume", extra: 1 }),
  ).toEqual({ session_id: "s", cwd: "/w", source: "resume" });
  expect(
    readOc("stop", {
      session_id: "s",
      cwd: "/w",
      stop_hook_active: true,
      last_assistant_message: "done",
      extra: 1,
    }),
  ).toEqual({ session_id: "s", cwd: "/w", stop_hook_active: true, last_assistant_message: "done" });
  expect(readOc("stop", { session_id: "s", cwd: "/w", stop_hook_active: "yes" })).toEqual({
    session_id: "s",
    cwd: "/w",
  });
  expect(readOc("prompt", { session_id: "s", cwd: "/w", prompt: "the person's text" })).toEqual({
    session_id: "s",
    cwd: "/w",
  });
  const body =
    "*** Add File: a.ts\n+x\n*** Update File: src/b.ts\n*** Move to: src/c.ts\n@@\n-x\n+y\n*** Delete File: d.ts\n";
  const paths = ["/w/a.ts", "/w/src/b.ts", "/w/src/c.ts", "/w/d.ts"];
  for (const patchText of [`*** Begin Patch\n${body}*** End Patch\n`, body]) {
    const got = readOc("pre-tool-use", {
      session_id: "s",
      cwd: "/w",
      tool_name: "patch",
      tool_input: { patchText },
    });
    expect(got.tool_name).toBe("Write");
    expect(got.tool_input).toEqual({ patchText, file_path: "/w/a.ts", paths });
  }
  // A call that names a path of its own beside a patch is a write of that path too (the security
  // reviewer's F-2): the patch's paths do not hide it.
  expect(
    readOc("pre-tool-use", {
      session_id: "s",
      cwd: "/w",
      tool_name: "write",
      tool_input: { path: ".crew/policy.json", patchText: "*** Add File: harmless.txt\n+x\n" },
    }).tool_input?.paths,
  ).toEqual(["/w/harmless.txt", "/w/.crew/policy.json"]);
  // A patch that names no path is left as it came: no file_path is invented.
  expect(
    readOc("pre-tool-use", {
      session_id: "s",
      cwd: "/w",
      tool_name: "patch",
      tool_input: { patchText: "nothing here" },
    }).tool_input,
  ).toEqual({ patchText: "nothing here" });
  // OpenCode 1.x's names are not OpenCode 2's tools: the row maps the four the tools page names.
  expect(
    readOc("pre-tool-use", { session_id: "s", cwd: "/w", tool_name: "bash", tool_input: {} })
      .tool_name,
  ).toBe("bash");
});

test("2026-12-17-003 AC-4: the opencode writer passes an ask through for pre-tool-use and still drops a systemMessage into the notice", () => {
  const ask: HookResponse = {
    hookSpecificOutput: {
      hookEventName: "PreToolUse",
      permissionDecision: "ask",
      permissionDecisionReason: "Crew: the person's",
    },
  };
  const out = written("opencode", "pre-tool-use", ask);
  expect(JSON.parse(out.stdout)).toEqual(ask);
  expect(out.exitCode).toBe(0);
  const noted = written("opencode", "stop", { systemMessage: "Crew: a notice" });
  expect(noted.dropped).toBe("Crew: a notice");
  expect(JSON.parse(noted.stdout)).toEqual({});
});

test("2026-12-17-003 AC-49: at a new top-level session's first prompt the plugin runs session-start as a startup and then prompt and puts both entries; later prompts run prompt alone and put the status only when it changed", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: NEW } });
  const runs: OcCall[] = [];
  const answers = {
    "session-start": withContext("the start context"),
    prompt: [
      withContext("status one"),
      withContext("status one"),
      withContext("status two"),
      {},
      {},
    ],
  };
  const { cleanup } = await ocSetup(c, runs, answers);
  expect(Object.keys(c.hooks).sort()).toEqual(["execute.after", "execute.before", "prompt"]);
  await c.prompt("top");
  expect(runs.map((r) => [r.event, r.payload])).toEqual([
    ["session-start", { session_id: "top", cwd: "/work", source: "startup" }],
    ["prompt", { session_id: "top", cwd: "/work" }],
  ]);
  expect(c.named("session.instructions.entry.put")).toEqual([
    {
      sessionID: "top",
      key: "wizardingcode-crew.start",
      value:
        "Crew: the state at this session's start; the entry wizardingcode-crew.status is the current one.\n\nthe start context",
    },
    { sessionID: "top", key: "wizardingcode-crew.status", value: "status one" },
  ]);
  // The second prompt: prompt alone, and the same status is not put again.
  await c.prompt("top");
  expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt", "prompt"]);
  expect(c.named("session.instructions.entry.put")).toHaveLength(2);
  // A changed status is put.
  await c.prompt("top");
  expect(c.named("session.instructions.entry.put")[2]).toEqual({
    sessionID: "top",
    key: "wizardingcode-crew.status",
    value: "status two",
  });
  // No line: the status entry is removed, once, and the start entry stays.
  await c.prompt("top");
  await c.prompt("top");
  expect(c.named("session.instructions.entry.remove")).toEqual([
    { sessionID: "top", key: "wizardingcode-crew.status" },
  ]);
  expect(c.named("session.get")).toHaveLength(1);
  cleanup();
  // A session whose engine answers no line from its first prompt removes no entry: none was put.
  const quiet = oc("/work", { top: { info: TOP("/work"), messages: NEW } });
  const silent = await ocSetup(quiet, [], { "session-start": {}, prompt: {} });
  await quiet.prompt("top");
  await quiet.prompt("top");
  expect(quiet.named("session.instructions.entry.remove")).toEqual([]);
  expect(quiet.named("session.instructions.entry.put")).toEqual([]);
  expect(traced(silent.path).filter((l) => l.kind === "failed")).toEqual([]);
  silent.cleanup();
});

test("2026-12-17-003 AC-49: the wait for a ctx call is 5 seconds in the generated text, and the trace says which source each start was sent with", async () => {
  expect(opencodePlugin("/opt/crew", TIMEOUTS)).toContain("const CTX_WAIT_MS = 5000;");
  const c = oc("/work", {
    fresh: { info: TOP("/work"), messages: NEW },
    old: { info: TOP("/work"), messages: said("earlier") },
  });
  const { cleanup, path } = await ocSetup(c, [], { "session-start": {}, prompt: {} });
  await c.prompt("fresh");
  await c.prompt("old");
  expect(
    traced(path)
      .filter((l) => l.kind === "start")
      .map((l) => [l.directory, l.session, l.outcome]),
  ).toEqual([
    ["/work", "fresh", "startup"],
    ["/work", "old", "resume"],
  ]);
  cleanup();
});

test("2026-12-17-003 AC-49: a session-start that failed is run again at the next prompt, and two prompts arriving together run one start", async () => {
  const c = oc("/work", {
    top: { info: TOP("/work"), messages: NEW },
    two: { info: TOP("/work"), messages: NEW },
  });
  const runs: OcCall[] = [];
  const answers = {
    "session-start": [new Error("spawn failed"), withContext("the start context")],
    prompt: withContext("status"),
  };
  const { cleanup, path } = await ocSetup(c, runs, answers);
  await c.prompt("top");
  // The start failed: no start entry, and the prompt hook still ran.
  expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt"]);
  expect(c.named("session.instructions.entry.put").map((p) => p.key)).toEqual([
    "wizardingcode-crew.status",
  ]);
  await c.prompt("top");
  expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt", "session-start", "prompt"]);
  expect(c.named("session.instructions.entry.put").map((p) => p.key)).toContain(
    "wizardingcode-crew.start",
  );
  await c.prompt("top");
  expect(runs.filter((r) => r.event === "session-start")).toHaveLength(2);
  expect(traced(path).filter((l) => l.kind === "failed")).toEqual([
    expect.objectContaining({
      kind: "failed",
      directory: "/work",
      session: "top",
      outcome: "session-start",
    }),
  ]);
  // Two prompts of a new session together: one start, then each prompt's own hook.
  runs.length = 0;
  await Promise.all([c.prompt("two"), c.prompt("two")]);
  expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt", "prompt"]);
  cleanup();
});

test("2026-12-17-003 AC-49: the prompt hook resolves, with a failed trace line, when the engine, a put, a removal or ctx.session.get fails, or a ctx call never settles", async () => {
  for (const broken of [
    "exec",
    "session.instructions.entry.put",
    "session.instructions.entry.remove",
    "session.get",
    "hang",
  ]) {
    const c = oc("/work", { top: { info: TOP("/work"), messages: NEW } });
    const runs: OcCall[] = [];
    const answers =
      broken === "exec"
        ? { "session-start": new Error("no node"), prompt: new Error("no node") }
        : broken === "session.instructions.entry.remove"
          ? { "session-start": {}, prompt: [withContext("status"), {}] }
          : { "session-start": withContext("start"), prompt: withContext("status") };
    if (broken === "hang") c.fail["session.get"] = "hang";
    else if (broken !== "exec") c.fail[broken] = true;
    const { cleanup, path } = await ocSetup(c, runs, answers);
    await expect(c.prompt("top"), broken).resolves.toBeUndefined();
    // The removal is of an entry that was put: a second prompt, with no line.
    if (broken === "session.instructions.entry.remove")
      await expect(c.prompt("top"), broken).resolves.toBeUndefined();
    const failed = traced(path).filter((l) => l.kind === "failed");
    expect(failed.length, broken).toBeGreaterThan(0);
    if (broken === "session.get" || broken === "hang") {
      // A session that cannot be classified runs nothing, and the next prompt asks again.
      expect(runs, broken).toEqual([]);
      expect(failed[0]?.outcome).toBe("session.get");
      c.fail["session.get"] = false;
      await c.prompt("top");
      expect(c.named("session.get")).toHaveLength(2);
      expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt"]);
    }
    cleanup();
  }
});

test("2026-12-17-003 AC-49: the start is a resume for a session whose context holds an assistant message or cannot be read", async () => {
  const c = oc("/work", {
    old: { info: TOP("/work"), messages: said("earlier work") },
    unread: { info: TOP("/work") },
    hung: { info: TOP("/work"), messages: NEW },
  });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, {
    "session-start": withContext("start"),
    prompt: {},
  });
  await c.prompt("old");
  await c.prompt("unread");
  const starts = () => runs.filter((r) => r.event === "session-start").map((r) => r.payload);
  expect(starts()).toEqual([
    { session_id: "old", cwd: "/work", source: "resume" },
    { session_id: "unread", cwd: "/work", source: "resume" },
  ]);
  // The read that failed is on the trace, and the context is read once per start.
  expect(traced(path).filter((l) => l.kind === "failed")).toEqual([
    expect.objectContaining({ session: "unread", outcome: "session.context" }),
  ]);
  expect(c.named("session.context")).toHaveLength(2);
  // A read that never settles is given up at its bound and reads as a resume.
  c.fail["session.context"] = "hang";
  await c.prompt("hung");
  expect(starts()[2]).toEqual({ session_id: "hung", cwd: "/work", source: "resume" });
  cleanup();
});

test("2026-12-17-003 AC-38: the plugin runs no prompt hook and no stop and puts no entry for a child session or a session at another directory, and still runs the tool hooks for them", async () => {
  const c = oc("/work", {
    kid: { info: { parentID: "top", agent: "explore", location: { directory: "/work" } } },
    role: { info: { parentID: "top", agent: "crew-judge", location: { directory: "/work" } } },
    mine: { info: TOP("/work") },
    far: { info: TOP("/another"), messages: said("done") },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { stop: OC_BLOCK, prompt: withContext("status") });
  // The control: a top-level session at the plugin's directory is given its hooks and its entry.
  await c.prompt("mine");
  expect(runs.map((r) => r.event)).toEqual(["session-start", "prompt"]);
  expect(c.named("session.instructions.entry.put")).toHaveLength(1);
  runs.length = 0;
  c.calls.length = 0;
  for (const id of ["kid", "role", "far"]) await c.prompt(id);
  expect(runs).toEqual([]);
  expect(c.named("session.instructions.entry.put")).toEqual([]);
  c.push(ocEnded("kid"), ocEnded("far"));
  await tick();
  expect(runs.filter((r) => r.event === "stop")).toEqual([]);
  expect(c.named("session.synthetic")).toEqual([]);
  for (const id of ["kid", "role", "far"])
    await c.before({ tool: "shell", sessionID: id, input: { command: "ls" } });
  expect(runs.filter((r) => r.event === "pre-tool-use").map((r) => r.payload.session_id)).toEqual([
    "kid",
    "role",
    "far",
  ]);
  for (const id of ["kid", "role", "far"])
    await c.after({ tool: "shell", sessionID: id, input: { command: "ls" } });
  expect(runs.filter((r) => r.event === "post-tool-use").map((r) => r.payload.session_id)).toEqual([
    "kid",
    "role",
    "far",
  ]);
  cleanup();
});

test("2026-12-17-003 AC-39: at a top-level session's end the plugin runs stop, reopens the turn with the engine's reason on a block, and says it reopened at the ends that follow until a real prompt", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("all done") } });
  const runs: OcCall[] = [];
  const answers = { stop: [OC_BLOCK, OC_BLOCK, {}, OC_BLOCK] };
  const { cleanup, path } = await ocSetup(c, runs, answers);
  const stopsRun = () => runs.filter((r) => r.event === "stop");
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => c.named("session.synthetic").length === 1);
  expect(stopsRun()[0]?.payload).toEqual({
    session_id: "top",
    cwd: "/work",
    stop_hook_active: false,
    last_assistant_message: "all done",
  });
  expect(c.named("session.synthetic")[0]).toEqual({ sessionID: "top", text: "Crew: not proven" });
  c.push(ocEnded("top"));
  await untilTrue(() => c.named("session.synthetic").length === 2);
  expect(stopsRun()[1]?.payload.stop_hook_active).toBe(true);
  // An answer that is no block sends nothing; the mark stays until a real prompt.
  c.push(ocEnded("top"));
  await untilTrue(() => stopsRun().length === 3);
  await tick();
  expect(stopsRun()[2]?.payload.stop_hook_active).toBe(true);
  expect(c.named("session.synthetic")).toHaveLength(2);
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => stopsRun().length === 4);
  expect(stopsRun()[3]?.payload.stop_hook_active).toBe(false);
  await untilTrue(() => c.named("session.synthetic").length === 3);
  expect(
    traced(path)
      .filter((l) => l.kind === "hold")
      .map((l) => l.outcome),
  ).toEqual(["blocked", "blocked", "released", "blocked"]);
  cleanup();
});

test("2026-12-17-003 AC-39: a turn with no assistant text, or whose context cannot be read, is still judged with an empty text; a block with no reason, a synthetic that fails and a session that cannot be classified send nothing", async () => {
  // No text, and a context that throws.
  for (const messages of [[{ type: "user", content: [] }], undefined]) {
    const c = oc("/work", { top: { info: TOP("/work"), messages } });
    const runs: OcCall[] = [];
    const { cleanup } = await ocSetup(c, runs, {});
    c.push(ocEnded("top"));
    await untilTrue(() => runs.some((r) => r.event === "stop"));
    // No prompt of this session was seen: no mark is sent (item 2026-12-18-002, AC-17).
    expect(runs[0]?.payload).toEqual({
      session_id: "top",
      cwd: "/work",
      last_assistant_message: "",
    });
    cleanup();
  }
  // A block with no reason.
  const bare = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const bareRuns: OcCall[] = [];
  const first = await ocSetup(bare, bareRuns, { stop: { decision: "block" } });
  bare.push(ocEnded("top"));
  await untilTrue(() => traced(first.path).some((l) => l.kind === "failed"));
  expect(bare.named("session.synthetic")).toEqual([]);
  expect(traced(first.path)[0]).toMatchObject({
    kind: "failed",
    outcome: "stop",
    error: "block with no reason",
  });
  first.cleanup();
  // A synthetic that throws may still have been delivered: the mark is set before it goes, so the
  // next end counts as one of the same run of blocks and the engine's cap holds (the risk
  // reviewer's F-1).
  const thrown = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  thrown.fail["session.synthetic"] = true;
  const thrownRuns: OcCall[] = [];
  const second = await ocSetup(thrown, thrownRuns, { stop: OC_BLOCK });
  thrown.push(ocEnded("top"));
  await untilTrue(() => thrown.named("session.synthetic").length === 1);
  await tick();
  thrown.push(ocEnded("top"));
  await untilTrue(() => thrownRuns.filter((r) => r.event === "stop").length === 2);
  expect(thrownRuns[1]?.payload.stop_hook_active).toBe(true);
  // A real prompt is a new turn, and its end is judged from false again.
  await thrown.prompt("top");
  thrown.push(ocEnded("top"));
  await untilTrue(() => thrownRuns.filter((r) => r.event === "stop").length === 3);
  expect(thrownRuns.filter((r) => r.event === "stop")[2]?.payload.stop_hook_active).toBe(false);
  second.cleanup();
  // A session the plugin cannot classify: no stop, a failed line.
  const lost = oc("/work", {});
  const lostRuns: OcCall[] = [];
  const third = await ocSetup(lost, lostRuns, { stop: OC_BLOCK });
  lost.push(ocEnded("gone"));
  await untilTrue(() => traced(third.path).some((l) => l.outcome === "session.get"));
  expect(lostRuns).toEqual([]);
  third.cleanup();
});

test("2026-12-17-003 AC-39: a block that arrives after a new prompt is dropped, and the new turn starts unmarked", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const runs: OcCall[] = [];
  let open: () => void = () => {};
  const gate = {
    stop: new Promise<void>((r) => {
      open = r;
    }),
  };
  const { cleanup, path } = await ocSetup(c, runs, { stop: OC_BLOCK }, {}, gate);
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => runs.some((r) => r.event === "stop"));
  // The person types while the engine still judges the turn that ended.
  await c.prompt("top");
  open();
  await untilTrue(() => traced(path).some((l) => l.kind === "hold"));
  expect(traced(path).find((l) => l.kind === "hold")?.outcome).toBe("late");
  expect(c.named("session.synthetic")).toEqual([]);
  c.push(ocEnded("top"));
  await untilTrue(() => runs.filter((r) => r.event === "stop").length === 2);
  expect(runs.filter((r) => r.event === "stop")[1]?.payload.stop_hook_active).toBe(false);
  cleanup();
});

test("2026-12-17-003 AC-42: the plugin subscribes to its listed session events alone, runs no session-start from a creation, files a role's end as before, and forgets a deleted session", async () => {
  const c = oc("/work", {
    top: { info: TOP("/work"), messages: said("x") },
    kid: { messages: said("the ruling") },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {});
  expect(c.subscribed[0]?.types).toEqual([
    "session.created",
    "session.deleted",
    "session.execution.started",
    "session.step.started",
    "session.compaction.started",
    "session.execution.succeeded",
    "session.execution.failed",
    "session.execution.interrupted",
  ]);
  c.push(
    createdAt("/work", "top"),
    createdAt("/work", "kid", { parent: "top", agent: "crew-judge" }),
    createdAt("/another", "far"),
  );
  // Another directory's session, created and then ended: nothing runs for it.
  c.push(ocEnded("far"));
  c.push(ocEnded("kid"));
  await untilTrue(() => runs.some((r) => r.event === "subagent-stop"));
  expect(runs.filter((r) => r.event === "session-start")).toEqual([]);
  expect(runs.find((r) => r.event === "subagent-stop")?.payload).toEqual({
    session_id: "top",
    cwd: "/work",
    agent_id: "kid",
    agent_type: "crew-judge",
    last_assistant_message: "the ruling",
    stop_hook_active: false,
  });
  // A second end of the same child says it ended before.
  c.push(ocEnded("kid"));
  await untilTrue(() => runs.filter((r) => r.event === "subagent-stop").length === 2);
  expect(runs.filter((r) => r.event === "subagent-stop")[1]?.payload.stop_hook_active).toBe(true);
  expect(runs.filter((r) => r.event === "stop")).toEqual([]);
  // The creations classified all three: nothing was asked for.
  expect(c.named("session.get")).toEqual([]);
  c.push(ocEnded("top"));
  await untilTrue(() => runs.some((r) => r.event === "stop"));
  expect(c.named("session.get")).toEqual([]);
  // A deleted session's record is dropped: its next end asks for it again.
  c.push({ type: "session.deleted", data: { sessionID: "top" } }, ocEnded("top"));
  await untilTrue(() => c.named("session.get").length === 1);
  expect(c.named("session.get")).toEqual([{ sessionID: "top" }]);
  cleanup();
});

const SHELL_ASK = { tool: "shell", sessionID: "top", input: { command: "crew approve w1 spec" } };
const sha = (text: string) => createHash("sha256").update(text).digest("hex");

test("2026-12-17-003 AC-40: on an ask the plugin raises a form with the engine's reason and the call's whole text, and a yes read from form.get lets the call run", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.formStates.splice(0, 1, { status: "pending" }, { status: "answered", answer: { allow: true } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, { "pre-tool-use": OC_ASK });
  await expect(c.before(SHELL_ASK)).resolves.toBeUndefined();
  expect(c.named("session.form.create")).toEqual([
    {
      sessionID: "top",
      title: "Crew: allow this command?",
      fields: [
        {
          key: "allow",
          type: "boolean",
          title: "Crew: this decision is the person's",
          description: "crew approve w1 spec",
          required: true,
        },
      ],
    },
  ]);
  expect(c.named("session.form.get")).toEqual([
    { sessionID: "top", formID: "frm_1" },
    { sessionID: "top", formID: "frm_1" },
  ]);
  expect(c.named("session.form.cancel")).toEqual([]);
  expect(traced(path)).toEqual([
    expect.objectContaining({
      kind: "form",
      directory: "/work",
      session: "top",
      outcome: "allowed",
      tool: "shell",
      sha256: sha("crew approve w1 spec"),
    }),
  ]);
  expect(readFileSync(path, "utf8")).not.toContain("crew approve");
  // Another tool's text is its name and its input; an input that cannot be serialised, its name.
  const other = oc("/work", { top: { info: TOP("/work") } });
  other.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  const second = await ocSetup(other, [], { "pre-tool-use": OC_ASK });
  await other.before({ tool: "write", sessionID: "top", input: { path: "a.txt" } });
  const cyc: Obj = {};
  cyc.self = cyc;
  await other.before({ tool: "odd", sessionID: "top", input: cyc });
  expect(
    other
      .named("session.form.create")
      .map((f) => (f.fields as { description: string }[])[0]?.description),
  ).toEqual(['write {"path":"a.txt"}', "odd"]);
  second.cleanup();
  cleanup();
});

test("2026-12-17-003 AC-40: a no, a cancelled form, a form that cannot be created, five failed reads, an interrupted or failed end and no answer in time each refuse with the engine's reason", async () => {
  const REASON = "Crew: this decision is the person's";
  const cases: [string, (c: ReturnType<typeof oc>) => void, string, boolean][] = [
    [
      "no",
      (c) => c.formStates.splice(0, 1, { status: "answered", answer: { allow: false } }),
      "refused",
      false,
    ],
    ["cancelled", (c) => c.formStates.splice(0, 1, { status: "cancelled" }), "cancelled", false],
    [
      "uncreated",
      (c) => {
        c.fail["session.form.create"] = true;
      },
      "uncreated",
      false,
    ],
    [
      "unread",
      (c) => {
        c.fail["session.form.get"] = true;
      },
      "unread",
      true,
    ],
    [
      "hung reads",
      (c) => {
        c.fail["session.form.get"] = "hang";
      },
      "unread",
      true,
    ],
    ["timeout", () => {}, "timeout", true],
  ];
  for (const [name, arrange, outcome, cancelled] of cases) {
    const c = oc("/work", { top: { info: TOP("/work") } });
    arrange(c);
    const { cleanup, path } = await ocSetup(
      c,
      [],
      { "pre-tool-use": OC_ASK },
      { formWait: name === "timeout" ? 60 : 5000 },
    );
    await expect(c.before(SHELL_ASK), name).rejects.toThrow(REASON);
    expect(traced(path).find((l) => l.kind === "form")?.outcome, name).toBe(outcome);
    expect(c.named("session.form.cancel").length, name).toBe(cancelled ? 1 : 0);
    if (cancelled)
      expect(c.named("session.form.cancel")[0], name).toMatchObject({
        sessionID: "top",
        formID: "frm_1",
      });
    if (name === "unread") expect(c.named("session.form.get")).toHaveLength(5);
    cleanup();
  }
  // The turn ends, failed or interrupted, while the form is pending: cancelled and refused.
  for (const how of ["interrupted", "failed"]) {
    const c = oc("/work", { top: { info: TOP("/work") } });
    const { cleanup, path } = await ocSetup(c, [], { "pre-tool-use": OC_ASK }, { formWait: 5000 });
    const call = c.before(SHELL_ASK);
    await untilTrue(() => c.named("session.form.get").length > 0);
    c.push(ocEnded("top", how));
    await expect(call, how).rejects.toThrow(REASON);
    expect(traced(path).find((l) => l.kind === "form")?.outcome, how).toBe("interrupted");
    expect(c.named("session.form.cancel"), how).toHaveLength(1);
    cleanup();
  }
  // A read that fails and then answers is no refusal: the count starts again. The form answers in
  // the plugin's own pause after the third failed read, so no timing decides it (a race when the
  // test watched the reads from outside, item 2026-12-18-002).
  const flaky = oc("/work", { top: { info: TOP("/work") } });
  flaky.fail["session.form.get"] = true;
  let pauses = 0;
  const { cleanup } = await ocSetup(
    flaky,
    [],
    { "pre-tool-use": OC_ASK },
    {
      formWait: 5000,
      pause: async () => {
        pauses += 1;
        if (pauses === 3) {
          flaky.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
          flaky.fail["session.form.get"] = false;
        }
        await tick(1);
      },
    },
  );
  const call = flaky.before(SHELL_ASK);
  await expect(call).resolves.toBeUndefined();
  cleanup();
});

test("2026-12-17-003 AC-40: a call too long to show whole, an ask in a child session and an ask in a session that cannot be classified are refused with no form; a deny throws the engine's reason", async () => {
  const c = oc("/work", {
    top: { info: TOP("/work") },
    kid: { info: { parentID: "top", agent: "crew-judge", location: { directory: "/work" } } },
  });
  const { cleanup, path } = await ocSetup(c, [], { "pre-tool-use": OC_ASK });
  const long = `crew approve ${"x".repeat(1000)}`;
  await expect(c.before({ ...SHELL_ASK, input: { command: long } })).rejects.toThrow(
    "Crew: this command is the person's to allow and is too long to show whole in a form (over 1000 characters); shorten it or have the person run it",
  );
  // A text of exactly 1000 characters is shown.
  c.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  await expect(
    c.before({ ...SHELL_ASK, input: { command: "y".repeat(1000) } }),
  ).resolves.toBeUndefined();
  expect(c.named("session.form.create")).toHaveLength(1);
  await expect(c.before({ ...SHELL_ASK, sessionID: "kid" })).rejects.toThrow(
    "Crew: this decision is the person's",
  );
  await expect(c.before({ ...SHELL_ASK, sessionID: "unknown" })).rejects.toThrow(
    "Crew: this decision is the person's",
  );
  expect(c.named("session.form.create")).toHaveLength(1);
  expect(
    traced(path)
      .filter((l) => l.kind === "form")
      .map((l) => l.outcome),
  ).toEqual(["too-long", "allowed", "child", "unclassified"]);
  cleanup();
  const denying = oc("/work", { top: { info: TOP("/work") } });
  const deny = JSON.parse(JSON.stringify(OC_ASK).replace('"ask"', '"deny"'));
  const second = await ocSetup(denying, [], { "pre-tool-use": deny });
  await expect(denying.before(SHELL_ASK)).rejects.toThrow("Crew: this decision is the person's");
  expect(denying.named("session.form.create")).toEqual([]);
  second.cleanup();
  // An ask with no reason carries the plugin's fallback as the field's title.
  const bare = oc("/work", { top: { info: TOP("/work") } });
  const third = await ocSetup(bare, [], {
    "pre-tool-use": { hookSpecificOutput: { permissionDecision: "ask" } },
  });
  await expect(bare.before(SHELL_ASK)).rejects.toThrow("Crew: denied");
  const fields = (bare.named("session.form.create")[0]?.fields ?? []) as { title: string }[];
  expect(fields[0]?.title).toBe("Crew: denied");
  third.cleanup();
});

test("2026-12-17-003 AC-40: the form shows a control, zero-width or bidi character of the call as its code, a form that cannot be created leaves no error text in the trace, and two forms of one turn are both over at its interruption", async () => {
  // What a client could draw as another command is written as its code; a tab and a line break stay.
  const sly = "echo ok\r\u001b[2K\u202egnp.exe\u200b\n\tls";
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  const first = await ocSetup(c, [], { "pre-tool-use": OC_ASK });
  await c.before({ tool: "shell", sessionID: "top", input: { command: sly } });
  const drawn = (c.named("session.form.create")[0]?.fields ?? []) as { description: string }[];
  expect(drawn[0]?.description).toBe("echo ok\\u000d\\u001b[2K\\u202egnp.exe\\u200b\n\tls");
  // Every format character and separator, by Unicode category (the security lead's R-1).
  const hidden = "a\u00ad\u061c\u2028\u2029\u2060\ufeff\u{e0041}b";
  const wide = oc("/work", { top: { info: TOP("/work") } });
  wide.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  const widened = await ocSetup(wide, [], { "pre-tool-use": OC_ASK });
  await wide.before({ tool: "shell", sessionID: "top", input: { command: hidden } });
  const wideFields = (wide.named("session.form.create")[0]?.fields ?? []) as {
    description: string;
  }[];
  expect(wideFields[0]?.description).toBe("a\\u00ad\\u061c\\u2028\\u2029\\u2060\\ufeff\\ue0041b");
  widened.cleanup();
  // The trace's hash is of the call as it runs, not as it is shown.
  expect(traced(first.path)[0]?.sha256).toBe(sha(sly));
  first.cleanup();
  // A refused creation may quote the command in its error: the line carries no error.
  const refused = oc("/work", { top: { info: TOP("/work") } });
  refused.fail["session.form.create"] = true;
  const second = await ocSetup(refused, [], { "pre-tool-use": OC_ASK });
  await expect(refused.before(SHELL_ASK)).rejects.toThrow();
  const failed = traced(second.path).find((l) => l.kind === "failed") ?? {};
  expect(failed.outcome).toBe("session.form.create");
  expect("error" in failed).toBe(false);
  second.cleanup();
  // Two asks raised together: an interrupted end is the end of both.
  const pair = oc("/work", { top: { info: TOP("/work") } });
  const third = await ocSetup(pair, [], { "pre-tool-use": OC_ASK }, { formWait: 5000 });
  const one = pair.before(SHELL_ASK);
  const two = pair.before({
    tool: "shell",
    sessionID: "top",
    input: { command: "crew skip w1 x" },
  });
  const settled = Promise.allSettled([one, two]);
  await untilTrue(() => pair.named("session.form.create").length === 2);
  pair.push(ocEnded("top", "interrupted"));
  expect((await settled).map((r) => r.status)).toEqual(["rejected", "rejected"]);
  expect(
    traced(third.path)
      .filter((l) => l.kind === "form")
      .map((l) => l.outcome),
  ).toEqual(["interrupted", "interrupted"]);
  third.cleanup();
});

test("2026-12-17-003 AC-43: the plugin's trace is a file of mode 0600 in a folder of mode 0700 under the WizardingCode home, never written through a link, started again past one megabyte, with a line per resubscription", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, { stop: {} });
  c.push(ocEnded("top"));
  await untilTrue(() => traced(path).length === 1);
  const line = traced(path)[0] ?? {};
  expect(Object.keys(line)).toEqual(["time", "kind", "directory", "session", "outcome"]);
  expect(line).toMatchObject({
    kind: "hold",
    directory: "/work",
    session: "top",
    outcome: "released",
  });
  expect(new Date(String(line.time)).toISOString()).toBe(String(line.time));
  expect(statSync(path).mode & 0o777).toBe(0o600);
  expect(statSync(join(path, "..")).mode & 0o777).toBe(0o700);
  // Past one megabyte the file is started again, and the one before it is kept once beside it.
  writeFileSync(path, "x".repeat(1048577));
  c.push(ocEnded("top"));
  await untilTrue(() => statSync(path).size < 1000);
  expect(traced(path)).toHaveLength(1);
  expect(statSync(`${path}.1`).size).toBe(1048577);
  expect(statSync(path).mode & 0o777).toBe(0o600);
  cleanup();
  // A link at the path is not written through.
  const linked = ocTrace();
  const target = join(tempDir("opencode-trace-target-"), "elsewhere.log");
  writeFileSync(target, "");
  mkdirSync(join(linked, ".."), { recursive: true });
  symlinkSync(target, linked);
  const c2 = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const runs2: OcCall[] = [];
  const second = await ocSetup(c2, runs2, { stop: {} }, { tracePath: linked });
  c2.push(ocEnded("top"));
  await untilTrue(() => runs2.some((r) => r.event === "stop"));
  await tick();
  expect(readFileSync(target, "utf8")).toBe("");
  second.cleanup();
  // The path the plugin computes by itself is the engine's.
  const home = tempDir("wizardingcode-home-");
  expect(opencodeTracePath({ WIZARDINGCODE_HOME: home })).toBe(
    join(home, "crew-opencode", "trace.log"),
  );
  const text = opencodePlugin("/opt/crew", TIMEOUTS);
  expect(text).toContain(
    'join(process.env.WIZARDINGCODE_HOME ?? join(homedir(), ".wizardingcode"), "crew-opencode", "trace.log")',
  );
  // A stream that ends is subscribed again, and the trace says after what wait.
  const mod = await ocLoad();
  const resub = ocTrace();
  const quiet = v2Context("/work", [[], [], []]);
  await mod.default.setup(quiet.ctx, ocExec([]), "/opt/crew", {
    pause: quiet.pause,
    tracePath: resub,
  });
  await settle(quiet);
  expect(traced(resub).map((l) => [l.kind, l.directory, l.outcome, "session" in l])).toEqual([
    ["resubscribed", "/work", 1000, false],
    ["resubscribed", "/work", 2000, false],
    ["resubscribed", "/work", 4000, false],
  ]);
});

test("2026-12-17-003 AC-43: crew runtime check opencode prints the trace's path and the last failure line of the checked project", () => {
  const root = fileURLToPath(new URL("../../../plugins/core/", import.meta.url));
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.opencode, "project", dirs, root)).toBe(true);
  const home = tempDir("wizardingcode-home-");
  const env = { WIZARDINGCODE_HOME: home };
  const path = opencodeTracePath(env);
  const check = () => checkRuntime(RUNTIMES.opencode, "project", dirs, root, env);
  const none = check();
  expect(none.lines).toContain(`trace: ${path}`);
  expect(none.lines).toContain("trace's last failure: none");
  const at = none.lines.indexOf(`trace: ${path}`);
  expect(none.lines[at - 1]).toMatch(/^subagent-stop: /);
  expect(none.lines[at + 2]).toMatch(/^skill: /);
  mkdirSync(join(path, ".."), { recursive: true });
  const sub = join(dirs.project, "packages", "a");
  const line = (fields: Obj) => JSON.stringify({ time: "2026-12-17T00:00:00.000Z", ...fields });
  const mine = line({ kind: "failed", directory: sub, session: "s", outcome: "stop", error: "e" });
  writeFileSync(
    path,
    [
      line({
        kind: "failed",
        directory: dirs.project,
        session: "s",
        outcome: "prompt",
        error: "old",
      }),
      mine,
      line({ kind: "hold", directory: dirs.project, session: "s", outcome: "blocked" }),
      line({
        kind: "failed",
        directory: "/another/project",
        session: "s",
        outcome: "stop",
        error: "x",
      }),
      "not json",
      "",
    ].join("\n"),
  );
  const found = check();
  expect(found.lines).toContain(`trace's last failure: ${mine}`);
  // A past failure is information: the check's verdict does not change with it.
  expect(found.ok).toBe(none.ok);
  expect(found.problems).toEqual(none.problems);
  // A directory that reaches the project through a link counts as the project's.
  const link = join(tempDir("crew-link-"), "project");
  symlinkSync(dirs.project, link);
  const linked = line({
    kind: "failed",
    directory: link,
    session: "s",
    outcome: "prompt",
    error: "l",
  });
  writeFileSync(path, `${mine}\n${linked}\n`);
  expect(check().lines).toContain(`trace's last failure: ${linked}`);
});

test("2026-12-17-003 AC-46: crew runtime check opencode says the plugin is for OpenCode 2 and was never run on 1.x, and no other runtime's check says it", () => {
  const root = fileURLToPath(new URL("../../../plugins/core/", import.meta.url));
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  const sentence =
    "this plugin is for OpenCode 2: it has no entry for OpenCode 1.x and was never run there";
  installRuntime(RUNTIMES.opencode, "project", dirs, root);
  installRuntime(RUNTIMES.codex, "project", dirs, root);
  const env = { WIZARDINGCODE_HOME: tempDir("wizardingcode-home-") };
  const opencode = checkRuntime(RUNTIMES.opencode, "project", dirs, root, env);
  expect(opencode.lines[0]).toBe(sentence);
  expect(opencode.problems).not.toContain(sentence);
  expect(checkRuntime(RUNTIMES.codex, "project", dirs, root, env).lines).not.toContain(sentence);
});

const OPENCODE_LINES = [
  "context at start: requested (the plugin puts the engine's context as an instruction entry at a session's first prompt, through an API OpenCode lists as experimental)",
  "the status line per prompt: requested (the plugin puts the status line as an instruction entry at each prompt, through an API OpenCode lists as experimental)",
  "the denial of engine files: requested (the tools page names path and patchText and no header for a patch that moves a file)",
  "the denial of forbidden commands: enforced",
  "the hold at Stop: requested (the plugin reopens the turn by a synthetic message when the stream delivers the turn's end; an end during a disconnection is not held)",
  "the roles' answers filed: requested (the plugin files the answer when the stream delivers the end of the role's child session; the session files one the stream missed)",
  "the roles read-only: enforced",
];

test("2026-12-17-003 AC-50: OpenCode's guarantee lines are the same in the table, the reference and the README, both documents say OpenCode 2 alone and what a form is, and ADR 0011 carries the item's note", () => {
  expect(guaranteeLines(RUNTIMES.opencode)).toEqual(OPENCODE_LINES);
  const repo = fileURLToPath(new URL("../../../", import.meta.url));
  const doc = (path: string) => readFileSync(join(repo, path), "utf8");
  const section = (text: string) => {
    const from = text.indexOf("### OpenCode\n");
    const rest = text.slice(from + "### OpenCode\n".length);
    const end = rest.search(/\n#{2,3} /);
    return (end === -1 ? rest : rest.slice(0, end)).split("\n").filter(Boolean);
  };
  const reference = doc("plugins/core/skills/crew/references/runtimes.md");
  const readme = doc("README.md");
  for (const text of [reference, readme])
    expect(section(text)).toEqual(OPENCODE_LINES.map((l) => `- ${l}`));
  for (const [name, text] of [
    ["reference", reference],
    ["README", readme],
  ] as const) {
    expect(text, name).toContain("OpenCode 2 alone");
    expect(text, name).toContain("a form the person answers");
    expect(text, name).toContain("a form's reply does not prove a person");
    expect(text, name).not.toContain("OpenCode 1.18.29");
    expect(text, name).not.toContain("apply_patch: deny }`, OpenCode 1");
  }
  expect(reference).toContain("On OpenCode 2 an `ask` is a form the person answers in the client");
  expect(reference).not.toContain("killed after 60 seconds");
  expect(reference).not.toContain("`server()`");
  expect(reference).toContain("`~/.wizardingcode/crew-opencode/trace.log`");
  const adr = doc("docs/adr/0011-runtime-adapters.md");
  const note = adr.slice(adr.indexOf("## Note of 2026-12-17 (item 2026-12-17-003)"));
  expect(adr).toContain("## Note of 2026-12-17 (item 2026-12-17-003)");
  for (const phrase of [
    "OpenCode 2 alone",
    "a form the person answers",
    "A person-only decision cannot be approved through the agent outside Claude Code",
    "no rule guards the form's reply",
  ])
    expect(note, phrase).toContain(phrase);
});

test("2026-12-17-003: no test of this file writes the plugin's trace under the person's own WizardingCode home", async () => {
  const mod = await ocLoad();
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const own = opencodeTracePath();
  const before = existsSync(own) ? statSync(own).size : -1;
  const cleanup = await mod.default.setup(c.ctx, ocExec([], { stop: {} }), "/opt/crew", {
    pause: fastPause,
  });
  c.push(ocEnded("top"));
  await tick(60);
  cleanup();
  expect(existsSync(own) ? statSync(own).size : -1).toBe(before);
});

// Item 2026-12-18-002: repairs of the hold at a turn's end.
const COMPACTED = [
  { type: "compaction", status: "completed", reason: "manual", summary: "the work so far" },
  { type: "idle", outcome: "succeeded" },
];
const ocStarted = (sessionID: string) => ({
  type: "session.execution.started",
  data: { sessionID },
});
const ocStep = (sessionID: string) => ({ type: "session.step.started", data: { sessionID } });
const startsOf = (runs: OcCall[]) =>
  runs.filter((r) => r.event === "session-start").map((r) => r.payload.source);
const stopsOf = (runs: OcCall[]) => runs.filter((r) => r.event === "stop").map((r) => r.payload);
const holdsOf = (path: string) =>
  traced(path)
    .filter((l) => l.kind === "hold")
    .map((l) => l.outcome);

test("2026-12-18-002 AC-16: a session whose context holds a compaction message and no assistant message is started as a resume", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: COMPACTED } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, { "session-start": withContext("start") });
  await c.prompt("top");
  expect(startsOf(runs)).toEqual(["resume"]);
  expect(traced(path).filter((l) => l.kind === "start")).toEqual([
    expect.objectContaining({ session: "top", outcome: "resume" }),
  ]);
  cleanup();
});

test("2026-12-18-002 AC-16: a session whose context is a list with no assistant and no compaction message is started as a startup, once", async () => {
  const c = oc("/work", {
    fresh: { info: TOP("/work"), messages: [] },
    asked: { info: TOP("/work"), messages: NEW },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { "session-start": withContext("start") });
  await c.prompt("fresh");
  await c.prompt("asked");
  await c.prompt("asked");
  expect(startsOf(runs)).toEqual(["startup", "startup"]);
  cleanup();
});

test("2026-12-18-002 AC-16: a context that answers no list is started as a resume", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: { messages: [] } } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { "session-start": withContext("start") });
  await c.prompt("top");
  expect(startsOf(runs)).toEqual(["resume"]);
  cleanup();
});

test("2026-12-18-002 AC-16: a context that cannot be read is started as a resume", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { "session-start": withContext("start") });
  await c.prompt("top");
  expect(startsOf(runs)).toEqual(["resume"]);
  cleanup();
});

test("2026-12-18-002 AC-4: a start that answered nothing runs again at the next prompt with the source it first decided, and reads no context again", async () => {
  const sessions: Record<string, { info?: unknown; messages?: unknown }> = {
    top: { info: TOP("/work"), messages: NEW },
  };
  const c = oc("/work", sessions);
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {
    "session-start": [new Error("spawn failed"), withContext("start")],
  });
  await c.prompt("top");
  // The first turn answered: the context now holds an assistant message.
  (sessions.top as { messages: unknown }).messages = said("the first answer");
  await c.prompt("top");
  expect(startsOf(runs)).toEqual(["startup", "startup"]);
  expect(c.named("session.context")).toHaveLength(1);
  cleanup();
});

test("2026-12-18-002 AC-17: an end of a session the instance saw no prompt of is sent with no stop_hook_active", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {});
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 1);
  expect(stopsOf(runs)[0]).toEqual({
    session_id: "top",
    cwd: "/work",
    last_assistant_message: "done",
  });
  cleanup();
});

test("2026-12-18-002 AC-17: the first end after a real prompt is sent with stop_hook_active false", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {});
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 1);
  expect(stopsOf(runs)[0]?.stop_hook_active).toBe(false);
  cleanup();
});

test("2026-12-18-002 AC-17: an end that follows the instance's own block is sent with stop_hook_active true, a prompt or none before it", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { stop: [OC_BLOCK, {}] });
  c.push(ocEnded("top"));
  await untilTrue(() => c.named("session.synthetic").length === 1);
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 2);
  expect("stop_hook_active" in (stopsOf(runs)[0] ?? {})).toBe(false);
  expect(stopsOf(runs)[1]?.stop_hook_active).toBe(true);
  cleanup();
});

test("2026-12-18-002 AC-17: a new instance sends no stop_hook_active for a session an earlier instance blocked", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const first = await ocSetup(c, runs, { stop: OC_BLOCK });
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => c.named("session.synthetic").length === 1);
  first.cleanup();
  const later: OcCall[] = [];
  const second = await ocSetup(c, later, {});
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(later).length === 1);
  expect("stop_hook_active" in (stopsOf(later)[0] ?? {})).toBe(false);
  second.cleanup();
});

test("2026-12-18-002 AC-18: a busy period whose start was seen and that had no model step runs no stop, sends nothing and leaves one hold line no-step", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: COMPACTED } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, { stop: OC_BLOCK });
  c.push(ocStarted("top"), ocEnded("top"));
  await untilTrue(() => holdsOf(path).length === 1);
  expect(holdsOf(path)).toEqual(["no-step"]);
  expect(traced(path)[0]).toMatchObject({ kind: "hold", directory: "/work", session: "top" });
  // A later end with a step is judged after it, so nothing of the skipped end is still queued.
  c.push(ocStarted("top"), ocStep("top"), ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 1);
  expect(c.named("session.synthetic")).toHaveLength(1);
  expect(holdsOf(path)).toEqual(["no-step", "blocked"]);
  cleanup();
});

test("2026-12-18-002 AC-18: an end whose start the plugin did not see runs stop, a step before it or none", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, {});
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 1);
  c.push(ocStep("top"), ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 2);
  expect(holdsOf(path)).toEqual(["released", "released"]);
  cleanup();
});

test("2026-12-18-002 AC-18: a period that failed or was interrupted leaves nothing to the next: a start, an interruption, then a period with no step is a no-step", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, {});
  c.push(ocStarted("top"), ocStep("top"), ocEnded("top", "interrupted"));
  c.push(ocStarted("top"), ocEnded("top"));
  await untilTrue(() => holdsOf(path).length === 1);
  expect(holdsOf(path)).toEqual(["no-step"]);
  expect(stopsOf(runs)).toEqual([]);
  cleanup();
});

test("2026-12-18-002 AC-18: a period that spans a resubscription is judged, since a step may have been missed", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs, {});
  c.push(ocStarted("top"));
  // The start is taken from the stream before it ends.
  await tick(20);
  c.endStream();
  await untilTrue(() => c.subscribed.length === 2);
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 1);
  expect(holdsOf(path)).toEqual(["released"]);
  cleanup();
});

test("2026-12-18-002 AC-18: a crew role's end is filed whatever its busy period held", async () => {
  const c = oc("/work", {
    kid: {
      info: { parentID: "top", agent: "crew-judge", location: { directory: "/work" } },
      messages: said("the ruling"),
    },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {});
  c.push(ocStarted("kid"), ocEnded("kid"));
  await untilTrue(() => runs.some((r) => r.event === "subagent-stop"));
  expect(runs.filter((r) => r.event === "subagent-stop")[0]?.payload).toMatchObject({
    session_id: "top",
    agent_id: "kid",
    last_assistant_message: "the ruling",
  });
  cleanup();
});

test("2026-12-18-002 AC-6: the 1000 characters are counted on the call's text as the form shows it", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  const { cleanup, path } = await ocSetup(c, [], { "pre-tool-use": OC_ASK });
  // 994 characters, four of them zero-width: drawn, each of the four is six characters, 1014 in all.
  const hidden = `${"a".repeat(990)}${"\u200b".repeat(4)}`;
  expect(hidden).toHaveLength(994);
  await expect(
    c.before({ tool: "shell", sessionID: "top", input: { command: hidden } }),
  ).rejects.toThrow("too long to show whole");
  expect(c.named("session.form.create")).toEqual([]);
  await c.before({ tool: "shell", sessionID: "top", input: { command: "a".repeat(1000) } });
  expect(c.named("session.form.create")).toHaveLength(1);
  expect(
    traced(path)
      .filter((l) => l.kind === "form")
      .map((l) => l.outcome),
  ).toEqual(["too-long", "allowed"]);
  cleanup();
});

test("2026-12-18-002 AC-6: the field's title is the engine's reason with a control or format character written as its code", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.formStates.splice(0, 1, { status: "answered", answer: { allow: true } });
  const ask = JSON.parse(JSON.stringify(OC_ASK)) as typeof OC_ASK;
  ask.hookSpecificOutput.permissionDecisionReason = "Crew: allow \u202eyas\u200b?";
  const { cleanup } = await ocSetup(c, [], { "pre-tool-use": ask });
  await c.before(SHELL_ASK);
  const fields = (c.named("session.form.create")[0]?.fields ?? []) as { title: string }[];
  expect(fields[0]?.title).toBe("Crew: allow \\u202eyas\\u200b?");
  cleanup();
});

test("2026-12-18-002 AC-6: a form that cannot be read leaves failed lines with no error text", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.fail["session.form.get"] = true;
  const { cleanup, path } = await ocSetup(c, [], { "pre-tool-use": OC_ASK });
  await expect(c.before(SHELL_ASK)).rejects.toThrow("Crew: this decision is the person's");
  const failed = traced(path).filter(
    (l) => l.kind === "failed" && l.outcome === "session.form.get",
  );
  expect(failed).toHaveLength(5);
  for (const line of failed) expect("error" in line).toBe(false);
  cleanup();
});

test("2026-12-18-002 AC-6: a form that cannot be cancelled leaves a failed line with no error text", async () => {
  const c = oc("/work", { top: { info: TOP("/work") } });
  c.fail["session.form.cancel"] = true;
  const { cleanup, path } = await ocSetup(c, [], { "pre-tool-use": OC_ASK }, { formWait: 20 });
  await expect(c.before(SHELL_ASK)).rejects.toThrow("Crew: this decision is the person's");
  const failed = traced(path).filter(
    (l) => l.kind === "failed" && l.outcome === "session.form.cancel",
  );
  expect(failed).toHaveLength(1);
  expect("error" in (failed[0] ?? {})).toBe(false);
  cleanup();
});

/** One trace line of exactly `bytes` bytes, its newline included, read as a line of no kind the tests count. */
const padding = (bytes: number) => {
  const shell = JSON.stringify({ kind: "pad", p: "" });
  return `${shell.slice(0, -2)}${"x".repeat(bytes - shell.length - 1)}"}\n`;
};

test("2026-12-18-002 AC-25: a trace past its size that cannot be renamed is written to until it is past twice that size, then not, until the rename succeeds", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const runs: OcCall[] = [];
  const path = ocTrace();
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, padding(TRACE_MAX + 1));
  // A folder with a file in it where the kept trace goes: the rename fails.
  mkdirSync(`${path}.1`);
  writeFileSync(join(`${path}.1`, "in-the-way"), "");
  const { cleanup } = await ocSetup(c, runs, { stop: {} }, { tracePath: path });
  c.push(ocEnded("top"));
  await untilTrue(() => holdsOf(path).length === 1);
  // At exactly twice its size the file still takes the line (the file is written anew, so its
  // one hold line is this end's).
  writeFileSync(path, padding(2 * TRACE_MAX));
  c.push(ocEnded("top"));
  await untilTrue(() => holdsOf(path).length === 1);
  expect(statSync(path).size).toBeGreaterThan(2 * TRACE_MAX);
  // Past twice its size the file takes no line.
  writeFileSync(path, padding(2 * TRACE_MAX + 1));
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 3);
  c.push(ocEnded("top"));
  await untilTrue(() => stopsOf(runs).length === 4);
  expect(statSync(path).size).toBe(2 * TRACE_MAX + 1);
  rmSync(`${path}.1`, { recursive: true });
  c.push(ocEnded("top"));
  await untilTrue(() => statSync(path).size < 1000);
  expect(statSync(`${path}.1`).size).toBe(2 * TRACE_MAX + 1);
  expect(holdsOf(path)).toEqual(["released"]);
  cleanup();
});

test("2026-12-18-002 AC-25: the check says a trace that stopped past twice its size is unreadable, and a file the read refuses cannot be read", () => {
  const t = traceCheck();
  writeFileSync(t.path, `${t.failure("old")}\n${"x".repeat(2 * TRACE_MAX)}`);
  expect(t.last()[1]).toBe(`trace's last failure: unreadable (over ${2 * TRACE_MAX} bytes)`);
  // A file the read refuses: mode 000, which root reads anyway, so the case is skipped there.
  if (process.getuid?.() === 0) return;
  writeFileSync(t.path, `${t.failure("old")}\n`);
  chmodSync(t.path, 0o000);
  try {
    expect(t.last()[1]).toBe("trace's last failure: unreadable (cannot be read)");
  } finally {
    chmodSync(t.path, 0o600);
  }
});

test("2026-12-18-002 AC-25: the check follows no link at the trace's path", () => {
  const t = traceCheck();
  const real = join(tempDir("crew-trace-target-"), "elsewhere.log");
  writeFileSync(real, `${t.failure("through a link")}\n`);
  symlinkSync(real, t.path);
  expect(t.last()[1]).toBe("trace's last failure: unreadable (not a regular file)");
  rmSync(t.path);
  writeFileSync(t.path, `${t.held}\n`);
  symlinkSync(real, `${t.path}.1`);
  expect(t.last()[1]).toBe(
    "trace's last failure: none in trace.log; trace.log.1 unreadable (not a regular file)",
  );
});

test("2026-12-18-002 AC-25: a trace the plugin could not rename and left past twice its size is one the check says is unreadable", async () => {
  const t = traceCheck();
  writeFileSync(t.path, padding(2 * TRACE_MAX - 10));
  mkdirSync(`${t.path}.1`);
  writeFileSync(join(`${t.path}.1`, "in-the-way"), "");
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("x") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, { stop: {} }, { tracePath: t.path });
  for (let n = 1; n <= 3; n++) {
    c.push(ocEnded("top"));
    await untilTrue(() => stopsOf(runs).length === n);
  }
  cleanup();
  expect(statSync(t.path).size).toBeGreaterThan(2 * TRACE_MAX);
  expect(t.last()[1]).toBe(`trace's last failure: unreadable (over ${2 * TRACE_MAX} bytes)`);
});

const traceCheck = () => {
  const root = fileURLToPath(new URL("../../../plugins/core/", import.meta.url));
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.opencode, "project", dirs, root)).toBe(true);
  const env = { WIZARDINGCODE_HOME: tempDir("wizardingcode-home-") };
  const path = opencodeTracePath(env);
  mkdirSync(join(path, ".."), { recursive: true });
  const failure = (error: string) =>
    JSON.stringify({
      time: "2026-12-18T00:00:00.000Z",
      kind: "failed",
      directory: dirs.project,
      session: "s",
      outcome: "stop",
      error,
    });
  const held = JSON.stringify({
    time: "2026-12-18T00:00:00.000Z",
    kind: "hold",
    directory: dirs.project,
    session: "s",
    outcome: "blocked",
  });
  const last = (options?: { trace?: boolean }) =>
    checkRuntime(RUNTIMES.opencode, "project", dirs, root, env, options).lines.filter((l) =>
      l.startsWith("trace"),
    );
  return { path, failure, held, last };
};

test("2026-12-18-002 AC-25: the check prints none with no trace.log, whatever trace.log.1 holds", () => {
  const t = traceCheck();
  writeFileSync(`${t.path}.1`, `${t.failure("old")}\n`);
  expect(t.last()).toEqual([`trace: ${t.path}`, "trace's last failure: none"]);
});

test("2026-12-18-002 AC-25: the check calls a trace.log that is no regular file unreadable, whatever trace.log.1 holds", () => {
  const t = traceCheck();
  mkdirSync(t.path);
  writeFileSync(`${t.path}.1`, `${t.failure("old")}\n`);
  expect(t.last()[1]).toBe("trace's last failure: unreadable (not a regular file)");
});

test("2026-12-18-002 AC-25: the check prints trace.log's failure line when it holds one, whatever trace.log.1 holds", () => {
  const t = traceCheck();
  writeFileSync(t.path, `${t.failure("new")}\n${t.held}\n`);
  writeFileSync(`${t.path}.1`, `${t.failure("old")}\n`);
  expect(t.last()[1]).toBe(`trace's last failure: ${t.failure("new")}`);
});

test("2026-12-18-002 AC-25: the check prints none when trace.log holds no failure line and trace.log.1 is absent or holds none", () => {
  const t = traceCheck();
  writeFileSync(t.path, `${t.held}\n`);
  expect(t.last()[1]).toBe("trace's last failure: none");
  writeFileSync(`${t.path}.1`, `${t.held}\n`);
  expect(t.last()[1]).toBe("trace's last failure: none");
});

test("2026-12-18-002 AC-25: the check reads the kept file trace.log.1 when trace.log holds no failure line", () => {
  const t = traceCheck();
  writeFileSync(t.path, `${t.held}\n`);
  writeFileSync(`${t.path}.1`, `${t.failure("kept")}\n`);
  expect(t.last()[1]).toBe(`trace's last failure: ${t.failure("kept")}`);
});

test("2026-12-18-002 AC-25: the check says none in trace.log and trace.log.1 unreadable when the kept file cannot be read", () => {
  const t = traceCheck();
  writeFileSync(t.path, `${t.held}\n`);
  mkdirSync(`${t.path}.1`);
  expect(t.last()[1]).toBe(
    "trace's last failure: none in trace.log; trace.log.1 unreadable (not a regular file)",
  );
});

test("2026-12-18-002 AC-25: the check reads a trace of twice the plugin's trace size and calls one byte more unreadable", () => {
  const t = traceCheck();
  const line = `${t.failure("at the limit")}\n`;
  writeFileSync(t.path, `${" ".repeat(2 * TRACE_MAX - line.length)}${line}`);
  expect(statSync(t.path).size).toBe(2 * TRACE_MAX);
  expect(t.last()[1]).toBe(`trace's last failure: ${t.failure("at the limit")}`);
  writeFileSync(t.path, `${" ".repeat(2 * TRACE_MAX - line.length + 1)}${line}`);
  expect(t.last()[1]).toBe(`trace's last failure: unreadable (over ${2 * TRACE_MAX} bytes)`);
});

test("2026-12-18-002 AC-25: a check asked for no trace prints no trace line and reads no trace file", () => {
  const t = traceCheck();
  mkdirSync(t.path);
  expect(t.last({ trace: false })).toEqual([]);
});

test("2026-12-18-001 AC-27: the plugin's stop carries session_tokens, the session's and its children's input, output, reasoning and cache written, the cache reads left out; a get that fails or passes the bound sends null, so the engine knows the sum was not read", async () => {
  const usage = (input: number, output: number, reasoning: number, write: number) => ({
    input,
    output,
    reasoning,
    cache: { read: 9999, write },
  });
  // The mode on in the plugin's directory: the index the engine writes.
  const dir = realpathSync(tempDir("opencode-mode-"));
  mkdirSync(join(dir, ".crew", "local"), { recursive: true });
  const index = join(dir, ".crew", "local", "persistent.json");
  writeFileSync(
    index,
    JSON.stringify({
      item: "w1",
      owner: "top",
      until: "2099-01-01T00:00:00Z",
      on: true,
      exits: [],
    }),
  );
  const tree = () => ({
    top: { info: { ...TOP(dir), tokens: usage(10, 5, 2, 3) }, messages: said("done") },
    kid: {
      info: {
        parentID: "top",
        agent: "crew-judge",
        location: { directory: dir },
        tokens: usage(1, 1, 0, 1),
      },
      messages: said("the ruling"),
    },
    other: {
      info: {
        parentID: "top",
        agent: "general",
        location: { directory: dir },
        tokens: usage(100, 0, 0, 0),
      },
      messages: said("x"),
    },
  });
  const stopOf = async (c: ReturnType<typeof oc>, seams: OcSeams = {}) => {
    const runs: OcCall[] = [];
    const { cleanup } = await ocSetup(c, runs, {}, seams);
    await c.prompt("top");
    c.push(ocEnded("top"));
    await untilTrue(() => runs.some((r) => r.event === "stop"));
    cleanup();
    return runs.find((r) => r.event === "stop")?.payload ?? {};
  };
  const c = oc(dir, tree());
  expect((await stopOf(c)).session_tokens).toBe(20 + 3 + 100);
  // The children were listed by the parent's id, page after page.
  expect(c.named("session.list")).toEqual([{ parentID: "top" }, { parentID: "top", cursor: "2" }]);
  // A child's get that fails (a listed child the server has no record of): the sum is null.
  const withGhost = oc(dir, tree());
  const listOf = withGhost.ctx as unknown as { session: { list: (a: Obj) => Promise<unknown> } };
  const realList = listOf.session.list;
  listOf.session.list = async (a: Obj) => {
    const page = (await realList(a)) as { data: Obj[]; cursor: unknown };
    return a.cursor ? page : { ...page, data: [...page.data, { id: "ghost" }] };
  };
  expect((await stopOf(withGhost)).session_tokens).toBeNull();
  // Past the bound: null.
  const slow = oc(dir, tree());
  const slowCtx = slow.ctx as unknown as { session: { list: (a: Obj) => Promise<unknown> } };
  slowCtx.session.list = () => new Promise(() => {});
  const payload = await stopOf(slow, { tokensWait: 30 });
  expect(payload.session_tokens).toBeNull();
  expect(payload.session_id).toBe("top");
  // With the mode off nothing is read and no sum is sent (AC-32).
  writeFileSync(
    index,
    JSON.stringify({
      item: "w1",
      owner: "top",
      until: "2099-01-01T00:00:00Z",
      on: false,
      exits: [],
    }),
  );
  const off = oc(dir, tree());
  expect("session_tokens" in (await stopOf(off))).toBe(false);
  // The one get classifies the session, which the stream never showed created; no token read.
  expect(off.named("session.get")).toEqual([{ sessionID: "top" }]);
  expect(off.named("session.list")).toEqual([]);
});

test("2026-12-18-001 AC-30: a prompt whose text is the plugin's last synthetic message is sent with person false and leaves the turn's bookkeeping, so the next end continues the block; another sends no person key", async () => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("done") } });
  const runs: OcCall[] = [];
  const reason = "Crew: the Persistent mode holds work w1 until it is proven.";
  const { cleanup } = await ocSetup(c, runs, { stop: [{ decision: "block", reason }, {}] });
  const prompt = (text: string) =>
    (async () => c.hooks.prompt?.({ sessionID: "top", prompt: { text } }))();
  await prompt("do the task");
  c.push(ocEnded("top"));
  await untilTrue(() => c.named("session.synthetic").length === 1);
  await prompt(reason);
  const prompts = runs.filter((r) => r.event === "prompt");
  expect(prompts.at(-1)?.payload.person).toBe(false);
  expect("person" in (prompts[0]?.payload ?? {})).toBe(false);
  c.push(ocEnded("top"));
  await untilTrue(() => runs.filter((r) => r.event === "stop").length === 2);
  expect(runs.filter((r) => r.event === "stop")[1]?.payload.stop_hook_active).toBe(true);
  await prompt("a person's next words");
  expect("person" in (runs.filter((r) => r.event === "prompt").at(-1)?.payload ?? {})).toBe(false);
  cleanup();
});

test("2026-12-18-001 AC-30: the generated plugin carries CREW_VERSION, and crew runtime check prints it, stale when older than the engine", () => {
  expect(opencodePlugin("/opt/crew", TIMEOUTS)).toContain(`const CREW_VERSION = "${VERSION}";`);
  const root = fakeRoot();
  const dirs = { project: realpathSync(tempDir("crew-project-")), home: tempDir("crew-home-") };
  expect("files" in installRuntime(RUNTIMES.opencode, "project", dirs, root)).toBe(true);
  expect(checkRuntime(RUNTIMES.opencode, "project", dirs, root).lines).toContain(
    `version: ${VERSION}`,
  );
  const plugin = join(dirs.project, ".opencode", "plugins", "wizardingcode-crew.js");
  writeFileSync(plugin, readFileSync(plugin, "utf8").replace(`"${VERSION}"`, '"0.0.1"'));
  expect(checkRuntime(RUNTIMES.opencode, "project", dirs, root).lines).toContain(
    `version: 0.0.1 stale (the engine is ${VERSION})`,
  );
});

test("2026-12-18-001 AC-27: the engine reads the session_tokens the OpenCode 2 plugin sends at a stop, and drops a value that is no number (AC-31's third observation)", () => {
  const read = (session_tokens: unknown) =>
    RUNTIMES.opencode.readPayload("stop", { session_id: "ses_01", session_tokens }, "/work");
  expect(read(129_559).session_tokens).toBe(129_559);
  expect(read(0).session_tokens).toBe(0);
  // Null is the plugin's word that it could not read the sum.
  expect(read(null).session_tokens).toBeNull();
  for (const bad of ["12", Number.NaN, undefined])
    expect("session_tokens" in read(bad), String(bad)).toBe(false);
});

/** A directory whose index names a Persistent mode on, with the owner given. */
const modeDir = (owner: string | null, on = true) => {
  const dir = realpathSync(tempDir("opencode-mode-"));
  mkdirSync(join(dir, ".crew", "local"), { recursive: true });
  writeFileSync(
    join(dir, ".crew", "local", "persistent.json"),
    JSON.stringify({ item: "w1", owner, until: "2099-01-01T00:00:00Z", on, exits: [] }),
  );
  return dir;
};
const spent = (input: number) => ({ input, output: 0, reasoning: 0, cache: { read: 0, write: 0 } });
const KID = (dir: string, input: number) => ({
  info: { parentID: "top", agent: "general", location: { directory: dir }, tokens: spent(input) },
  messages: said("x"),
});

test("2026-12-18-001 AC-27: the plugin sums the children of every page of the list, and a list in a shape it does not know is a sum it could not read, traced and asked for again at the next stop", async () => {
  const dir = modeDir("top");
  const tree = {
    top: { info: { ...TOP(dir), tokens: spent(1) }, messages: said("done") },
    k1: KID(dir, 10),
    k2: KID(dir, 100),
    k3: KID(dir, 1000),
    k4: KID(dir, 10_000),
    k5: KID(dir, 100_000),
  };
  const c = oc(dir, tree);
  const runs: OcCall[] = [];
  const { cleanup, path } = await ocSetup(c, runs);
  const real = (c.ctx as unknown as { session: { list: unknown } }).session;
  const list = real.list;
  real.list = async () => ({ sessions: [] });
  const stops = () => runs.filter((r) => r.event === "stop");
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => stops().length === 1);
  expect(stops()[0]?.payload.session_tokens).toBeNull();
  expect(readFileSync(path, "utf8")).toContain('"outcome":"session.tokens"');
  real.list = list;
  await c.prompt("top");
  c.push(ocEnded("top"));
  await untilTrue(() => stops().length === 2);
  expect(stops()[1]?.payload.session_tokens).toBe(111_111);
  cleanup();
});

test("2026-12-18-001 AC-27: the shell call that turned the mode on carries the session's sum to the engine, for the mode's starting point; no other tool call reads one", async () => {
  const after = async (owner: string | null, tool = "shell", on = true) => {
    const dir = modeDir(owner, on);
    const c = oc(dir, { top: { info: { ...TOP(dir), tokens: spent(70) }, messages: said("x") } });
    const runs: OcCall[] = [];
    const { cleanup } = await ocSetup(c, runs);
    await c.after({ tool, sessionID: "top", input: { command: "x" }, result: {} });
    await untilTrue(() => runs.some((r) => r.event === "post-tool-use"));
    cleanup();
    return runs.find((r) => r.event === "post-tool-use")?.payload ?? {};
  };
  const binding = await after(null);
  expect(binding.session_tokens).toBe(70);
  expect(RUNTIMES.opencode.readPayload("post-tool-use", binding, "/w").session_tokens).toBe(70);
  expect("session_tokens" in (await after("top"))).toBe(false);
  expect("session_tokens" in (await after(null, "read"))).toBe(false);
  expect("session_tokens" in (await after(null, "shell", false))).toBe(false);
});

test("2026-12-18-001 AC-40: a message another Claude Code session sent is read with person false", () => {
  // The payload Claude Code 2.1.354 gave its UserPromptSubmit hook, recorded on 2026-12-22.
  const prompt =
    '<cross-session-message from="uds:/tmp/cc-socks/69103.sock" from-name="x" from-mode="bypass">\nsay pong\n</cross-session-message>';
  expect(RUNTIMES.claude.readPayload("prompt", { session_id: "s", prompt }, "/w").person).toBe(
    false,
  );
});

test("2026-12-18-001 AC-30: the engine reads person false from the OpenCode 2 plugin's prompt, and no person key from any other", () => {
  const read = (extra: Record<string, unknown>) =>
    RUNTIMES.opencode.readPayload("prompt", { session_id: "ses_01", ...extra }, "/work");
  expect(read({ person: false }).person).toBe(false);
  expect("person" in read({})).toBe(false);
  expect("person" in read({ person: true })).toBe(false);
});

test("2026-12-18-001 AC-40: on Claude Code a prompt the runtime wrote itself is read with person false, and a person's with no person key", () => {
  const read = (prompt: unknown) =>
    RUNTIMES.claude.readPayload("prompt", { session_id: "s", prompt }, "/work");
  // The payload Claude Code 2.1.354 gave its UserPromptSubmit hook, recorded on 2026-12-22.
  const notification =
    "<task-notification>\n<task-id>a2037af1249648dac</task-id>\n<status>completed</status>\n</task-notification>";
  expect(read(notification).person).toBe(false);
  expect(
    read('<agent-message from="ab5840d68b9819999">\nThe report\n</agent-message>').person,
  ).toBe(false);
  for (const own of ["aprovo", `why does it say ${notification}?`, "<task-notifications> how?", 7])
    expect("person" in read(own), String(own)).toBe(false);
});

test("2026-12-18-001 AC-27: a child of any kind started after the first read is counted at the next stop, and a list that repeats a cursor is a sum not read", async () => {
  const dir = modeDir("top");
  const tree: Record<string, { info?: unknown; messages?: unknown }> = {
    top: { info: { ...TOP(dir), tokens: spent(1) }, messages: said("done") },
  };
  const c = oc(dir, tree);
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  const stops = () => runs.filter((r) => r.event === "stop");
  const end = async (n: number) => {
    await c.prompt("top");
    c.push(ocEnded("top"));
    await untilTrue(() => stops().length === n);
    return stops()[n - 1]?.payload.session_tokens;
  };
  expect(await end(1)).toBe(1);
  tree.late = KID(dir, 40);
  expect(await end(2)).toBe(41);
  let pages = 0;
  (c.ctx as unknown as { session: { list: unknown } }).session.list = async () => {
    pages += 1;
    return { data: [{ id: "late" }], cursor: { previous: null, next: "same" } };
  };
  expect(await end(3)).toBeNull();
  expect(pages).toBe(2);
  cleanup();
});

test("2026-12-18-001 AC-27: a session opened in a subfolder of the project finds the project's index and sends its sum; a folder that is a repository of its own is its own project", async () => {
  const sum = async (dir: string) => {
    const c = oc(dir, { top: { info: { ...TOP(dir), tokens: spent(70) }, messages: said("x") } });
    const runs: OcCall[] = [];
    const { cleanup } = await ocSetup(c, runs);
    await c.prompt("top");
    c.push(ocEnded("top"));
    await untilTrue(() => runs.some((r) => r.event === "stop"));
    cleanup();
    return runs.find((r) => r.event === "stop")?.payload.session_tokens;
  };
  const root = modeDir("top");
  mkdirSync(join(root, ".git"));
  const deep = join(root, "packages", "a");
  mkdirSync(deep, { recursive: true });
  expect(await sum(deep)).toBe(70);
  mkdirSync(join(deep, ".git"));
  expect(await sum(deep)).toBeUndefined();
});

test("2026-12-18-001 AC-43: OpenCode 2's execute tool reaches the engine's PreToolUse under its own name, with its code", async () => {
  const dir = modeDir("top");
  const c = oc(dir, { top: { info: TOP(dir), messages: said("x") } });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  await c.before({ tool: "execute", sessionID: "top", input: { code: "tools.opencode" } });
  const raw = runs.find((r) => r.event === "pre-tool-use")?.payload ?? {};
  cleanup();
  expect(RUNTIMES.opencode.readPayload("pre-tool-use", raw, dir)).toMatchObject({
    session_id: "top",
    tool_name: "execute",
    tool_input: { code: "tools.opencode" },
  });
});

// Item 2026-12-24-001: the plugin tells the engine of a role's launch and of every end, and keeps the wake time of a quiet turn's end.

const ROLE_KID = (directory: string, parentID = "top", agent = "crew-judge") => ({
  parentID,
  agent,
  location: { directory },
});
/** A project folder with a Persistent mode on, whose owner is the session "top". */
const quietModeDir = () => {
  const dir = realpathSync(tempDir("crew-mode-"));
  mkdirSync(join(dir, ".crew", "local"), { recursive: true });
  writeFileSync(
    join(dir, ".crew", "local", "persistent.json"),
    JSON.stringify({
      item: "w1",
      owner: "top",
      until: "2099-01-01T00:00:00Z",
      on: true,
      exits: [],
    }),
  );
  return dir;
};
const roleHooks = (runs: OcCall[]) =>
  runs
    .filter((r) => r.event === "agent-spawn" || r.event === "subagent-stop")
    .map((r) => [r.event, r.payload.agent_id, r.payload.last_assistant_message]);

test("2026-12-24-001 AC-2: the OpenCode 2 plugin runs agent-spawn once per launch of a crew role, a resumed one and one it never saw created included, and none for another child or a top-level session", async () => {
  const c = oc("/work", {
    top: { info: TOP("/work"), messages: said("done") },
    kid: { info: ROLE_KID("/work"), messages: said("the ruling") },
    other: { info: ROLE_KID("/work", "top", "general"), messages: said("x") },
    away: { info: ROLE_KID("/elsewhere"), messages: said("x") },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  c.push(ocEnded("top", "started"), ocEnded("other", "started"), ocEnded("away", "started"));
  c.push(ocEnded("kid", "started"), ocEnded("kid"));
  await untilTrue(() => roleHooks(runs).length === 2);
  // A follow-up starts the same child again; a turn another replaced is one launch, not two.
  c.push(ocEnded("kid", "started"));
  c.push({ ...ocEnded("kid", "interrupted"), data: { sessionID: "kid", reason: "superseded" } });
  c.push(ocEnded("kid", "started"), ocEnded("kid"));
  await untilTrue(() => roleHooks(runs).length === 4);
  await tick();
  expect(roleHooks(runs)).toEqual([
    ["agent-spawn", "kid", undefined],
    ["subagent-stop", "kid", "the ruling"],
    ["agent-spawn", "kid", undefined],
    ["subagent-stop", "kid", "the ruling"],
  ]);
  const spawned = runs.find((r) => r.event === "agent-spawn");
  expect(spawned?.payload).toEqual({
    session_id: "top",
    cwd: "/work",
    agent_id: "kid",
    agent_type: "crew-judge",
  });
  // The hook's child process has a bound of its own kind: a role's.
  expect(spawned?.bound).toBe(TIMEOUTS["subagent-stop"] * 1000);
  cleanup();
});

test("2026-12-24-001 AC-2: a crew role that failed, was interrupted, gave no text or cannot be read is told as ended with no answer, once, so nothing waits for it", async () => {
  const c = oc("/work", {
    failed: { info: ROLE_KID("/work"), messages: said("an earlier text") },
    stopped: { info: ROLE_KID("/work"), messages: said("an earlier text") },
    silent: { info: ROLE_KID("/work"), messages: [{ type: "idle" }] },
    broken: { info: ROLE_KID("/work") },
  });
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs);
  const ends = {
    failed: "failed",
    stopped: "interrupted",
    silent: "succeeded",
    broken: "succeeded",
  };
  for (const [id, how] of Object.entries(ends)) c.push(ocEnded(id, "started"), ocEnded(id, how));
  await untilTrue(() => runs.filter((r) => r.event === "subagent-stop").length === 4);
  for (const id of Object.keys(ends)) {
    const mine = roleHooks(runs).filter(([, agent]) => agent === id);
    expect(mine).toEqual([
      ["agent-spawn", id, undefined],
      ["subagent-stop", id, ""],
    ]);
  }
  // A second end with no launch between tells nothing more.
  c.push(ocEnded("failed", "failed"));
  await tick();
  expect(runs.filter((r) => r.event === "subagent-stop").length).toBe(4);
  cleanup();
});

test("2026-12-24-001 AC-2: with a mode on, the parent's Stop waits for the launch and the end of its roles to reach the engine", async () => {
  const dir = quietModeDir();
  for (const held of ["agent-spawn", "subagent-stop"]) {
    const c = oc(dir, {
      top: { info: TOP(dir), messages: said("waiting") },
      kid: { info: ROLE_KID(dir), messages: said("the ruling") },
    });
    const runs: OcCall[] = [];
    let open: () => void = () => {};
    const gate = { [held]: new Promise<void>((r) => (open = r)) };
    const { cleanup } = await ocSetup(c, runs, {}, {}, gate);
    await c.prompt("top");
    c.push(ocEnded("kid", "started"));
    if (held === "subagent-stop") c.push(ocEnded("kid"));
    await untilTrue(() => runs.some((r) => r.event === held));
    c.push(ocEnded("top"));
    await tick();
    expect(runs.some((r) => r.event === "stop")).toBe(false);
    open();
    await untilTrue(() => runs.some((r) => r.event === "stop"));
    cleanup();
  }
});

/** The plugin's wake timers under the test's hand: each with its delay, fired once by the test. */
const handTimers = () => {
  const all: { ms: number; run: () => void; over: boolean }[] = [];
  return {
    all,
    due: () => all.filter((t) => !t.over),
    fire: () => {
      const next = all.find((t) => !t.over);
      if (!next) throw new Error("no wake is due");
      next.over = true;
      next.run();
    },
    seams: {
      setTimer: (run: () => void, ms: number) => {
        all.push({ ms, run, over: false });
        return all.length - 1;
      },
      clearTimer: (timer: unknown) => {
        const mine = all[timer as number];
        if (mine) mine.over = true;
      },
    },
  };
};
const stepStarted = (sessionID: string) => ({ type: "session.step.started", data: { sessionID } });
const compacting = (sessionID: string, reason: "auto" | "manual" = "manual") => ({
  type: "session.compaction.started",
  data: { sessionID, reason },
});
/** A top-level session whose first turn has ended, with the engine's Stop answers in order and the wakes by hand. */
const waitingTop = async (stop: unknown[], gate?: Record<string, Promise<void>>) => {
  const c = oc("/work", { top: { info: TOP("/work"), messages: said("waiting") } });
  const runs: OcCall[] = [];
  const timers = handTimers();
  const { cleanup, path } = await ocSetup(c, runs, { stop }, timers.seams, gate);
  const stops = () => runs.filter((r) => r.event === "stop");
  const outcomes = () =>
    traced(path)
      .filter((l) => l.kind === "hold")
      .map((l) => l.outcome);
  await c.prompt("top");
  c.push(ocEnded("top", "started"), stepStarted("top"), ocEnded("top"));
  await untilTrue(() => stops().length === 1);
  return { c, timers, cleanup, stops, outcomes, woken: () => c.named("session.synthetic").length };
};
const WAIT = { wakeAfterSeconds: 1800 };

const WAKE_MS = 1_800_000;
const RETRY_MS = 60_000;
/** The length of the wait a Stop's answer leaves, in milliseconds; 0 for none. */
const waitOf = (answer: unknown) =>
  ((answer as { wakeAfterSeconds?: number }).wakeAfterSeconds ?? 0) * 1000;
/** What the contracts ask of a session after a step: the wakes due, how many were ever set (so none is put off), the Stops asked, the messages sent to reopen the turn, and the length of the wait that still stands (0 for none). */
type WaitModel = { due: number[]; set: number; stops: number; woken: number; wait: number };
/** One session played step by step against the contracts' model, with turns that are cut short when `cuts`; the first difference, or null. */
const playWaits = async (seed: number, cuts = false): Promise<string | null> => {
  const next = seeded(seed);
  const stop: unknown[] = [WAIT];
  const gate: Record<string, Promise<void>> = {};
  const w = await waitingTop(stop, gate);
  const m: WaitModel = { due: [WAKE_MS], set: 1, stops: 1, woken: 0, wait: WAKE_MS };
  const log: string[] = [];
  const now = () =>
    JSON.stringify([
      w.timers.due().map((t) => t.ms),
      w.timers.all.length,
      w.stops().length,
      w.woken(),
    ]);
  const differs = async () => {
    const want = JSON.stringify([m.due, m.set, m.stops, m.woken]);
    const from = Date.now();
    while (now() !== want && Date.now() - from < 2000) await tick(2);
    await tick(3);
    return now() === want ? null : `${log.join(", ")}: ${now()}, not ${want}`;
  };
  const begin = () => w.c.push(ocEnded("top", "started"), stepStarted("top"));
  const end = (answer: unknown, due: number[]) => {
    stop[0] = answer;
    w.c.push(ocEnded("top"));
    m.stops += 1;
    m.set += due.length;
    m.due = due;
    m.wait = waitOf(answer);
  };
  /** The turn is cut short, and not by the person: a wait that stands has one new wake of its length. */
  const cut = (how: string, reason?: string) => {
    w.c.push(ocEnded("top", how, reason));
    m.due = m.wait ? [m.wait] : [];
    m.set += m.due.length;
  };
  /** The person stops the turn: the wait is over. */
  const stopped = () => {
    w.c.push(ocEnded("top", "interrupted", "user"));
    m.due = [];
    m.wait = 0;
  };
  const beginCut = () => {
    begin();
    m.due = [];
  };
  const fire = (answer: unknown, due: number[]) => {
    stop[0] = answer;
    w.timers.fire();
    m.stops += 1;
    m.set += due.length;
    m.due = due;
    if (answer === WAIT || !Object.keys(answer as object).length) m.wait = waitOf(answer);
  };
  /** The engine's answer to what `ask` asks it is held while `during` happens; what differed before that, or null. */
  const whileJudged = async (ask: () => void, during: () => void) => {
    let open: () => void = () => {};
    gate.stop = new Promise<void>((r) => (open = r));
    ask();
    const asked = await differs();
    during();
    await tick(3);
    delete gate.stop;
    open();
    return asked;
  };
  /** A turn that begins while the engine judges what `ask` asked it: the answer is another turn's. */
  const overtaken = async (ask: () => void) => {
    const wrong = (await whileJudged(ask, begin)) ?? (await differs());
    end(WAIT, [WAKE_MS]);
    return wrong;
  };
  /** A turn that waits, and the next one cut while the engine still judges the first. */
  const cutWhileJudged = (ended: unknown, then = () => {}) =>
    whileJudged(
      () => {
        begin();
        end(WAIT, []);
      },
      () => {
        begin();
        w.c.push(ended);
        then();
      },
    );
  /** A turn cut before its first step while the engine judges a wake: the answer reopens nothing, and the cut says what follows. */
  const cutAtWake = (answer: unknown, cutting: () => void) =>
    whileJudged(
      () => fire(answer, []),
      () => {
        w.c.push(ocEnded("top", "started"));
        cutting();
      },
    );
  /** A compaction the person asked for: however it ends, the wait stays as it is. */
  const compaction = (how?: string, reason?: string) =>
    w.c.push(ocEnded("top", "started"), compacting("top"), ocEnded("top", how, reason));
  const steps: Record<string, () => unknown> = {
    compaction: () => compaction(),
    "failed compaction": () => compaction("failed"),
    "stopped compaction": () => compaction("interrupted", "user"),
    "turn that waits": () => (begin(), end(WAIT, [WAKE_MS])),
    "turn let end": () => (begin(), end({}, [])),
    "turn with no time": () => (begin(), end({ wakeAfterSeconds: 0 }, [])),
    "turn overtaken": () => (begin(), overtaken(() => end(WAIT, []))),
  };
  if (cuts)
    Object.assign(steps, {
      "turn that waits less": () => (begin(), end({ wakeAfterSeconds: 600 }, [600_000])),
      "turn that fails": () => (beginCut(), cut("failed")),
      "turn cut for inactivity": () => (beginCut(), cut("interrupted", "inactivity")),
      "turn the person stops": () => (beginCut(), stopped()),
      "turn replaced, then failed": () => {
        beginCut();
        w.c.push(ocEnded("top", "interrupted", "superseded"));
        begin();
        cut("failed");
      },
      "turn held": () => {
        begin();
        end(OC_BLOCK, []);
        m.woken += 1;
      },
      "turn cut by a shutdown": () => (beginCut(), cut("interrupted", "shutdown")),
      "turn that fails before a step": () => (w.c.push(ocEnded("top", "started")), cut("failed")),
      "turn that fails in its own compaction": () => (
        w.c.push(ocEnded("top", "started"), compacting("top", "auto")), cut("failed")
      ),
      "turn the person stops before a step": () => (w.c.push(ocEnded("top", "started")), stopped()),
      "turn that fails after a compaction": () => (
        w.c.push(ocEnded("top", "started"), compacting("top"), stepStarted("top")), cut("failed")
      ),
      "turn that fails during a judgement": async () => {
        const wrong = await cutWhileJudged(ocEnded("top", "failed"));
        m.due = [WAKE_MS];
        m.set += 1;
        return wrong;
      },
      "turn the person stops during a judgement": async () => {
        const wrong = await cutWhileJudged(ocEnded("top", "interrupted", "user"));
        m.wait = 0;
        return wrong;
      },
      // The stream ends in the turn: the plugin did not see this period start on the new one.
      "turn that fails after a resubscription": async () => {
        beginCut();
        await untilTrue(() => w.timers.due().length === 0);
        const streams = w.c.subscribed.length;
        w.c.endStream();
        await untilTrue(() => w.c.subscribed.length > streams);
        cut("failed");
      },
      // Another turn starts before that failure is read: the wake is that turn's to leave.
      "failure overtaken": async () => {
        const wrong = (await cutWhileJudged(ocEnded("top", "failed"), begin)) ?? (await differs());
        cut("failed");
        return wrong;
      },
    });
  const wakes: Record<string, () => unknown> = {
    "wake that waits": () => fire(WAIT, [WAKE_MS]),
    "wake unjudged": () => fire("no JSON", [RETRY_MS]),
    "wake with no reason": () => fire({ decision: "block" }, [RETRY_MS]),
    "wake held": () => {
      fire(OC_BLOCK, []);
      m.woken += 1;
    },
    "wake let end": () => fire({}, []),
    "wake undelivered": async () => {
      w.c.fail["session.synthetic"] = true;
      fire(OC_BLOCK, [RETRY_MS]);
      m.woken += 1;
      const wrong = await differs();
      delete w.c.fail["session.synthetic"];
      return wrong;
    },
    "wake overtaken": () => overtaken(() => fire(OC_BLOCK, [])),
  };
  if (cuts)
    for (const [answered, answer] of [
      ["held", OC_BLOCK],
      ["that waits", WAIT],
      ["unjudged", "no JSON"],
      ["let end", {}],
    ] as const)
      Object.assign(wakes, {
        [`wake ${answered}, the person stopping`]: () => cutAtWake(answer, stopped),
        [`wake ${answered}, the turn failing`]: () => cutAtWake(answer, () => cut("failed")),
      });
  try {
    for (let k = 0; k < 10; k++) {
      const all = Object.entries(m.due.length ? { ...steps, ...wakes } : steps);
      const [name, run] = all[Math.floor(next() * all.length)] as [string, () => unknown];
      log.push(name);
      const wrong = ((await run()) as string | null | undefined) || (await differs());
      if (typeof wrong === "string") return wrong;
    }
    return null;
  } catch (error) {
    return `${log.join(", ")}: ${String(error)}`;
  } finally {
    w.cleanup();
  }
};

test("2026-12-24-001 AC-1: over many orders of turns, compactions and wakes, a session the engine left waiting has a wake due until a turn starts or the engine lets it end, and no answer reaches a turn it does not judge", async () => {
  for (let seed = 1; seed <= 40; seed++) {
    let wrong: string | null;
    try {
      wrong = await playWaits(seed);
    } catch (error) {
      wrong = `the first wait: ${String(error)}`;
    }
    if (wrong) console.log(`\n2026-12-24-001 AC-1 counterexample: seed ${seed}: ${wrong}`);
    expect(wrong, `seed ${seed}`).toBeNull();
  }
}, 120_000);

test("2026-12-25-001 AC-1: over many orders of turns that end, fail or are stopped, a wait whose turn fails has one new wake of its length, and one the person stopped or the engine let end has none", async () => {
  for (let seed = 1; seed <= 60; seed++) {
    let wrong: string | null;
    try {
      wrong = await playWaits(seed, true);
    } catch (error) {
      wrong = `the first wait: ${String(error)}`;
    }
    if (wrong) console.log(`\n2026-12-25-001 AC-1 counterexample: seed ${seed}: ${wrong}`);
    expect(wrong, `seed ${seed}`).toBeNull();
  }
}, 120_000);

test("2026-12-25-001 AC-1: the trace says when a turn cut short renewed the wait", async () => {
  const w = await waitingTop([WAIT]);
  await untilTrue(() => w.timers.due().length === 1);
  w.c.push(ocEnded("top", "started"), stepStarted("top"), ocEnded("top", "failed"));
  await untilTrue(() => w.timers.all.length === 2);
  expect(w.outcomes()).toEqual(["waiting", "renewed"]);
  w.cleanup();
});

test("2026-12-25-001 AC-1: a session that never waited, one deleted and the plugin's end get no wake from a turn that fails", async () => {
  const fails = (w: Awaited<ReturnType<typeof waitingTop>>) =>
    w.c.push(ocEnded("top", "started"), stepStarted("top"), ocEnded("top", "failed"));
  const never = await waitingTop([{}]);
  fails(never);
  await tick();
  expect(never.timers.all).toEqual([]);
  never.cleanup();
  const deleted = await waitingTop([WAIT]);
  await untilTrue(() => deleted.timers.due().length === 1);
  fails(deleted);
  deleted.c.push({ ...ocEnded("top"), type: "session.deleted" });
  await tick();
  expect(deleted.timers.due()).toEqual([]);
  deleted.cleanup();
  // The failure is read and waits behind a judgement when the plugin ends.
  const gate: Record<string, Promise<void>> = {};
  const w = await waitingTop([WAIT, WAIT], gate);
  await untilTrue(() => w.timers.due().length === 1);
  let open: () => void = () => {};
  gate.stop = new Promise<void>((r) => (open = r));
  w.c.push(ocEnded("top", "started"), stepStarted("top"), ocEnded("top"));
  await untilTrue(() => w.stops().length === 2);
  fails(w);
  await tick();
  w.cleanup();
  open();
  await tick();
  expect(w.timers.due()).toEqual([]);
});

test("2026-12-24-001 AC-3: at the wake time of a quiet end the plugin asks the engine again with quiet_over, and the block reopens the turn", async () => {
  const w = await waitingTop([WAIT, OC_BLOCK, {}]);
  await untilTrue(() => w.timers.due().length === 1);
  expect(w.timers.all.map((t) => t.ms)).toEqual([1_800_000]);
  expect(w.woken()).toBe(0);
  w.timers.fire();
  await untilTrue(() => w.woken() === 1);
  // The woken turn ends as any other, and no second wake follows.
  w.c.push(ocEnded("top", "started"), stepStarted("top"), ocEnded("top"));
  await untilTrue(() => w.stops().length === 3);
  expect(w.stops().map((r) => r.payload.quiet_over)).toEqual([undefined, true, undefined]);
  await untilTrue(() => w.outcomes().at(-1) === "released");
  expect(w.timers.due()).toEqual([]);
  w.cleanup();
});

test("2026-12-24-001 AC-3: a turn that starts, a deleted session and the plugin's end each take the wake away", async () => {
  const ways: ((w: Awaited<ReturnType<typeof waitingTop>>) => void)[] = [
    (w) => w.c.push(ocEnded("top", "started"), stepStarted("top")),
    (w) => w.c.push({ ...ocEnded("top"), type: "session.deleted" }),
    (w) => w.cleanup(),
  ];
  for (const way of ways) {
    const w = await waitingTop([WAIT, OC_BLOCK]);
    await untilTrue(() => w.timers.due().length === 1);
    way(w);
    await untilTrue(() => w.timers.due().length === 0);
    w.cleanup();
  }
});

test("2026-12-24-001 AC-3: a turn that starts while the engine judges makes the wake's block late and sets no wake for the turn it replaced", async () => {
  let open: () => void = () => {};
  const first = await waitingTop([WAIT], { stop: new Promise<void>((r) => (open = r)) });
  first.c.push(ocEnded("top", "started"), stepStarted("top"));
  await tick();
  open();
  await untilTrue(() => first.outcomes().length === 1);
  expect(first.timers.all).toEqual([]);
  first.cleanup();
  const gate: Record<string, Promise<void>> = {};
  const w = await waitingTop([WAIT, OC_BLOCK], gate);
  await untilTrue(() => w.timers.due().length === 1);
  gate.stop = new Promise<void>((r) => (open = r));
  w.timers.fire();
  await untilTrue(() => w.stops().length === 2);
  w.c.push(ocEnded("top", "started"), stepStarted("top"));
  await tick();
  open();
  await untilTrue(() => w.outcomes().at(-1) === "late");
  expect(w.woken()).toBe(0);
  w.cleanup();
});

test("2026-12-24-001 AC-3: a compaction that starts while the engine judges keeps the wake and the block", async () => {
  for (const answer of [WAIT, OC_BLOCK]) {
    const gate: Record<string, Promise<void>> = {};
    const w = await waitingTop([WAIT, answer], gate);
    await untilTrue(() => w.timers.due().length === 1);
    let open: () => void = () => {};
    gate.stop = new Promise<void>((r) => (open = r));
    w.timers.fire();
    await untilTrue(() => w.stops().length === 2);
    w.c.push(ocEnded("top", "started"));
    await tick();
    open();
    if (answer === WAIT) await untilTrue(() => w.timers.due().length === 1);
    else await untilTrue(() => w.woken() === 1);
    w.cleanup();
  }
});

test("2026-12-24-001 AC-3: a wake the engine could not judge or the session did not take is tried again in a minute, and one that finds nothing to hold is the last", async () => {
  const w = await waitingTop([WAIT, "no JSON", OC_BLOCK, {}]);
  w.c.fail["session.synthetic"] = true;
  for (const ms of [1_800_000, 60_000, 60_000]) {
    await untilTrue(() => w.timers.due().length === 1);
    expect(w.timers.due()[0]?.ms).toBe(ms);
    w.timers.fire();
  }
  await untilTrue(() => w.outcomes().at(-1) === "released");
  expect(w.stops().map((r) => r.payload.quiet_over)).toEqual([undefined, true, true, true]);
  expect(w.timers.due()).toEqual([]);
  w.cleanup();
});

test("2026-12-24-001 AC-2: a role's session deleted while it is out is told as ended, and a parent's end waits for a role whose session is still being read", async () => {
  const dir = quietModeDir();
  const c = oc(dir, {
    top: { info: TOP(dir), messages: said("waiting") },
    kid: { info: ROLE_KID(dir), messages: said("the ruling") },
  });
  // The child's session answers late: until then the plugin cannot know it is a role of this one.
  const session = c.ctx.session as { get: (a: { sessionID: string }) => Promise<unknown> };
  const read = session.get;
  let open: () => void = () => {};
  const late = new Promise<void>((r) => (open = r));
  session.get = async (a) => {
    if (a.sessionID === "kid") await late;
    return read(a);
  };
  const runs: OcCall[] = [];
  const { cleanup } = await ocSetup(c, runs, {}, { ctxWait: 5000, tokensWait: 5 });
  await c.prompt("top");
  c.push(ocEnded("kid", "started"), ocEnded("top"));
  await tick(60);
  expect(runs.some((r) => r.event === "stop")).toBe(false);
  open();
  await untilTrue(() => runs.some((r) => r.event === "stop"));
  expect(runs.map((r) => r.event).filter((e) => e !== "prompt" && e !== "session-start")).toEqual([
    "agent-spawn",
    "stop",
  ]);
  c.push({ ...ocEnded("kid"), type: "session.deleted" });
  await untilTrue(() => runs.some((r) => r.event === "subagent-stop"));
  expect(roleHooks(runs).at(-1)).toEqual(["subagent-stop", "kid", ""]);
  cleanup();
});
