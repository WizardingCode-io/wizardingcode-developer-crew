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
import { runGates } from "../src/gates.ts";
import { handleHook } from "../src/hooks/index.ts";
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
