// Item 2026-12-07-005: crew knowledge mark K-n --reason "<why>" puts a removed mark back, a
// person's decision as unmark is, and neither command runs behind --help or -h (finding 259).

import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { listDecisions } from "../src/decisions.ts";
import { onPreToolUse } from "../src/hooks/pre-tool-use.ts";
import { knowledgePath } from "../src/paths.ts";
import { cliIo, hookContext, makeRepo, repoPaths, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-07-005";
const HELP = "a mark is never removed or put back with --help or -h: crew help lists the commands";
const RELAYED = "the user, relayed by the agent";

/** A project with two notes, in `workspace` when one is named, under the attended policy given. */
function project(
  env: NodeJS.ProcessEnv,
  workspace: string | null,
  name: string,
  attendedDecisions?: "prompt" | "relay",
) {
  const root = makeRepo({
    "notes/login.md": "# Login sessions\n\nThe session cookie is renewed on every request.\n",
    "notes/cart.md": "# Cart totals\n\nThe cart's total is computed on the server alone.\n",
  });
  const policy = {
    ...(workspace === null ? {} : { mail: { workspace, name } }),
    ...(attendedDecisions === undefined ? {} : { attendedDecisions }),
  };
  write(root, ".crew/policy.json", JSON.stringify(policy));
  return { root, run: cliIo(root, env) };
}

const add = (run: ReturnType<typeof cliIo>, title: string, file: string) =>
  run("knowledge", "add", "--kind", "general", "--title", title, "--file", file);

/** What a refusal must leave as it was: the base's bytes and the register's entries of each project. */
function written(env: NodeJS.ProcessEnv, roots: string[]): string {
  const base = readFileSync(knowledgePath(repoPaths(roots[0] as string, env).userDir), "utf8");
  return JSON.stringify([base, ...roots.map((root) => listDecisions(repoPaths(root, env)))]);
}

test(`${ITEM} AC-5: mark puts the mark back on an unmarked entry of the project's own workspace or, with no workspace, of the project: another workspace stops reading it and the register says who and why, the reason trimmed`, async () => {
  const env = testEnv();
  const a = project(env, "acme", "shop");
  const p = project(env, "acme", "admin", "prompt");
  const b = project(env, "globex", "crm");
  expect((await add(a.run, "Login sessions", "notes/login.md")).code).toBe(0);
  expect((await a.run("knowledge", "unmark", "K-1")).code).toBe(0);
  expect((await b.run("knowledge", "show", "K-1")).code).toBe(0);

  const marked = await a.run("knowledge", "mark", "K-1", "--reason", "  a check run's unmark  ");
  expect(marked.code, marked.err).toBe(0);
  expect(marked.out.trim()).toBe(
    `K-1 marked by ${RELAYED}: Login sessions is read only where it was learned`,
  );
  expect((await b.run("knowledge", "show", "K-1")).err).toBe(
    "no entry K-1 visible to this project\n",
  );
  expect((await a.run("knowledge", "show", "K-1")).code).toBe(0);
  expect(
    listDecisions(repoPaths(a.root, env)).find((e) => e.text.startsWith("knowledge mark")),
  ).toMatchObject({
    item: "knowledge",
    kind: "knowledge",
    text: "knowledge mark K-1: Login sessions: a check run's unmark",
    by: RELAYED,
  });

  // Under prompt the person signed the prompt: the line is the user's, with no relay.
  expect((await a.run("knowledge", "unmark", "K-1")).code).toBe(0);
  const signed = await p.run("knowledge", "mark", "K-1", "--reason", "again");
  expect(signed.code, signed.err).toBe(0);
  expect(signed.out.trim()).toBe(
    "K-1 marked by the user: Login sessions is read only where it was learned",
  );
  expect(listDecisions(repoPaths(p.root, env)).map((e) => [e.text, e.by])).toEqual([
    ["knowledge mark K-1: Login sessions: again", "the user"],
  ]);
  expect((await b.run("knowledge", "show", "K-1")).code).toBe(1);

  // No workspace on either side: the project the entry came from marks it, and reads it alone.
  const n = project(env, null, "one");
  const m = project(env, null, "two");
  expect((await add(n.run, "Cart totals", "notes/cart.md")).code).toBe(0);
  expect((await n.run("knowledge", "unmark", "K-2")).code).toBe(0);
  expect((await m.run("knowledge", "show", "K-2")).code).toBe(0);
  const own = await n.run("knowledge", "mark", "K-2", "--reason", "its own");
  expect(own.code, own.err).toBe(0);
  expect((await m.run("knowledge", "show", "K-2")).err).toBe(
    "no entry K-2 visible to this project\n",
  );
  expect((await n.run("knowledge", "show", "K-2")).code).toBe(0);
});

test(`${ITEM} AC-6: each refusal of mark answers in its own words, in the order the spec gives, and leaves the base's bytes and the registers as they were`, async () => {
  const env = testEnv();
  const a = project(env, "acme", "shop");
  const b = project(env, "globex", "crm");
  const n = project(env, null, "one");
  expect((await add(a.run, "Login sessions", "notes/login.md")).code).toBe(0);
  expect((await a.run("knowledge", "unmark", "K-1")).code).toBe(0);
  expect((await add(a.run, "Cart totals", "notes/cart.md")).code).toBe(0);
  const roots = [a.root, b.root, n.root];
  const before = written(env, roots);

  const VALIDATOR = "a mark is never put back by the validator";
  const MODE = "a mark is put back by a person: run the command without --mode";
  const REASON = 'a mark is put back with its reason: --reason "<why>"';
  const NOT_OURS = "K-1 is not this project's to mark: once marked this project could not read it";
  const rows: [ReturnType<typeof cliIo>, string[], string][] = [
    [a.run, ["mark", "K-1", "--reason", "r", "--help"], HELP],
    [a.run, ["mark", "K-1", "--reason", "r", "-h"], HELP],
    // --help followed by a word takes it as its value: help all the same.
    [a.run, ["mark", "--help", "K-1", "--reason", "r"], HELP],
    [a.run, ["mark", "K-1", "--reason", "r", "--validator", "complete-gap-round"], VALIDATOR],
    [a.run, ["mark", "K-1", "--reason", "r", "--mode", "auto"], MODE],
    // Two faults at once: the earlier row of the table answers.
    [a.run, ["mark", "K-1", "--mode", "auto", "--help"], HELP],
    [a.run, ["mark", "K-1", "--mode", "auto", "--validator", "complete-gap-round"], VALIDATOR],
    [a.run, ["mark", "K-1", "--mode", "auto"], MODE],
    [a.run, ["mark"], REASON],
    [a.run, ["mark", "K-1"], REASON],
    [a.run, ["mark", "K-1", "--reason"], REASON],
    [a.run, ["mark", "K-1", "--reason", "   "], REASON],
    [a.run, ["mark", "K-9", "--reason", "r"], "no entry K-9 visible to this project"],
    // Marked in another workspace: unseen, and nothing said of its mark.
    [b.run, ["mark", "K-2", "--reason", "r"], "no entry K-2 visible to this project"],
    [a.run, ["mark", "K-2", "--reason", "r"], "K-2 is already marked"],
    // Unmarked, so every project reads it; only its own workspace may mark it again.
    [b.run, ["mark", "K-1", "--reason", "r"], NOT_OURS],
    [n.run, ["mark", "K-1", "--reason", "r"], NOT_OURS],
  ];
  for (const [run, argv, words] of rows) {
    const done = await run("knowledge", ...argv);
    expect({ argv, code: done.code, err: done.err.trim() }).toEqual({ argv, code: 1, err: words });
  }
  expect(written(env, roots)).toBe(before);

  // A base the engine cannot read: refused naming the reason, the file left as it is.
  const baseFile = knowledgePath(repoPaths(a.root, env).userDir);
  writeFileSync(baseFile, "{not json");
  const garbage = await a.run("knowledge", "mark", "K-1", "--reason", "r");
  expect(garbage.code).toBe(1);
  expect(garbage.err.trim()).toMatch(/^the knowledge base cannot be read: base\.json: /);
  expect(readFileSync(baseFile, "utf8")).toBe("{not json");
});

test(`${ITEM} AC-6: a harness lesson is refused, since its reading ignores the mark`, async () => {
  const env = testEnv();
  const record = JSON.stringify({ run: "2026-10-24-1", proposals: [{ id: "P-1" }] });
  const crew = makeRepo({ "docs/improve/2026-10-24-1/record.json": record });
  const run = cliIo(crew, env);
  const added = await run(
    "knowledge",
    "lesson",
    "add",
    "--cue",
    "A gate reference read late",
    "--lesson",
    "Name the gate's reference in the skill's first table.",
    "--evidence",
    "docs/improve/2026-10-24-1/record.json",
    "--proposal",
    "P-1",
    "--confidence",
    "medium",
  );
  expect(added.code, added.err).toBe(0);
  const before = written(env, [crew]);
  const done = await run("knowledge", "mark", "K-1", "--reason", "r");
  expect(done.code).toBe(1);
  expect(done.err.trim()).toBe("K-1 is a lesson about the crew: its reading ignores the mark");
  expect(written(env, [crew])).toBe(before);
});

type Answer = Record<string, unknown>;
const decision = (r: Answer) =>
  (r.hookSpecificOutput as { permissionDecision?: string } | undefined)?.permissionDecision;
const reason = (r: Answer) =>
  (r.hookSpecificOutput as { permissionDecisionReason?: string } | undefined)
    ?.permissionDecisionReason ?? "";

/** The hook's answer to a Bash command in a project under the attended policy given. */
function hook(attendedDecisions: "prompt" | "relay", headless = false) {
  const root = makeRepo({ "src/a.ts": "x" });
  write(root, ".crew/policy.json", JSON.stringify({ attendedDecisions }));
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  ctx.headless = headless;
  return (command: string, permission_mode?: string): Answer =>
    onPreToolUse(ctx, { tool_name: "Bash", tool_input: { command }, permission_mode });
}

test(`${ITEM} AC-7: the hook takes crew knowledge mark as a person's alone, in its own words: asked under prompt, run under relay with a person, denied with --mode and where nobody watches, --help and -h included`, () => {
  const prompt = hook("prompt");
  const relay = hook("relay");
  const forms = [
    "crew knowledge mark K-4 --reason why",
    "crew knowledge mark K-4 --reason why --validator complete-gap-round",
    "crew knowledge mark K-4 --reason why --help",
    "crew knowledge mark K-4 --reason why -h",
    'bash -c "crew knowledge mark K-4 --reason why"',
    "env crew knowledge mark K-4 --reason why",
  ];
  for (const mode of ["default", "auto", undefined]) {
    for (const form of forms) {
      const asked = prompt(form, mode);
      expect(decision(asked), form).toBe("ask");
      expect(reason(asked), form).toBe(
        "Crew: a mark is put back by a person: this command records their decision",
      );
      expect(relay(form, mode), form).toEqual({});
    }
    for (const answer of [prompt, relay]) {
      const withMode = answer(`${forms[0]} --mode ${mode ?? "default"}`, mode);
      expect(decision(withMode)).toBe("deny");
      expect(reason(withMode)).toBe(
        `Crew: a mark is put back by a person (${mode ?? "default"} mode); run the command without --mode so they are asked`,
      );
    }
  }
  const unwatched = (answer: ReturnType<typeof hook>, mode: string | undefined, where: string) => {
    for (const form of [...forms, `${forms[0]} --mode ${mode ?? "default"}`]) {
      const denied = answer(form, mode);
      expect(decision(denied), `${form} (${where})`).toBe("deny");
      expect(reason(denied), `${form} (${where})`).toContain(
        "Crew: a mark is put back by a person and no person is watching this session",
      );
      expect(reason(denied), form).toContain("run crew await <id> user and end the turn");
      expect(reason(denied), form).not.toContain("write the id out");
    }
  };
  for (const mode of ["bypassPermissions", "dontAsk"]) {
    unwatched(prompt, mode, mode);
    unwatched(relay, mode, mode);
  }
  unwatched(hook("relay", true), undefined, "headless");
  unwatched(hook("prompt", true), "auto", "headless");
});

test(`${ITEM} AC-8 (finding 259): crew knowledge unmark with --help or -h is judged as without: denied where nobody watches in unmark's own words, and refused by the command with nothing written; every other verb's help lookup stays free`, async () => {
  const prompt = hook("prompt");
  const relay = hook("relay");
  const forms = [
    "crew knowledge unmark K-4 --help",
    "crew knowledge unmark K-4 -h",
    "crew knowledge unmark --help K-4",
    "crew knowledge $WHAT K-4 --help",
  ];
  for (const form of forms) {
    for (const mode of ["bypassPermissions", "dontAsk"]) {
      for (const answer of [prompt, relay]) {
        const denied = answer(form, mode);
        expect(decision(denied), `${form} in ${mode}`).toBe("deny");
        expect(reason(denied), form).toContain(
          "Crew: a mark is removed by a person and no person is watching this session",
        );
      }
    }
    const headless = hook("relay", true)(form);
    expect(decision(headless), `${form} headless`).toBe("deny");
    // The verb itself unread: back to the agent, who writes it out (2026-12-22-002).
    expect(decision(prompt(form, "default")), form).toBe(form.includes("$WHAT") ? "deny" : "ask");
    expect(relay(form, "default"), form).toEqual({});
  }
  // Finding 22 stands: a lookup that records nothing is not asked.
  for (const free of [
    "crew approve w1 spec --help",
    "crew skip -h",
    "crew knowledge --help",
    "crew knowledge list --help",
  ]) {
    expect(prompt(free, "dontAsk"), free).toEqual({});
  }

  const env = testEnv();
  const a = project(env, "acme", "shop");
  const b = project(env, "globex", "crm");
  expect((await add(a.run, "Login sessions", "notes/login.md")).code).toBe(0);
  const before = written(env, [a.root, b.root]);
  for (const argv of [
    ["unmark", "K-1", "--help"],
    ["unmark", "K-1", "-h"],
    ["unmark", "--help", "K-1"],
    ["unmark", "K-1", "--help", "--mode", "auto"],
  ]) {
    const done = await a.run("knowledge", ...argv);
    expect({ argv, code: done.code, err: done.err.trim() }).toEqual({ argv, code: 1, err: HELP });
  }
  expect(written(env, [a.root, b.root])).toBe(before);
  expect((await b.run("knowledge", "show", "K-1")).code).toBe(1);
});

test(`${ITEM} AC-9: crew help and the usage line of crew knowledge name knowledge mark K-n --reason`, async () => {
  const env = testEnv();
  const { run } = project(env, "acme", "shop");
  const help = (await run("help")).out;
  expect(help).toContain(
    'knowledge mark K-n --reason "<why>"   a person puts a removed mark back (asks the user; never with --mode or --validator)',
  );
  const usage = await run("knowledge");
  expect(usage.code).toBe(1);
  expect(usage.err).toContain('| unmark K-n | mark K-n --reason "<why>" |');
});
