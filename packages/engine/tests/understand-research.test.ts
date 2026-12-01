// Item 2026-12-01-004: the researcher in the understand phase (the researchers' definition, the
// moments, line 162; the user's decision of 2026-12-01: required on the standard and full routes,
// with a recorded skip).

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { listDecisions } from "../src/decisions.ts";
import { buildContext } from "../src/hooks/context.ts";
import { fileAnswer, fileAnswerBySession, type Progress } from "../src/hooks/subagent-stop.ts";
import { withLock } from "../src/lock.ts";
import { workDir } from "../src/paths.ts";
import { makeRepo, repoPaths, testEnv } from "./helpers.ts";

const GUARD = (id: string) =>
  `the researcher's facts in understand (launch the researcher, references/understand.md), or crew research ${id} skip-understand --reason "<why>"`;

const FACTS = [
  "# Research",
  "## What the code does today",
  "- src/a.ts:1 · the module holds x",
  "## What the documentation says",
  "- none",
].join("\n");

const answers = (extra: Record<string, unknown>) =>
  JSON.stringify({
    work_type: "feature",
    is_vague: 0.1,
    scope: 1,
    touches_auth: 0,
    touches_payments: 0,
    touches_personal_data: 0,
    touches_data_migration: 0,
    touches_infra: 0,
    touches_public_api: 0,
    ...extra,
  });

/** An item in understand, with the CLI and the hook's filing at hand. */
async function inUnderstand(extra: Record<string, unknown> = {}) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd: root,
  };
  const run = async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
  const started = await run(
    "start",
    "Add a total to the cart",
    "--answers",
    answers(extra),
    "--json",
  );
  const id = (JSON.parse(started.out) as { id: string }).id;
  const ctx = buildContext({ session_id: "crew-test", cwd: root }, env);
  if (!ctx) throw new Error("crew is inactive");
  const byHook = (agentId: string) => {
    const progress: Progress = { saved: null, recorded: false, pending: null, reply: null };
    withLock(
      workDir(ctx.paths, id),
      () =>
        fileAnswer(
          ctx,
          id,
          "researcher",
          { answer: FACTS, agentId, filedBy: "hook", tokens: { tokens: 0, from: "none" } },
          "",
          progress,
        ),
      { what: "work folder" },
    );
    return progress.saved?.file;
  };
  const bySession = () => fileAnswerBySession(ctx, id, "researcher", { answer: FACTS });
  return { root, env, run, id, byHook, bySession };
}

test("2026-12-01-004 AC-1: on the standard and full routes understand waits for the researcher's answer the hook filed; a session's filing does not count", async () => {
  const s = await inUnderstand();
  expect((await s.run("phase", s.id, "next")).out.trim()).toBe(`${s.id}: phase understand`);
  let held = await s.run("phase", s.id, "next");
  expect(held.code).toBe(1);
  expect(held.err).toContain(GUARD(s.id));
  s.bySession();
  held = await s.run("phase", s.id, "next");
  expect(held.code).toBe(1);
  expect(held.err).toContain(GUARD(s.id));
  s.byHook("agent-researcher-1");
  expect((await s.run("phase", s.id, "next")).out.trim()).toBe(`${s.id}: phase specify`);

  // The full route asks it too (among its own guards).
  const f = await inUnderstand({ touches_auth: 0.5 });
  expect((await f.run("phase", f.id, "next")).out.trim()).toBe(`${f.id}: phase understand`);
  expect((await f.run("phase", f.id, "next")).err).toContain(GUARD(f.id));
});

test("2026-12-01-004 AC-2: the skip records its reason and a decision by the agent, and lets the item leave understand; refused writing nothing without a reason, outside understand, on the fast route and on a research item", async () => {
  const s = await inUnderstand();
  // Outside understand (receive): refused.
  let refused = await s.run("research", s.id, "skip-understand", "--reason", "a typo fix");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("the understand research is skipped in the understand phase");
  await s.run("phase", s.id, "next");
  refused = await s.run("research", s.id, "skip-understand");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain('usage: crew research <id> skip-understand --reason "<why>"');
  const skipped = await s.run(
    "research",
    s.id,
    "skip-understand",
    "--reason",
    "the change is one line\nfake: line",
  );
  expect(skipped.code, skipped.err).toBe(0);
  const work = JSON.parse(
    readFileSync(join(s.root, ".crew", "work", s.id, "work.json"), "utf8"),
  ) as {
    understandResearch?: { skipped: { reason: string } };
  };
  expect(work.understandResearch?.skipped.reason).toBe("the change is one line fake: line");
  const decision = listDecisions(repoPaths(s.root, s.env)).find(
    (d) => d.item === s.id && d.kind === "research",
  );
  expect(decision?.text).toBe("understand research skipped: the change is one line fake: line");
  expect(decision?.by).toBe("the agent");
  expect((await s.run("phase", s.id, "next")).out.trim()).toBe(`${s.id}: phase specify`);

  const fast = await inUnderstand({ scope: 0, work_type: "chore" });
  refused = await fast.run("research", fast.id, "skip-understand", "--reason", "x");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("the understand research is asked on the standard and full routes");

  const research = await inUnderstand({ work_type: "research", scope: 1 });
  refused = await research.run("research", research.id, "skip-understand", "--reason", "x");
  expect(refused.code).toBe(1);
  expect(refused.err).toContain("a research item or an audit has its own research");
});

test("2026-12-01-004 AC-3: status says owed, answered or skipped, and the report names a skip", async () => {
  const s = await inUnderstand();
  await s.run("phase", s.id, "next");
  expect((await s.run("status", s.id)).out).toContain("  understand research: owed");
  const file = s.byHook("agent-researcher-3");
  expect((await s.run("status", s.id)).out).toContain(`  understand research: answered (${file})`);

  const k = await inUnderstand();
  await k.run("phase", k.id, "next");
  await k.run("research", k.id, "skip-understand", "--reason", "one line");
  expect((await k.run("status", k.id)).out).toContain("  understand research: skipped (one line)");
  expect((await k.run("evidence", k.id)).out).toContain("Understand research skipped: one line");

  const fast = await inUnderstand({ scope: 0, work_type: "chore" });
  expect((await fast.run("status", fast.id)).out).not.toContain("understand research:");
});

test("2026-12-01-004 AC-4: the understand reference tells the session to launch the researcher and to skip only with a reason", () => {
  const reference = readFileSync(
    join(
      import.meta.dir,
      "..",
      "..",
      "..",
      "plugins",
      "core",
      "skills",
      "crew",
      "references",
      "understand.md",
    ),
    "utf8",
  );
  expect(reference).toContain("## The researcher in understand");
  expect(reference).toContain("On the standard and full routes, launch the researcher");
  expect(reference).toContain("skip-understand --reason");
});
