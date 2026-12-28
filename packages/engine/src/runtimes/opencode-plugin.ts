import { VERSION } from "../version.ts";
/** The size past which the plugin keeps its trace once as `trace.log.1` and starts a new one; the check reads up to twice it. */
export const TRACE_MAX = 1048576;
/** The characters of an error the plugin's trace keeps; the check prints a line of up to twice it. */
export const ERROR_MAX = 200;

/**
 * The JavaScript module `crew runtime install opencode` writes under `.opencode/plugins/` (SP6 Task 4
 * AC-4; ADR 0011 and its note of 2026-12-17). It is for OpenCode 2 alone: one default export with an
 * `id` and a `setup(ctx)`, and no entry for OpenCode 1.x, where it was never run (item
 * 2026-12-17-003, D-4). OpenCode 2 has no stdout contract and injects no shell, so the plugin runs
 * each of the engine's hooks as a child `node` with the payload on stdin, killed at the event's
 * bound, which the generator writes from the engine's own table. It holds no rule on what a
 * session may do: it carries the engine's answers to the runtime's hooks, and decides alone only
 * the two things about its runtime named below.
 *
 * - The tool hooks (`execute.before`, `execute.after` on `ctx.tool`) run for every session. A deny
 *   throws the engine's reason. An ask is a form the person answers in the client, read by
 *   `form.get`; anything but an answered yes throws the reason.
 * - The session's `prompt` hook, awaited by OpenCode, runs `session-start` at a top-level
 *   session's first prompt (a startup for a session whose context holds no assistant message and
 *   no compaction message, so the engine takes its baseline; a resume otherwise, so a session the
 *   engine knows keeps the one it has; decided once, so a start that failed runs again as the one
 *   it was) and `prompt` at each, and puts their context as two instruction entries.
 * - The stream (`ctx.event.subscribe`, subscribed again when it ends) gives a session's end. A
 *   top-level session's end runs `stop`, and a block reopens the turn with a synthetic message that
 *   carries the reason. The end of a child whose agent is `crew-<role>` runs `subagent-stop` with
 *   the parent's id as the session and the child's as the agent (item 2026-12-17-004); a child ends
 *   once per round of work, so every end after the first is marked `stop_hook_active`.
 * - The continuation mark of a top-level end is `stop_hook_active`: false at the first end after a
 *   real prompt, true after this instance's own block, and absent while the instance has seen no
 *   prompt of the session (after a reload), so the engine's durable count of blocks stands.
 * - A child whose agent is `crew-<role>` runs `agent-spawn` when it starts, and its end is told with
 *   no answer when it failed, was interrupted or left no text (item 2026-12-24-001). With a
 *   Persistent mode on, the parent's end waits for both to reach the engine. An answer that lets a
 *   turn end with `wakeAfterSeconds` sets a timer: unless the session starts a turn before it, the
 *   plugin then runs `stop` again with `quiet_over`, and a block reopens the turn. A turn cut short
 *   during the wait, by a failure and not by the person, leaves a new timer of the same length
 *   (item 2026-12-25-001).
 *
 * It decides two things alone, both about its runtime and neither a rule: where a form cannot be
 * shown (a child session, a call too long once drawn), and which busy period is a turn's end. A
 * period it saw start and that had no model step (a manual compaction) is none, as OpenCode's own
 * notifier reads it; a period whose start this subscription did not see is judged.
 *
 * Every call on `ctx.session` is given up after five seconds, a hook that cannot run holds nothing
 * (the engine fails open), and the trace under the WizardingCode home holds one line per start,
 * hold, form, failure and resubscription (kinds `start`, `hold`, `form`, `failed`,
 * `resubscribed`); it is kept once past its size, and while that cannot be done it is written
 * until it is past twice its size, then not. The shapes of OpenCode's calls were seen on 2.6.1
 * (the item's probes). The last parameters of `setup` are the tests' alone: a stubbed runner, a
 * root, and the seams.
 */
export function opencodePlugin(root: string, timeouts: Record<string, number>): string {
  const bounds = Object.fromEntries(
    Object.entries(timeouts).map(([event, seconds]) => [event, seconds * 1000]),
  );
  return `// WizardingCode Developer Crew: the OpenCode 2 plugin the crew engine wrote (crew runtime install opencode).
// It runs the engine's hooks as a child node process and carries their answers to OpenCode's hooks.
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readFileSync, renameSync, writeSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

const ROOT = ${JSON.stringify(root)};
// The engine's version that wrote this file: crew runtime check calls an older one stale.
const CREW_VERSION = ${JSON.stringify(VERSION)};
const RUNTIME = "opencode";
// The milliseconds a hook's child process may take, per engine event.
const BOUNDS = ${JSON.stringify(bounds)};
const EVENTS = [
  "session.created",
  "session.deleted",
  "session.execution.started",
  "session.step.started",
  "session.compaction.started",
  "session.execution.succeeded",
  "session.execution.failed",
  "session.execution.interrupted",
];
const ROLE_PREFIX = "crew-";
const START_KEY = "wizardingcode-crew.start";
const STATUS_KEY = "wizardingcode-crew.status";
const MAX_CALL = 1000;
const CTX_WAIT_MS = 5000;
// The one bound of a stop's token reads, the session's and its children's together.
const TOKENS_WAIT_MS = 5000;
const FORM_WAIT_MS = 10 * 60 * 1000;
const FORM_POLL_MS = 2000;
const FORM_READS = 5;
const TRACE_MAX = ${TRACE_MAX};
const ERROR_MAX = ${ERROR_MAX};
const RESUBSCRIBE_MS = 1000;
const RESUBSCRIBE_MAX_MS = 30000;
// The wait before a wake the engine could not judge, or the session did not take, is tried again.
const WAKE_RETRY_MS = 60000;
const DENIED = "Crew: denied";
const FORM_TITLE = "Crew: allow this command?";
const START_LINE = "Crew: the state at this session's start; the entry wizardingcode-crew.status is the current one.";
const TOO_LONG =
  "Crew: this command is the person's to allow and is too long to show whole in a form (over " +
  MAX_CALL +
  " characters); shorten it or have the person run it";
// An error as the trace keeps it: one cut for every line.
const errorText = (error) => String(error).slice(0, ERROR_MAX);
// The call as a form shows it: a control (but the tab and the line feed), a format character
// (zero-width, bidi, the soft hyphen, the tags) and a line or paragraph separator are written as
// their code, so a client cannot hide, reorder or overwrite part of the command a yes runs.
const drawn = (text) =>
  text.replace(
    /(?![\\t\\n])[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]/gu,
    (c) => "\\\\u" + c.codePointAt(0).toString(16).padStart(4, "0"),
  );

// A child past its bound is killed and its hook is one that could not run.
const execNode = (root, event, payload, cwd, bound) =>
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
    setTimeout(resolve, ms);
  });

// The trace: information for the person, never a proof. The home is read when the plugin runs.
const tracePath = () =>
  join(process.env.WIZARDINGCODE_HOME ?? join(homedir(), ".wizardingcode"), "crew-opencode", "trace.log");
const trace = (path, fields) => {
  try {
    mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    // A file past its size is kept once beside the new one, so the last failures stay readable.
    let size = 0;
    try {
      size = lstatSync(path).size;
    } catch {
      // no file yet
    }
    // One that cannot be renamed is still written to until it is past twice its size, then not:
    // a trace that rotates never gets there, so the check reads that size as a trace that stopped.
    if (size > TRACE_MAX) {
      try {
        renameSync(path, path + ".1");
      } catch {
        if (size > 2 * TRACE_MAX) return;
      }
    }
    const flags = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW;
    const fd = openSync(path, flags, 0o600);
    try {
      writeSync(fd, JSON.stringify({ time: new Date().toISOString(), ...fields }) + "\\n");
    } finally {
      closeSync(fd);
    }
  } catch {
    // a trace that cannot be written holds nothing
  }
};

// A call given up after its wait: one that never settles costs the wait and nothing more.
const within = (promise, ms, name) =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(name + ": no answer in time")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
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

// The call as the person reads it in a form: the shell command, or the tool's name and its input.
const callText = (event) => {
  const tool = typeof event.tool === "string" ? event.tool : "";
  if (tool === "shell" && isObject(event.input) && typeof event.input.command === "string") return event.input.command;
  try {
    return tool + " " + JSON.stringify(event.input);
  } catch {
    return tool;
  }
};

const contextOf = (answer) => {
  const output = isObject(answer) ? answer.hookSpecificOutput : undefined;
  return isObject(output) && typeof output.additionalContext === "string" ? output.additionalContext : "";
};

// One hook through the engine: its parsed answer, or null where it could not run or said nothing readable.
function runner(directory, exec, root, bounds, note) {
  return async (event, payload) => {
    const failed = (error) => {
      note({ kind: "failed", session: payload.session_id, outcome: event, error: errorText(error) });
      return null;
    };
    let text;
    try {
      // A role's launch is no event of the engine's table: its hook takes the bound of the role's end.
      text = await exec(root, event, payload, directory, bounds[event === "agent-spawn" ? "subagent-stop" : event]);
    } catch (error) {
      return failed(error); // the engine fails open: a hook that cannot run holds nothing
    }
    try {
      const answer = JSON.parse(text);
      return isObject(answer) ? answer : failed("the hook printed no object");
    } catch {
      return failed("the hook printed no JSON");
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
  // The parameters after ctx are the tests' alone.
  async setup(ctx, exec = execNode, root = ROOT, seams = {}) {
    const directory = ctx.location.directory;
    const path = typeof seams.tracePath === "string" ? seams.tracePath : tracePath();
    const note = ({ kind, session, ...rest }) =>
      trace(path, { kind, directory, ...(typeof session === "string" ? { session } : {}), ...rest });
    const run = runner(directory, exec, root, isObject(seams.bounds) ? seams.bounds : BOUNDS, note);
    const pause = typeof seams.pause === "function" ? seams.pause : sleep;
    const ctxWait = typeof seams.ctxWait === "number" ? seams.ctxWait : CTX_WAIT_MS;
    const formWait = typeof seams.formWait === "number" ? seams.formWait : FORM_WAIT_MS;
    const formPoll = typeof seams.formPoll === "number" ? seams.formPoll : FORM_POLL_MS;
    const setTimer = typeof seams.setTimer === "function" ? seams.setTimer : setTimeout;
    const clearTimer = typeof seams.clearTimer === "function" ? seams.clearTimer : clearTimeout;
    const tokensWait = typeof seams.tokensWait === "number" ? seams.tokensWait : TOKENS_WAIT_MS;
    // One call on ctx.session: given up after its wait, and a failure is a line of the trace.
    const asked = async (name, session, make) => {
      try {
        return await within(Promise.resolve().then(make), ctxWait, name);
      } catch (error) {
        // A form's error may quote the command, and a command is never written here.
        note({ kind: "failed", session, outcome: name, ...(name.startsWith("session.form.") ? {} : { error: errorText(error) }) });
        throw error;
      }
    };

    // A session's record, by its kind: "top" (no parent, this directory), "role" (a crew role's
    // child here) or "other" (any other child, any session of another directory).
    const sessions = new Map();
    const recordOf = (parent, agent, at) => {
      const child = typeof parent === "string";
      if (at !== directory) return { kind: "other", child };
      if (!child) return { kind: "top", started: false, starting: null, source: null, prompted: false, reopened: false, turn: 0, status: "", forms: new Set(), synthetic: null };
      return typeof agent === "string" && agent.startsWith(ROLE_PREFIX)
        ? { kind: "role", child, parent, agent, ended: false, out: false }
        : { kind: "other", child };
    };
    // A session the stream never showed created is asked for, at each call until get answers.
    // Two callers that ask together share one answer and one record.
    const asking = new Map();
    const known = (id) => {
      const have = sessions.get(id);
      if (have) return Promise.resolve(have);
      const pending = asking.get(id);
      if (pending) return pending;
      const ask = asked("session.get", id, () => ctx.session.get({ sessionID: id }))
        .then((info) => {
          if (!isObject(info)) throw new Error("session.get answered no session");
          const record =
            sessions.get(id) ||
            recordOf(info.parentID, info.agent, isObject(info.location) ? info.location.directory : undefined);
          sessions.set(id, record);
          return record;
        })
        .finally(() => asking.delete(id));
      asking.set(id, ask);
      return ask;
    };

    // A session's tokens spent: input, output, reasoning and cache written; a cache read is not spent.
    const spentBy = (info) => {
      const t = isObject(info) && isObject(info.tokens) ? info.tokens : null;
      if (!t) throw new Error("session.get answered no tokens");
      const cache = isObject(t.cache) ? t.cache : {};
      return [t.input, t.output, t.reasoning, cache.write].reduce((sum, n) => sum + (typeof n === "number" ? n : 0), 0);
    };
    // The children of a session, listed at each read, since a child of any kind can start between
    // two (item 2026-12-18-001). OpenCode 2.6.1 answers a page of \`data\` and a \`cursor\` whose
    // \`next\` asks for the page after it (probed on 2026-12-22). Any other shape, or a cursor given
    // twice, is a list that was not read.
    const kidsOf = async (id) => {
      const ids = new Set();
      const cursors = new Set();
      let cursor;
      do {
        const page = await ctx.session.list({ parentID: id, ...(cursor ? { cursor } : {}) });
        if (!isObject(page) || !Array.isArray(page.data)) throw new Error("session.list answered no data");
        for (const s of page.data) if (isObject(s) && typeof s.id === "string") ids.add(s.id);
        cursor = page.data.length && isObject(page.cursor) ? page.cursor.next : null;
        if (cursors.has(cursor)) throw new Error("session.list repeated a cursor");
        cursors.add(cursor);
      } while (typeof cursor === "string" && cursor);
      return [...ids];
    };
    // The sum the engine gets as session_tokens: the list of children, then every session read in parallel, under one bound. A read that
    // fails or passes it is traced and gives null, so the engine keeps its last sum and says so.
    const sessionTokens = (id) =>
      within(
        kidsOf(id).then((kids) =>
          Promise.all([id, ...kids].map((sid) => ctx.session.get({ sessionID: sid }).then(spentBy))),
        ).then((spent) => spent.reduce((a, b) => a + b, 0)),
        tokensWait,
        "session.tokens",
      ).catch((error) => {
        note({ kind: "failed", session: id, outcome: "session.tokens", error: errorText(error) });
        return null;
      });

    // An ask: the form the person answers. True for an answered yes alone.
    const allowed = async (event) => {
      const id = event.sessionID;
      const text = callText(event);
      const settle = (outcome) =>
        note({ kind: "form", session: id, outcome, tool: event.tool, sha256: createHash("sha256").update(text).digest("hex") });
      let record;
      try {
        record = await known(id);
      } catch {
        settle("unclassified");
        return false;
      }
      // A child's form has no person to answer it.
      if (record.kind !== "top") {
        settle(record.child ? "child" : "unclassified");
        return false;
      }
      // The limit is on what the person reads: a code is six characters where its character was one.
      const shown = drawn(text);
      if (shown.length > MAX_CALL) {
        settle("too-long");
        throw new Error(TOO_LONG);
      }
      let form;
      try {
        form = await asked("session.form.create", id, () =>
          ctx.session.form.create({
            sessionID: id,
            title: FORM_TITLE,
            fields: [{ key: "allow", type: "boolean", title: drawn(event.reason), description: shown, required: true }],
          }),
        );
      } catch {
        form = null;
      }
      if (!isObject(form) || typeof form.id !== "string") {
        settle("uncreated");
        return false;
      }
      const pending = { id: form.id, over: false };
      // Two asks of one turn are two forms: each is over when the turn is.
      record.forms.add(pending);
      const cancel = (message) =>
        asked("session.form.cancel", id, () => ctx.session.form.cancel({ sessionID: id, formID: form.id, message })).catch(() => {});
      try {
        const deadline = Date.now() + formWait;
        let misses = 0;
        for (;;) {
          // The turn ended, failed or interrupted: nobody can allow a call of a turn that is over.
          if (pending.over) {
            await cancel("the turn ended");
            settle("interrupted");
            return false;
          }
          let state;
          try {
            const got = await asked("session.form.get", id, () => ctx.session.form.get({ sessionID: id, formID: form.id }));
            state = isObject(got) ? got.state : undefined;
            misses = 0;
          } catch {
            misses += 1;
            if (misses >= FORM_READS) {
              await cancel("the form could not be read");
              settle("unread");
              return false;
            }
          }
          if (isObject(state) && state.status === "answered") {
            const yes = isObject(state.answer) && state.answer.allow === true;
            settle(yes ? "allowed" : "refused");
            return yes;
          }
          if (isObject(state) && state.status === "cancelled") {
            settle("cancelled");
            return false;
          }
          if (Date.now() >= deadline) {
            await cancel("nobody answered");
            settle("timeout");
            return false;
          }
          await pause(formPoll);
        }
      } finally {
        record.forms.delete(pending);
      }
    };

    const of = (event) => (isObject(event) ? call(directory, event.sessionID, event.tool, event.input) : call(directory));
    await ctx.tool.hook("execute.before", async (event) => {
      const answer = await run("pre-tool-use", of(event));
      const output = isObject(answer) ? answer.hookSpecificOutput : undefined;
      const decision = isObject(output) ? output.permissionDecision : undefined;
      if (decision !== "deny" && decision !== "ask") return;
      const reason = typeof output.permissionDecisionReason === "string" ? output.permissionDecisionReason : DENIED;
      if (decision === "deny" || !isObject(event)) throw new Error(reason);
      if (!(await allowed({ ...event, reason }))) throw new Error(reason);
    });
    // Whether the engine's index names a Persistent mode on in this project (and meets the test
    // given): only then are tokens read (item 2026-12-18-001); with no mode nothing more is read
    // than before.
    // The project is the nearest folder with a .git, else the folder itself, as the engine finds it.
    const modeOn = (meets = () => true) => {
      try {
        let root = directory;
        while (!existsSync(join(root, ".git")) && dirname(root) !== root) root = dirname(root);
        if (!existsSync(join(root, ".git"))) root = directory;
        const index = JSON.parse(readFileSync(join(root, ".crew", "local", "persistent.json"), "utf8"));
        return isObject(index) && index.on === true && meets(index);
      } catch {
        return false;
      }
    };
    // What the tool answered, as OpenCode gives it (\`result\`): the engine reads what a command
    // printed from it, as a crew start's or a crew persistent on's PostToolUse needs.
    await ctx.tool.hook("execute.after", async (event) => {
      const result = isObject(event) ? event.result : undefined;
      // The shell call that turned the mode on: the mode has no owner yet, and what the session
      // had spent by then is where its token count starts (item 2026-12-18-001).
      const binding = isObject(event) && event.tool === "shell" && modeOn((index) => !index.owner);
      await run("post-tool-use", {
        ...of(event),
        ...(result === undefined ? {} : { tool_response: result }),
        ...(binding ? { session_tokens: await sessionTokens(event.sessionID) } : {}),
      });
    });

    const contextFor = (id) => asked("session.context", id, () => ctx.session.context({ sessionID: id }));
    // The engine's context for a top-level session: the start once it answered, the status when it changed.
    const put = (id, key, value) =>
      asked("session.instructions.entry.put", id, () => ctx.session.instructions.entry.put({ sessionID: id, key, value }));
    const start = async (id, record) => {
      // A session that has answered or was compacted before is one the plugin meets again (a
      // server restart, a plugin installed later or reloaded): a resume. A context that cannot be
      // read is taken as one too, since a startup would reset the baseline of a session already at
      // work. Decided once: a start that runs again is the start it was at the first prompt.
      if (!record.source) {
        record.source = "resume";
        try {
          const messages = await contextFor(id);
          const met = (m) => isObject(m) && (m.type === "assistant" || m.type === "compaction");
          if (Array.isArray(messages) && !messages.some(met)) record.source = "startup";
        } catch {
          // traced by asked()
        }
      }
      const source = record.source;
      const answer = await run("session-start", { session_id: id, cwd: directory, source });
      if (!answer) return; // run again at the next prompt
      record.started = true;
      // What the engine was told this session is: the line that shows a start read wrongly.
      note({ kind: "start", session: id, outcome: source });
      const text = contextOf(answer);
      if (text) await put(id, START_KEY, START_LINE + "\\n\\n" + text).catch(() => {});
    };
    await ctx.session.hook("prompt", async (event) => {
      try {
        const id = isObject(event) ? event.sessionID : undefined;
        if (typeof id !== "string") return;
        const record = await known(id);
        if (record.kind !== "top") return;
        // The plugin's own synthetic message come back as a prompt: the held turn goes on, and the
        // engine is told no person spoke (item 2026-12-18-001). OpenCode 2.6.1 never runs the hook
        // for a synthetic message; this guards a later release that would.
        const said = isObject(event.prompt) && typeof event.prompt.text === "string" ? event.prompt.text : null;
        if (record.synthetic !== null && said === record.synthetic) {
          await run("prompt", { session_id: id, cwd: directory, person: false });
          return;
        }
        // A real prompt: a new turn, which no hold has reopened.
        record.prompted = true;
        record.reopened = false;
        record.turn += 1;
        if (!record.started) {
          // Two prompts of a new session run one start: the second waits for the first's.
          if (!record.starting)
            record.starting = start(id, record).finally(() => {
              record.starting = null;
            });
          await record.starting;
        }
        const answer = await run("prompt", { session_id: id, cwd: directory });
        if (!answer) return;
        const text = contextOf(answer);
        if (text === record.status) return;
        if (text) await put(id, STATUS_KEY, text);
        else await asked("session.instructions.entry.remove", id, () => ctx.session.instructions.entry.remove({ sessionID: id, key: STATUS_KEY }));
        record.status = text;
      } catch {
        // the prompt is never lost to the crew
      }
    });

    // The work of each session in order, how many times it moved, and the wake of a turn the
    // engine let end while something it launched is at work (item 2026-12-24-001). A model step
    // moves a session, since it tells a turn from a compaction, and so does a turn cut short: each
    // takes the wake away, and what the engine answers to one it still judges is late.
    const tails = new Map();
    const moves = new Map();
    const wakes = new Map();
    // How long the last wait the engine gave each session is, in milliseconds, while it stands.
    const waitMs = new Map();
    const controller = new AbortController();
    const queued = (id, work) => {
      tails.set(id, (tails.get(id) || Promise.resolve()).then(work).catch(() => {}));
    };
    const calm = (id) => {
      if (wakes.has(id)) clearTimer(wakes.get(id));
      wakes.delete(id);
    };
    const moved = (id) => {
      moves.set(id, (moves.get(id) || 0) + 1);
      calm(id);
    };
    const wakeIn = (id, record, ms) => {
      calm(id);
      if (controller.signal.aborted) return;
      const step = moves.get(id);
      const due = () => {
        wakes.delete(id);
        queued(id, () => wake(id, record, step));
      };
      wakes.set(id, setTimer(due, ms));
    };
    // The wake: the engine is asked again, and one it could not judge or deliver is tried again,
    // since nobody else would start this session's next turn.
    const wake = async (id, record, step) => {
      if (moves.get(id) !== step) return;
      let done = false;
      try {
        done = await hold(id, record, step, true);
      } finally {
        if (!done && moves.get(id) === step) wakeIn(id, record, WAKE_RETRY_MS);
      }
    };
    // A turn cut short has no end the engine judges, so a wait that stands gets one new wake of its
    // length: a model that is down is tried once per wait.
    const waitAfterCut = (id, step) => {
      const record = sessions.get(id);
      if (!record || !waitMs.has(id) || moves.get(id) !== step) return;
      wakeIn(id, record, waitMs.get(id));
      note({ kind: "hold", session: id, outcome: "renewed" });
    };
    // Waits for the launches and the ends of a session's roles that have not reached the engine
    // yet, a role whose session is still being read included.
    const rolesTold = async (id) => {
      await Promise.allSettled([...asking.values()]);
      await Promise.all([...sessions].filter(([, r]) => r.kind === "role" && r.parent === id).map(([kid]) => tails.get(kid)));
    };

    // A top-level session's end: the engine judges it, and a block reopens the turn. At a wake no
    // turn ended (\`quiet\`), and a move since \`step\` was read makes the answer late.
    // True once an answer was carried out: a wake with none is tried again.
    const hold = async (id, record, step, quiet = false) => {
      const turn = record.turn;
      if (modeOn()) await rolesTold(id);
      // Read beside the context, never after it.
      const tokens = modeOn() ? sessionTokens(id) : Promise.resolve(undefined);
      let last = "";
      try {
        last = lastAnswer(await contextFor(id));
      } catch {
        // a turn whose text cannot be read is still judged
      }
      const answer = await run("stop", {
        session_id: id,
        cwd: directory,
        // An instance that saw no prompt of the session and reopened nothing cannot say whether
        // this end continues a block (a reload in a turn): it sends no mark, and the engine's own
        // count stands.
        ...(record.prompted || record.reopened ? { stop_hook_active: record.reopened } : {}),
        last_assistant_message: last,
        ...(quiet ? { quiet_over: true } : {}),
        ...(await tokens.then((n) => (n === undefined ? {} : { session_tokens: n }))),
      });
      if (!answer) return false;
      const late = moves.get(id) !== step;
      if (answer.decision !== "block") {
        const seconds = answer.wakeAfterSeconds;
        const waits = typeof seconds === "number" && seconds > 0;
        if (waits) waitMs.set(id, seconds * 1000);
        else waitMs.delete(id);
        if (waits && !late) wakeIn(id, record, seconds * 1000);
        note({ kind: "hold", session: id, outcome: waits ? "waiting" : "released" });
        return true;
      }
      if (typeof answer.reason !== "string" || !answer.reason) {
        note({ kind: "failed", session: id, outcome: "stop", error: "block with no reason" });
        return false;
      }
      // A block at a turn's end is the engine's new word; at a wake, what was awaited is still missing.
      if (!quiet) waitMs.delete(id);
      // A prompt that arrived while the engine judged is a new turn: the late reason is dropped.
      if (record.turn !== turn || (quiet && late)) {
        note({ kind: "hold", session: id, outcome: "late" });
        return true;
      }
      // Marked before the message goes: one that is delivered and answers late or fails still
      // counts as a reopening, so the engine's cap of blocks in a row holds.
      record.reopened = true;
      record.synthetic = answer.reason;
      await asked("session.synthetic", id, () => ctx.session.synthetic({ sessionID: id, text: answer.reason }));
      note({ kind: "hold", session: id, outcome: "blocked" });
      return true;
    };
    // A crew role's launch, or a new round of one that answered: told once until its end is.
    const launched = async (id) => {
      const record = await known(id);
      if (record.kind !== "role" || record.out) return;
      record.out = true;
      await run("agent-spawn", { session_id: record.parent, cwd: directory, agent_id: id, agent_type: record.agent });
    };
    // A crew role's end: its last text is the answer the engine files. One told as launched that
    // was \`cut\` (failed or interrupted), or whose text is missing or cannot be read, ended with no
    // answer, and is told too, so that nothing waits for it.
    const file = async (id, record, cut = false) => {
      const out = record.out;
      let answer = "";
      try {
        if (!cut) answer = lastAnswer(await contextFor(id));
      } catch {
        // traced by asked()
      }
      if (!answer && !out) return;
      record.out = false;
      const again = record.ended;
      record.ended = true;
      await run("subagent-stop", {
        session_id: record.parent,
        cwd: directory,
        agent_id: id,
        agent_type: record.agent,
        last_assistant_message: answer,
        stop_hook_active: again,
      });
    };
    // Read when its turn in the queue comes: the launch before it is what learns whose session it is.
    const cutOff = async (id) => {
      const record = sessions.get(id);
      if (record && record.kind === "role") await file(id, record, true);
    };
    // A busy period the plugin saw start and that had no model step (a manual compaction) is no
    // turn's end: nothing is judged. One whose start it did not see is judged. A period cut short
    // is read by its compaction event instead, since a turn can be cut before its first step too.
    const ended = async (id, period, step) => {
      const record = await known(id);
      if (record.kind === "role") return file(id, record);
      if (record.kind !== "top") return;
      if (period && !period.stepped) return note({ kind: "hold", session: id, outcome: "no-step" });
      await hold(id, record, step);
    };
    const created = (event) => {
      const data = isObject(event.data) ? event.data : {};
      const id = data.sessionID;
      if (typeof id !== "string" || sessions.has(id)) return;
      // The stream is the server's: a session created at another location is another instance's.
      const location = isObject(data.location) ? data.location : event.location;
      const at = isObject(location) && typeof location.directory === "string" ? location.directory : directory;
      sessions.set(id, recordOf(data.parentID, data.agent, at));
    };

    void (async () => {
      let wait = RESUBSCRIBE_MS;
      while (!controller.signal.aborted) {
        // The busy periods this subscription saw start, by session: a period that spans a
        // resubscription has no entry, since a step may have been missed.
        const periods = new Map();
        try {
          for await (const event of ctx.event.subscribe({ types: EVENTS, signal: controller.signal })) {
            wait = RESUBSCRIBE_MS;
            if (!isObject(event)) continue;
            if (event.type === "session.created") created(event);
            const id = isObject(event.data) ? event.data.sessionID : undefined;
            if (typeof id !== "string") continue;
            if (event.type === "session.deleted") {
              const gone = sessions.get(id);
              if (gone && gone.kind === "role") queued(id, () => file(id, gone, true));
              else tails.delete(id);
              sessions.delete(id);
              periods.delete(id);
              waitMs.delete(id);
              moved(id);
            }
            if (event.type === "session.execution.failed" || event.type === "session.execution.interrupted") {
              const record = sessions.get(id);
              if (record && record.forms) for (const pending of record.forms) pending.over = true;
              // A period another replaced goes on in the next one: the role has not ended.
              if (event.data.reason !== "superseded") {
                const period = periods.get(id);
                queued(id, () => cutOff(id));
                // A compaction the person asked for is no turn: the wait stays as it is. A turn cut
                // short counts from now, so a wake being judged reopens nothing; what becomes of the
                // wait goes in the queue, after an answer that may still set it.
                if (!period || period.stepped || !period.compacts) {
                  moved(id);
                  const step = moves.get(id);
                  const byPerson = event.data.reason === "user";
                  queued(id, () => (byPerson ? waitMs.delete(id) : waitAfterCut(id, step)));
                }
              }
            }
            if (event.type === "session.execution.started") {
              periods.set(id, { stepped: false, compacts: false });
              queued(id, () => launched(id));
            }
            if (event.type === "session.compaction.started" && event.data.reason === "manual") {
              const open = periods.get(id);
              if (open) open.compacts = true;
            }
            if (event.type === "session.step.started") {
              const open = periods.get(id);
              if (open) open.stepped = true;
              moved(id);
            }
            // A terminal of any kind (succeeded, failed, interrupted) closes the period; only a
            // succeeded one is a turn's end to judge.
            if (!event.type.startsWith("session.execution.") || event.type === "session.execution.started") continue;
            // Taken out here, when the end arrives: a prompt that starts the next period cannot change it.
            const period = periods.get(id);
            periods.delete(id);
            if (event.type !== "session.execution.succeeded") continue;
            // One session's ends in order, apart from the loop; a call that fails holds nothing.
            const step = moves.get(id);
            queued(id, () => ended(id, period, step));
          }
        } catch {
          // a stream that ends or fails is subscribed again
        }
        if (controller.signal.aborted) return;
        note({ kind: "resubscribed", outcome: wait });
        await pause(wait);
        wait = Math.min(wait * 2, RESUBSCRIBE_MAX_MS);
      }
    })();
    return () => {
      controller.abort();
      for (const id of [...wakes.keys()]) calm(id);
    };
  },
};
`;
}
