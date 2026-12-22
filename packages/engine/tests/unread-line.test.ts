// Item 2026-12-22-002: a line the hook cannot read goes back to the agent, never to the person, who
// reads the same unread text. On OpenCode 2 such an ask was a form nobody answered for 10 minutes.

import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { loadState } from "../src/state.ts";
import { createWork, saveWork } from "../src/work.ts";
import { hookContext, makeRepo, testEnv } from "./helpers.ts";

const ITEM = "2026-12-22-002";

function setup(policy: Record<string, unknown>) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  mkdirSync(join(root, ".crew"), { recursive: true });
  writeFileSync(join(root, ".crew", "policy.json"), JSON.stringify(policy));
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const work = createWork(ctx.paths, "feature");
  saveWork(ctx.paths, work);
  const answer = (command: string, mode?: string) => {
    const r = onPreToolUse(ctx, {
      tool_name: "Bash",
      tool_input: { command },
      permission_mode: mode,
    });
    const out = (
      r as {
        hookSpecificOutput?: { permissionDecision?: string; permissionDecisionReason?: string };
      }
    ).hookSpecificOutput;
    return {
      decision: out?.permissionDecision ?? "free",
      reason: out?.permissionDecisionReason ?? "",
    };
  };
  return { answer, ctx, id: work.id };
}

// A fixed seed, so a run that fails fails again.
function seeded(seed: number) {
  let state = seed;
  const next = (n: number) => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return Math.floor((state / 2147483648) * n);
  };
  return { next, pick: <T>(list: readonly T[]): T => list[next(list.length)] as T };
}

// Words only the shell can turn into something.
const UNREAD = ["$t", "${t}", '"$t"', "$(cat f)", "`cat f`", "ba*", "{qa,etl}", "b?ckend", "[q]a"];
// The word as the hook read it: its quotes gone, a substitution without what it runs.
const read = (word: string) =>
  word.replaceAll('"', "").replace(/^(?:\$\(.*\)|`.*`)$/, () => "$(…)");
// Commands that print or decide nothing with a plain word at `_`, asked only for the word's sake.
const EITHER_POLICY = [
  "sources _",
  "sources _ --project",
  "sources qa _",
  "sources qa --x _",
  "policy _",
  "_ w1 x",
];
const PROMPT_POLICY = [
  "question w1 _",
  "objection w1 _ O-1",
  "task w1 _ T-1",
  "workspace _",
  "workspace priorities _",
  "knowledge _ K-4",
  "spec-review w1 _",
  "journey _",
  "research w1 _",
  "profile _",
  "resume _",
  "status --_",
];
const AROUND = [
  (c: string) => c,
  (c: string) => `for t in qa etl; do ${c} | head -5; done`,
  (c: string) => `cd /tmp && ${c}`,
  (c: string) => `X=1; ${c} 2>&1 | tail -3`,
  (c: string) => `env ${c}`,
  (c: string) => `( ${c} )`,
];
const UNCLOSED = [
  "echo 'abc",
  'echo "abc',
  "echo $(cat f",
  "echo ${x:-$(case x\nin x) ls;; esac)}",
];

test(`${ITEM} AC-3: whatever the unread word, the command and what stands around it, the line is denied at once, and the reason names the word and says to write it out`, () => {
  const { next, pick } = seeded(20261222);
  const policies = {
    relay: setup({ attendedDecisions: "relay" }),
    prompt: setup({ attendedDecisions: "prompt" }),
  };
  for (let i = 0; i < 600; i++) {
    const name = pick(["relay", "prompt"] as const);
    const mode = pick([undefined, "default", "auto", "acceptEdits"]);
    const unclosed = next(8) === 0;
    const word = pick(UNREAD);
    const form = pick(name === "relay" ? EITHER_POLICY : [...EITHER_POLICY, ...PROMPT_POLICY]);
    const line = unclosed ? pick(UNCLOSED) : pick(AROUND)(`crew ${form.replace("_", () => word)}`);
    // A hook that throws lets the line through, so it is a case that fails, and named as one.
    let got = { decision: "threw", reason: "" };
    try {
      got = policies[name].answer(line, mode);
    } catch {}
    const told =
      (unclosed ||
        got.reason.startsWith(
          `Crew: the hook cannot read ${form.includes("--_") ? "--" : ""}${read(word)} in crew `,
        )) &&
      /write (?:the command|it) out/.test(got.reason) &&
      !/person decides|only the user|script/.test(got.reason);
    if (got.decision !== "deny" || !told) {
      const input = JSON.stringify({ line, policy: name, mode });
      console.log(`${ITEM} AC-3 counterexample: ${input}`);
      expect({ input, ...got }).toEqual({ input, decision: "deny", reason: "tells the agent" });
    }
  }
});

test(`${ITEM} AC-3: the reason names the word that was not read, and only that one`, () => {
  const { answer } = setup({ attendedDecisions: "relay" });
  const { decision, reason } = answer("for t in qa etl; do crew sources $t | head -5; done");
  expect({ decision, reason }).toEqual({
    decision: "deny",
    reason:
      "Crew: the hook cannot read $t in crew sources $t, so the line does not run and nobody is asked: write the command out, one per value, with the plain word in its place",
  });
  const prompt = setup({ attendedDecisions: "prompt" });
  expect(prompt.answer('crew question w1 $V Q-1 "yes, it is"').reason).toContain(
    "cannot read $V in crew question",
  );
  expect(answer("crew sources backend --x $F").reason).toContain("cannot read $F in crew sources");
  expect(prompt.answer('crew question w1 $V Q-1 "is it?"').reason).toContain(
    "cannot read $V in crew question",
  );
  expect(prompt.answer('crew workspace "a b"').reason).toContain('cannot read "a b" in crew');
});

test(`${ITEM} AC-3: a denied line leaves no mark that its crew persistent on ran`, () => {
  const { answer, ctx } = setup({ attendedDecisions: "relay" });
  const marked = () => loadState(ctx.paths).sessions[ctx.sessionId]?.persistentAt !== undefined;
  expect(answer("crew persistent w1 on --until 18h; crew sources $t", "auto").decision).toBe(
    "deny",
  );
  expect(marked()).toBe(false);
  expect(answer("crew persistent w1 on --until 18h", "auto").decision).toBe("free");
  expect(marked()).toBe(true);
});

test(`${ITEM} AC-3: a line with a readable decision beside an unread command goes back whole`, () => {
  const { answer } = setup({ attendedDecisions: "prompt" });
  for (const line of [
    "crew approve w1 spec; crew sources $t",
    "crew sources $t; crew approve w1 spec",
  ])
    expect({ line, decision: answer(line).decision }).toEqual({ line, decision: "deny" });
});

test(`${ITEM} AC-2: what is the person's whatever the unread word says is still asked, and still relayed under relay`, () => {
  const prompt = setup({ attendedDecisions: "prompt" });
  const relay = setup({ attendedDecisions: "relay" });
  for (const line of [
    "crew approve $ID spec",
    "crew approve w1 spec --$X",
    "crew decide $ID D-1 yes",
    "crew resume $ID --clear-dispute",
    "crew sources backend --installed $P",
    'crew skip w1 test --reason "$R"',
  ]) {
    expect({ line, decision: prompt.answer(line).decision }).toEqual({ line, decision: "ask" });
    expect({ line, decision: relay.answer(line).decision }).toEqual({ line, decision: "free" });
  }
  // An accept is relayed only when the hook can tell it is not the policy's.
  expect(prompt.answer("crew accept $W").decision).toBe("ask");
  expect(relay.answer("crew accept $W").decision).toBe("deny");
  for (const line of [
    "crew policy set $K v",
    "crew sources backend --consented $P",
    "crew projects update $X",
  ])
    expect({ line, decision: relay.answer(line).decision }).toEqual({ line, decision: "ask" });
});

test(`${ITEM} AC-2: a reading command stays free, an earlier denial keeps its reason, and where nobody watches the way out is still --mode`, () => {
  const { answer, id } = setup({ attendedDecisions: "prompt" });
  for (const line of [
    "crew sources backend",
    `ID=${id}; crew status $ID`,
    `crew criteria ${id} add "a, b" --kind "$K"`,
  ])
    expect({ line, decision: answer(line).decision }).toEqual({ line, decision: "free" });
  expect(answer("crew sources $t; echo x > .crew/work/w1/work.json").reason).toContain(
    "written only by the crew command",
  );
  expect(answer("echo x > .crew/work/w1/work.json; echo 'abc").reason).toContain(
    "written only by the crew command",
  );
  expect(answer("crew workspace $V", "dontAsk").reason).toContain("--mode dontAsk");
  expect(answer("crew workspace $V --mode dontAsk", "dontAsk").decision).toBe("free");
});
