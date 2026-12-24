import { expect, test } from "bun:test";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { loadEvidence, saveEvidence } from "../src/evidence.ts";
import { handleHook } from "../src/hooks/index.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { onPrompt } from "../src/hooks/prompt.ts";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { onStop } from "../src/hooks/stop.ts";
import { processStart } from "../src/open.ts";
import { indexFor, newMode, readIndex, updateMode, writeIndex } from "../src/persistent.ts";
import { type RunningMarker, runningDir, runningFile } from "../src/running.ts";
import { loadState, updateSession, updateState } from "../src/state.ts";
import { writeProtectedJson } from "../src/store.ts";
import type { PersistentMode, RoleRecord, WorkItem } from "../src/types.ts";
import { rolesOut } from "../src/witness.ts";
import { addCriterion, createWork, loadWork, saveWork } from "../src/work.ts";
import { git, hookContext, makeRepo, seeded, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-24-001";
const PREFIX = "wizardingcode-developer-crew:";
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

type Held = { decision?: string; reason?: string; wakeAfterSeconds?: number };

/** An unproven item on its branch with the Persistent mode on, session "s" its owner, on the runtime given. */
function owned(runtime: PersistentMode["runtime"] = "opencode") {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const ctx = hookContext({ session_id: "s", cwd: root }, env);
  onSessionStart(ctx);
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  git(root, "checkout", "-q", "-b", `crew/${work.id}`);
  const start = new Date();
  const mode = newMode({
    runtime,
    now: start,
    until: new Date(start.getTime() + 48 * HOUR).toISOString(),
    hashes: {},
    branch: `crew/${work.id}`,
    engine: "1.0.8",
  });
  mode.owner = "s";
  work.persistent = mode;
  saveWork(ctx.paths, work);
  writeIndex(ctx.paths, () => ({ ...indexFor(work.id, mode), owner: "s" }));
  write(root, "src/a.ts", "changed");
  const mine = () => loadWork(ctx.paths, work.id).work as WorkItem;
  const stop = (payload: Record<string, unknown> = {}) =>
    onStop(ctx, {
      ...(runtime === "claude-code" ? { permission_mode: "auto" } : { session_tokens: 10 }),
      ...payload,
    }) as Held;
  /** The roles launched, each with its minutes since the launch and its session. */
  const launched = (roles: { id: string; minutes: number; session?: string }[]) =>
    writeProtectedJson(ctx.paths, join(ctx.paths.localDir, "witness", "log.json"), {
      entries: roles.map((r) => ({
        agentId: r.id,
        agent: "review-security",
        at: new Date(Date.now() - r.minutes * MINUTE).toISOString(),
        sessionId: r.session ?? "s",
      })),
    });
  /** The ends on the item's record: a role that stopped with no answer. */
  const ended = (ids: string[]) => {
    const evidence = loadEvidence(ctx.paths, work.id).evidence;
    evidence.roles = ids.map(
      (agentId) =>
        ({
          agent: "review-security",
          agentId,
          at: new Date().toISOString(),
          file: null,
        }) as RoleRecord,
    );
    saveEvidence(ctx.paths, work.id, evidence);
  };
  /** A run of the item's gates by a process that lives, of the session given; null takes it away. */
  const running = (session: string | null) => {
    git(root, "clean", "-fdq", runningDir(ctx.paths, work.id));
    if (session === null) return;
    const marker: RunningMarker = {
      command: "crew gate run",
      pid: process.pid,
      processStart: processStart(process.pid),
      session,
      startedAt: new Date().toISOString(),
    };
    write(
      root,
      runningFile(ctx.paths, work.id).slice(ctx.paths.root.length + 1),
      JSON.stringify(marker),
    );
  };
  return { root, env, ctx, id: work.id, mine, stop, launched, ended, running };
}

test(`${ITEM} AC-1: over many states of the wait, the owner on OpenCode 2 ends its turn exactly while a role it launched or its run of the gates is at work, with a wake time; it is held with nobody at work or when that time passed, and the mode never ends`, () => {
  const next = seeded(20261224);
  const pick = <T>(...of: T[]): T => of[Math.floor(next() * of.length)] as T;
  const o = owned();
  // One instant for the whole of a Stop, so the wake time is compared to the second.
  const clock = new Date();
  o.ctx.now = () => clock;
  const neighbour = hookContext({ session_id: "other", cwd: o.root }, o.env);
  onSessionStart(neighbour, { source: "startup" });
  for (let n = 0; n < 40; n++) {
    const roles = Array.from({ length: pick(0, 1, 1, 2) }, (_, i) => ({
      id: `r${n}-${i}`,
      minutes: pick(0, 1, 29, 31, 119, 121, 600),
      session: pick("s", "s", "s", "other"),
      ended: pick(false, false, true),
    }));
    const run = pick(null, null, "s", "other");
    const quietOver = pick(false, false, true);
    const awaiting = pick(null, "role" as const, "user" as const);
    const left = pick(5, 29, 31, 600);
    clock.setTime(Date.now());
    o.launched(roles);
    o.ended(roles.filter((r) => r.ended).map((r) => r.id));
    o.running(run);
    updateMode(o.ctx.paths, o.id, (mode, work) => {
      mode.until = new Date(clock.getTime() + left * MINUTE).toISOString();
      work.awaiting = awaiting;
    });
    const atWork =
      run === "s" || roles.some((r) => r.session === "s" && !r.ended && r.minutes < 120);
    for (const id of ["s", "other"])
      updateSession(o.ctx.paths, id, (session) => {
        session.personTurn = true;
      });
    const got = o.stop(quietOver ? { quiet_over: true } : {});
    const turnOf = (id: string) => loadState(o.ctx.paths).sessions[id]?.personTurn;
    const input = JSON.stringify({ roles, run, quietOver, awaiting, left });
    const wake = Math.min(30, left) * 60;
    const wrong = [
      atWork && !quietOver
        ? got.decision !== undefined
          ? "woken while something is at work"
          : got.wakeAfterSeconds !== wake
            ? `wake after ${got.wakeAfterSeconds}, not ${wake}`
            : ""
        : got.decision !== "block"
          ? "stopped with nobody to wake it"
          : got.wakeAfterSeconds !== undefined
            ? "held with a wake time"
            : "",
      // A block for the time that passed says so and names what was awaited; the other block does not.
      /30 minutes/.test(got.reason ?? "") !== (atWork && quietOver) ? `said ${got.reason}` : "",
      o.mine().persistent?.on && !o.mine().persistent?.exits.length ? "" : "the mode ended",
      readIndex(o.ctx.paths)?.on ? "" : "the index says the mode ended",
      loadState(o.ctx.paths).sessions.s?.heldOpen === (got.decision === "block")
        ? ""
        : "the turn's mark is wrong",
      turnOf("s") === false ? "" : "the next turn reads as a person's",
      /role --here/.test(got.reason ?? "") ? "told to wait inside the turn" : "",
      // A quiet end leaves the item's wait: the session is still waiting.
      atWork && !quietOver && o.mine().awaiting !== awaiting ? "the wait was spent" : "",
    ].filter(Boolean);
    // A neighbour is no owner: its Stop is the rule's, whatever it launched, and leaves the turn's mark.
    const theirs = onStop(neighbour, { stop_hook_active: false }) as Held;
    if (theirs.wakeAfterSeconds !== undefined) wrong.push("a neighbour's turn got a wake time");
    if (turnOf("other") !== true) wrong.push("a neighbour's turn lost its person");
    if (wrong.length) console.log(`\n${ITEM} AC-1 counterexample: ${input}: ${wrong.join("; ")}`);
    expect(wrong, input).toEqual([]);
  }
}, 120_000);

test(`${ITEM} AC-1: the bounds are read before the wait: past the deadline the mode ends though a role is out, and off the branch the owner is held`, () => {
  const o = owned();
  o.launched([{ id: "r", minutes: 1 }]);
  git(o.root, "stash", "-q");
  git(o.root, "checkout", "-q", "-b", "elsewhere");
  expect(o.stop().reason).toContain(`return to crew/${o.id}`);
  git(o.root, "checkout", "-q", `crew/${o.id}`);
  updateMode(o.ctx.paths, o.id, (mode) => {
    mode.until = new Date(Date.now() - MINUTE).toISOString();
  });
  o.stop();
  expect(o.mine().persistent?.exits.at(-1)?.kind).toBe("deadline");
}, 20_000);

test(`${ITEM} AC-2: crew hook agent-spawn --runtime opencode reads the plugin's own agent name, so the role is out for its parent session until its end arrives with no answer`, async () => {
  const o = owned();
  const hook = async (event: string, payload: Record<string, unknown>) => {
    const out: string[] = [];
    const io: CliIo = {
      stdout: (t) => out.push(t),
      stderr: (t) => out.push(t),
      stdin: async () => JSON.stringify({ cwd: o.root, ...payload }),
      env: o.env,
      cwd: o.root,
    };
    expect(await main(["hook", event, "--runtime", "opencode"], io)).toBe(0);
    return out.join("").trim();
  };
  const out = () =>
    rolesOut(o.ctx.paths, "s", loadEvidence(o.ctx.paths, o.id).evidence.roles ?? []);
  const kid = { session_id: "s", agent_id: "ses_kid", agent_type: "crew-review-security" };
  expect(await hook("agent-spawn", kid)).toBe("{}");
  await hook("agent-spawn", { ...kid, agent_id: "ses_x", agent_type: "explore" });
  expect(out()).toEqual([{ agent: "review-security", count: 1 }]);
  await hook("subagent-stop", { ...kid, last_assistant_message: "", stop_hook_active: false });
  expect(out()).toEqual([]);
  const ends = loadEvidence(o.ctx.paths, o.id).evidence.roles ?? [];
  expect(ends.at(-1)).toMatchObject({ agentId: "ses_kid", file: null });
  // The Stop's answer reaches the plugin with its wake time, and the plugin's mark reaches the engine.
  await hook("agent-spawn", kid);
  const stop = { session_id: "s", session_tokens: 1, last_assistant_message: "waiting" };
  expect(JSON.parse(await hook("stop", stop))).toEqual({ wakeAfterSeconds: 1800 });
  const over = JSON.parse(await hook("stop", { ...stop, quiet_over: true }));
  expect(over.decision).toBe("block");
  // Seen in a real session: told to launch again what is not at work, the agent doubled a live role.
  expect(over.reason).toContain("review-security has not ended");
  expect(over.reason).toContain("Do not launch it again while it runs");
}, 20_000);

test(`${ITEM} AC-2: a role's end takes it off the roles out whatever the engine filed: a resumed role that repeats its answer, and an end that went to another item or to none`, async () => {
  const o = owned();
  const out = () =>
    rolesOut(o.ctx.paths, "s", loadEvidence(o.ctx.paths, o.id).evidence.roles ?? []);
  const kid = { session_id: "s", cwd: o.root, agent_id: "ses_kid", agent_type: `${PREFIX}judge` };
  // A launch in the very millisecond of the last end would read as before it; two processes never are.
  const launch = async () => {
    await new Promise((r) => setTimeout(r, 5));
    handleHook("agent-spawn", kid, o.env);
  };
  const end = (text: string, again: boolean) =>
    handleHook(
      "subagent-stop",
      { ...kid, last_assistant_message: text, stop_hook_active: again },
      o.env,
    );
  await launch();
  end("the ruling", false);
  await launch();
  expect(out()).toEqual([{ agent: "judge", count: 1 }]);
  end("the ruling", true);
  expect(out()).toEqual([]);
  expect(o.stop().decision).toBe("block");
  // The one other open item waits for its roles, so an end with no answer is filed there.
  const other = createWork(o.ctx.paths, "another");
  other.awaiting = "role";
  saveWork(o.ctx.paths, other);
  updateState(o.ctx.paths, (state) => {
    state.active = o.id;
  });
  await launch();
  end("", true);
  expect(loadEvidence(o.ctx.paths, other.id).evidence.roles?.length).toBe(1);
  expect(out()).toEqual([]);
  expect(o.stop().decision).toBe("block");
}, 20_000);

test(`${ITEM} AC-4: the turn that follows a quiet end is no person's: crew skip is denied in it, and relayed again once a person writes`, () => {
  const o = owned();
  const skip = () => {
    const answer = onPreToolUse(o.ctx, {
      tool_name: "Bash",
      tool_input: { command: `crew skip ${o.id} tdd:AC-1 --reason "x"` },
    }) as {
      hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
    };
    return answer.hookSpecificOutput ?? {};
  };
  onPrompt(o.ctx, { prompt: "do the task" });
  expect(skip().permissionDecision).not.toBe("deny");
  o.launched([{ id: "r", minutes: 1 }]);
  expect(o.stop().decision).toBeUndefined();
  // The role's result wakes the session with no prompt of a person.
  expect(skip()).toMatchObject({ permissionDecision: "deny" });
  expect(skip().permissionDecisionReason).toContain("held turn");
  onPrompt(o.ctx, { prompt: "a person's words" });
  expect(skip().permissionDecision).not.toBe("deny");
  // The runtime did not cut a held turn: the prompt records no such exit.
  expect(o.mine().persistent?.exits).toEqual([]);
}, 20_000);

test(`${ITEM} AC-5: on Claude Code a role out still holds the owner's turn and names the wait inside it`, () => {
  const o = owned("claude-code");
  o.launched([{ id: "r", minutes: 1 }]);
  updateMode(o.ctx.paths, o.id, (_mode, work) => {
    work.awaiting = "role";
  });
  const held = o.stop();
  expect(held.decision).toBe("block");
  expect(held.reason).toContain(`crew await ${o.id} role --here`);
}, 20_000);
