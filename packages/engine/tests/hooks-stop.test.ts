import { expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { loadEvidence, renderReport } from "../src/evidence.ts";
import * as fingerprint from "../src/fingerprint.ts";
import { assess, runGates } from "../src/gates.ts";
import { handleHook } from "../src/hooks/index.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { onPrompt } from "../src/hooks/prompt.ts";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { MAX_STOP_BLOCKS, onStop } from "../src/hooks/stop.ts";
import * as mail from "../src/mail.ts";
import { acceptMail, mailbox, mailContext, readBox, reply, send } from "../src/mail.ts";
import { loadPolicy } from "../src/policy.ts";
import { saveProfile } from "../src/profile.ts";
import { addQuestion } from "../src/questions.ts";
import { loadState, updateSession } from "../src/state.ts";
import type { WorkItem } from "../src/types.ts";
import { recordSpawn, spendWitness } from "../src/witness.ts";
import {
  addCriterion,
  addSkip,
  applyClassification,
  createWork,
  loadWork,
  noItemTurnEnds,
  noteRuntime,
  noteUnprovenEnd,
  saveWork,
} from "../src/work.ts";
import {
  git,
  hookContext,
  learnedFreedSession,
  makeRepo,
  repoPaths,
  tempDir,
  testEnv,
  write,
} from "./helpers.ts";

function session() {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const ctx = hookContext({ session_id: "s", cwd: root }, env);
  onSessionStart(ctx);
  return { root, ctx, env };
}

test("SP2b review: a block whose missing reason is a judgement gate names the judgement path, not only the gate run", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  write(root, "src/App.vue", "<template>empty</template>");
  const response = onStop(ctx) as { decision?: string; reason?: string };
  expect(response.decision).toBe("block");
  expect(response.reason).toContain("judgement gate ui-ux not run");
  expect(response.reason).toContain(
    `A judgement gate is cleared by its roles, not by the gate run: run the planned reviewers and the judge, then crew judgement ${work.id} record --ruling .crew/work/${work.id}/review/ruling.json.`,
  );
});

test("C4: a new session that starts on unproven changes has no baseline, so they count", () => {
  const { root, ctx, env } = session();
  createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  const next = hookContext({ session_id: "s2", cwd: root }, env);
  onSessionStart(next, { source: "startup" });
  expect(loadState(next.paths).sessions.s2?.baseline).toBeNull();
  expect(onStop(next).decision).toBe("block");
}, 30_000);

test("I3 (since finding 114): a prompt leaves the Stop count and the wait as they are; the Stop that ends the waiting turn clears the wait and re-arms the rule", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  for (let i = 1; i <= MAX_STOP_BLOCKS; i++)
    expect(onStop(ctx).decision, `block ${i} of ${MAX_STOP_BLOCKS}`).toBe("block");
  expect(onStop(ctx).decision, "past the cap, the turn ends").toBeUndefined();
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  onPrompt(ctx);
  expect(loadWork(ctx.paths, work.id).work?.awaiting, "the prompt keeps the wait").toBe("user");
  // Since finding 114 (CON3 AC-8) a prompt no longer resets the count: a Stop does.
  expect(loadState(ctx.paths).sessions.s?.stopBlocks, "the prompt keeps the count").toBe(
    MAX_STOP_BLOCKS,
  );
  expect(onStop(ctx).decision, "the waiting turn ends unblocked").toBeUndefined();
  expect(loadWork(ctx.paths, work.id).work?.awaiting, "that Stop clears the wait").toBeNull();
  expect(onStop(ctx).decision, "the rule is armed again").toBe("block");
});

test("C4: a resumed session keeps its baseline", () => {
  const { root, ctx } = session();
  const before = loadState(ctx.paths).sessions.s?.baseline;
  expect(before).toMatch(/^sha256:/);
  write(root, "src/a.ts", "changed");
  onSessionStart(ctx, { source: "resume" });
  expect(loadState(ctx.paths).sessions.s?.baseline).toBe(before);
  expect(onStop(ctx).decision).toBe("block");
  onSessionStart(ctx, { source: "compact" });
  expect(loadState(ctx.paths).sessions.s?.baseline).toBe(before);
});

test("case 1: nothing changed, the turn ends", () => {
  const { ctx } = session();
  expect(onStop(ctx)).toEqual({});
});

test("case 4 then 5: unproven changes block, and the third block is the last", () => {
  const { root, ctx } = session();
  write(root, "src/a.ts", "changed");
  for (let i = 1; i <= MAX_STOP_BLOCKS; i++) {
    const response = onStop(ctx);
    expect(response.decision).toBe("block");
    expect(String(response.reason)).toContain("no work item");
    expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(i);
  }
  const notice = onStop(ctx);
  expect(notice.decision).toBeUndefined();
  expect(String(notice.systemMessage)).toMatch(/not proven after 3 attempts/);
});

test("finding 11: the block names crew await as the way to end a turn with a question", () => {
  const { root, ctx } = session();
  write(root, "src/a.ts", "changed");
  expect(String(onStop(ctx).reason)).not.toContain("crew await");
  const work = createWork(ctx.paths, "fix");
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain(
    `To end the turn with a question for the user, run crew await ${work.id} user first; while the roles answer, crew await ${work.id} role; while a reply is due, crew await ${work.id} mail <message id>.`,
  );
});

test("SP9-T13 AC-20 (finding 196): the block says the message after the wait carries the whole account again, after the wait's way out; no item, no sentence", () => {
  const { root, ctx } = session();
  write(root, "src/a.ts", "changed");
  const sentence =
    "The message after the wait is the one the user reads last: give the whole account again there (what the report proves, what is not proven and why), never a pointer to an earlier message.";
  expect(String(onStop(ctx).reason)).not.toContain(sentence);
  const work = createWork(ctx.paths, "fix");
  const reason = String(onStop(ctx).reason);
  expect(reason).toContain(sentence);
  expect(reason.indexOf(sentence)).toBeGreaterThan(
    reason.indexOf(`crew await ${work.id} mail <message id>.`),
  );
});

test("case 3: a work item waiting for the user lets the turn end with a notice", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  expect(onStop(ctx).decision).toBe("block");
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  const response = onStop(ctx);
  expect(response.decision).toBeUndefined();
  expect(String(response.systemMessage)).toBe(
    `Crew: work ${work.id} ends this turn waiting for the user and is not proven (gates have not run). The next turn is held to the Stop rule again.`,
  );
  expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(0);
  // The turn that ends spends the wait and leaves the pause in the record, with its kind.
  const saved = loadWork(ctx.paths, work.id).work;
  expect(saved?.awaiting).toBeNull();
  expect(saved?.pauses).toHaveLength(1);
  expect(saved?.pauses?.[0]).toMatchObject({ kind: "user", reason: "gates have not run" });
  expect(typeof saved?.pauses?.[0]?.reason).toBe("string");
  const report = renderReport(
    saved as WorkItem,
    loadEvidence(ctx.paths, work.id).evidence,
    ctx.policy,
  );
  // The pause is a wait, listed by its kind (finding 123): never a decision.
  expect(report).toContain("## Waits");
  expect(report).toContain("- for the user (");
  expect(report).not.toContain("paused for the user");
  expect(onStop(ctx).decision).toBe("block");
});

test("case 3: a prompt queued during the turn does not end the wait before the Stop honours it", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  // The user typed while the agent was still working: Claude Code runs the prompt hook at once.
  const prompt = onPrompt(ctx);
  const context = (prompt.hookSpecificOutput as { additionalContext?: string } | undefined)
    ?.additionalContext;
  expect(String(context)).toContain("waiting for the user");
  const response = onStop(ctx);
  expect(response.decision).toBeUndefined();
  expect(String(response.systemMessage)).toContain(work.id);
  expect(String(response.systemMessage)).toContain("not proven");
  expect(loadWork(ctx.paths, work.id).work?.awaiting).toBeNull();
  expect(onStop(ctx).decision).toBe("block");
});

test("case 2: a wait on proven work is spent when the turn ends", async () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "changed");
  await runGates(ctx.paths, work, ctx.profile, ctx.policy);
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  expect(onStop(ctx)).toEqual({});
  const saved = loadWork(ctx.paths, work.id).work;
  expect(saved?.awaiting).toBeNull();
  expect(saved?.pauses ?? []).toEqual([]);
});

test("C4: a session after a released wait starts without a baseline and blocks again", () => {
  const { root, ctx, env } = session();
  const work = createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  expect(onStop(ctx).decision).toBeUndefined();
  const next = hookContext({ session_id: "s2", cwd: root }, env);
  const started = onSessionStart(next, { source: "startup" });
  const context = (started.hookSpecificOutput as { additionalContext?: string } | undefined)
    ?.additionalContext;
  expect(String(context)).toMatch(/not proven/);
  expect(loadState(next.paths).sessions.s2?.baseline).toBeNull();
  expect(onStop(next).decision).toBe("block");
});

test("case 2: proven work ends the turn, and a later edit blocks again", async () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "changed");
  saveWork(ctx.paths, work);
  expect(onStop(ctx).decision).toBe("block");
  const outcome = await runGates(ctx.paths, work, ctx.profile, ctx.policy);
  saveWork(ctx.paths, work);
  expect(outcome.verdict).toBe("proven");
  expect(onStop(ctx)).toEqual({});
  expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(0);
  write(root, "src/a.ts", "changed again");
  expect(String(onStop(ctx).reason)).toContain("code changed since the last gate run");
});

test("0.3.0: a build that rewrites a watched file proves in one run, and the turn ends", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "build.sh": "#!/bin/sh\nmkdir -p dist\necho built > dist/out.js\n",
    "dist/out.js": "old\n",
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  onSessionStart(ctx);
  const node = ctx.profile.targets[0];
  if (!node) throw new Error("no target");
  node.gates.build = { command: "sh build.sh", source: "confirmed" };
  saveProfile(ctx.paths, ctx.profile);
  const work = createWork(ctx.paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "changed");
  saveWork(ctx.paths, work);
  expect(onStop(ctx).decision).toBe("block");
  const outcome = await runGates(ctx.paths, work, ctx.profile, ctx.policy);
  saveWork(ctx.paths, work);
  expect(outcome.verdict).toBe("proven");
  expect(outcome.evidence.runs.find((r) => r.gate === "build")?.wrote).toEqual(["dist/out.js"]);
  expect(onStop(ctx)).toEqual({});
});

test("finding 22: a message that tells the user to type a crew command cannot end the turn", () => {
  const { ctx } = session();
  const asks = (last_assistant_message: string) => onStop(ctx, { last_assistant_message });
  // Nothing changed in the tree, so the proof rule alone would let the turn end.
  const blocked = asks(
    "Cola esta linha tal como está, com o `!`:\n\n```\n! crew approve w1 spec\n```\n",
  );
  expect(blocked.decision).toBe("block");
  expect(String(blocked.reason)).toContain("the permission prompt is the user's signature");
  expect(String(blocked.reason)).toContain("never");
  expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(1);
  // A sentence ending with ! before the word crew is prose; the agent's own commands are not asks.
  // Each of these ends the turn as before, which also resets the block count.
  expect(asks("The hook refused it! crew approve ran again and the prompt appeared.")).toEqual({});
  expect(asks("I ran `crew approve w1 spec`; the record says by the user.")).toEqual({});
  expect(asks("")).toEqual({});
  expect(onStop(ctx)).toEqual({});
  expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(0);
  expect(asks("Paste `! crew skip w1 gate:test --reason x` to close it.").decision).toBe("block");
  expect(asks("Run `!crew accept w1` in your terminal.").decision).toBe("block");
  expect(asks("Then: `! node /x/dist/crew.mjs approve w1 spec`").decision).toBe("block");
  expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(MAX_STOP_BLOCKS);
});

test("finding 22: the guard counts toward the three-block cap and does not spend a wait", () => {
  const { ctx } = session();
  const work = createWork(ctx.paths, "fix");
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  const payload = { last_assistant_message: "! crew approve w1 spec" };
  for (let i = 1; i <= MAX_STOP_BLOCKS; i++) {
    expect(onStop(ctx, payload).decision).toBe("block");
    expect(loadState(ctx.paths).sessions.s?.stopBlocks).toBe(i);
  }
  expect(loadWork(ctx.paths, work.id).work?.awaiting).toBe("user");
  // After the cap the ordinary rules decide, so the session cannot loop.
  expect(onStop(ctx, payload).decision).toBeUndefined();
});

test("C3: in a plain folder the hooks stay silent and write nothing", () => {
  const dir = tempDir();
  write(dir, "src/a.ts", "x");
  expect(handleHook("stop", { session_id: "s", cwd: dir }, testEnv())).toEqual({});
  expect(handleHook("prompt", { session_id: "s", cwd: dir }, testEnv())).toEqual({});
  expect(
    handleHook(
      "pre-tool-use",
      { session_id: "s", cwd: dir, tool_name: "Bash", tool_input: { command: "crew skip x lint" } },
      testEnv(),
    ),
  ).toEqual({});
  expect(handleHook("session-start", { session_id: "s", cwd: dir }, testEnv())).toEqual({
    hookSpecificOutput: {
      hookEventName: "SessionStart",
      additionalContext:
        "Crew is inactive here: not a git repository and no .crew/ folder. Run crew detect in a project root to activate it.",
    },
  });
  expect(existsSync(join(dir, ".crew"))).toBe(false);
});

test("handleHook dispatches by event and never throws", () => {
  const { root } = session();
  expect(handleHook("stop", { session_id: "s", cwd: root }, testEnv())).toEqual({});
  expect(handleHook("nonsense", { cwd: root }, testEnv())).toEqual({});
  expect(handleHook("prompt", { cwd: "/nonexistent/path/for/crew" }, testEnv())).toEqual({});
});

test("SP2c AC-2: await role and await mail each let the turn end once with their own notice, and the pause says which", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  work.awaiting = "role";
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "changed");
  const roleEnd = onStop(ctx) as { systemMessage?: string; decision?: string };
  expect(roleEnd.decision).toBeUndefined();
  expect(roleEnd.systemMessage).toBe(
    `Crew: work ${work.id} ends this turn waiting for the roles and is not proven (gates have not run). The next turn is held to the Stop rule again.`,
  );
  let saved = loadWork(ctx.paths, work.id).work;
  expect(saved?.awaiting).toBeNull();
  expect(saved?.pauses).toEqual([
    { at: expect.any(String), reason: "gates have not run", kind: "role" },
  ]);
  expect(onStop(ctx).decision).toBe("block");
  saved = loadWork(ctx.paths, work.id).work as WorkItem;
  saved.awaiting = "mail";
  saved.awaitingMessage = "M-2026-10-15-001-storefront";
  saveWork(ctx.paths, saved);
  const mailEnd = onStop(ctx) as { systemMessage?: string };
  expect(mailEnd.systemMessage).toBe(
    `Crew: work ${work.id} ends this turn waiting for a reply to M-2026-10-15-001-storefront and is not proven (gates have not run). The next turn is held to the Stop rule again.`,
  );
  expect(loadWork(ctx.paths, work.id).work?.pauses?.[1]).toMatchObject({
    kind: "mail",
    reason: "gates have not run",
  });
});

test("SP2c AC-2: a mail wait whose reply has landed is cleared and the turn is held so the reply is read", () => {
  const env = testEnv();
  const a = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const b = makeRepo({ "README.md": "# crm\n" });
  write(a, ".crew/policy.json", JSON.stringify({ mail: { workspace: "w", name: "storefront" } }));
  write(b, ".crew/policy.json", JSON.stringify({ mail: { workspace: "w", name: "crm" } }));
  const ctx = hookContext({ session_id: "s", cwd: a }, env);
  onSessionStart(ctx);
  onSessionStart(hookContext({ session_id: "sb", cwd: b }, env));
  const work = createWork(ctx.paths, "Loyalty tier");
  addCriterion(work, "x");
  const sent = send(ctx.mail, { to: "crm", type: "question", text: "Which values?" }, work);
  if ("refused" in sent) throw new Error(sent.refused);
  const fresh = loadWork(ctx.paths, work.id).work as WorkItem;
  fresh.awaiting = "mail";
  fresh.awaitingMessage = sent.message.id;
  saveWork(ctx.paths, fresh);
  write(a, "src/a.ts", "changed");
  const pb = repoPaths(b, env);
  const answered = reply(
    mailContext(pb, loadPolicy(pb).policy, env),
    sent.message.id,
    "gold, silver, none",
    {},
    [],
  );
  if ("refused" in answered) throw new Error(answered.refused);
  const held = onStop(ctx) as { decision?: string; reason?: string };
  expect(held.decision).toBe("block");
  expect(held.reason).toContain(
    `Crew: the reply to ${sent.message.id} has landed (${answered.reply.id} from crm): read it with crew mail read ${answered.reply.id} and go on; the wait is over.`,
  );
  expect(loadWork(ctx.paths, work.id).work?.awaiting).toBeNull();
});

test("SP2c AC-2: an unread blocker interrupts the end of the turn once", () => {
  const env = testEnv();
  const a = makeRepo({ "README.md": "# storefront\n" });
  const b = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/b.ts": "x",
  });
  write(a, ".crew/policy.json", JSON.stringify({ mail: { workspace: "w", name: "storefront" } }));
  write(
    b,
    ".crew/policy.json",
    JSON.stringify({
      mail: { workspace: "w", name: "crm", accept: ["question", "notice", "blocker"] },
    }),
  );
  onSessionStart(hookContext({ session_id: "sa", cwd: a }, env));
  const ctx = hookContext({ session_id: "sb", cwd: b }, env);
  onSessionStart(ctx);
  const pa = repoPaths(a, env);
  const sent = send(
    mailContext(pa, loadPolicy(pa).policy, env),
    { to: "crm", type: "blocker", text: "Checkout is down" },
    null,
  );
  if ("refused" in sent) throw new Error(sent.refused);
  const first = onStop(ctx) as { decision?: string; reason?: string };
  expect(first.decision).toBe("block");
  // The subject is data in quotes, not the engine's voice: another project wrote it.
  expect(first.reason).toBe(
    `Crew: blocker ${sent.message.id} from storefront: "Checkout is down". Read it (crew mail read ${sent.message.id}) and say it to the user before anything else.`,
  );
  expect(onStop(ctx)).toEqual({});
  // SP7b: a blocker the receiver accepted is no longer unread, so it does not interrupt.
  const second = send(
    mailContext(pa, loadPolicy(pa).policy, env),
    { to: "crm", type: "blocker", text: "Payments are down" },
    null,
  );
  if ("refused" in second) throw new Error(second.refused);
  const pb = repoPaths(b, env);
  const accepted = acceptMail(
    mailContext(pb, loadPolicy(pb).policy, env),
    second.message.id,
    { by: "session" },
    [],
  );
  if ("refused" in accepted) throw new Error(accepted.refused);
  expect(onStop(ctx)).toEqual({});
});

test.skipIf(process.getuid?.() === 0)(
  "SP2c AC-2: the blocker's interruption names a copy the noticed pass could not change",
  () => {
    const env = testEnv();
    const a = makeRepo({ "README.md": "# storefront\n" });
    const b = makeRepo({
      "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
      "src/b.ts": "x",
    });
    write(a, ".crew/policy.json", JSON.stringify({ mail: { workspace: "w", name: "storefront" } }));
    write(
      b,
      ".crew/policy.json",
      JSON.stringify({
        mail: { workspace: "w", name: "crm", accept: ["question", "notice", "blocker"] },
      }),
    );
    onSessionStart(hookContext({ session_id: "sa", cwd: a }, env));
    const ctx = hookContext({ session_id: "sb", cwd: b }, env);
    onSessionStart(ctx);
    const pa = repoPaths(a, env);
    const sent = send(
      mailContext(pa, loadPolicy(pa).policy, env),
      { to: "crm", type: "blocker", text: "Checkout is down" },
      null,
    );
    if ("refused" in sent) throw new Error(sent.refused);
    // The sender's outbox cannot be read: the noticed pass skips that copy, and the hook's one
    // line says so beside the blocker.
    const outbox = join(mailbox(pa.userDir, "w", "storefront").dir, "outbox.json");
    chmodSync(outbox, 0o000);
    try {
      const first = onStop(ctx) as { decision?: string; reason?: string };
      expect(first.decision).toBe("block");
      expect(first.reason).toContain(`Crew: blocker ${sent.message.id} from storefront`);
      expect(first.reason).toContain(`a copy of ${sent.message.id} was not changed: ${outbox} (`);
    } finally {
      chmodSync(outbox, 0o644);
    }
  },
);

test("SP2c AC-2: a mailbox the hook cannot use never switches the Stop rule off", () => {
  const { root, ctx, env } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "changed");
  // Another process holds this project's mailbox lock for longer than the hook waits.
  const dir = mailbox(ctx.paths.userDir, null, basename(root)).dir;
  mkdirSync(join(dir, ".lock"), { recursive: true });
  const response = handleHook("stop", { session_id: "s", cwd: root }, env) as {
    decision?: string;
    reason?: string;
  };
  expect(response.decision).toBe("block");
  expect(response.reason).toContain("watched source files changed and the work is not proven");
  expect(response.reason).toContain("mail is off for this turn: mailbox busy");
  // The cap after three blocks names the mail too, like every other response of this run.
  handleHook("stop", { session_id: "s", cwd: root }, env);
  handleHook("stop", { session_id: "s", cwd: root }, env);
  const capped = handleHook("stop", { session_id: "s", cwd: root }, env) as {
    decision?: string;
    systemMessage?: string;
  };
  expect(capped.decision).toBeUndefined();
  expect(capped.systemMessage).toContain("Crew: not proven after 3 attempts.");
  expect(capped.systemMessage).toContain("(mail is off for this turn: mailbox busy");
  rmdirSync(join(dir, ".lock"));
  // Four Stops, each waiting the lock's two seconds.
}, 15_000);

test("SP3-T4 AC-1: a question's wait is the user wait: the turn ends once with the same notice and pause as crew await <id> user, and blocks again", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "feature");
  write(root, "src/a.ts", "changed");
  addQuestion(work, "Which tier?", [{ kind: "cli", posted: true, ref: null }]);
  work.awaiting = "user";
  saveWork(ctx.paths, work);
  const response = onStop(ctx);
  expect(response.decision).toBeUndefined();
  expect(String(response.systemMessage)).toBe(
    `Crew: work ${work.id} ends this turn waiting for the user and is not proven (gates have not run). The next turn is held to the Stop rule again.`,
  );
  const saved = loadWork(ctx.paths, work.id).work;
  expect(saved?.awaiting).toBeNull();
  expect(saved?.pauses?.[0]).toMatchObject({ kind: "user", reason: "gates have not run" });
  expect(saved?.questions?.[0]).toMatchObject({ id: "Q-1", answer: null });
  expect(onStop(ctx).decision).toBe("block");
});

test("SP8-T2 AC-4: the Stop hook holds nothing on an audit item with a clean tree, whatever its phase", () => {
  const { ctx } = session();
  const work = createWork(ctx.paths, "audit this project");
  applyClassification(
    work,
    "audit",
    { route: "fast", reasons: [], riskAreas: [] },
    { kind: "audit", from: "work_type audit" },
  );
  work.phase = "audit";
  saveWork(ctx.paths, work);
  expect(onStop(ctx)).toEqual({});
  work.phase = "deliver";
  saveWork(ctx.paths, work);
  expect(onStop(ctx)).toEqual({});
});

test("SP4-T4 AC-5: the Stop hook holds nothing for a proven item in learn with a clean tree", async () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "changed");
  await runGates(ctx.paths, work, ctx.profile, ctx.policy);
  work.phase = "learn";
  saveWork(ctx.paths, work);
  expect(onStop(ctx)).toEqual({});
  expect(onStop(ctx)).toEqual({});
});

test("AC-1 (finding 124): an abandoned item is not the Stop rule's item: the rule sees no work item", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  write(root, "src/a.ts", "changed");
  expect(String(onStop(ctx).reason)).toContain(`crew await ${work.id} user`);
  work.abandoned = {
    at: "2026-10-21T18:00:00.000Z",
    reason: "the client dropped the request",
    by: { by: "user", relayed: true },
  };
  saveWork(ctx.paths, work);
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain("no work item");
  expect(String(response.reason)).not.toContain(work.id);
});

/** A blocker from storefront in crm's inbox, both projects' sessions started; the Stop hook runs in crm. */
function blockerFixture() {
  const env = testEnv();
  const a = makeRepo({ "README.md": "# storefront\n" });
  const b = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/b.ts": "x",
  });
  write(a, ".crew/policy.json", JSON.stringify({ mail: { workspace: "w", name: "storefront" } }));
  write(
    b,
    ".crew/policy.json",
    JSON.stringify({
      mail: { workspace: "w", name: "crm", accept: ["question", "notice", "blocker"] },
    }),
  );
  onSessionStart(hookContext({ session_id: "sa", cwd: a }, env));
  const ctx = hookContext({ session_id: "sb", cwd: b }, env);
  onSessionStart(ctx);
  const pa = repoPaths(a, env);
  const sent = send(
    mailContext(pa, loadPolicy(pa).policy, env),
    { to: "crm", type: "blocker", text: "Checkout is down" },
    null,
  );
  if ("refused" in sent) throw new Error(sent.refused);
  return { ctx, pa, id: sent.message.id };
}

test("CON3-AC-7: when the Stop hook cannot mark a blocker noticed, its block reason names the mail error (finding 30)", () => {
  const { ctx, id } = blockerFixture();
  // The mark throws: the hook still blocks on the blocker, and its reason names the error.
  const marking = spyOn(mail, "markNoticed").mockImplementation(() => {
    throw new Error("the mailbox could not be written: disk full");
  });
  try {
    const first = onStop(ctx) as { decision?: string; reason?: string };
    expect(first.decision).toBe("block");
    expect(first.reason).toContain(`Crew: blocker ${id} from storefront`);
    expect(first.reason).toContain("mail: the mailbox could not be written: disk full");
  } finally {
    marking.mockRestore();
  }
});

test("CON4-AC-5-stop: a sender's box busy while the Stop hook marks a blocker noticed is a note in the block reason, and the receiver's copy is marked (finding 30)", () => {
  const { ctx, pa, id } = blockerFixture();
  // The sender's mailbox is held by another process past the wait: its copy cannot be written.
  const senderDir = mailbox(pa.userDir, "w", "storefront").dir;
  const lock = join(senderDir, ".lock");
  mkdirSync(lock);
  try {
    const first = onStop(ctx) as { decision?: string; reason?: string };
    expect(first.decision).toBe("block");
    expect(first.reason).toContain(`Crew: blocker ${id} from storefront`);
    expect(first.reason).toContain(
      `a copy of ${id} was not changed: ${join(senderDir, "outbox.json")} (mailbox busy: ${lock} held for more than 2000 ms)`,
    );
  } finally {
    rmdirSync(lock);
  }
  const own = readBox(mailbox(pa.userDir, "w", "crm").dir, "inbox").box.messages;
  expect(own.find((m) => m.id === id)?.noticedAt).toEqual(expect.any(String));
}, 30_000);

test("CON3-AC-8: the Stop hook's cap on consecutive blocks is not reset by a prompt; a Stop that does not continue a block (stop_hook_active false) starts a new count (finding 114)", () => {
  const { root, ctx, env } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "changed");
  const stopIn = (c: typeof ctx, active?: boolean) =>
    onStop(c, active === undefined ? {} : { stop_hook_active: active }) as {
      decision?: string;
      reason?: string;
      systemMessage?: string;
    };
  const stop = (active?: boolean) => stopIn(ctx, active);
  const capText = `Crew: not proven after ${MAX_STOP_BLOCKS} attempts.`;
  expect(MAX_STOP_BLOCKS).toBe(3);
  // A prompt queued between Stops 2 and 3 does not reset the count.
  expect(stop(false).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  onPrompt(ctx);
  expect(stop(true).decision).toBe("block");
  const released = stop(true);
  expect(released.decision).toBeUndefined();
  expect(released.systemMessage ?? "").toContain(capText);
  // Apart: a Stop with false after two blocks starts the count again, and three more blocks follow.
  expect(stop(false).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  expect(stop(false).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  expect(stop(true).systemMessage ?? "").toContain(capText);
  // With the field absent on every Stop (a runtime that sends none), in a session of its own:
  // three blocks, and the fourth releases.
  const other = hookContext({ session_id: "s-absent", cwd: root }, env);
  onSessionStart(other, { source: "startup" });
  expect(stopIn(other).decision).toBe("block");
  expect(stopIn(other).decision).toBe("block");
  expect(stopIn(other).decision).toBe("block");
  const absent = stopIn(other);
  expect(absent.decision).toBeUndefined();
  expect(absent.systemMessage ?? "").toContain(capText);
});

test("FIX141-AC-1-learned-passes: with no active item, the last learned item proven at the current fingerprint lets the turn end", async () => {
  const { ctx } = await learnedFreedSession(true);
  expect(onStop(ctx).decision).toBeUndefined();
});

test("FIX141-AC-1-changed-blocks: a watched file changed after the learned item's proof blocks with the no-work-item text", async () => {
  const { root, ctx } = await learnedFreedSession(true);
  write(root, "src/a.ts", "changed after the learn");
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain('no work item: start one with crew start "<request>"');
});

test("FIX141-AC-1-unlearned-blocks: a proven item that is neither active nor learned does not count", async () => {
  const { ctx } = await learnedFreedSession(false);
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain("no work item");
});

test("2026-10-25-004 AC-2 (finding 164): the block reason says to fix what fails, a red traced to its origin, and never suggests a skip", () => {
  const { root, ctx, env } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "changed");
  const response = handleHook("stop", { session_id: "s", cwd: root }, env) as {
    decision?: string;
    reason?: string;
  };
  expect(response.decision).toBe("block");
  expect(response.reason).toContain(
    "and fix what fails: a red is traced to its origin, never skipped.",
  );
  expect(response.reason).not.toContain("crew skip");
});

test("2026-10-29-001 AC-1 (finding 198): with an active item, the Stop rule counts the item's own change: a clean tree after an earlier committed item ends the turn, a change blocks, a file dirty at the base blocks once edited again; no base commit or an unavailable fingerprint keep blocking while unproven; without an item the earlier rules stand", () => {
  // The session's baseline is taken at its start; an earlier item's work is then committed.
  const { root, ctx } = session();
  write(root, "src/a.ts", "the earlier item's change");
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "an earlier item, proven and learned");
  // Without an active item, the baseline rule stands: the committed change counts.
  expect(onStop(ctx).decision).toBe("block");
  // A new item, started on the clean tree: it changed nothing, so the turn ends.
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  expect(onStop(ctx).decision).toBeUndefined();
  // A change of the new item to a watched file blocks.
  write(root, "src/c.ts", "the new item's change");
  expect(onStop(ctx).decision).toBe("block");
  rmSync(join(root, "src", "c.ts"));
  // A file dirty at the new item's base and unchanged does not count; edited again, it does.
  write(root, "src/b.ts", "left dirty by an earlier item");
  // As crew start records it after a proven item: the uncommitted files with their hashes.
  const dirty = createWork(ctx.paths, "fix", fingerprint.hashPaths(root, ["src/b.ts"]));
  addCriterion(dirty, "y");
  saveWork(ctx.paths, dirty);
  expect(onStop(ctx).decision).toBeUndefined();
  write(root, "src/b.ts", "edited by the new item");
  expect(onStop(ctx).decision).toBe("block");
  write(root, "src/b.ts", "left dirty by an earlier item");
  // The guards' branches on a clean tree (the test-quality defects at round 1): src/b.ts committed,
  // so the item's own change is empty, and only the guard keeps an unproven item blocking.
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "the dirty file, committed");
  const clean = createWork(ctx.paths, "fix");
  addCriterion(clean, "c");
  saveWork(ctx.paths, clean);
  expect(onStop(ctx).decision).toBeUndefined();
  // No base commit: the item's change cannot be read, so the session's baseline rule decides (the
  // tree moved since the session began) and the unproven item blocks.
  const baseless = createWork(ctx.paths, "fix");
  addCriterion(baseless, "z");
  baseless.baseCommit = null;
  saveWork(ctx.paths, baseless);
  expect(onStop(ctx).decision).toBe("block");
  // A released turn between, so the block count never reaches its cap in this row.
  const after = createWork(ctx.paths, "fix");
  addCriterion(after, "a");
  saveWork(ctx.paths, after);
  expect(onStop(ctx).decision).toBeUndefined();
  // An unavailable fingerprint (a tree over the walk's cap): the unproven item blocks.
  const unavailable = spyOn(fingerprint, "computeFingerprint").mockReturnValue(
    fingerprint.UNAVAILABLE,
  );
  try {
    expect(onStop(ctx).decision).toBe("block");
  } finally {
    unavailable.mockRestore();
  }
  // The same item with the fingerprint back: nothing of its own changed, so the turn ends.
  expect(onStop(ctx).decision).toBeUndefined();
});

/** A commit of an unwatched path alone, the shape of the improvement loop's fast-forward (finding 225). */
function commitUnwatched(root: string, text: string) {
  write(root, "docs/improve/run.md", text);
  git(root, "add", "docs");
  git(root, "commit", "-q", "-m", "Improvement run: nothing kept");
}

test("finding 225 AC-1: with no item, a commit that changes no watched path after the session's baseline lets the turn end; a later commit of a watched change blocks it", () => {
  const { root, ctx } = session();
  commitUnwatched(root, "the loop's record");
  expect(onStop(ctx).decision).toBeUndefined();
  write(root, "src/a.ts", "a watched change");
  git(root, "add", "src");
  git(root, "commit", "-q", "-m", "a watched change");
  expect(onStop(ctx).decision).toBe("block");
});

test("finding 225 AC-4: the comparison fails closed: a watched file dirty at the start and changed after an unwatched commit blocks, and a baseline commit git cannot read keeps a watched change held", () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  write(root, "src/b.ts", "dirty at the start");
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  onSessionStart(ctx);
  commitUnwatched(root, "the loop's record");
  // Unchanged since the start: the unwatched commit alone lets the turn end.
  expect(onStop(ctx).decision).toBeUndefined();
  write(root, "src/b.ts", "changed after the start");
  expect(onStop(ctx).decision).toBe("block");
  write(root, "src/b.ts", "dirty at the start");
  updateSession(ctx.paths, "s", (state) => {
    state.baselineCommit = "0".repeat(40);
    state.stopBlocks = 0;
  });
  const turnEnds = () => {
    const state = loadState(ctx.paths).sessions.s;
    if (!state) throw new Error("no session state");
    const current = fingerprint.computeFingerprint(root, ctx.profile, null);
    return noItemTurnEnds(ctx.paths, ctx.profile, state, current);
  };
  // The tree as it was at the start: a readable baseline commit would let the turn end; an
  // unreadable one is measured by the walk, which differs from the baseline, so it is held.
  expect(turnEnds()).toBe(false);
  // With a watched change in the tree as well, it is held.
  write(root, "src/b.ts", "changed again");
  expect(turnEnds()).toBe(false);
  expect(onStop(ctx).decision).toBe("block");
});

test("finding 225 AC-5: SessionStart records the baseline's commit only for a no-item git baseline: none with an item active, on inherited unproven changes or with no git", () => {
  const { root, ctx, env } = session();
  expect(loadState(ctx.paths).sessions.s?.baselineCommit).toBe(git(root, "rev-parse", "HEAD"));
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  onSessionStart(hookContext({ session_id: "s2", cwd: root }, env));
  const withItem = loadState(ctx.paths).sessions.s2;
  expect(withItem?.baseline).toMatch(/^sha256:/);
  expect(withItem?.baselineCommit).toBeUndefined();
  // The same session started again, now with an item active: the commit its first start recorded goes.
  onSessionStart(hookContext({ session_id: "s", cwd: root }, env));
  expect(loadState(ctx.paths).sessions.s?.baselineCommit).toBeUndefined();
  write(root, "src/c.ts", "an unproven change of the item");
  onSessionStart(hookContext({ session_id: "s3", cwd: root }, env));
  const inherited = loadState(ctx.paths).sessions.s3;
  expect(inherited?.baseline).toBeNull();
  expect(inherited?.baselineCommit).toBeUndefined();
  // No git to run (a PATH of one empty folder): the baseline is the walk and carries no commit.
  const other = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const plain = hookContext({ session_id: "p", cwd: other }, env);
  const path = process.env.PATH;
  process.env.PATH = tempDir("crew-nogit-");
  try {
    onSessionStart(plain);
  } finally {
    process.env.PATH = path;
  }
  const walked = loadState(plain.paths).sessions.p;
  expect(walked?.baseline).toMatch(/^walk:/);
  expect(walked?.baselineCommit).toBeUndefined();
});

// Item 2026-12-18-002: the item's record of a turn that ended unproven at the cap of blocks.
const atTheCap = () => {
  const { root, ctx, env } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  write(root, "src/a.ts", "changed");
  const stop = (active?: boolean) =>
    onStop(ctx, active === undefined ? {} : { stop_hook_active: active }) as {
      decision?: string;
      systemMessage?: string;
    };
  const capped = () => {
    expect(stop(false).decision).toBe("block");
    expect(stop(true).decision).toBe("block");
    expect(stop(true).decision).toBe("block");
    return stop(true);
  };
  return { root, ctx, env, id: work.id, capped };
};
const capText = `Crew: not proven after ${MAX_STOP_BLOCKS} attempts.`;

test("2026-12-18-002 AC-19: the fourth Stop of a changed unproven item answers the cap's message and the item holds one record of the end, with no pause", () => {
  const { ctx, id, capped } = atTheCap();
  const released = capped();
  expect(released.decision).toBeUndefined();
  expect(released.systemMessage ?? "").toContain(capText);
  const work = loadWork(ctx.paths, id).work;
  expect(work?.unprovenEnds).toEqual([{ at: expect.any(String), reason: "gates have not run" }]);
  expect(Number.isNaN(Date.parse(work?.unprovenEnds?.[0]?.at ?? ""))).toBe(false);
  expect(work?.pauses ?? []).toEqual([]);
});

test("2026-12-18-002 AC-19: a hand-edited item gains no record at the cap", () => {
  const { ctx, root, id, capped } = atTheCap();
  const file = join(root, ".crew", "work", id, "work.json");
  writeFileSync(file, readFileSync(file, "utf8").replace('"x"', '"x, edited by hand"'));
  expect(capped().systemMessage ?? "").toContain(capText);
  const raw = JSON.parse(readFileSync(file, "utf8")) as WorkItem;
  expect(raw.unprovenEnds).toBeUndefined();
  expect(loadWork(ctx.paths, id).tampered).toBe(true);
});

test("2026-12-18-002 AC-19: an item that holds fifty records keeps the last fifty", () => {
  const { ctx, id, capped } = atTheCap();
  const work = loadWork(ctx.paths, id).work as WorkItem;
  work.unprovenEnds = Array.from({ length: 50 }, (_, i) => ({
    at: `2026-12-18T00:00:${String(i).padStart(2, "0")}.000Z`,
    reason: `old ${i}`,
  }));
  saveWork(ctx.paths, work);
  capped();
  const ends = loadWork(ctx.paths, id).work?.unprovenEnds ?? [];
  expect(ends).toHaveLength(50);
  expect(ends[0]?.reason).toBe("old 1");
  expect(ends[49]?.reason).toBe("gates have not run");
});

test("2026-12-18-002 AC-19: the cap with no active item writes no file", () => {
  const { root, ctx } = session();
  write(root, "src/a.ts", "changed");
  const stop = (active?: boolean) =>
    onStop(ctx, active === undefined ? {} : { stop_hook_active: active }) as {
      decision?: string;
      systemMessage?: string;
    };
  expect(stop(false).decision).toBe("block");
  stop(true);
  stop(true);
  expect(stop(true).systemMessage ?? "").toContain(capText);
  expect(existsSync(join(root, ".crew", "work"))).toBe(false);
});

test("2026-12-18-002 AC-19: the record is appended to the item as it is on disk, so a field another writer saved after the Stop's read stays", () => {
  const { root, ctx } = session();
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  saveWork(ctx.paths, work);
  const stale = loadWork(ctx.paths, work.id).work as WorkItem;
  expect(noteRuntime(ctx.paths, work.id, "opencode")).toBe(true);
  noteUnprovenEnd(ctx.paths, stale.id, { at: "2026-12-18T00:00:00.000Z", reason: "r" });
  const after = loadWork(ctx.paths, work.id).work;
  expect(after?.runtimes).toEqual(["opencode"]);
  expect(after?.unprovenEnds).toEqual([{ at: "2026-12-18T00:00:00.000Z", reason: "r" }]);
  expect(existsSync(join(root, ".crew", "work", work.id, "work.json"))).toBe(true);
});

test("2026-12-18-002 AC-19: with the work folder's lock held, the fourth Stop still answers the cap's message and the item holds no record", () => {
  const { ctx, root, id } = atTheCap();
  const lock = join(root, ".crew", "work", id, ".lock");
  // The three blocks first, then the lock, so only the cap's append meets it.
  const stop = (active?: boolean) =>
    onStop(ctx, active === undefined ? {} : { stop_hook_active: active }) as {
      decision?: string;
      systemMessage?: string;
    };
  expect(stop(false).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  expect(stop(true).decision).toBe("block");
  mkdirSync(lock);
  try {
    expect(stop(true).systemMessage ?? "").toContain(capText);
  } finally {
    rmdirSync(lock);
  }
  expect(loadWork(ctx.paths, id).work?.unprovenEnds).toBeUndefined();
}, 30_000);

/**
 * Item 2026-12-18-001: a ready item on crew/<id> with the Persistent mode on and the session "s" its
 * owner. `files` are written and committed before the protected files' hashes are taken.
 */
async function ownerFixture(files: Record<string, string> = {}) {
  const { root, ctx, env } = session();
  const { indexFor, newMode, protectedFiles, protectedHashes, writeIndex, readIndex } =
    await import("../src/persistent.ts");
  const { pluginRoot } = await import("../src/runtimes.ts");
  const work = createWork(ctx.paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  saveWork(ctx.paths, work);
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, "add", "-A");
  git(root, "commit", "-q", "-m", "ready");
  git(root, "checkout", "-q", "-b", `crew/${work.id}`);
  const until = new Date(Date.now() + 3_600_000).toISOString();
  const mode = newMode({
    runtime: "claude-code",
    now: new Date(),
    until,
    hashes: protectedHashes(
      protectedFiles({ root, home: env.HOME, plugin: pluginRoot(), pathEnv: env.PATH }),
    ),
    branch: `crew/${work.id}`,
    engine: "1.0.5",
  });
  mode.owner = "s";
  const fresh = loadWork(ctx.paths, work.id).work as WorkItem;
  fresh.persistent = mode;
  saveWork(ctx.paths, fresh);
  writeIndex(ctx.paths, () => ({ ...indexFor(work.id, mode), owner: "s" }));
  const stop = (payload: Record<string, unknown> = {}) =>
    onStop(ctx, { permission_mode: "auto", ...payload }) as {
      decision?: string;
      reason?: string;
      systemMessage?: string;
    };
  const mine = () => loadWork(ctx.paths, work.id).work as WorkItem;
  const state = () => loadState(ctx.paths).sessions.s;
  const prove = async () => {
    const w = mine();
    const outcome = await runGates(ctx.paths, w, ctx.profile, ctx.policy);
    saveWork(ctx.paths, w);
    expect(outcome.verdict).toBe("proven");
  };
  return {
    root,
    ctx,
    env,
    id: work.id,
    stop,
    mine,
    state,
    prove,
    index: () => readIndex(ctx.paths),
  };
}

test("2026-12-18-001 AC-23: the owner's Stops of a changed unproven tree all block past the cap, the first on an unchanged tree too, holds counts each, heldOpen and personTurn are written; a neighbour is released at the cap", async () => {
  const o = await ownerFixture();
  // The first Stop after on, on an unchanged unproven tree, blocks.
  const first = o.stop();
  expect(first.decision).toBe("block");
  expect(first.reason).toContain(`crew/${o.id}`);
  write(o.root, "src/a.ts", "changed");
  for (let n = 2; n <= MAX_STOP_BLOCKS + 2; n++)
    expect([n, o.stop().decision]).toEqual([n, "block"]);
  expect(o.mine().persistent?.holds).toBe(MAX_STOP_BLOCKS + 2);
  expect(o.state()).toMatchObject({ heldOpen: true, personTurn: false });
  // A neighbour of the same checkout runs release 1.0.5's rule, and its fourth Stop ends.
  const n = hookContext({ session_id: "s2", cwd: o.root }, o.env);
  onSessionStart(n, { source: "startup" });
  for (let i = 1; i <= MAX_STOP_BLOCKS; i++) expect(onStop(n).decision).toBe("block");
  expect(onStop(n).decision).toBeUndefined();
});

test("2026-12-22-003 AC-1: the Persistent mode's hold names the reviews' step, not a run of every gate", async () => {
  const o = await ownerFixture();
  write(o.root, "src/App.vue", "<template/>");
  const w = o.mine();
  await runGates(o.ctx.paths, w, o.ctx.profile, o.ctx.policy);
  saveWork(o.ctx.paths, w);
  expect(o.stop().reason).toContain(`Run crew gate run ${o.id} and fix what fails`);
  write(
    o.root,
    `.crew/work/${o.id}/review/ui-ux.findings.md`,
    "## Findings\n- F-1 · defect · src/App.vue:1 · empty\n",
  );
  const held = o.stop().reason;
  expect(held).toContain("Persistent mode holds");
  expect(held).toContain("Reviews now: fix what ui-ux found");
  expect(held).not.toContain("and fix what fails");
});

test("2026-12-18-001 AC-23: the typed-command message, an unread blocker and a role out under auto each hold the owner past the cap; a role wait with nothing out is cleared with its pause and the rule's hold follows", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  for (let i = 0; i < MAX_STOP_BLOCKS; i++) o.stop();
  const typed = o.stop({ last_assistant_message: "Run !crew gate run x yourself" });
  expect(typed.decision).toBe("block");
  expect(typed.reason).toContain("type a crew command");
  // A role out, the item waiting for the roles, in a watched session (auto).
  const w = o.mine();
  w.awaiting = "role";
  saveWork(o.ctx.paths, w);
  recordSpawn(o.ctx.paths, "lead-1", "tech-lead", "s");
  const role = o.stop();
  expect(role.decision).toBe("block");
  expect(role.reason).toContain(`crew await ${o.id} role --here`);
  expect(o.mine().awaiting).toBe("role");
  // The role answered (its end recorded): the wait is cleared with its pause, and the rule holds.
  spendWitness(o.ctx.paths, "lead-1", "tech-lead");
  const after = o.stop();
  expect(after.decision).toBe("block");
  expect(after.reason).toContain("Persistent mode");
  expect(o.mine().awaiting).toBeNull();
  expect(o.mine().pauses?.at(-1)).toMatchObject({ kind: "role" });
  // A user wait does not end the owner's turn either.
  const u = o.mine();
  u.awaiting = "user";
  saveWork(o.ctx.paths, u);
  expect(o.stop().decision).toBe("block");
});

test("2026-12-18-001 AC-23: an unread blocker holds the owner past the cap", async () => {
  const { ctx, id } = blockerFixture();
  const { newMode, writeIndex } = await import("../src/persistent.ts");
  const work = createWork(ctx.paths, "fix");
  addCriterion(work, "x");
  const until = new Date(Date.now() + 3_600_000).toISOString();
  git(ctx.paths.root, "checkout", "-q", "-b", `crew/${work.id}`);
  work.persistent = newMode({
    runtime: "claude-code",
    now: new Date(),
    until,
    hashes: {},
    branch: `crew/${work.id}`,
    engine: "1.0.5",
  });
  work.persistent.owner = "sb";
  saveWork(ctx.paths, work);
  writeIndex(ctx.paths, () => ({ item: work.id, owner: "sb", until, on: true, exits: [] }));
  updateSession(ctx.paths, "sb", (s) => {
    s.stopBlocks = MAX_STOP_BLOCKS;
  });
  const held = onStop(ctx, { permission_mode: "auto" }) as { decision?: string; reason?: string };
  expect(held.decision).toBe("block");
  expect(held.reason).toContain(`Crew: blocker ${id}`);
});

test("2026-12-18-001 AC-7: proven with an uncommitted change holds with commit; off the branch holds with return; proven, clean and on the branch records done, turns the mode off, sets stopBlocks to 0 and heldOpen false", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  await o.prove();
  const dirty = o.stop();
  expect(dirty.decision).toBe("block");
  expect(dirty.reason).toContain(`commit the proven work on crew/${o.id}`);
  git(o.root, "add", "-A");
  git(o.root, "commit", "-q", "-m", "proven");
  git(o.root, "checkout", "-q", "main");
  const away = o.stop();
  expect(away.decision).toBe("block");
  expect(away.reason).toContain(`return to crew/${o.id}: the mode commits there alone`);
  git(o.root, "checkout", "-q", `crew/${o.id}`);
  const done = o.stop();
  expect(done.decision).toBeUndefined();
  expect(o.mine().persistent).toMatchObject({ on: false, endedAt: expect.any(String) });
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "done" });
  expect(o.index()?.on).toBe(false);
  expect(o.state()).toMatchObject({ stopBlocks: 0, heldOpen: false });
});

test("2026-12-18-001 AC-23: an ending exit with the index's lock held keeps the hold, says the index is busy and leaves the item on; the next Stop records it", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  await o.prove();
  git(o.root, "add", "-A");
  git(o.root, "commit", "-q", "-m", "proven");
  const lock = join(o.root, ".crew", "local", "persistent.lock", ".lock");
  mkdirSync(lock, { recursive: true });
  const busy = o.stop();
  expect(busy.decision).toBe("block");
  expect(busy.reason).toContain("the mode's index is busy");
  expect(o.mine().persistent?.on).toBe(true);
  rmdirSync(lock);
  expect(o.stop().decision).toBeUndefined();
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "done" });
});

test("2026-12-18-001 AC-23: with the work folder's and the index's locks held the owner's Stop still blocks, and the next Stop writes the counters", async () => {
  const o = await ownerFixture();
  const locks = [
    join(o.root, ".crew", "local", "persistent.lock", ".lock"),
    join(o.root, ".crew", "work", o.id, ".lock"),
  ];
  for (const l of locks) mkdirSync(l, { recursive: true });
  expect(o.stop().decision).toBe("block");
  for (const l of locks) rmdirSync(l);
  expect(o.stop().decision).toBe("block");
  expect(o.mine().persistent?.holds).toBeGreaterThanOrEqual(1);
});

test("2026-12-18-001 AC-23: a hand-edited item writes tampered, the item, to the index alone, turns it off and runs release 1.0.5's rule", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  const file = join(o.root, ".crew", "work", o.id, "work.json");
  const edited = readFileSync(file, "utf8").replace('"route": "fast"', '"route": "full"');
  writeFileSync(file, edited);
  const r = o.stop();
  expect(o.index()).toMatchObject({ on: false });
  expect(o.index()?.exits.at(-1)).toMatchObject({ kind: "tampered", reason: "the item" });
  expect(readFileSync(file, "utf8")).toBe(edited);
  expect(r.decision).toBe("block");
  for (let i = 1; i < MAX_STOP_BLOCKS; i++) o.stop();
  expect(o.stop().decision).toBeUndefined();
});

test("2026-12-18-001 AC-23: a protected file changed after on records tampered with the file and ends the mode; a permission added to the settings does not", async () => {
  const PLUGIN_FILE = ".opencode/plugins/wizardingcode-crew.js";
  const SETTINGS = ".claude/settings.local.json";
  const base = { permissions: { allow: [] as string[] } };
  const cases: [string, (root: string) => void][] = [
    ["plugin changed", (root) => write(root, PLUGIN_FILE, 'const CREW_VERSION = "9";\n')],
    ["plugin deleted", (root) => rmSync(join(root, PLUGIN_FILE))],
    ["hooks", (root) => write(root, SETTINGS, JSON.stringify({ ...base, hooks: { Stop: [] } }))],
    [
      "disableAllHooks",
      (root) => write(root, SETTINGS, JSON.stringify({ ...base, disableAllHooks: true })),
    ],
    [
      "allowManagedHooksOnly",
      (root) => write(root, SETTINGS, JSON.stringify({ ...base, allowManagedHooksOnly: true })),
    ],
    [
      "enabledPlugins",
      (root) =>
        write(
          root,
          SETTINGS,
          JSON.stringify({
            ...base,
            enabledPlugins: { "wizardingcode-developer-crew@wizardingcode-plugins": false },
          }),
        ),
    ],
  ];
  for (const [name, change] of cases) {
    const o = await ownerFixture({
      [PLUGIN_FILE]: 'const CREW_VERSION = "1.0.5";\n',
      [SETTINGS]: JSON.stringify(base),
    });
    // A permission saved by "don't ask again" changes no protected key.
    write(o.root, SETTINGS, JSON.stringify({ permissions: { allow: ["Bash(ls)"] } }));
    expect([name, o.stop().decision, o.mine().persistent?.on]).toEqual([name, "block", true]);
    change(o.root);
    o.stop();
    expect([name, o.mine().persistent?.on]).toEqual([name, false]);
    const exit = o.mine().persistent?.exits.at(-1);
    expect([name, exit?.kind]).toEqual([name, "tampered"]);
    expect(exit?.reason).toContain(
      name.startsWith("plugin") ? "wizardingcode-crew.js" : "settings.local.json",
    );
    expect(o.state()?.stopBlocks).toBeLessThanOrEqual(1);
  }
});

test("2026-12-18-001 AC-23: a policies entry added to opencode.json after on records tampered with the file and ends the mode", async () => {
  const o = await ownerFixture({ "opencode.json": JSON.stringify({ model: "a" }) });
  expect(o.stop().decision).toBe("block");
  write(
    o.root,
    "opencode.json",
    JSON.stringify({ model: "a", policies: [{ action: "plugin.use", effect: "deny" }] }),
  );
  o.stop();
  expect(o.mine().persistent?.on).toBe(false);
  const exit = o.mine().persistent?.exits.at(-1);
  expect(exit?.kind).toBe("tampered");
  expect(exit?.reason).toContain("opencode.json");
});

test("2026-12-18-001 AC-23: a Stop under default records permission mode and ends the mode; bypassPermissions holds; a Stop with no mode reads the session's", async () => {
  const o = await ownerFixture();
  expect(o.stop({ permission_mode: "bypassPermissions" }).decision).toBe("block");
  expect(o.mine().persistent?.on).toBe(true);
  updateSession(o.ctx.paths, "s", (s) => {
    s.permissionMode = "default";
  });
  o.stop({ permission_mode: undefined });
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({
    kind: "permission mode",
    reason: "default",
  });
  expect(o.mine().persistent?.on).toBe(false);
  expect(o.state()?.stopBlocks).toBeLessThanOrEqual(1);
  const p = await ownerFixture();
  p.stop({ permission_mode: "default" });
  expect(p.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "permission mode" });
});

test("2026-12-18-001 AC-23: a deadline passed at the Stop records deadline and ends the mode, and the next Stops follow release 1.0.5's rule", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  const later = { ...o.ctx, now: () => new Date(Date.now() + 2 * 3_600_000) };
  const r = onStop(later, { permission_mode: "auto" });
  expect(r.decision).toBe("block");
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "deadline" });
  for (let i = 1; i < MAX_STOP_BLOCKS; i++) expect(o.stop().decision).toBe("block");
  expect(o.stop().decision).toBeUndefined();
});

test("2026-12-18-001 AC-23: an index on beside its item off with an endedAt is rewritten off by the next PreToolUse", async () => {
  const o = await ownerFixture();
  const w = o.mine();
  if (w.persistent) {
    w.persistent.on = false;
    w.persistent.endedAt = new Date().toISOString();
  }
  saveWork(o.ctx.paths, w);
  expect(
    JSON.parse(readFileSync(join(o.root, ".crew", "local", "persistent.json"), "utf8")).on,
  ).toBe(true);
  onPreToolUse(o.ctx, { tool_name: "Bash", tool_input: { command: "ls" } });
  expect(
    JSON.parse(readFileSync(join(o.root, ".crew", "local", "persistent.json"), "utf8")).on,
  ).toBe(false);
});

test("2026-12-18-001 AC-34: an owner editing without converging spends six free holds and ticks three times, and the third tick's hold asks for the block round", async () => {
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed 0");
  expect(o.stop().reason).not.toContain("--block");
  for (let i = 1; i <= 6; i++) {
    write(o.root, "src/a.ts", `changed ${i}`);
    expect(o.stop().reason).not.toContain("--block");
  }
  expect(o.mine().persistent?.idle).toMatchObject({ ticks: 0, free: 6 });
  expect(o.stop().reason).not.toContain("--block");
  expect(o.stop().reason).not.toContain("--block");
  const third = o.stop();
  expect(o.mine().persistent?.idle.ticks).toBe(3);
  expect(third.reason).toContain(`crew debate ${o.id} open --block`);
  expect(third.reason).toContain("workaround");
});

test("2026-12-18-001 AC-25: after a noSolution ruling the owner's next hold asks for another round at once, and an open round asks for none", async () => {
  const o = await ownerFixture();
  const w = o.mine();
  w.persistent?.rounds.push({
    n: 1,
    openedAt: new Date().toISOString(),
    missing: ["gates have not run"],
    personalities: ["conservative", "creative"],
  });
  saveWork(o.ctx.paths, w);
  expect(o.stop().reason).not.toContain("--block");
  const r = o.mine();
  const round = r.persistent?.rounds[0];
  if (round) round.ruling = { at: new Date().toISOString(), noSolution: "nothing held" };
  saveWork(o.ctx.paths, r);
  const next = o.stop();
  expect(next.reason).toContain(`crew debate ${o.id} open --block`);
  expect(next.reason).toContain("adventurous");
});

test("2026-12-18-001 AC-44: an owner held on the block a solved round was opened on ends the mode with needs the person and its turn; after an edit the hold asks for a round", async () => {
  const solvedOn = (o: Awaited<ReturnType<typeof ownerFixture>>) => {
    write(o.root, "src/a.ts", "changed");
    // Three ticks ask for the round; it is recorded as open --block records it, with its ruling.
    for (let i = 0; i < 3; i++) expect(o.stop().reason).not.toContain("--block");
    expect(o.stop().reason).toContain(`crew debate ${o.id} open --block`);
    const w = o.mine();
    const tree = fingerprint.computeFingerprint(o.ctx.paths.root, o.ctx.profile, w);
    const { unproven } = assess(o.ctx.paths, w, o.ctx.profile, o.ctx.policy, false);
    if (w.persistent) {
      w.persistent.idle = {
        ticks: 0,
        free: 0,
        minMissing: Number.MAX_SAFE_INTEGER,
        seen: [],
      };
      w.persistent.rounds.push({
        n: 1,
        openedAt: new Date().toISOString(),
        missing: [...unproven].reverse(),
        fingerprint: tree,
        personalities: ["conservative", "creative"],
        ruling: {
          at: new Date().toISOString(),
          rootCause: "the feed file does not exist",
          solution: "wait for the feed job",
        },
      });
    }
    saveWork(o.ctx.paths, w);
    return unproven;
  };
  const o = await ownerFixture();
  const unproven = solvedOn(o);
  for (let i = 0; i < 3; i++) expect(o.stop().decision).toBe("block");
  const last = o.stop();
  expect(last.decision).toBeUndefined();
  expect(last.systemMessage).toContain("the feed file does not exist");
  for (const m of unproven) expect(last.systemMessage).toContain(m);
  expect(o.mine().persistent).toMatchObject({ on: false });
  const exit = o.mine().persistent?.exits.at(-1);
  expect(exit?.kind).toBe("needs the person");
  expect(exit?.reason).toContain("nothing changed since block round 1");
  expect(exit?.reason).toContain(unproven[0] as string);
  expect(o.index()?.on).toBe(false);
  expect(o.state()).toMatchObject({ stopBlocks: 0, heldOpen: false });
  // The same round, the tree edited after it: the block is another one.
  const p = await ownerFixture();
  solvedOn(p);
  write(p.root, "src/a.ts", "changed again");
  for (let i = 0; i < 3; i++) expect(p.stop().reason).not.toContain("--block");
  expect(p.stop().reason).toContain(`Open block round 2`);
  expect(p.mine().persistent?.on).toBe(true);
});

test("2026-12-18-001 AC-44: an exit recorded at a Stop stays on the item with a wait pending, for done and for an unchanged block, and the wait is spent", async () => {
  const pending = (o: Awaited<ReturnType<typeof ownerFixture>>) => {
    const w = o.mine();
    w.awaiting = "mail";
    w.awaitingMessage = "m-not-landed";
    saveWork(o.ctx.paths, w);
  };
  const o = await ownerFixture();
  write(o.root, "src/a.ts", "changed");
  await o.prove();
  git(o.root, "add", "-A");
  git(o.root, "commit", "-q", "-m", "proven");
  pending(o);
  expect(o.stop().decision).toBeUndefined();
  expect(o.mine().persistent).toMatchObject({ on: false, endedAt: expect.any(String) });
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "done" });
  expect(o.mine().awaiting).toBeNull();
  const p = await ownerFixture();
  write(p.root, "src/a.ts", "changed");
  const w = p.mine();
  w.persistent?.rounds.push({
    n: 1,
    openedAt: new Date().toISOString(),
    missing: assess(p.ctx.paths, w, p.ctx.profile, p.ctx.policy, false).unproven,
    fingerprint: fingerprint.computeFingerprint(p.ctx.paths.root, p.ctx.profile, w),
    personalities: ["conservative", "creative"],
    ruling: { at: new Date().toISOString(), rootCause: "src/a.ts:1", solution: "s" },
  });
  saveWork(p.ctx.paths, w);
  pending(p);
  for (let i = 0; i < 3; i++) expect(p.stop().decision).toBe("block");
  expect(p.stop().decision).toBeUndefined();
  expect(p.mine().persistent).toMatchObject({ on: false, endedAt: expect.any(String) });
  expect(p.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "needs the person" });
  expect(p.mine().awaiting).toBeNull();
  expect(p.mine().pauses?.at(-1)).toMatchObject({ kind: "mail" });
});

test("2026-12-18-001 AC-8: a token sum at the ceiling records token ceiling and ends the mode; a reader that throws records no exit, keeps the sum and sets unreadableSince", async () => {
  const o = await ownerFixture();
  const w = o.mine();
  if (w.persistent) w.persistent.maxTokens = 1000;
  saveWork(o.ctx.paths, w);
  const at = (n: number | (() => number)) => ({
    ...o.ctx,
    tokens: () => (typeof n === "function" ? n() : n),
  });
  expect(onStop(at(400), { permission_mode: "auto" }).decision).toBe("block");
  expect(o.mine().persistent?.tokens).toEqual({ sum: 400 });
  const throwing = at(() => {
    throw new Error("unreadable");
  });
  expect(onStop(throwing, { permission_mode: "auto" }).decision).toBe("block");
  expect(o.mine().persistent?.tokens).toMatchObject({
    sum: 400,
    unreadableSince: expect.any(String),
  });
  expect(o.mine().persistent?.exits).toEqual([]);
  onStop(at(1000), { permission_mode: "auto" });
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "token ceiling" });
  expect(o.mine().persistent?.on).toBe(false);
});

test("2026-12-18-001 AC-27: the owner's tokens are the transcript's from the start, the subagents' beside it but a crew role's, and the roles' recorded since the start", async () => {
  const o = await ownerFixture();
  const { saveEvidence } = await import("../src/evidence.ts");
  const started = o.mine().persistent?.startedAt as string;
  const later = new Date(Date.parse(started) + 1000).toISOString();
  const earlier = new Date(Date.parse(started) - 60_000).toISOString();
  const dir = tempDir("crew-projects-");
  const usage = (requestId: string, n: number) =>
    JSON.stringify({
      type: "assistant",
      requestId,
      timestamp: later,
      message: { usage: { input_tokens: n, output_tokens: 0, cache_creation_input_tokens: 0 } },
    });
  const transcript = join(dir, "sess.jsonl");
  writeFileSync(transcript, `${usage("a", 100)}\n`);
  mkdirSync(join(dir, "sess", "subagents"), { recursive: true });
  writeFileSync(join(dir, "sess", "subagents", "agent-x1.jsonl"), `${usage("b", 20)}\n`);
  writeFileSync(join(dir, "sess", "subagents", "agent-role1.jsonl"), `${usage("c", 5000)}\n`);
  const evidence = loadEvidence(o.ctx.paths, o.id).evidence;
  evidence.roles = [
    {
      agent: "judge",
      agentId: "role1",
      at: later,
      tokens: 7,
      tokensFrom: "transcript",
      file: null,
    },
    {
      agent: "judge",
      agentId: "role0",
      at: earlier,
      tokens: 900,
      tokensFrom: "transcript",
      file: null,
    },
  ];
  saveEvidence(o.ctx.paths, o.id, evidence);
  o.stop({ transcript_path: transcript });
  expect(o.mine().persistent?.tokens).toEqual({ sum: 100 + 20 + 7 });
});

test("2026-12-18-001 AC-23: off the mode's branch the owner's Stop still checks, from the index, the protected files, the token ceiling with OpenCode's session_tokens, and the permission mode, each ending the mode with its exit in the index", async () => {
  const { writeIndex } = await import("../src/persistent.ts");
  const away = async () => {
    const o = await ownerFixture({ ".claude/settings.json": JSON.stringify({ hooks: {} }) });
    git(o.root, "add", "-A");
    git(o.root, "commit", "-q", "-m", "on the branch");
    git(o.root, "checkout", "-q", "main");
    return o;
  };
  // A protected key changed while the owner is away.
  const t = await away();
  write(t.root, ".claude/settings.json", JSON.stringify({ hooks: { Stop: [] } }));
  const tampered = t.stop();
  expect(tampered.decision).toBeUndefined();
  expect(t.index()).toMatchObject({ on: false });
  expect(t.index()?.exits.at(-1)).toMatchObject({ kind: "tampered" });
  // OpenCode's token sum over the ceiling.
  const c = await away();
  writeIndex(c.ctx.paths, (i) => (i?.guard ? { ...i, guard: { ...i.guard, maxTokens: 100 } } : i));
  expect(c.stop({ session_tokens: 150 }).decision).toBeUndefined();
  expect(c.index()?.exits.at(-1)).toMatchObject({ kind: "token ceiling", reason: "150 of 100" });
  // Under the ceiling: held to return, the sum kept in the index.
  const u = await away();
  writeIndex(u.ctx.paths, (i) => (i?.guard ? { ...i, guard: { ...i.guard, maxTokens: 1000 } } : i));
  const held = u.stop({ session_tokens: 150 });
  expect(held.reason).toContain(`return to crew/${u.id}`);
  expect(u.index()?.guard?.tokens).toEqual({ sum: 150 });
  // A permission mode that can stall the run.
  const p = await away();
  expect(p.stop({ permission_mode: "default" }).decision).toBeUndefined();
  expect(p.index()?.exits.at(-1)).toMatchObject({ kind: "permission mode", reason: "default" });
});

test("2026-12-18-001 AC-27: on its branch the owner's Stop takes OpenCode's session_tokens as the sum and ends the mode at the ceiling", async () => {
  const o = await ownerFixture();
  const { updateMode } = await import("../src/persistent.ts");
  updateMode(o.ctx.paths, o.id, (m) => {
    m.maxTokens = 100;
  });
  expect(o.stop({ session_tokens: 40 }).decision).toBe("block");
  expect(o.mine().persistent?.tokens).toEqual({ sum: 40 });
  expect(o.stop({ session_tokens: 120 }).decision).toBeUndefined();
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({
    kind: "token ceiling",
    reason: "120 of 100",
  });
});

test("2026-12-18-001 AC-8: on OpenCode 2 the ceiling counts from the mode's start: what the session had spent when it became the owner is taken off, on the branch and off it", async () => {
  const { updateMode, writeIndex } = await import("../src/persistent.ts");
  const { onPostToolUse } = await import("../src/hooks/post-tool-use.ts");
  const { RUNTIMES } = await import("../src/runtimes.ts");
  const start = async (session_tokens: number | null, sum = 0) => {
    const o = await ownerFixture();
    updateMode(o.ctx.paths, o.id, (m) => {
      m.owner = null;
      m.runtime = "opencode";
      m.maxTokens = 100;
      m.tokens = { sum };
    });
    writeIndex(o.ctx.paths, (i) =>
      i?.guard
        ? { ...i, owner: null, guard: { ...i.guard, runtime: "opencode", maxTokens: 100 } }
        : i,
    );
    updateSession(o.ctx.paths, "s", (s) => {
      s.persistentAt = o.mine().persistent?.startedAt ?? "";
    });
    const output = `persistent on ${o.id} until ${o.mine().persistent?.until}\n`;
    const read = (event: "post-tool-use" | "stop", raw: Record<string, unknown>) =>
      RUNTIMES.opencode.readPayload(event, { session_id: "s", ...raw }, o.root);
    onPostToolUse(
      o.ctx,
      read("post-tool-use", {
        tool_name: "shell",
        tool_input: { command: `crew persistent ${o.id} on --until 1h` },
        tool_response: { output: { output } },
        session_tokens,
      }),
    );
    expect(o.index()?.owner).toBe("s");
    const stop = (tokens: number | null | undefined) =>
      onStop(o.ctx, read("stop", { session_tokens: tokens })) as { decision?: string };
    return { ...o, stop };
  };
  const a = await start(5000);
  expect(a.stop(5040).decision).toBe("block");
  expect(a.mine().persistent?.tokens).toEqual({ sum: 40 });
  // A sum the plugin could not read keeps the last one and says since when.
  expect(a.stop(null).decision).toBe("block");
  expect(a.mine().persistent?.tokens).toEqual({ sum: 40, unreadableSince: expect.any(String) });
  // A stop with no sum at all, from a plugin that found no index, is no reading either.
  expect(a.stop(5050).decision).toBe("block");
  expect(a.stop(undefined).decision).toBe("block");
  expect(a.mine().persistent?.tokens).toEqual({ sum: 50, unreadableSince: expect.any(String) });
  expect(a.stop(5120).decision).toBeUndefined();
  expect(a.mine().persistent?.exits.at(-1)).toMatchObject({
    kind: "token ceiling",
    reason: "120 of 100",
  });
  // Off the branch the index's guard carries the starting point.
  const b = await start(5000);
  git(b.root, "add", "-A");
  git(b.root, "commit", "-q", "-m", "on the branch");
  git(b.root, "checkout", "-q", "main");
  expect(b.stop(5040).decision).toBe("block");
  expect(b.index()?.guard?.tokens).toEqual({ sum: 40 });
  // Another session takes the mode over: what the earlier owner spent still counts.
  const c = await start(900, 60);
  expect(c.stop(910).decision).toBe("block");
  expect(c.mine().persistent?.tokens).toEqual({ sum: 70 });
  // No starting point read: the whole sum counts, which ends the mode earlier, never later.
  const d = await start(null);
  expect(d.stop(120).decision).toBeUndefined();
  expect(d.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "token ceiling" });
  // Nor on a takeover: the earlier owner's sum is kept on top of it.
  const e = await start(null, 60);
  expect(e.stop(50).decision).toBeUndefined();
  expect(e.mine().persistent?.exits.at(-1)).toMatchObject({
    kind: "token ceiling",
    reason: "110 of 100",
  });
});

test("2026-12-18-001 AC-43: a prompt the owner's session had scheduled is no person's: the Stop keeps what Claude Code lists as scheduled, and a prompt equal to one leaves personTurn false and records no exit", async () => {
  const o = await ownerFixture();
  const long = "go on ".repeat(300);
  const cron = (prompt: string) => ({ id: "1", schedule: "* * * * *", recurring: true, prompt });
  const held = o.stop({
    session_crons: [
      cron("tick"),
      cron(`${long.slice(0, 1000)}… [+${long.length - 1000} chars]`),
      7,
    ],
  });
  expect(held.decision).toBe("block");
  for (const prompt of ["tick", long]) {
    onPrompt(o.ctx, { prompt });
    expect([prompt.slice(0, 9), o.state()?.personTurn, o.state()?.heldOpen]).toEqual([
      prompt.slice(0, 9),
      false,
      true,
    ]);
  }
  expect(o.mine().persistent?.exits).toEqual([]);
  onPrompt(o.ctx, { prompt: "tick, and approve the spec" });
  expect(o.state()?.personTurn).toBe(true);
  // A Stop with none scheduled forgets them.
  o.stop({ session_crons: [] });
  onPrompt(o.ctx, { prompt: "tick" });
  expect(o.state()?.personTurn).toBe(true);
});

test("2026-12-18-001 AC-42: an item the owner learned leaves the active slot, and the owner's Stop still judges it: held while it is not committed, done once it is; an abandoned one is nobody's (AC-31's fourth observation)", async () => {
  const { updateState } = await import("../src/state.ts");
  const learned = async () => {
    const o = await ownerFixture();
    updateState(o.ctx.paths, (s) => {
      s.active = null;
    });
    return o;
  };
  const o = await learned();
  const unproven = o.stop();
  expect(unproven.decision).toBe("block");
  expect(unproven.reason).toContain("holds work");
  await o.prove();
  write(o.root, "src/late.ts", "late");
  expect(o.stop().decision).toBe("block");
  rmSync(join(o.root, "src", "late.ts"));
  const done = o.stop();
  expect(done.decision).toBeUndefined();
  expect(o.mine().persistent?.exits.at(-1)).toMatchObject({ kind: "done" });
  expect(o.index()?.on).toBe(false);
  const a = await learned();
  const work = a.mine();
  work.abandoned = { at: new Date().toISOString(), reason: "x" } as never;
  saveWork(a.ctx.paths, work);
  expect(a.stop().reason ?? "").not.toContain("Persistent mode holds");
});

test("2026-12-18-001 AC-43: a prompt in a headless process of the owner's session is no person's: personTurn stays false and no exit is recorded", async () => {
  const o = await ownerFixture();
  expect(o.stop().decision).toBe("block");
  onPrompt({ ...o.ctx, headless: true }, { prompt: "go on" });
  expect([o.state()?.personTurn, o.state()?.heldOpen]).toEqual([false, true]);
  expect(o.mine().persistent?.exits).toEqual([]);
  onPrompt({ ...o.ctx, headless: false }, { prompt: "go on" });
  expect(o.state()?.personTurn).toBe(true);
});

test("2026-12-18-001 AC-23: with another item active the owner's Stop is release 1.0.5's, whatever the mode's item misses", async () => {
  const { updateState } = await import("../src/state.ts");
  const o = await ownerFixture();
  const other = createWork(o.ctx.paths, "another");
  updateState(o.ctx.paths, (s) => {
    s.active = other.id;
  });
  expect(o.stop().reason ?? "").not.toContain("Persistent mode");
  expect(o.mine().persistent?.holds).toBe(0);
});

test("2026-12-18-001 AC-23: whoever ends the mode, the owner's count of blocks starts anew: the exit of a ruling, one by the person or a late deadline between two Stops leaves release 1.0.5's rule its three; a turn the runtime ended does not", async () => {
  const { lateDeadline, noteExit } = await import("../src/persistent.ts");
  const ended = async (end: (o: Awaited<ReturnType<typeof ownerFixture>>) => unknown) => {
    const o = await ownerFixture();
    write(o.root, "src/late.ts", "late");
    updateSession(o.ctx.paths, "s", (s) => {
      s.stopBlocks = 7;
    });
    expect(end(o)).toBeTruthy();
    return { count: o.state()?.stopBlocks, next: o.stop().decision, after: o.state()?.stopBlocks };
  };
  const exit = (kind: "needs the person" | "off" | "runtime ended a held turn") => {
    return (o: Awaited<ReturnType<typeof ownerFixture>>) =>
      noteExit(o.ctx.paths, o.id, { at: new Date().toISOString(), kind, reason: "x" });
  };
  const anew = { count: 0, next: "block", after: 1 };
  expect(await ended(exit("needs the person"))).toEqual(anew as never);
  expect(await ended(exit("off"))).toEqual(anew as never);
  expect(await ended((o) => lateDeadline(o.ctx.paths, new Date(Date.now() + 7_200_000)))).toEqual(
    anew as never,
  );
  expect((await ended(exit("runtime ended a held turn"))).count).toBe(7);
});

test("2026-12-18-001 AC-33: with the index busy the PostToolUse binds nobody on the item either, and the same command run again binds the owner on both", async () => {
  const { updateMode, writeIndex } = await import("../src/persistent.ts");
  const { onPostToolUse } = await import("../src/hooks/post-tool-use.ts");
  const o = await ownerFixture();
  updateMode(o.ctx.paths, o.id, (m) => {
    m.owner = null;
  });
  writeIndex(o.ctx.paths, (i) => (i ? { ...i, owner: null } : i));
  const claim = () => {
    updateSession(o.ctx.paths, "s", (s) => {
      s.persistentAt = o.mine().persistent?.startedAt ?? "";
    });
    onPostToolUse(o.ctx, {
      tool_name: "Bash",
      tool_input: { command: `crew persistent ${o.id} on --until 1h` },
      tool_response: { stdout: `persistent on ${o.id} until ${o.mine().persistent?.until}\n` },
    });
    return [o.mine().persistent?.owner, o.index()?.owner];
  };
  const lock = join(o.root, ".crew", "local", "persistent.lock", ".lock");
  mkdirSync(lock, { recursive: true });
  expect(claim()).toEqual([null, null]);
  rmSync(lock, { recursive: true });
  expect(claim()).toEqual(["s", "s"]);
});
