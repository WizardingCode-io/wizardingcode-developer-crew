/**
 * The JavaScript module `crew runtime install opencode` writes under `.opencode/plugins/` (SP6 Task 4
 * AC-4; ADR 0011). OpenCode 2 loads a plugin as a default definition with an `id` and a `setup(ctx)`
 * and runs no V1 function export (its migration page, read on 2026-12-17; a file exporting functions
 * alone is refused with "Plugin must export a default definition with an id and an effect or setup
 * function", seen on 2.6.1). The one default export carries both entries the page names: `setup`
 * registers `execute.before` and `execute.after` on `ctx.tool` and reads `session.created` and
 * `session.execution.succeeded` from `ctx.event.subscribe`, and `server` returns the V1 hooks for an OpenCode 1.18.29 or later, which
 * reads an object entry point's `server()` alone. Neither API has a stdout contract and V2 injects no
 * shell, so the plugin runs the engine's hook as a child `node` with the payload on stdin and throws
 * the engine's reason on a deny or an ask; anything else, a hook that cannot run included, holds
 * nothing (the engine fails open). The module has no named export: a V1 loader calls each one as a
 * plugin. The last parameters of `setup` and `server` are the test's seams (a stubbed runner, a root,
 * and for `setup` the pause between two subscriptions and the child's bound).
 *
 * On OpenCode 2 the plugin also files a role's answer (item 2026-12-17-004; seen on 2.6.1 in item
 * 2026-12-17-003's probe C): a child session's `session.created` carries `parentID` and its agent's
 * name, its end is `session.execution.succeeded` with the session's id alone, and the last assistant
 * message with text in `ctx.session.context` is its answer. The end of a child whose agent is
 * `crew-<role>` runs `crew hook subagent-stop` with the parent's id as the session and the child's
 * as the agent. A child ends once per round of work, so every end after the first is marked
 * `stop_hook_active` and the engine files an equal answer once. The stream is subscribed again when
 * it ends, and each end is handled apart from the stream's loop: one slow hook delays no other
 * session. A child process is killed at its bound, so a hook that hangs holds nothing either.
 */
export function opencodePlugin(root: string): string {
  return `// WizardingCode Developer Crew: the OpenCode plugin the crew engine wrote (crew runtime install opencode).
// It runs the engine's hooks as a child node process; a denied tool call throws the engine's reason.
import { spawn } from "node:child_process";

const ROOT = ${JSON.stringify(root)};
const RUNTIME = "opencode";
const BOUND_MS = 60000;
const EVENTS = ["session.created", "session.execution.succeeded"];
const ROLE = /^crew-/;

// A child past its bound is killed and its hook is one that could not run.
const execNode = (root, event, payload, cwd, bound = BOUND_MS) =>
  new Promise((resolve, reject) => {
    const child = spawn("node", [root + "/dist/crew.mjs", "hook", event, "--runtime", RUNTIME], {
      cwd,
      stdio: ["pipe", "pipe", "ignore"],
    });
    let text = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error("the hook ran past its bound"));
    }, bound);
    child.stdout.on("data", (chunk) => {
      text += chunk;
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(text);
    });
    child.stdin.on("error", () => {});
    child.stdin.end(JSON.stringify(payload));
  });

const isObject = (value) => Boolean(value) && typeof value === "object";

const sleep = (ms) =>
  new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    if (isObject(timer) && typeof timer.unref === "function") timer.unref();
  });

// The text of a message's text parts, and the last assistant message of a session that has any.
const textOf = (message) =>
  (isObject(message) && Array.isArray(message.content) ? message.content : [])
    .filter((part) => isObject(part) && part.type === "text" && typeof part.text === "string")
    .map((part) => part.text)
    .join("");
const lastAnswer = (messages) => {
  if (!Array.isArray(messages)) return "";
  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (!isObject(message) || message.type !== "assistant") continue;
    const text = textOf(message);
    if (text.trim()) return text;
  }
  return "";
};

function runner(directory, exec, root, bound) {
  return async (event, payload, mayThrow) => {
    let text;
    try {
      text = await exec(root, event, payload, directory, bound);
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
  async setup(ctx, exec = execNode, root = ROOT, seams = {}) {
    const directory = ctx.location.directory;
    const run = runner(directory, exec, root, seams.bound);
    const pause = typeof seams.pause === "function" ? seams.pause : sleep;
    const of = (event) => (isObject(event) ? call(directory, event.sessionID, event.tool, event.input) : call(directory));
    await ctx.tool.hook("execute.before", (event) => run("pre-tool-use", of(event), true));
    await ctx.tool.hook("execute.after", (event) => run("post-tool-use", of(event), false));
    const started = new Set();
    // A session id's role: { parent, agent, ends } for a crew role's child here, null for any other.
    const children = new Map();
    const tails = new Map();
    const roleOf = (parent, agent) =>
      typeof parent === "string" && typeof agent === "string" && ROLE.test(agent) ? { parent, agent, ends: 0 } : null;
    const created = (event) => {
      const data = isObject(event.data) ? event.data : {};
      // The stream is the server's: a session created at another location is another instance's.
      const location = isObject(data.location) ? data.location : event.location;
      if (isObject(location) && typeof location.directory === "string" && location.directory !== directory) return;
      const id = data.sessionID;
      if (typeof id === "string" && !children.has(id)) children.set(id, roleOf(data.parentID, data.agent));
      if (started.has(id)) return;
      started.add(id);
      void run("session-start", { session_id: id, cwd: directory }, false);
    };
    const ended = async (id) => {
      let child = children.get(id);
      if (child === undefined) {
        // A session created before this plugin loaded: asked for once.
        const info = await ctx.session.get({ sessionID: id });
        const here = isObject(info) && isObject(info.location) && info.location.directory === directory;
        child = here ? roleOf(info.parentID, info.agent) : null;
        children.set(id, child);
      }
      if (!child) return;
      const answer = lastAnswer(await ctx.session.context({ sessionID: id }));
      if (!answer) return;
      const again = child.ends > 0;
      child.ends += 1;
      await run(
        "subagent-stop",
        {
          session_id: child.parent,
          cwd: directory,
          agent_id: id,
          agent_type: child.agent,
          last_assistant_message: answer,
          stop_hook_active: again,
        },
        false,
      );
    };
    const controller = new AbortController();
    void (async () => {
      let wait = 1000;
      while (!controller.signal.aborted) {
        try {
          for await (const event of ctx.event.subscribe({ types: EVENTS, signal: controller.signal })) {
            wait = 1000;
            if (!isObject(event)) continue;
            if (event.type === "session.created") created(event);
            if (event.type !== "session.execution.succeeded") continue;
            const id = isObject(event.data) ? event.data.sessionID : undefined;
            if (typeof id !== "string") continue;
            // One child's ends in order, apart from the loop; a call that fails holds nothing.
            const tail = (tails.get(id) || Promise.resolve()).then(() => ended(id)).catch(() => {});
            tails.set(id, tail);
          }
        } catch {
          // a stream that ends or fails is subscribed again
        }
        if (controller.signal.aborted) return;
        await pause(wait);
        wait = Math.min(wait * 2, 30000);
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
