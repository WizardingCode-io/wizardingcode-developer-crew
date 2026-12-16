import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { type CliIo, main } from "../src/cli.ts";
import { computeVerdict } from "../src/evidence.ts";
import { runGates } from "../src/gates.ts";
import { DEFAULT_POLICY, skipAllowed } from "../src/policy.ts";
import { ensureProfile, saveProfile } from "../src/profile.ts";
import type { Evidence, GateRun, Policy, Skip } from "../src/types.ts";
import { addCriterion, addSkip, createWork, lineSkip, scopedStep } from "../src/work.ts";
import { makeRepo, repoPaths, testEnv, write } from "./helpers.ts";

// Item 2026-12-16-003: a skip of a deterministic gate scoped to one target of the profile.

const NOT_STANDING = { eligible: false, why: "allowSkips does not list e2e" } as const;
const answers = JSON.stringify({
  work_type: "chore",
  is_vague: 0.1,
  scope: 0,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

function io(cwd: string, env = testEnv()) {
  const out: string[] = [];
  const err: string[] = [];
  const cli: CliIo = {
    stdout: (t) => out.push(t),
    stderr: (t) => err.push(t),
    stdin: async () => "",
    env,
    cwd,
  };
  const run = async (...argv: string[]) => {
    out.length = 0;
    err.length = 0;
    const code = await main(argv, cli);
    return { code, out: out.join(""), err: err.join("") };
  };
  const json = async (...argv: string[]) => {
    const result = await run(...argv, "--json");
    return { code: result.code, data: JSON.parse(result.out) as Record<string, unknown> };
  };
  return { run, json, env, cwd };
}

function gate(name: GateRun["gate"], status: GateRun["status"], extra: Partial<GateRun> = {}) {
  return {
    gate: name,
    target: ".",
    command: status === "skipped" ? null : "cmd",
    commandSource: status === "skipped" ? null : "detected",
    confirmed: true,
    exit: status === "pass" ? 0 : status === "skipped" ? null : 1,
    status,
    durationMs: 1,
    at: "t",
    log: null,
    tail: "",
    fingerprint: "f",
    ...extra,
  } as GateRun;
}

/** A project with a root target and a `scripts` target, each with a test command of its own, and a change in both. */
function twoFolders() {
  const root = makeRepo({
    "package.json": JSON.stringify({ name: "root", scripts: { test: "exit 0" } }),
    "src/a.ts": "export const a = 1;\n",
    "scripts/package.json": JSON.stringify({ name: "scripts", scripts: { test: "exit 0" } }),
    "scripts/b.ts": "export const b = 1;\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  expect(profile.targets.map((t) => t.path)).toEqual([".", "scripts"]);
  for (const t of profile.targets)
    t.gates.test = {
      command: t.path === "." ? "exit 0" : "touch ran.txt && exit 1",
      source: "confirmed",
    };
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  write(root, "src/a.ts", "export const a = 2;\n");
  write(root, "scripts/b.ts", "export const b = 2;\n");
  return { root, paths, profile, work };
}

test("2026-12-16-003 AC-1: a scoped skip is recorded as gate:<gate>@<path> and the gate run skips that line alone", async () => {
  // Without the skip the folder's line runs and fails.
  const plain = twoFolders();
  const before = await runGates(plain.paths, plain.work, plain.profile, DEFAULT_POLICY);
  const testsBefore = before.evidence.runs.filter((r) => r.gate === "test");
  expect(testsBefore.map((r) => [r.target, r.status])).toEqual([
    [".", "pass"],
    ["scripts", "fail"],
  ]);
  expect(existsSync(join(plain.root, "scripts", "ran.txt"))).toBe(true);
  // With it, that line is skipped with the person's reason and the root's line still runs.
  const { root, paths, profile, work } = twoFolders();
  expect(scopedStep("test", "scripts")).toBe("gate:test@scripts");
  addSkip(work, scopedStep("test", "scripts"), "no tests of its own", undefined, {
    target: "scripts",
  });
  expect(work.skips.at(-1)).toMatchObject({ step: "gate:test@scripts", target: "scripts" });
  const policy: Policy = { ...DEFAULT_POLICY, allowSkips: ["e2e", "test@scripts"] };
  const after = await runGates(paths, work, profile, policy);
  const tests = after.evidence.runs.filter((r) => r.gate === "test");
  expect(tests.map((r) => [r.target, r.status, r.reason])).toEqual([
    [".", "pass", undefined],
    ["scripts", "skipped", "no tests of its own"],
  ]);
  expect(existsSync(join(root, "scripts", "ran.txt"))).toBe(false);
  // The root's line is still owed: a failing command there fails the run.
  const failing = twoFolders();
  const rootTarget = failing.profile.targets.find((t) => t.path === ".");
  if (!rootTarget) throw new Error("no root target");
  rootTarget.gates.test = { command: "exit 1", source: "confirmed" };
  addSkip(failing.work, scopedStep("test", "scripts"), "no tests of its own", undefined, {
    target: "scripts",
  });
  const owed = await runGates(failing.paths, failing.work, failing.profile, policy);
  expect(
    owed.evidence.runs.filter((r) => r.gate === "test").map((r) => [r.target, r.status]),
  ).toEqual([
    [".", "fail"],
    ["scripts", "skipped"],
  ]);
});

test("2026-12-16-003 AC-2: the verdict passes over the line a counted scoped skip names and still names the gate's other lines", () => {
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  const expected = [
    { gate: "test" as const, target: "." },
    { gate: "test" as const, target: "scripts" },
    { gate: "lint" as const, target: "scripts" },
  ];
  const evidence = (rootTest: GateRun["status"]): Evidence => ({
    fingerprint: "f",
    tdd: [],
    runs: [
      gate("test", rootTest),
      gate("test", "skipped", { target: "scripts" }),
      gate("lint", "pass", { target: "scripts" }),
    ],
    verdict: "unproven",
    unproven: [],
  });
  const input = (e: Evidence) => ({
    work,
    evidence: e,
    expected,
    currentFingerprint: "f",
    tampered: false,
    standing: NOT_STANDING,
    policy: DEFAULT_POLICY,
  });
  // No decision on record for the skipped run: it is named.
  expect(computeVerdict(input(evidence("pass"))).unproven).toEqual([
    `gate test (scripts) skipped with no decision on record: run crew gate run ${work.id} again`,
  ]);
  addSkip(work, scopedStep("test", "scripts"), "no tests of its own", undefined, {
    target: "scripts",
  });
  expect(computeVerdict(input(evidence("pass"))).verdict).toBe("proven");
  // The same gate's other line is still read.
  expect(computeVerdict(input(evidence("fail"))).unproven).toEqual(["gate test failing"]);
  const notRun = evidence("pass");
  notRun.runs = notRun.runs.filter((r) => r.target !== ".");
  expect(computeVerdict(input(notRun)).unproven).toEqual(["gate test not run"]);
  // Another gate of the skipped target is still read too.
  const lintFails = evidence("pass");
  lintFails.runs = lintFails.runs.map((r) => (r.gate === "lint" ? { ...r, status: "fail" } : r));
  expect(computeVerdict(input(lintFails)).unproven).toEqual(["gate lint (scripts) failing"]);
  // A scoped skip the agent recorded with nobody present does not count under the default policy.
  const unattended = createWork(paths, "fix");
  addCriterion(unattended, "x");
  addSkip(unattended, "tdd:AC-1", "manual");
  addSkip(
    unattended,
    scopedStep("test", "scripts"),
    "no tests of its own",
    { by: "agent", mode: "dontAsk" },
    { target: "scripts" },
  );
  expect(lineSkip(unattended, { gate: "test", target: "scripts" }, DEFAULT_POLICY)).toBeUndefined();
});

test("2026-12-16-003 AC-3: the policy allows a scoped skip by the gate, its bare name, * or the scoped form, and the scoped form alone never allows the whole gate", () => {
  const withSkips = (allowSkips: string[]): Policy => ({ ...DEFAULT_POLICY, allowSkips });
  /** What the command asks: the step it would record, and the scope as the person gave it. */
  const allowed = (policy: Policy, gate: string, target: string, stack?: "node" | "php") =>
    skipAllowed(policy, scopedStep(gate, target, stack), { gate, target });
  for (const entry of ["*", "test", "gate:test", "test@scripts", "gate:test@scripts"])
    expect(allowed(withSkips([entry]), "test", "scripts"), entry).toBe(true);
  for (const entry of ["e2e", "lint", "test@other", "tdd", "test@scripts/deep"])
    expect(allowed(withSkips([entry]), "test", "scripts"), entry).toBe(false);
  // The scoped form alone: that line and nothing wider.
  const narrow = withSkips(["test@scripts"]);
  expect(skipAllowed(narrow, "gate:test")).toBe(false);
  expect(allowed(narrow, "test", ".")).toBe(false);
  expect(allowed(narrow, "lint", "scripts")).toBe(false);
  // A stack does not change what the policy reads: the gate and the path.
  expect(allowed(narrow, "test", "scripts", "node")).toBe(true);
  // The path is the one given, never read back out of the step (the judge's defect at round 1):
  // an entry for `foo` does not allow a target whose path ends in a bracketed word, nor the reverse.
  expect(allowed(withSkips(["test@foo"]), "test", "foo (bar)")).toBe(false);
  expect(allowed(withSkips(["test@foo"]), "test", "foo")).toBe(true);
  expect(allowed(withSkips(["test@foo (php)"]), "test", "foo", "php")).toBe(false);
  expect(allowed(withSkips(["test@foo (php)"]), "test", "foo (php)")).toBe(true);
  // A step that only looks scoped, with no scope given, is matched as written and nothing more.
  expect(skipAllowed(withSkips(["test"]), "gate:test@scripts")).toBe(false);
  // What an unscoped step was allowed by is unchanged.
  expect(skipAllowed(withSkips(["lint"]), "gate:lint")).toBe(true);
  expect(skipAllowed(withSkips(["tdd"]), "tdd:AC-1")).toBe(true);
  expect(skipAllowed(DEFAULT_POLICY, "gate:e2e")).toBe(true);
  expect(allowed(DEFAULT_POLICY, "e2e", ".")).toBe(true);
});

test("2026-12-16-003 AC-4: a scoped skip is refused, with its reason, for an unknown target, a judgement gate, a test-first step, a phase, a lone --stack, a gate the policy does not list, and in pilot mode for secrets and deps", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ name: "root", scripts: { test: "exit 0" } }),
    "scripts/package.json": JSON.stringify({ name: "scripts", scripts: { test: "exit 0" } }),
  });
  const c = io(root);
  const id = (await c.json("start", "Thing", "--answers", answers, "--criterion", "x")).data
    .id as string;
  const refusal = async (...argv: string[]) => {
    const out = await c.run("skip", id, ...argv, "--reason", "why");
    expect(out.code, argv.join(" ")).toBe(1);
    return out.err.trim();
  };
  // The policy lists nothing of the test gate: refused, and the way out names the gate, not the scoped string.
  const byPolicy = await refusal("test", "--target", "scripts");
  expect(byPolicy).toContain(
    "the team policy does not allow skipping gate:test@scripts: gates are mandatory",
  );
  expect(byPolicy).toContain('crew profile set test "<cmd>"');
  expect(byPolicy).not.toContain("crew profile set test@scripts");
  write(
    root,
    ".crew/policy.json",
    JSON.stringify({ allowSkips: ["test@scripts", "code-quality", "tdd"] }),
  );
  expect((await c.run("policy", "accept")).code).toBe(0);
  expect(await refusal("test", "--target", "nope")).toBe(
    "no target at nope in the profile (targets: ., scripts)",
  );
  expect(await refusal("code-quality", "--target", "scripts")).toBe(
    "only a deterministic gate's skip takes --target: code-quality is a judgement gate",
  );
  expect(await refusal("tdd:AC-1", "--target", "scripts")).toBe(
    "only a deterministic gate's skip takes --target: tdd:AC-1 is not a gate",
  );
  expect(await refusal("specify", "--target", "scripts")).toBe(
    "only a deterministic gate's skip takes --target: specify is not a gate",
  );
  expect(await refusal("test", "--stack", "node")).toBe(
    "--stack says which target at a path: give --target <path> with it",
  );
  // The whole gate stays refused while the policy lists the scoped form alone.
  expect(await refusal("test")).toContain("the team policy does not allow skipping gate:test:");
  // Recorded: the step, the target, and the reason.
  const done = await c.json(
    "skip",
    id,
    "gate:test",
    "--target",
    "scripts",
    "--reason",
    "none there",
  );
  expect(done.code).toBe(0);
  expect((done.data.skips as Skip[]).at(-1)).toMatchObject({
    step: "gate:test@scripts",
    target: "scripts",
    reason: "none there",
  });
  // Pilot mode: secrets and deps are not skipped, scoped or not.
  write(root, ".crew/policy.json", JSON.stringify({ allowSkips: ["*"] }));
  expect((await c.run("policy", "accept")).code).toBe(0);
  expect((await c.run("mode", "pilot")).code).toBe(0);
  for (const name of ["secrets", "deps"])
    expect(await refusal(name, "--target", "."), name).toBe(
      `in pilot mode the ${name} gate cannot be skipped`,
    );
});

test("2026-12-16-003 AC-6: where two targets share a path a scoped skip names the stack, and skips that stack's line alone", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "composer.json": JSON.stringify({ scripts: { test: "exit 0" } }),
  });
  const c = io(root);
  const id = (await c.json("start", "Thing", "--answers", answers, "--criterion", "x")).data
    .id as string;
  write(root, ".crew/policy.json", JSON.stringify({ allowSkips: ["test"] }));
  expect((await c.run("policy", "accept")).code).toBe(0);
  const refused = await c.run("skip", id, "test", "--target", ".", "--reason", "why");
  expect(refused.code).toBe(1);
  expect(refused.err.trim()).toBe(
    "two targets at . (node, php): say which one with --stack <node|php>",
  );
  const unknown = await c.run(
    "skip",
    id,
    "test",
    "--target",
    ".",
    "--stack",
    "go",
    "--reason",
    "w",
  );
  expect(unknown.code).toBe(1);
  expect(unknown.err.trim()).toBe("no go target at . in the profile (stacks there: node, php)");
  const done = await c.json(
    "skip",
    id,
    "test",
    "--target",
    ".",
    "--stack",
    "php",
    "--reason",
    "why",
  );
  expect(done.code).toBe(0);
  expect((done.data.skips as Skip[]).at(-1)).toMatchObject({
    step: "gate:test@. (php)",
    target: ".",
    stack: "php",
  });
  // The join through a real gate run: the stack the command recorded is the one the planner puts on the line.
  const paths2 = repoPaths(root, c.env);
  const { profile } = ensureProfile(paths2);
  for (const t of profile.targets)
    t.gates.test = { command: `touch ${t.stack}-ran.txt && exit 0`, source: "confirmed" };
  saveProfile(paths2, profile);
  const item = createWork(paths2, "fix");
  item.route = "fast";
  addCriterion(item, "x");
  addSkip(item, scopedStep("test", ".", "php"), "why", undefined, { target: ".", stack: "php" });
  write(root, "src/a.ts", "export const a = 1;\n");
  const ran = await runGates(paths2, item, profile, { ...DEFAULT_POLICY, allowSkips: ["test"] });
  expect(
    ran.evidence.runs.filter((r) => r.gate === "test").map((r) => [r.stack, r.status]),
  ).toEqual([
    ["node", "pass"],
    ["php", "skipped"],
  ]);
  expect(existsSync(join(root, "node-ran.txt"))).toBe(true);
  expect(existsSync(join(root, "php-ran.txt"))).toBe(false);
  // The line of that stack alone: the other stack's line at the same path is not covered.
  const paths = repoPaths(makeRepo(), testEnv());
  const work = createWork(paths, "fix");
  addSkip(work, scopedStep("test", ".", "php"), "why", undefined, { target: ".", stack: "php" });
  const policy: Policy = { ...DEFAULT_POLICY, allowSkips: ["test"] };
  expect(lineSkip(work, { gate: "test", target: ".", stack: "php" }, policy)?.reason).toBe("why");
  expect(lineSkip(work, { gate: "test", target: ".", stack: "node" }, policy)).toBeUndefined();
  expect(lineSkip(work, { gate: "test", target: "." }, policy)).toBeUndefined();
  expect(lineSkip(work, { gate: "lint", target: ".", stack: "php" }, policy)).toBeUndefined();
  // The gate's own skip covers every line of it, as before.
  addSkip(work, "gate:lint", "legacy");
  expect(lineSkip(work, { gate: "lint", target: ".", stack: "php" }, policy)?.reason).toBe(
    "legacy",
  );
  expect(lineSkip(work, { gate: "lint", target: "scripts" }, policy)?.reason).toBe("legacy");
});
