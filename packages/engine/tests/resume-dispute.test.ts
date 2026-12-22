// Item 2026-12-06-005 (finding 254): `crew resume <id>` clears an item's wait alone and leaves a
// held Jev dispute held, printing it for the user; only `crew resume <id> --clear-dispute`, the
// user's word, clears the dispute, and the PreToolUse hook asks for that form alone.

import { expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { listDecisions } from "../src/decisions.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import type { WorkItem } from "../src/types.ts";
import { createWork, loadWork, saveWork } from "../src/work.ts";
import { hookContext, makeRepo, repoPaths, testEnv } from "./helpers.ts";

const ITEM = "2026-12-06-005";
const ANSWERS = JSON.stringify({
  work_type: "fix",
  is_vague: 0,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});
const DISPUTE = {
  at: "2026-12-01T10:00:00.000Z",
  condition: "is every warning naming a risk in the objections?",
  confidence: 0.8,
};
const MODE_REFUSAL =
  "the validator's verdict was disputed by jev; a person clears it: the item waits";

/** A repository with two items, the first waiting on the user with a dispute held (or none). */
async function setup(dispute: WorkItem["validatorDispute"] | null = DISPUTE) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const env = testEnv();
  const paths = repoPaths(root, env);
  const run = async (...argv: string[]) => {
    const out: string[] = [];
    const err: string[] = [];
    const io: CliIo = {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
      stdin: async () => "",
      env,
      cwd: root,
    };
    const code = await main(argv, io);
    return { code, out: out.join("").trim(), err: err.join("").trim() };
  };
  await run("detect");
  const started = await run("start", "Held item", "--answers", ANSWERS, "--criterion", "a");
  const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
  // A second item takes the active slot, so a resume of the first moves it back.
  const other = await run("start", "Other item", "--answers", ANSWERS, "--criterion", "b");
  const otherId = /started (\S+)/.exec(other.out)?.[1] ?? "";
  const work = loadWork(paths, id).work as WorkItem;
  work.awaiting = "user";
  if (dispute) work.validatorDispute = dispute;
  saveWork(paths, work);
  const read = () => loadWork(paths, id).work as WorkItem;
  const disputes = () => listDecisions(paths).filter((e) => e.item === id && e.kind === "dispute");
  const active = async () => (await run("status")).out.split("\n")[0] ?? "";
  return { root, paths, run, id, otherId, read, disputes, active };
}

const stays = (id: string, confidence: string) =>
  `the jev dispute stays held: ${DISPUTE.condition} (${confidence}); show it to the user, and on their word crew resume ${id} --clear-dispute (or crew approve ${id} spec)`;

test(`${ITEM} AC-1: a bare crew resume, with or without --mode, clears the wait alone, leaves the dispute and the register as they were, and prints the dispute`, async () => {
  for (const extra of [[], ["--mode", "dontAsk"]]) {
    const t = await setup();
    const resumed = await t.run("resume", t.id, ...extra);
    expect(resumed.code, resumed.err).toBe(0);
    expect(resumed.out).toBe(
      `${t.id}: resumed; now the active item, in place of ${t.otherId}; ${stays(t.id, "jev 0.80")}`,
    );
    expect(t.read().awaiting).toBeNull();
    expect(t.read().validatorDispute).toEqual(DISPUTE);
    expect(t.disputes()).toEqual([]);
  }
  const none = await setup({ ...DISPUTE, confidence: null });
  const resumed = await none.run("resume", none.id);
  expect(resumed.out).toBe(
    `${none.id}: resumed; now the active item, in place of ${none.otherId}; ${stays(none.id, "jev confidence not given")}`,
  );
});

test(`${ITEM} AC-2: crew resume --clear-dispute, in either position, clears the dispute as the user's word; its refusals change nothing; the texts name the flag`, async () => {
  for (const order of ["after", "before"] as const) {
    const t = await setup();
    const argv =
      order === "after" ? ["resume", t.id, "--clear-dispute"] : ["resume", "--clear-dispute", t.id];
    const cleared = await t.run(...argv);
    expect(cleared.code, cleared.err).toBe(0);
    expect(cleared.out).toStartWith(
      `${t.id}: resumed; the jev dispute cleared by the user, relayed by the agent`,
    );
    expect(t.read().validatorDispute).toBeUndefined();
    expect(t.disputes().map((e) => e.by)).toEqual(["the user, relayed by the agent"]);
  }
  for (const dispute of [DISPUTE, null]) {
    const t = await setup(dispute);
    const before = t.read();
    const slot = await t.active();
    const withMode = await t.run("resume", t.id, "--clear-dispute", "--mode", "dontAsk");
    expect(withMode.code).toBe(1);
    expect(withMode.err).toBe(MODE_REFUSAL);
    if (!dispute) {
      const noDispute = await t.run("resume", t.id, "--clear-dispute");
      expect(noDispute.code).toBe(1);
      expect(noDispute.err).toBe(`no jev dispute is held on ${t.id}`);
    }
    expect(t.read().awaiting).toBe(before.awaiting);
    expect(t.read().validatorDispute).toEqual(before.validatorDispute);
    expect(t.disputes()).toEqual([]);
    expect(await t.active()).toBe(slot);
  }
  const cli = readFileSync(join(import.meta.dir, "..", "src", "cli.ts"), "utf8");
  expect(cli).toContain(
    "a person clears it: crew resume ${opened.work.id} --clear-dispute or crew approve",
  );
  const t = await setup();
  const help = await t.run("help");
  expect(help.out).toContain("resume <id> [--clear-dispute]");
  expect(help.out).toContain("--clear-dispute clears a held jev dispute, the user's word");
});

test(`${ITEM} AC-3: finding 254 reads closed by this item`, () => {
  const text = readFileSync(
    join(import.meta.dir, "..", "..", "..", "docs", "real-use", "findings.md"),
    "utf8",
  );
  const start = text.indexOf("### 254.");
  const finding = text.slice(start, text.indexOf("\n### ", start + 1));
  expect(finding).toContain("- Outcome: closed by item `2026-12-06-005`");
});

/** A hook context whose policy prompts, or relays when `policy` is null. */
function hook(policy: "prompt" | "relay") {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  if (policy === "prompt") {
    mkdirSync(join(root, ".crew"), { recursive: true });
    writeFileSync(
      join(root, ".crew", "policy.json"),
      JSON.stringify({ attendedDecisions: "prompt" }),
    );
  }
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  const clean = createWork(ctx.paths, "feature");
  saveWork(ctx.paths, clean);
  const disputed = createWork(ctx.paths, "feature");
  disputed.validatorDispute = DISPUTE;
  saveWork(ctx.paths, disputed);
  const answer = (command: string, permission_mode?: string) => {
    const r = onPreToolUse(ctx, { tool_name: "Bash", tool_input: { command }, permission_mode });
    const out = (r as { hookSpecificOutput?: { permissionDecision?: string } }).hookSpecificOutput;
    return out?.permissionDecision ?? "free";
  };
  return { answer, clean: clean.id, disputed: disputed.id };
}

test(`${ITEM} AC-5: the hook asks for crew resume only with --clear-dispute or for no such item, and sends back an unreadable word or id; a bare resume of a readable item is free in every mode`, () => {
  const p = hook("prompt");
  const r = hook("relay");
  for (const h of [p, r]) {
    expect(h.answer(`crew resume ${h.disputed}`)).toBe("free");
    expect(h.answer(`crew resume ${h.clean}`)).toBe("free");
    for (const mode of ["bypassPermissions", "dontAsk"]) {
      expect(h.answer(`crew resume ${h.disputed}`, mode)).toBe("free");
      expect(h.answer(`crew resume ${h.disputed} --mode ${mode}`, mode)).toBe("free");
    }
  }
  // The flagged form is the user's: asked under prompt, run under relay, --mode where nobody watches.
  for (const command of [
    `crew resume ${p.disputed} --clear-dispute`,
    `crew resume --clear-dispute ${p.disputed}`,
    `crew resume ${p.clean} --clear-dispute`,
  ])
    expect({ command, answer: p.answer(command) }).toEqual({ command, answer: "ask" });
  expect(r.answer(`crew resume ${r.disputed} --clear-dispute`)).toBe("free");
  expect(r.answer(`crew resume --clear-dispute ${r.disputed}`)).toBe("free");
  for (const mode of ["bypassPermissions", "dontAsk"]) {
    expect(p.answer(`crew resume ${p.disputed} --clear-dispute`, mode)).toBe("deny");
    expect(p.answer(`crew resume ${p.disputed} --clear-dispute --mode ${mode}`, mode)).toBe("free");
  }
  // A word the hook cannot read may become the flag at run time: never let through.
  // With a person present each goes back to the agent (2026-12-22-002); --mode $M, which carries a
  // --mode, is denied by the standing rule that a person present runs a decision without it.
  for (const [word, present] of [
    ["$X", "deny"],
    ['"$(cat f)"', "deny"],
    ["--$X", "deny"],
    ["--mode $M", "deny"],
  ] as const) {
    const command = `crew resume ${p.disputed} ${word}`;
    expect({ command, answer: p.answer(command) }).toEqual({ command, answer: present });
    for (const mode of ["bypassPermissions", "dontAsk"])
      expect({ command, mode, answer: p.answer(command, mode) }).toEqual({
        command,
        mode,
        answer: "deny",
      });
  }
  // An id the hook cannot read goes back to the agent; with the flag, or for no such item, asked.
  expect(p.answer("crew resume $ID")).toBe("deny");
  for (const command of [
    "crew resume $ID --clear-dispute",
    "crew resume 2026-01-01-099-no-such-item",
    "crew resume 2026-01-01-099-no-such-item --clear-dispute",
  ])
    expect({ command, answer: p.answer(command) }).toEqual({ command, answer: "ask" });
});
