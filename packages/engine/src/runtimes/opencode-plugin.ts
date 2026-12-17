/**
 * The JavaScript module `crew runtime install opencode` writes under `.opencode/plugins/` (SP6 Task 4
 * AC-4; ADR 0011). OpenCode 2 loads a plugin as a default definition with an `id` and a `setup(ctx)`
 * and runs no V1 function export (its migration page, read on 2026-12-17; a file exporting functions
 * alone is refused with "Plugin must export a default definition with an id and an effect or setup
 * function", seen on 2.6.1). The one default export carries both entries the page names: `setup`
 * registers `execute.before` and `execute.after` on `ctx.tool` and reads `session.created` from
 * `ctx.event.subscribe`, and `server` returns the V1 hooks for an OpenCode 1.18.29 or later, which
 * reads an object entry point's `server()` alone. Neither API has a stdout contract and V2 injects no
 * shell, so the plugin runs the engine's hook as a child `node` with the payload on stdin and throws
 * the engine's reason on a deny or an ask; anything else, a hook that cannot run included, holds
 * nothing (the engine fails open). The module has no named export: a V1 loader calls each one as a
 * plugin. The last parameters of `setup` and `server` are the test's seams (a stubbed runner, a root).
 */
export function opencodePlugin(root: string): string {
  return `// WizardingCode Developer Crew: the OpenCode plugin the crew engine wrote (crew runtime install opencode).
// It runs the engine's hooks as a child node process; a denied tool call throws the engine's reason.
import { spawn } from "node:child_process";

const ROOT = ${JSON.stringify(root)};
const RUNTIME = "opencode";

const execNode = (root, event, payload, cwd) =>
  new Promise((resolve, reject) => {
    const child = spawn("node", [root + "/dist/crew.mjs", "hook", event, "--runtime", RUNTIME], {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let text = "";
    child.stdout.on("data", (chunk) => {
      text += chunk;
    });
    child.on("error", reject);
    child.on("close", () => resolve(text));
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });

const isObject = (value) => Boolean(value) && typeof value === "object";

function runner(directory, exec, root) {
  return async (event, payload, mayThrow) => {
    let text;
    try {
      text = await exec(root, event, payload, directory);
    } catch {
      return; // the engine fails open: a hook that cannot run holds nothing
    }
    let answer;
    try {
      answer = JSON.parse(text);
    } catch {
      return;
    }
    const output = isObject(answer) ? answer.hookSpecificOutput : undefined;
    const decision = isObject(output) ? output.permissionDecision : undefined;
    if (mayThrow && (decision === "deny" || decision === "ask")) {
      throw new Error(typeof output.permissionDecisionReason === "string" ? output.permissionDecisionReason : "Crew: denied");
    }
  };
}

const call = (directory, sessionID, tool, input) => ({
  session_id: sessionID,
  cwd: directory,
  tool_name: tool,
  tool_input: isObject(input) ? input : undefined,
});

export default {
  id: "wizardingcode-crew",
  // OpenCode 2: one mutable event per hook, the tool's arguments on event.input.
  async setup(ctx, exec = execNode, root = ROOT) {
    const directory = ctx.location.directory;
    const run = runner(directory, exec, root);
    const of = (event) => (isObject(event) ? call(directory, event.sessionID, event.tool, event.input) : call(directory));
    await ctx.tool.hook("execute.before", (event) => run("pre-tool-use", of(event), true));
    await ctx.tool.hook("execute.after", (event) => run("post-tool-use", of(event), false));
    // The stream is the server's: a session created at another location is another instance's.
    const controller = new AbortController();
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({ types: ["session.created"], signal: controller.signal })) {
          if (!isObject(event) || event.type !== "session.created") continue;
          const data = isObject(event.data) ? event.data : {};
          const location = isObject(data.location) ? data.location : event.location;
          if (isObject(location) && typeof location.directory === "string" && location.directory !== directory) continue;
          await run("session-start", { session_id: data.sessionID, cwd: directory }, false);
        }
      } catch {
        // a stream that ends or fails holds nothing
      }
    })();
    return () => controller.abort();
  },
  // OpenCode 1.18.29 and later: the hooks by V1's names, the tool's arguments on output.args.
  async server(input, _options, exec = execNode, root = ROOT) {
    const directory = isObject(input) ? input.directory : undefined;
    const run = runner(directory, exec, root);
    const of = (i, o) => call(directory, isObject(i) ? i.sessionID : undefined, isObject(i) ? i.tool : undefined, isObject(o) ? o.args : undefined);
    return {
      "tool.execute.before": async (i, o) => run("pre-tool-use", of(i, o), true),
      "tool.execute.after": async (i, o) => run("post-tool-use", of(i, o), false),
      event: async ({ event }) => {
        if (!event || event.type !== "session.created") return;
        const info = isObject(event.properties) ? event.properties.info : undefined;
        await run("session-start", { session_id: isObject(info) ? info.id : undefined, cwd: directory }, false);
      },
    };
  },
};
`;
}
