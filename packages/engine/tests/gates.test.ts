import { expect, spyOn, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { parseAudit } from "../src/audit.ts";
import { recordSurface } from "../src/design.ts";
import { declareKind } from "../src/design-proof.ts";
import { readEnvRecord } from "../src/environment.ts";
import {
  emptyEvidence,
  loadEvidence,
  renderReport,
  saveEvidence,
  updateEvidence,
} from "../src/evidence.ts";
import * as fingerprintModule from "../src/fingerprint.ts";
import { changedPaths, changedWatchedPaths, computeFingerprint } from "../src/fingerprint.ts";
import {
  assess,
  depsAuditCommand,
  gatesForTarget,
  gateTimeoutMs,
  manifestChanged,
  plannedGates,
  runGates,
  runOneGate,
  runTaskGate,
  scopedTestCommand,
} from "../src/gates.ts";
import {
  plannedJudgementGates,
  readReviewInputs,
  setAsideLine,
  writeReviewInputs,
} from "../src/judgement.ts";
import { isAlive } from "../src/open.ts";
import { registerPack } from "../src/packs.ts";
import { workDir } from "../src/paths.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { namedFiles } from "../src/problems.ts";
import { ensureProfile, loadProfile, saveProfile } from "../src/profile.ts";
import { dependencyInputs, phraseInputs, type ReviewSignals } from "../src/review-signals.ts";
import type {
  Environment,
  GateCommand,
  GateRun,
  Policy,
  Profile,
  Target,
  WorkItem,
} from "../src/types.ts";
import { addCriterion, addSkip, createWork } from "../src/work.ts";
import { childEnv, git, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";
import { writePack } from "./pack-fixtures.ts";

test("SP2b: a gate run writes the review inputs when a judgement gate is planned, and nothing on a fast item without an interface file", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "src/App.vue": "<template/>",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  write(root, "src/a.ts", "y");
  const plain = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(plain.judgement).toEqual([]);
  expect(plain.review).toBeNull();
  expect(existsSync(join(paths.crewDir, "work", work.id, "review"))).toBe(false);
  write(root, "src/App.vue", "<template>hi</template>");
  write(root, "src/new.ts", "new");
  const withUi = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(withUi.judgement).toEqual([{ gate: "ui-ux", reason: "interface files: src/App.vue" }]);
  expect(withUi.review).toBe(join(paths.crewDir, "work", work.id, "review"));
  const review = withUi.review ?? "";
  expect(readFileSync(join(review, "files.txt"), "utf8")).toBe(
    "src/App.vue\nsrc/a.ts\nsrc/new.ts\n",
  );
  const patch = readFileSync(join(review, "diff.patch"), "utf8");
  expect(patch).toContain("+++ b/src/App.vue");
  expect(patch).toContain("+<template>hi</template>");
  expect(patch).toContain("new file mode 100644\n--- /dev/null\n+++ b/src/new.ts");
  // The review folder is the session's, not the engine's: it moves neither the fingerprint nor the plan.
  const after = assess(paths, work, profile, DEFAULT_POLICY);
  expect(after.unproven).not.toContain("code changed since the last gate run");
  expect(after.judgement).toEqual(withUi.judgement);
});

test("SP2b: --only with judgement names alone runs no deterministic gate and rewrites the review inputs", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template/>",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/App.vue", "<template>a</template>");
  const only = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["ui-ux"] });
  expect(only.evidence.runs).toEqual([]);
  expect(only.judgement.map((j) => j.gate)).toEqual(["ui-ux"]);
  expect(readFileSync(join(only.review ?? "", "files.txt"), "utf8")).toBe("src/App.vue\n");
  // SP9-T6 AC-9 edits this line: design-lint is planned after secrets on the interface file.
  // 2026-10-29-001 edits this line: the prose scan is planned right after secrets.
  // 2026-11-17-001 edits this line: design-detect is planned right after design-lint on the
  // interface file, so the list read is one longer.
  expect(only.unproven.slice(0, 5)).toEqual([
    "gate secrets not run",
    "gate prose not run",
    "gate design-lint not run",
    "gate design-detect not run",
    "gate test not run",
  ]);
  // A deterministic name beside a judgement name runs that gate alone.
  const mixed = await runGates(paths, work, profile, DEFAULT_POLICY, {
    only: ["secrets", "ui-ux"],
  });
  expect(mixed.evidence.runs.map((r) => r.gate)).toEqual(["secrets"]);
});

const target: Target = {
  path: ".",
  stack: "node",
  packageManager: "pnpm",
  gates: { test: { command: "t", source: "detected" }, lint: { command: "l", source: "detected" } },
  timeoutMs: 1000,
};

test("SP7a AC-2 (Task 6): the scoped test command takes the todo's source files under the target; without a template or a source file the target's test command runs whole", () => {
  const scoped: Target = {
    ...target,
    testScoped: { command: "vitest related {files} --run", source: "detected" },
  };
  expect(scopedTestCommand(scoped, ["src/a.ts", "src/b.ts", "docs/x.md"])).toBe(
    "vitest related src/a.ts src/b.ts --run",
  );
  expect(scopedTestCommand(target, ["src/a.ts"])).toBe("t");
  const api: Target = { ...scoped, path: "apps/api" };
  expect(scopedTestCommand(api, ["apps/api/src/a.ts", "web/b.ts"])).toBe(
    "vitest related src/a.ts --run",
  );
  // Only source files are passed: a Markdown file or a lockfile is never a test's subject.
  expect(scopedTestCommand(scoped, ["README.md", "pnpm-lock.yaml"])).toBe("t");
  // No test command at all: nothing to run.
  expect(scopedTestCommand({ ...target, gates: {} }, ["src/a.ts"])).toBeNull();
  // A file name the shell would read as syntax is one quoted word, so an implementer's branch cannot
  // smuggle a command into the lead's gate (the security lead's return R-1 of SP7a Task 6).
  // A `$` sequence a replacement string would read (`$&`, `$'`) stays the file's own characters.
  expect(
    scopedTestCommand(scoped, ["src/a b;touch X.ts", "src/ok.ts", "src/it's.ts", "src/a$&b$'c.ts"]),
  ).toBe(
    "vitest related 'src/a b;touch X.ts' src/ok.ts 'src/it'\\''s.ts' 'src/a$&b$'\\''c.ts' --run",
  );
});

test("CON6-AC-2 (finding 56): a scoped test command writes a file name that starts with - as ./<name>, so the runner never reads it as an option", () => {
  const scoped: Target = {
    ...target,
    testScoped: { command: "vitest related {files} --run", source: "detected" },
  };
  expect(scopedTestCommand(scoped, ["-rf.ts", "src/ok.ts"])).toBe(
    "vitest related ./-rf.ts src/ok.ts --run",
  );
  // Under a target's folder the name is cut from the target's path, then prefixed.
  const api: Target = { ...scoped, path: "apps/api" };
  expect(scopedTestCommand(api, ["apps/api/--watch.ts"])).toBe("vitest related ./--watch.ts --run");
  // A name that needs quoting is prefixed first and quoted whole.
  expect(scopedTestCommand(scoped, ["-a b.ts"])).toBe("vitest related './-a b.ts' --run");
});

test("CON8-AC-1 (finding 56): a scoped test command never narrows to a path that only shares a prefix with the target's folder, and narrows to the target's own file beside it", () => {
  const api: Target = {
    ...target,
    path: "apps/api",
    testScoped: { command: "vitest related {files} --run", source: "detected" },
  };
  // apps/api2 is a sibling folder, not under apps/api: the whole test command runs.
  expect(scopedTestCommand(api, ["apps/api2/x.ts"])).toBe("t");
  expect(scopedTestCommand(api, ["apps/api2/x.ts", "apps/api/src/a.ts"])).toBe(
    "vitest related src/a.ts --run",
  );
});

test("CON8-AC-2 (finding 56): the scoped command's quoted names reach a POSIX shell as the same names, and a hostile name runs no command", () => {
  const words: Target = { ...target, testScoped: { command: "{files}", source: "detected" } };
  const names = ["a b;touch X.ts", "it's.ts", "$&.ts"];
  const command = scopedTestCommand(words, names);
  const tmp = tempDir("crew-quote-");
  /** The words printf receives from one POSIX shell, one per line; nothing else in that shell runs. */
  const sh = (word: string | null) => {
    const run = Bun.spawnSync(["/bin/sh", "-c", `printf '%s\n' ${word}`], { cwd: tmp });
    expect(existsSync(join(tmp, "X.ts"))).toBe(false);
    expect(run.exitCode).toBe(0);
    return run.stdout.toString().split("\n").slice(0, -1);
  };
  // Each name's word alone: a name the shell would split runs nothing even when no other name's
  // quote leaves the whole line unparsed.
  for (const name of names) expect(sh(scopedTestCommand(words, [name]))).toEqual([name]);
  // One shell, the one a gate runs in: the words are printf's arguments, never a second shell's input.
  expect(sh(command)).toEqual(names);
});

test("planned gates follow the route table", () => {
  expect(gatesForTarget(target, DEFAULT_POLICY, ["src/a.ts"])).toEqual(["test", "lint"]);
  expect(gatesForTarget(target, DEFAULT_POLICY, ["package.json"])).toEqual([
    "test",
    "lint",
    "deps",
  ]);
  expect(gatesForTarget(target, DEFAULT_POLICY, [])).toEqual(["test", "lint"]);
  expect(gatesForTarget(target, DEFAULT_POLICY, ["composer.lock"])).toEqual([
    "test",
    "lint",
    "deps",
  ]);
  expect(gatesForTarget(target, { ...DEFAULT_POLICY, requiredGates: ["typecheck"] }, [])).toEqual([
    "test",
    "lint",
    "typecheck",
  ]);
  expect(manifestChanged(["a/requirements-dev.txt"])).toBe(true);
  const profile = {
    version: 1 as const,
    detectedAt: "",
    targets: [target, { ...target, path: "apps/api" }],
    watch: { exclude: [] },
  };
  const root = tempDir();
  expect(plannedGates("fast", profile, DEFAULT_POLICY, ["src/a.ts"], root)).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: "." },
    { gate: "lint", target: "." },
  ]);
  expect(
    plannedGates("fast", profile, DEFAULT_POLICY, ["apps/api/x.php"], root).map((g) => g.target),
  ).toEqual([".", ".", ".", ".", "apps/api", "apps/api"]);
});

/** A PATH that holds exactly these programs. */
function pathWith(...names: string[]): NodeJS.ProcessEnv {
  const dir = tempDir("bin-");
  for (const name of names) {
    write(dir, name, "#!/bin/sh\nexit 0\n");
    chmodSync(join(dir, name), 0o755);
  }
  return { ...childEnv(), PATH: dir };
}

test("I9: the dependency audit says why it cannot run: no lockfile, no binary", () => {
  const npm: Target = { ...target, packageManager: "npm" };
  const dir = tempDir();
  expect(depsAuditCommand(npm, dir, pathWith("npm"))).toEqual({ reason: "no lockfile" });
  write(dir, "npm-shrinkwrap.json", "{}");
  // The audit runs in JSON so its advisories can be read, and names the files a baseline needs (0.3.0).
  expect(depsAuditCommand(npm, dir, pathWith("npm"))).toEqual({
    command: "npm audit --audit-level=high --json",
    tool: "npm",
    files: ["package.json", "npm-shrinkwrap.json"],
  });
  expect(depsAuditCommand(npm, dir, pathWith())).toEqual({ reason: "npm not on PATH" });
  const nested: Target = { ...target, path: "apps/web" };
  write(dir, "apps/web/pnpm-lock.yaml", "");
  expect(depsAuditCommand(nested, dir, pathWith("pnpm"))).toEqual({
    command: "pnpm audit --audit-level=high --json",
    tool: "pnpm",
    files: ["package.json", "pnpm-lock.yaml"],
  });
  const php: Target = { ...target, stack: "php", packageManager: "composer" };
  const app = tempDir();
  expect(depsAuditCommand(php, app, pathWith("composer"))).toEqual({ reason: "no lockfile" });
  write(app, "composer.lock", "{}");
  expect(depsAuditCommand(php, app, pathWith("composer"))).toEqual({
    command: "composer audit --format=json --abandoned=report",
    tool: "composer",
    files: ["composer.json", "composer.lock"],
  });
});

test("I9: Yarn Berry audits with yarn npm audit; classic Yarn with yarn audit", () => {
  const yarn: Target = { ...target, packageManager: "yarn" };
  const dir = tempDir();
  write(dir, "yarn.lock", "");
  expect(depsAuditCommand(yarn, dir, pathWith("yarn"))).toMatchObject({
    command: "yarn audit --level high --json",
    tool: "yarn",
  });
  write(dir, ".yarnrc.yml", "nodeLinker: node-modules\n");
  expect(depsAuditCommand(yarn, dir, pathWith("yarn"))).toMatchObject({
    command: "yarn npm audit --severity high --json",
    tool: "yarn",
  });
});

test("I9: Python audits through the detector's prefix, only when pip-audit exists", () => {
  const dir = tempDir();
  const python = (packageManager: string): Target => ({
    ...target,
    stack: "python",
    packageManager,
  });
  expect(depsAuditCommand(python("uv"), dir, pathWith())).toEqual({
    reason: "pip-audit not on PATH",
  });
  expect(depsAuditCommand(python("uv"), dir, pathWith("pip-audit"))).toMatchObject({
    command: "uv run pip-audit --format=json",
    tool: "pip-audit",
  });
  expect(depsAuditCommand(python("poetry"), dir, pathWith("pip-audit"))).toMatchObject({
    command: "poetry run pip-audit --format=json",
    tool: "pip-audit",
  });
  expect(depsAuditCommand(python("pip"), dir, pathWith("pip-audit"))).toMatchObject({
    command: "python -m pip_audit --format=json",
    tool: "pip-audit",
  });
});

test("I9: standard plans no audit it cannot run; full records it unavailable with the reason", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  expect(
    plannedGates("standard", profile, DEFAULT_POLICY, ["src/a.ts"], root).map((g) => g.gate),
  ).toEqual(["secrets", "prose", "test"]);
  const work = createWork(paths, "feature");
  work.route = "full";
  write(root, "package.json", JSON.stringify({ name: "x", scripts: { test: "exit 0" } }));
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["deps"] });
  expect(outcome.evidence.runs.find((r) => r.gate === "deps")).toMatchObject({
    status: "unavailable",
    reason: "no lockfile",
  });
});

test("0.3.0: parseAudit reads the advisories of each tool's JSON and says when it cannot", () => {
  const ghsa = "GHSA-p6mc-m468-83gw";
  const npm7 = JSON.stringify({
    vulnerabilities: {
      lodash: {
        severity: "high",
        via: [{ source: 1523, url: `https://github.com/advisories/${ghsa}`, title: "x" }, "other"],
      },
      other: { via: ["lodash"] },
    },
  });
  expect(parseAudit("npm", npm7)).toEqual({ readable: true, advisories: [ghsa], abandoned: [] });
  // npm 6 and pnpm: advisories by id, the GitHub id when it is there.
  const pnpm = JSON.stringify({
    advisories: {
      "1523": { id: 1523, url: "https://npmjs.com/advisories/1523", github_advisory_id: ghsa },
    },
  });
  expect(parseAudit("pnpm", pnpm).advisories).toEqual([ghsa]);
  const numeric = JSON.stringify({
    advisories: { "77": { id: 77, url: "https://npmjs.com/advisories/77" } },
  });
  expect(parseAudit("pnpm", numeric).advisories).toEqual(["npm-77"]);
  // yarn classic: one JSON object per line.
  const yarn = `{"type":"auditAdvisory","data":{"advisory":{"id":1523,"url":"https://github.com/advisories/${ghsa}"}}}\n{"type":"auditSummary","data":{"vulnerabilities":{"high":1}}}\n`;
  expect(parseAudit("yarn", yarn).advisories).toEqual([ghsa]);
  // bun: the registry's bulk format, advisories by package.
  const bun = JSON.stringify({
    lodash: [{ id: 1523, url: `https://github.com/advisories/${ghsa}`, severity: "high" }],
  });
  expect(parseAudit("bun", bun).advisories).toEqual([ghsa]);
  // composer: advisories by package, abandoned packages apart.
  const composer = JSON.stringify({
    advisories: { "a/b": [{ advisoryId: "PKSA-abcd-1234", cve: "CVE-2024-1", title: "t" }] },
    abandoned: { "symplify/x": null },
  });
  expect(parseAudit("composer", composer)).toEqual({
    readable: true,
    advisories: ["PKSA-abcd-1234"],
    abandoned: ["symplify/x"],
  });
  expect(
    parseAudit("composer", JSON.stringify({ advisories: [], abandoned: { "x/y": "z/w" } })),
  ).toEqual({ readable: true, advisories: [], abandoned: ["x/y"] });
  // pip-audit.
  const pip = JSON.stringify({
    dependencies: [
      { name: "requests", version: "2.0", vulns: [{ id: "PYSEC-2023-74", fix_versions: [] }] },
      { name: "ok", version: "1", vulns: [] },
    ],
  });
  expect(parseAudit("pip-audit", pip).advisories).toEqual(["PYSEC-2023-74"]);
  // Not the tool's JSON: unreadable. A warning line before the JSON is tolerated.
  expect(parseAudit("npm", "npm ERR! network\n")).toEqual({
    readable: false,
    advisories: [],
    abandoned: [],
  });
  expect(parseAudit("composer", `Deprecated: x\n${composer}`).advisories).toEqual([
    "PKSA-abcd-1234",
  ]);
});

test("0.3.0: the deps gate fails only on advisories absent from the base commit, reports an abandoned package, and falls back to the exit code (AC-7, finding 147: its PATH passed per call)", async () => {
  const bin = tempDir("bin-");
  // A fake npm whose audit report is the lockfile itself, so the base and the tree can differ.
  write(
    bin,
    "npm",
    "#!/bin/sh\ncat package-lock.json\ngrep -q GHSA package-lock.json && exit 1\nexit 0\n",
  );
  write(
    bin,
    "composer",
    `#!/bin/sh\necho '{"advisories":[],"abandoned":{"symplify/x":null}}'\nexit 2\n`,
  );
  write(bin, "pnpm", "#!/bin/sh\necho garbage\nexit 1\n");
  for (const name of ["npm", "composer", "pnpm"]) chmodSync(join(bin, name), 0o755);
  // The fake tools reach the gates through the env given to runGates, never through the process's
  // own PATH, which a concurrent row may read (finding 147).
  const savedPath = process.env.PATH;
  const gateEnv = { ...childEnv(), PATH: `${bin}:${savedPath}` };
  const old = "GHSA-old0-0000-0000";
  const fresh = "GHSA-new0-0000-0000";
  const known = JSON.stringify({
    vulnerabilities: { a: { via: [{ source: 1, url: `https://github.com/advisories/${old}` }] } },
  });
  const root = makeRepo({
    "package.json": JSON.stringify({ name: "x", scripts: { test: "exit 0" } }),
    "package-lock.json": known,
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "chore");
  work.route = "full";
  // The item touches the lockfile and introduces nothing: the known advisory is debt, not failure.
  write(root, "package-lock.json", `${known}\n`);
  let outcome = await runGates(paths, work, profile, DEFAULT_POLICY, {
    only: ["deps"],
    env: gateEnv,
  });
  let run = outcome.evidence.runs.find((r) => r.gate === "deps");
  expect(run).toMatchObject({
    status: "pass",
    command: "npm audit --audit-level=high --json",
    advisories: { current: 1, known: 1, fresh: [], baselined: true },
  });
  expect(run?.reason).toBe("1 known before this item, none introduced");
  expect(outcome.unproven).not.toContain("gate deps failing");
  // A new advisory fails the gate and is named.
  const more = JSON.stringify({
    vulnerabilities: {
      a: { via: [{ source: 1, url: `https://github.com/advisories/${old}` }] },
      b: { via: [{ source: 2, url: `https://github.com/advisories/${fresh}` }] },
    },
  });
  write(root, "package-lock.json", more);
  outcome = await runGates(paths, work, profile, DEFAULT_POLICY, {
    only: ["deps"],
    env: gateEnv,
  });
  run = outcome.evidence.runs.find((r) => r.gate === "deps");
  expect(run).toMatchObject({
    status: "fail",
    advisories: { current: 2, known: 1, fresh: [fresh], baselined: true },
  });
  expect(run?.reason).toBe(`1 new: ${fresh}; 1 known before`);
  expect(outcome.unproven).toContain("gate deps failing");
  const report = renderReport(work, outcome.evidence, DEFAULT_POLICY);
  expect(report).toContain(`| deps | . | fail: 1 new (${fresh}), 1 known before |`);
  // No lockfile at the base commit: the baseline is empty and every advisory is new.
  const young = makeRepo({
    "package.json": JSON.stringify({ name: "y", scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ypaths = repoPaths(young, testEnv());
  const yprofile = ensureProfile(ypaths).profile;
  const ywork = createWork(ypaths, "chore");
  ywork.route = "full";
  write(young, "package-lock.json", known);
  const first = (
    await runGates(ypaths, ywork, yprofile, DEFAULT_POLICY, { only: ["deps"], env: gateEnv })
  ).evidence.runs.find((r) => r.gate === "deps");
  expect(first).toMatchObject({
    status: "fail",
    advisories: { current: 1, known: 0, fresh: [old], baselined: true },
  });
  // composer: an abandoned package is reported in the log and never fails the gate.
  const php = makeRepo({
    "composer.json": JSON.stringify({ scripts: { test: "true" } }),
    "composer.lock": "{}",
    "app/a.php": "<?php",
  });
  const ppaths = repoPaths(php, testEnv());
  const pprofile = ensureProfile(ppaths).profile;
  const pwork = createWork(ppaths, "chore");
  pwork.route = "full";
  write(php, "composer.lock", "{ }");
  const audit = (
    await runGates(ppaths, pwork, pprofile, DEFAULT_POLICY, { only: ["deps"], env: gateEnv })
  ).evidence.runs.find((r) => r.gate === "deps");
  expect(audit).toMatchObject({
    status: "pass",
    command: "composer audit --format=json --abandoned=report",
    advisories: { current: 0, known: 0, fresh: [], baselined: true },
  });
  expect(audit?.tail).toContain("symplify/x");
  // A report that is not the tool's JSON: judged by the exit code, and the record says so.
  const bad = makeRepo({
    "package.json": JSON.stringify({ name: "z", scripts: { test: "exit 0" } }),
    "pnpm-lock.yaml": "",
    "src/a.ts": "x",
  });
  const bpaths = repoPaths(bad, testEnv());
  const bprofile = ensureProfile(bpaths).profile;
  const bwork = createWork(bpaths, "chore");
  bwork.route = "full";
  write(bad, "pnpm-lock.yaml", "x");
  const unreadable = (
    await runGates(bpaths, bwork, bprofile, DEFAULT_POLICY, { only: ["deps"], env: gateEnv })
  ).evidence.runs.find((r) => r.gate === "deps");
  expect(unreadable).toMatchObject({
    status: "fail",
    reason: "audit report unreadable; judged by exit code",
  });
  expect(unreadable?.advisories).toBeUndefined();
}, 30_000);

test("AC-7 (finding 147): the deps gate finds its audit tool through the env given to runGates, not the process's PATH", async () => {
  // pip-audit is on no developer's PATH by default: only the given env holds it, and python with it.
  const bin = tempDir("bin-");
  write(bin, "pip-audit", "#!/bin/sh\nexit 0\n");
  write(bin, "python", `#!/bin/sh\necho '{"dependencies":[]}'\nexit 0\n`);
  for (const name of ["pip-audit", "python"]) chmodSync(join(bin, name), 0o755);
  const root = makeRepo({ "requirements.txt": "requests==2.0\n", "app.py": "x = 1\n" });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "chore");
  work.route = "full";
  // The item touches the manifest, so the deps gate is planned.
  write(root, "requirements.txt", "requests==2.1\n");
  const env = { ...childEnv(), PATH: `${bin}:/usr/bin:/bin` };
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["deps"], env });
  const run = outcome.evidence.runs.find((r) => r.gate === "deps");
  expect(run?.reason).not.toBe("pip-audit not on PATH");
  expect(run).toMatchObject({ status: "pass", command: "python -m pip_audit --format=json" });
});

test("0.3.0: lint and typecheck judge the files the item changed; a tool that names none is judged by its exit code", async () => {
  const lint = [
    "#!/bin/sh",
    'case "$CREW_TEST_LINT" in',
    '  old) echo "src/old.ts:1:1 error no-unused-vars"; echo "$PWD/src/old.ts"; echo "  3:5  error  x"; echo "src/old.ts(3,5): error TS2322: y"; exit 1;;',
    '  touched) echo "src/old.ts:1:1 error x"; echo "src/a.ts:2:3 error y"; exit 1;;',
    '  none) echo "3 errors"; exit 1;;',
    "esac",
    "exit 0",
  ].join("\n");
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "lint.sh": lint,
    "src/a.ts": "x",
    "src/old.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const node = profile.targets[0];
  if (!node) throw new Error("no target");
  node.gates.lint = { command: "sh lint.sh", source: "confirmed" };
  node.gates.typecheck = { command: "sh lint.sh", source: "confirmed" };
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  write(root, "src/a.ts", "y");
  const run = async (mode: string, gate: "lint" | "typecheck") => {
    process.env.CREW_TEST_LINT = mode;
    try {
      const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: [gate] });
      return { outcome, run: outcome.evidence.runs.find((r) => r.gate === gate) };
    } finally {
      delete process.env.CREW_TEST_LINT;
    }
  };
  // Problems only in a file the item never touched, named in three formats: debt, not failure.
  const old = await run("old", "lint");
  expect(old.run).toMatchObject({ status: "pass", problems: { touched: [], untouched: 1 } });
  expect(old.run?.reason).toBe("1 file with problems, none changed by this item (pre-existing)");
  expect(old.outcome.unproven).not.toContain("gate lint failing");
  expect(renderReport(work, old.outcome.evidence, DEFAULT_POLICY)).toContain(
    "| lint | . | pass: 1 untouched file with problems, none of the item's |",
  );
  // The same judgement for typecheck.
  expect((await run("old", "typecheck")).run).toMatchObject({
    status: "pass",
    problems: { touched: [], untouched: 1 },
  });
  // A problem in a file the item changed fails, named; the untouched ones are counted apart.
  const touched = await run("touched", "lint");
  expect(touched.run).toMatchObject({
    status: "fail",
    problems: { touched: ["src/a.ts"], untouched: 1 },
  });
  expect(touched.run?.reason).toBe(
    "problems in files this item changed: src/a.ts; 1 untouched file also",
  );
  expect(touched.outcome.unproven).toContain("gate lint failing");
  expect(renderReport(work, touched.outcome.evidence, DEFAULT_POLICY)).toContain(
    "| lint | . | fail: problems in src/a.ts (1 untouched file also) |",
  );
  // No file named: the exit code decides, as before.
  const none = await run("none", "lint");
  expect(none.run).toMatchObject({ status: "fail" });
  expect(none.run?.problems).toBeUndefined();
  expect(none.run?.reason).toBeUndefined();
  // namedFiles reads the formats and ignores what is not a file on disk.
  expect(
    namedFiles(
      "src/old.ts:1:1 x\nhttps://example.com/a.ts\nrule no-x.ts\nsrc/missing.ts:1 y\n",
      [root],
      root,
    ),
  ).toEqual(["src/old.ts"]);
});

test("0.3.0: a build that rewrites watched files proves in one run: the stamp is taken after the build and the run records what it wrote", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "build.sh": '#!/bin/sh\nmkdir -p dist\necho "built $(cat src/a.ts)" > dist/out.js\n',
    "src/a.ts": "x",
    "dist/out.js": "built x\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const node = profile.targets[0];
  if (!node) throw new Error("no target");
  node.gates.build = { command: "sh build.sh", source: "confirmed" };
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "y");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(outcome.unproven).not.toContain("code changed since the last gate run");
  expect(outcome.verdict).toBe("proven");
  const build = outcome.evidence.runs.find((r) => r.gate === "build");
  expect(build).toMatchObject({ status: "pass", wrote: ["dist/out.js"] });
  // Every run of this gate run carries the post-build stamp, which is the tree as it is now.
  const now = computeFingerprint(root, profile, work);
  expect(outcome.evidence.fingerprint).toBe(now);
  for (const r of outcome.evidence.runs) expect(r.fingerprint).toBe(now);
  // A later edit still counts as a change.
  write(root, "src/a.ts", "z");
  expect(assess(paths, work, profile, DEFAULT_POLICY).unproven).toContain(
    "code changed since the last gate run",
  );
});

test("0.3.0: the test gate has twenty minutes by default, a gate may carry its own timeout, and the runner honours it", async () => {
  const t: Target = { ...target, timeoutMs: 600_000 };
  expect(gateTimeoutMs(t, "test")).toBe(20 * 60 * 1000);
  expect(gateTimeoutMs(t, "lint")).toBe(600_000);
  expect(gateTimeoutMs({ ...t, timeoutMs: 30 * 60 * 1000 }, "test")).toBe(30 * 60 * 1000);
  expect(
    gateTimeoutMs(
      { ...t, gates: { ...t.gates, test: { command: "t", source: "detected", timeoutMs: 50 } } },
      "test",
    ),
  ).toBe(50);
  // Honoured: a test gate with its own 100 ms times out on a two-second command.
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "sleep 2" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const node = profile.targets[0];
  if (!node) throw new Error("no target");
  node.gates.test = { command: "sleep 2", source: "confirmed", timeoutMs: 100 };
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  write(root, "src/a.ts", "y");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(outcome.evidence.runs.find((r) => r.gate === "test")).toMatchObject({
    status: "fail",
    reason: "timed out",
  });
}, 30_000);

test("finding 10: on every route the audit is planned only when the change touches a dependency", () => {
  expect(gatesForTarget(target, DEFAULT_POLICY, ["src/a.ts"])).toEqual(["test", "lint"]);
  expect(gatesForTarget(target, DEFAULT_POLICY, ["src/a.ts", "pnpm-lock.yaml"])).toEqual([
    "test",
    "lint",
    "deps",
  ]);
  expect(
    gatesForTarget(target, { ...DEFAULT_POLICY, requiredGates: ["deps"] }, ["src/a.ts"]),
  ).toEqual(["test", "lint", "deps"]);
  const profile = {
    version: 1 as const,
    detectedAt: "",
    targets: [target],
    watch: { exclude: [] },
  };
  for (const route of ["fast", "standard", "full"] as const) {
    expect(
      plannedGates(route, profile, DEFAULT_POLICY, ["src/a.ts"], tempDir()).map((g) => g.gate),
    ).toEqual(["secrets", "prose", "test", "lint"]);
  }
});

test("runGates records results, replaces old runs and computes the verdict", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0", lint: "exit 1" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  expect(loadProfile(paths).profile?.targets[0]?.gates.test?.command).toBe("npm run test");
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  write(root, "src/a.ts", "y");
  const first = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(first.evidence.runs.map((r) => `${r.gate}:${r.status}`)).toEqual([
    "secrets:pass",
    "prose:pass",
    "test:pass",
    "lint:fail",
  ]);
  expect(first.unproven).toEqual(["gate lint failing", "test-first record missing for AC-1"]);
  addSkip(work, "gate:lint", "legacy");
  addSkip(work, "tdd:AC-1", "manual");
  const second = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(second.evidence.runs.filter((r) => r.gate === "test")).toHaveLength(1);
  expect(second.verdict).toBe("proven");
  const later = assess(paths, work, profile, DEFAULT_POLICY);
  expect(later.verdict).toBe("proven");
  write(root, "src/a.ts", "z");
  expect(assess(paths, work, profile, DEFAULT_POLICY).unproven).toEqual([
    "code changed since the last gate run",
  ]);
});

test("C1: --only never launders runs recorded on older code", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "y");
  const full = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(full.verdict).toBe("proven");
  write(root, "src/a.ts", "broken");
  const partial = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["secrets"] });
  expect(partial.verdict).toBe("unproven");
  expect(partial.unproven).toEqual([
    "gate prose not run on the current code",
    "gate test not run on the current code",
  ]);
  expect(partial.evidence.runs.every((r) => typeof r.fingerprint === "string")).toBe(true);
});

test("C2: runGates carries the real tampered flag into the verdict it writes", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  const flagged = await runGates(paths, work, profile, DEFAULT_POLICY, { tampered: true });
  expect(flagged.tampered).toBe(true);
  expect(flagged.unproven).toContain("state changed outside the engine");
  writeFileSync(
    join(paths.crewDir, "work", work.id, "evidence.json"),
    JSON.stringify({ ...flagged.evidence, verdict: "proven" }),
  );
  const fromEvidence = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(fromEvidence.tampered).toBe(true);
  expect(fromEvidence.evidence.unproven).toContain("state changed outside the engine");
});

test("I1: a risk path committed before the gate run still raises the route", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "app/Auth/Guard.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  expect(work.baseCommit).toBe(git(root, "rev-parse", "HEAD"));
  work.route = "fast";
  write(root, "app/Auth/Guard.ts", "y");
  git(root, "commit", "-q", "-am", "work");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(outcome.changed).toEqual(["app/Auth/Guard.ts"]);
  expect(outcome.raised).toBe("full");
});

test("a diff that touches a risk path raises the route to full", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "app/Auth/Guard.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  write(root, "app/Auth/Guard.ts", "y");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(outcome.raised).toBe("full");
  // runGates mutates work.route; widen the type so the assignment above does not narrow it to "fast".
  expect(work.route as string).toBe("full");
  expect(work.riskAreas).toEqual(["auth"]);
  expect(work.routeReasons.at(-1)).toBe("raised to full: the change touches auth paths");
});

test("findings 1 and 14: an excluded risk path raises nothing, and the record says so once", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/legacy/session-store.ts": "x",
    "app/Auth/Guard.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const policy = { ...DEFAULT_POLICY, riskPathExclusions: ["src/legacy/session-*.ts"] };
  const work = createWork(paths, "fix");
  work.route = "fast";
  write(root, "src/legacy/session-store.ts", "y");
  const first = await runGates(paths, work, profile, policy, { only: ["test"] });
  expect(first.raised).toBeNull();
  expect(work.route as string).toBe("fast");
  expect(work.riskAreas).toEqual([]);
  expect(work.routeReasons.at(-1)).toBe(
    "risk paths excluded by the team policy: src/legacy/session-store.ts",
  );
  // A second run does not repeat the line; the report shows it with the route.
  await runGates(paths, work, profile, policy, { only: ["test"] });
  expect(work.routeReasons.filter((r) => r.startsWith("risk paths excluded"))).toHaveLength(1);
  const report = renderReport(work, first.evidence, policy);
  expect(report).toContain("risk paths excluded by the team policy: src/legacy/session-store.ts");
  // Another changed path that is not excluded still raises the route.
  write(root, "app/Auth/Guard.ts", "y");
  const third = await runGates(paths, work, profile, policy, { only: ["test"] });
  expect(third.raised).toBe("full");
  expect(work.riskAreas).toEqual(["auth"]);
});

test("evidence recorded while git could not run is judged the same way once it can", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  // The walk counts every watched file as the change, the manifest included, which plans the
  // deps audit (unavailable here: no lockfile). That is a folder without git's behaviour, not
  // this test's subject.
  profile.watch.exclude.push("package.json");
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  write(root, "src/a.ts", "y");
  const bin = tempDir("bin-");
  write(bin, "git", "#!/bin/sh\nexit 1\n");
  chmodSync(join(bin, "git"), 0o755);
  const saved = process.env.PATH;
  process.env.PATH = `${bin}:${saved}`;
  let outcome: Awaited<ReturnType<typeof runGates>>;
  try {
    outcome = await runGates(paths, work, profile, DEFAULT_POLICY);
  } finally {
    process.env.PATH = saved;
  }
  expect(outcome.verdict).toBe("proven");
  expect(outcome.evidence.fingerprint).toMatch(/^walk:/);
  // The hook runs where git works: the same evidence still vouches for the same code.
  expect(assess(paths, work, profile, DEFAULT_POLICY).verdict).toBe("proven");
  write(root, "src/a.ts", "z");
  expect(assess(paths, work, profile, DEFAULT_POLICY).unproven).toEqual([
    "code changed since the last gate run",
  ]);
});

test("a workspace member plans only the gates it defines; the rest run once, at the package that lists it", () => {
  const rootTarget: Target = {
    ...target,
    gates: {
      test: { command: "bun test packages", source: "detected" },
      lint: { command: "l", source: "detected" },
    },
  };
  const profile = {
    version: 1 as const,
    detectedAt: "",
    targets: [
      rootTarget,
      { ...target, path: "packages/engine", gates: {}, workspaceOf: "." },
      {
        ...target,
        path: "packages/web",
        gates: { test: { command: "vitest", source: "detected" as const } },
        workspaceOf: ".",
      },
    ],
    watch: { exclude: [] },
  };
  const changed = ["packages/engine/src/a.ts", "packages/web/src/b.ts"];
  expect(plannedGates("fast", profile, DEFAULT_POLICY, changed, tempDir())).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: "." },
    { gate: "lint", target: "." },
    { gate: "test", target: "packages/web" },
  ]);
});

const php: Target = {
  path: ".",
  stack: "php",
  packageManager: "composer",
  gates: {
    test: { command: "sh pest.sh", source: "detected" },
    lint: { command: "sh pint.sh", source: "detected" },
  },
  timeoutMs: 1000,
};

test("finding 8: two targets at one path plan each target's gates once, keyed by stack", () => {
  const profile = {
    version: 1 as const,
    detectedAt: "",
    targets: [target, php],
    watch: { exclude: [] },
  };
  const planned = plannedGates("fast", profile, DEFAULT_POLICY, ["src/a.ts"], tempDir());
  expect(planned).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: ".", stack: "node" },
    { gate: "lint", target: ".", stack: "node" },
    { gate: "test", target: ".", stack: "php" },
    { gate: "lint", target: ".", stack: "php" },
  ]);
  const keys = planned.map((g) => `${g.gate}@${g.target}@${g.stack ?? ""}`);
  expect(new Set(keys).size).toBe(keys.length);
  // A path with one target is named by its path alone, as before.
  const alone = { ...profile, targets: [target, { ...php, path: "api" }] };
  expect(plannedGates("fast", alone, DEFAULT_POLICY, ["api/x.php"], tempDir())).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: "." },
    { gate: "lint", target: "." },
    { gate: "test", target: "api" },
    { gate: "lint", target: "api" },
  ]);
});

test("finding 8: each target at a shared path runs its own command, recorded and labelled by stack", async () => {
  const root = makeRepo({
    "src/a.ts": "x",
    "node.sh": "exit 0\n",
    "pest.sh": "exit 0\n",
    "pint.sh": "exit 1\n",
  });
  const paths = repoPaths(root, testEnv());
  const node: Target = {
    ...target,
    packageManager: "bun",
    gates: {
      test: { command: "sh node.sh", source: "detected" },
      lint: { command: "sh node.sh", source: "detected" },
    },
  };
  const profile = {
    version: 1 as const,
    detectedAt: "",
    targets: [node, php],
    watch: { exclude: [".crew/**"] },
  };
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  // A row written by an earlier release names no stack: at a shared path it is replaced, never matched.
  const legacy = {
    gate: "test" as const,
    target: ".",
    command: "old",
    commandSource: "detected" as const,
    confirmed: true,
    exit: 0,
    status: "pass" as const,
    durationMs: 1,
    at: "t",
    log: null,
    tail: "",
    fingerprint: "f",
  };
  saveEvidence(paths, work.id, { ...emptyEvidence(), fingerprint: "f", runs: [legacy] });
  write(root, "src/a.ts", "y");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(
    outcome.evidence.runs.map((r) => `${r.gate}@${r.stack ?? "-"}:${r.command}:${r.status}`),
  ).toEqual([
    "secrets@-:built-in secret scan:pass",
    "prose@-:built-in prose scan:pass",
    "test@node:sh node.sh:pass",
    "lint@node:sh node.sh:pass",
    "test@php:sh pest.sh:pass",
    "lint@php:sh pint.sh:fail",
  ]);
  const pint = outcome.evidence.runs.find((r) => r.gate === "lint" && r.stack === "php");
  expect(pint?.log).toMatch(/^logs\/lint-_-php-\d+\.txt$/);
  expect(outcome.unproven).toEqual(["gate lint (php) failing"]);
  const report = renderReport(work, outcome.evidence, DEFAULT_POLICY);
  expect(report).toContain("| test | . (node) | pass | `sh node.sh` |");
  expect(report).toContain("| lint | . (php) | fail | `sh pint.sh` |");
  expect(report).toContain("| secrets | . | pass |");
});

test("SP2c 8a AC-1: a profile with no target, or a change no target covers, plans a root test gate that ends unavailable with the proposal, and the verdict names it", async () => {
  const none = { version: 1 as const, detectedAt: "", targets: [], watch: { exclude: [] } };
  const root = tempDir();
  expect(plannedGates("fast", none, DEFAULT_POLICY, ["src/greet.sh"], root)).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: "." },
  ]);
  const api = { ...none, targets: [{ ...target, path: "apps/api" }] };
  expect(plannedGates("fast", api, DEFAULT_POLICY, ["scripts/x.sh"], root)).toEqual([
    { gate: "secrets", target: "." },
    { gate: "prose", target: "." },
    { gate: "test", target: "." },
  ]);
  // A change inside the target plans that target's gates and no root gate.
  expect(
    plannedGates("fast", api, DEFAULT_POLICY, ["apps/api/x.ts"], root).map((g) => g.target),
  ).toEqual([".", ".", "apps/api", "apps/api"]);
  // A Makefile-only project: the engine detects no target, so the test gate at the root is
  // unavailable until a command is set, and the item is never proven by the secrets gate alone.
  const repo = makeRepo({ Makefile: "test:\n\tsh tests/run.sh\n", "src/greet.sh": "echo hi\n" });
  const paths = repoPaths(repo, testEnv());
  const { profile } = ensureProfile(paths);
  expect(profile.targets).toEqual([]);
  const work = createWork(paths, "fix the greeting");
  addCriterion(work, "greets");
  write(repo, "src/greet.sh", "echo hello\n");
  const outcome = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(outcome.evidence.runs.find((r) => r.gate === "test")).toMatchObject({
    target: ".",
    status: "unavailable",
    reason: 'no test command (crew profile set test "<cmd>")',
  });
  expect(outcome.verdict).toBe("unproven");
  expect(outcome.unproven).toContain(
    'gate test unavailable: no test command (crew profile set test "<cmd>")',
  );
});

test("SP7a AC-3 (Task 6): runTaskGate runs the todo's files through the scoped template, never the secrets scan, fails the todo on a failing or unavailable test gate, and writes nothing to the item's evidence", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "src/fail.ts": "y",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const target = profile.targets[0];
  if (!target) throw new Error("no target detected");
  const template = `node -e "process.exit(process.argv[1].includes('fail') ? 1 : 0)" {files}`;
  target.testScoped = { command: template, source: "confirmed" };
  const work = createWork(paths, "feature");
  work.route = "standard";
  addCriterion(work, "x");
  const passed = await runTaskGate(paths, work, profile, DEFAULT_POLICY, ["src/a.ts"]);
  expect(passed.status).toBe("pass");
  expect(passed.runs.map((r) => r.gate)).toEqual(["test"]);
  expect(passed.runs[0]).toMatchObject({
    status: "pass",
    command: template.replace("{files}", "src/a.ts"),
  });
  const failed = await runTaskGate(paths, work, profile, DEFAULT_POLICY, ["src/fail.ts"]);
  expect(failed.status).toBe("fail");
  expect(failed.runs[0]).toMatchObject({ gate: "test", status: "fail", exit: 1 });
  const bare = {
    ...profile,
    targets: [{ ...target, gates: { ...target.gates, test: undefined } }],
  };
  const unavailable = await runTaskGate(paths, work, bare, DEFAULT_POLICY, ["src/a.ts"]);
  expect(unavailable.status).toBe("fail");
  expect(unavailable.runs[0]).toMatchObject({
    gate: "test",
    status: "unavailable",
    reason: "no command",
  });
  expect(loadEvidence(paths, work.id).evidence.runs).toEqual([]);
}, 30_000);

// SP7b Task 4: the e2e gate, the console and the logs.

const confirmedCmd = (command: string): GateCommand => ({ command, source: "confirmed" });

/** The environment of the e2e tests: a flag file stands for the server, a sleeping process for it being up. */
function flagged(overrides: Partial<Environment> = {}): Environment {
  return {
    start: confirmedCmd("sh -c 'touch up.flag; exec sleep 300'"),
    health: confirmedCmd("test -f up.flag"),
    stop: confirmedCmd("rm -f up.flag"),
    timeoutMs: 10_000,
    ...overrides,
  };
}

async function waitFor(what: string, cond: () => boolean, ms = 4000): Promise<void> {
  const until = Date.now() + ms;
  while (!cond() && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  if (!cond()) throw new Error(`timed out waiting for ${what}`);
}

/** An e2e command that checks the two variables and writes an empty console file. */
const E2E_OK =
  'sh -c \'test -n "$WIZARDINGCODE_CREW_E2E_DIR" && test -d "$WIZARDINGCODE_CREW_E2E_DIR" && test -n "$WIZARDINGCODE_CREW_CONSOLE_FILE" && printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"\'';

const e2eRun = (runs: readonly GateRun[]): GateRun | undefined =>
  runs.find((r) => r.gate === "e2e");

/** A repository whose interface file changed, its profile holding the environment and the e2e command. */
function e2eRepo(e2e: string, environment: Environment | undefined = flagged()) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template/>",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const target = profile.targets[0];
  if (!target) throw new Error("no target detected");
  target.gates.e2e = confirmedCmd(e2e);
  if (environment) profile.environment = environment;
  const work = createWork(paths, "fix");
  work.route = "standard";
  addCriterion(work, "x");
  write(root, "src/App.vue", "<template>hi</template>");
  return { root, paths, profile, target, work };
}

test("SP9-T6 AC-1: design-lint is planned right after secrets on a frontend path, on every route, never otherwise nor from requiredGates; a todo's gate runs it and writes no file", async () => {
  const profile: Profile = {
    version: 1,
    detectedAt: "",
    targets: [target, { ...target, path: "apps/api" }],
    watch: { exclude: [] },
  };
  const root = tempDir();
  const head = (route: "standard" | "fast", changed: string[], policy = DEFAULT_POLICY) =>
    plannedGates(route, profile, policy, changed, root)
      .slice(0, 3)
      .map((p) => p.gate);
  expect(head("standard", ["src/App.vue"])).toEqual(["secrets", "prose", "design-lint"]);
  expect(head("standard", ["DESIGN.md"])).toEqual(["secrets", "prose", "design-lint"]);
  expect(head("fast", ["src/App.vue"])).toEqual(["secrets", "prose", "design-lint"]);
  expect(head("standard", ["src/a.ts"])).toEqual(["secrets", "prose", "test"]);
  const required: Policy = { ...DEFAULT_POLICY, requiredGates: ["design-lint"] };
  expect(
    plannedGates("standard", profile, required, ["src/a.ts"], root).some(
      (p) => p.gate === "design-lint",
    ),
  ).toBe(false);
  // A todo's gate lints its scope and leaves the item's file alone.
  const repo = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/guard.ts": "export const reduced = useReducedMotion();\n",
  });
  const paths = repoPaths(repo, testEnv());
  const { profile: detected } = ensureProfile(paths);
  const work = createWork(paths, "feature");
  recordSurface(paths, work.id, "operate", "extend", "2026-10-30");
  declareKind(paths, { kind: "product-ui", metric: "activation" }, "2026-11-16");
  addCriterion(work, "x");
  write(repo, "src/App.vue", "<style>.a { transition: all 200ms; }</style>\n");
  const task = await runTaskGate(paths, work, detected, DEFAULT_POLICY, ["src/App.vue"]);
  const lint = task.runs.find((r) => r.gate === "design-lint");
  expect(lint?.status).toBe("fail");
  expect(lint?.reason).toBe("motion/transition-all src/App.vue:1");
  expect(lint?.lint).toMatchObject({ file: null, defects: 1 });
  expect(existsSync(join(workDir(paths, work.id), "review", "design-lint.json"))).toBe(false);
});

test("SP9-T6 AC-5, AC-7: an item's design-lint run fails on a standing defect with the first as its reason, says the tail in order, writes review/design-lint.json and carries the counts; a contract-only change passes with no interface file", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/guard.ts": "export const reduced = useReducedMotion();\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "feature");
  recordSurface(paths, work.id, "operate", "extend", "2026-10-30");
  declareKind(paths, { kind: "product-ui", metric: "activation" }, "2026-11-16");
  addCriterion(work, "x");
  const filler = Array.from({ length: 11 }, (_, i) => `<!-- line ${i + 1} -->`).join("\n");
  write(root, "src/App.vue", `${filler}\n<style>.a { transition: all 200ms; }</style>\n`);
  write(root, "src/a.css", ".b { transition: opacity 900ms; }\n");
  const first = await runGates(paths, work, profile, DEFAULT_POLICY);
  const run = first.evidence.runs.find((r) => r.gate === "design-lint");
  expect(run).toMatchObject({
    target: ".",
    command: "built-in design lint",
    status: "fail",
    reason: "motion/transition-all src/App.vue:12, +1 more",
  });
  expect(run?.tail.split("\n")).toEqual([
    "motion/transition-all src/App.vue:12",
    "motion/duration-over-500 src/a.css:1",
    "unresolved: 0",
    "inventory: 2 animated declarations (review/design-lint.json)",
  ]);
  expect(run?.durationMs ?? 1000).toBeLessThan(1000);
  expect(run?.lint).toEqual({
    file: "review/design-lint.json",
    defects: 2,
    advisories: 0,
    unresolved: 0,
    allowed: 0,
    disabled: 0,
    inventory: 2,
  });
  expect(first.unproven).toContain("gate design-lint failing");
  const file = JSON.parse(
    readFileSync(join(workDir(paths, work.id), "review", "design-lint.json"), "utf8"),
  ) as Record<string, unknown>;
  expect(Object.keys(file).sort()).toEqual([
    "at",
    "disabled",
    "files",
    "hits",
    "inventory",
    "skipped",
    "unresolved",
  ]);
  expect(file.files).toEqual(["src/App.vue", "src/a.css"]);
  expect((file.hits as { rule: string }[]).map((h) => h.rule)).toEqual([
    "motion/transition-all",
    "motion/duration-over-500",
  ]);
  // A contract-only change plans the gate and passes it with nothing to lint.
  const contract = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const cPaths = repoPaths(contract, testEnv());
  const { profile: cProfile } = ensureProfile(cPaths);
  const cWork = createWork(cPaths, "feature");
  recordSurface(cPaths, cWork.id, "operate", "extend", "2026-10-30");
  declareKind(cPaths, { kind: "product-ui", metric: "activation" }, "2026-11-16");
  addCriterion(cWork, "x");
  write(contract, "DESIGN.md", "---\ncolors:\n  primary: '#000'\n---\n");
  const cRun = (await runGates(cPaths, cWork, cProfile, DEFAULT_POLICY)).evidence.runs.find(
    (r) => r.gate === "design-lint",
  );
  expect(cRun).toMatchObject({ status: "pass", tail: "no interface file in the change" });
  expect(cRun?.lint).toMatchObject({ file: "review/design-lint.json", defects: 0, inventory: 0 });
});

test("SP9-T6 AC-6, AC-2 (the wiring): an item's run reads the policy's disabled rules and the project's design contract into the lint", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/guard.ts": "export const reduced = useReducedMotion();\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "feature");
  recordSurface(paths, work.id, "operate", "extend", "2026-10-30");
  declareKind(paths, { kind: "product-ui", metric: "activation" }, "2026-11-16");
  addCriterion(work, "x");
  write(root, "src/App.vue", "<style>.a { transition: all 200ms; }</style>\n");
  const disabled: Policy = {
    ...DEFAULT_POLICY,
    ui: { lint: { disabled: ["motion/transition-all"] } },
  };
  const run = (await runGates(paths, work, profile, disabled)).evidence.runs.find(
    (r) => r.gate === "design-lint",
  );
  expect(run).toMatchObject({ status: "pass", lint: { defects: 0, disabled: 1 } });
  expect(run?.tail.split("\n").slice(0, 2)).toEqual([
    "rules disabled by policy: motion/transition-all",
    "disabled: motion/transition-all src/App.vue:1",
  ]);
  // The contract declares colours: a raw colour in a changed stylesheet fails the run.
  write(root, "src/App.vue", "<style>.a { color: red; }</style>\n");
  write(root, "DESIGN.md", "---\ncolors:\n  primary: '#000'\n---\n");
  write(root, "src/a.css", ".b { color: #fff; }\n");
  const colour = (await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs.find(
    (r) => r.gate === "design-lint",
  );
  expect(colour).toMatchObject({ status: "fail", reason: "tokens/raw-colour src/a.css:1" });
});

test("SP9-T5 AC-5: a design-contract path plans the e2e gate as an interface file does, once and on the fast route too (which target runs it is the SP7b-T4 AC-1 row's)", () => {
  const profile: Profile = {
    version: 1,
    detectedAt: "",
    targets: [target, { ...target, path: "apps/api" }],
    watch: { exclude: [] },
  };
  const root = tempDir();
  const e2e = (route: "standard" | "fast", changed: string[]) =>
    plannedGates(route, profile, DEFAULT_POLICY, changed, root).filter((p) => p.gate === "e2e");
  expect(e2e("standard", ["DESIGN.md"])).toEqual([{ gate: "e2e", target: "." }]);
  expect(e2e("fast", ["tailwind.config.ts"])).toEqual([{ gate: "e2e", target: "." }]);
  expect(e2e("standard", ["src/a.ts"])).toEqual([]);
});

test("SP7b-T4 AC-1: the e2e gate is planned from the change and the policy, exactly once, on the first target with a command, never per target or on a todo's gate, and is unavailable with the command to set", async () => {
  const withE2e: Policy = { ...DEFAULT_POLICY, requiredGates: ["e2e"] };
  expect(gatesForTarget(target, withE2e, ["src/a.ts"])).not.toContain("e2e");
  const profile: Profile = {
    version: 1,
    detectedAt: "",
    targets: [target, { ...target, path: "apps/api" }],
    watch: { exclude: [] },
  };
  const root = tempDir();
  const planned = plannedGates("standard", profile, DEFAULT_POLICY, ["src/App.vue"], root);
  expect(planned.at(-1)).toEqual({ gate: "e2e", target: "." });
  expect(planned.filter((p) => p.gate === "e2e").length).toBe(1);
  const has = (list: { gate: string }[]) => list.some((p) => p.gate === "e2e");
  expect(has(plannedGates("standard", profile, DEFAULT_POLICY, ["src/a.ts"], root))).toBe(false);
  const publicApi: Policy = { ...DEFAULT_POLICY, riskPaths: { "public-api": ["src/api/**"] } };
  expect(has(plannedGates("standard", profile, publicApi, ["src/api/users.ts"], root))).toBe(true);
  const required = plannedGates("standard", profile, withE2e, ["src/a.ts", "apps/api/x.php"], root);
  expect(required.filter((p) => p.gate === "e2e")).toEqual([{ gate: "e2e", target: "." }]);
  expect(has(plannedGates("fast", profile, DEFAULT_POLICY, ["src/App.vue"], root))).toBe(true);
  expect(has(plannedGates("fast", profile, DEFAULT_POLICY, ["src/a.ts"], root))).toBe(false);
  const web: Profile = {
    ...profile,
    targets: [
      target,
      {
        ...target,
        path: "apps/web",
        gates: { ...target.gates, e2e: confirmedCmd("npx playwright test") },
      },
    ],
  };
  expect(
    plannedGates("standard", web, DEFAULT_POLICY, ["apps/web/src/App.vue"], root).at(-1),
  ).toEqual({
    gate: "e2e",
    target: "apps/web",
  });
  // A todo's gate never runs it, whatever the policy says.
  const repo = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template/>",
  });
  const paths = repoPaths(repo, testEnv());
  const { profile: detected } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "standard";
  addCriterion(work, "x");
  write(repo, "src/App.vue", "<template>hi</template>");
  const todo = await runTaskGate(paths, work, detected, withE2e, ["src/App.vue"]);
  // SP9-T6 AC-9 edits this line: a todo's gate lints its interface file (never the e2e run).
  // 2026-11-17-001 edits this line: the detector runs over the todo's interface file too.
  expect(todo.runs.map((r) => r.gate)).toEqual(["design-lint", "design-detect", "test"]);
  // The item's run: unavailable, with the command that would make it run.
  const noEnvironment =
    'no environment in the profile (crew profile set environment.start "<cmd>")';
  const noEnv = await runGates(paths, work, detected, DEFAULT_POLICY);
  expect(e2eRun(noEnv.evidence.runs)).toMatchObject({
    status: "unavailable",
    reason: noEnvironment,
  });
  expect(noEnv.unproven).toContain(`gate e2e unavailable: ${noEnvironment}`);
  detected.environment = flagged();
  const noCommand = 'no e2e command (crew profile set e2e "<cmd>")';
  const noCmd = await runGates(paths, work, detected, DEFAULT_POLICY);
  expect(e2eRun(noCmd.evidence.runs)).toMatchObject({ status: "unavailable", reason: noCommand });
  expect(noCmd.unproven).toContain(`gate e2e unavailable: ${noCommand}`);
});

test("SP7b-T4 AC-2: the run starts the environment unless the user's is up, waits for health, runs the e2e command with the two variables, stops what it started and records the artifacts", async () => {
  const { root, paths, profile, target, work } = e2eRepo(E2E_OK);
  const e2eDir = join(paths.crewDir, "work", work.id, "review", "e2e");
  const started = e2eRun((await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs);
  if (!started) throw new Error("no e2e run");
  expect(started.status).toBe("pass");
  expect(started.artifacts).toEqual({
    dir: "review/e2e",
    console: "review/e2e/console.json",
    logs: null,
  });
  expect(readFileSync(join(e2eDir, "console.json"), "utf8")).toBe("[]");
  const lines = started.tail.split("\n");
  // SP9-T7 AC-8 edits this line: the tail gains the audit's not-captured line after the logs'.
  // Item 2026-11-30-004 AC-20 edits it again: the Lighthouse step's line follows the audit's.
  // Item 2026-12-01-006 AC-3 edits it again: the two tools the profile does not configure are named last.
  expect(lines.slice(-6)).toEqual([
    "console: clean",
    "logs: none",
    'audit: not captured (no chrome-devtools in the profile: npm i -g chrome-devtools-mcp, then crew detect, or crew profile set browser.devtools "<cmd>")',
    'performance: not captured (no lighthouse in the profile: npm i -g lighthouse@13.6.0, then crew detect, or crew profile set browser.lighthouse "<cmd>")',
    "devtools: not configured, not part of this gate",
    "lighthouse: not configured, not part of this gate",
  ]);
  const pid = Number(
    /^environment: started by the engine \(pid (\d+)\)$/.exec(lines.at(-7) ?? "")?.[1],
  );
  expect(pid).toBeGreaterThan(0);
  expect(existsSync(join(root, "up.flag"))).toBe(false);
  await waitFor("the started process to die", () => !isAlive(pid));
  expect(existsSync(join(paths.localDir, "env.json"))).toBe(false);
  // The user's environment is up before the run: used, never stopped.
  write(root, "up.flag", "");
  const users = e2eRun((await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs);
  expect(users?.status).toBe("pass");
  expect(users?.tail).toContain("environment: the user's");
  expect(existsSync(join(root, "up.flag"))).toBe(true);
  expect(readEnvRecord(paths)?.pid ?? null).toBeNull();
  rmSync(join(root, "up.flag"));
  // Health that never comes: unavailable with the reason, nothing left running.
  const sick = {
    ...profile,
    environment: flagged({ health: confirmedCmd("exit 1"), timeoutMs: 1000 }),
  };
  const timedOut = e2eRun((await runGates(paths, work, sick, DEFAULT_POLICY)).evidence.runs);
  expect(timedOut).toMatchObject({
    status: "unavailable",
    reason: "the environment did not answer health in 1 s (exit 1)",
  });
  expect(existsSync(join(paths.localDir, "env.json"))).toBe(false);
  rmSync(join(root, "up.flag"), { force: true });
  // An e2e command that never ends is timed out, and what was started is still stopped.
  const slow = {
    ...profile,
    targets: [
      {
        ...target,
        gates: { ...target.gates, e2e: { ...confirmedCmd("sleep 30"), timeoutMs: 500 } },
      },
    ],
  };
  const late = e2eRun((await runGates(paths, work, slow, DEFAULT_POLICY)).evidence.runs);
  expect(late).toMatchObject({ status: "fail", reason: "timed out" });
  expect(existsSync(join(root, "up.flag"))).toBe(false);
  expect(existsSync(join(paths.localDir, "env.json"))).toBe(false);
  // A failing e2e command fails the run and still stops what was started.
  target.gates.e2e = confirmedCmd("exit 1");
  const failed = e2eRun((await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs);
  expect(failed).toMatchObject({ status: "fail", exit: 1 });
  expect(existsSync(join(root, "up.flag"))).toBe(false);
  expect(existsSync(join(paths.localDir, "env.json"))).toBe(false);
}, 60_000);

test("SP7b-T4 AC-3: the console and the logs are graded as data and an offence fails the gate naming the first; a stale console file is never read; a logs path is read inside the project by its real path, a logs command is the user's", async () => {
  const { root, paths, profile, target, work } = e2eRepo("exit 0");
  const e2eDir = join(paths.crewDir, "work", work.id, "review", "e2e");
  // The user's environment is up: no start and no stop around each run.
  write(root, "up.flag", "");
  write(
    root,
    "e2e-warning.sh",
    `printf '[{"page":"/home","type":"warning","text":"deprecated"}]' > "$WIZARDINGCODE_CREW_CONSOLE_FILE"\n`,
  );
  write(root, "e2e-append.sh", "printf 'ERROR boom\\n' >> app.log\n");
  const run = async (e2e: string, logs?: string): Promise<GateRun> => {
    target.gates.e2e = confirmedCmd(e2e);
    profile.environment = flagged(logs === undefined ? {} : { logs });
    const found = e2eRun((await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs);
    if (!found) throw new Error("no e2e run");
    return found;
  };
  const warning = await run("sh e2e-warning.sh");
  expect(warning).toMatchObject({ status: "fail", reason: "console warning on /home: deprecated" });
  expect(warning.artifacts?.console).toBe("review/e2e/console.json");
  const silent = await run("exit 0");
  expect(silent.status).toBe("pass");
  expect(silent.artifacts?.console).toBeNull();
  expect(silent.tail).toContain("console: not captured");
  // The lines form, as the Playwright fixture writes it, and a file that does not parse.
  write(
    root,
    "e2e-lines.sh",
    `printf '%s\\n' '{"page":"/cart","type":"error","text":"boom"}' > "$WIZARDINGCODE_CREW_E2E_DIR/console.jsonl"\n`,
  );
  const lines = await run("sh e2e-lines.sh");
  expect(lines).toMatchObject({ status: "fail", reason: "console error on /cart: boom" });
  expect(lines.artifacts?.console).toBe("review/e2e/console.jsonl");
  write(root, "e2e-broken.sh", `printf '{nope' > "$WIZARDINGCODE_CREW_CONSOLE_FILE"\n`);
  const broken = await run("sh e2e-broken.sh");
  expect(broken).toMatchObject({ status: "fail", reason: "console file does not parse" });
  expect(broken.tail).toContain("console file does not parse");
  // A stale console file of an earlier run is removed before the run, in either form.
  writeFileSync(join(e2eDir, "console.json"), '[{"page":"/home","type":"warning","text":"stale"}]');
  const staleArray = await run("exit 0");
  expect(staleArray.status).toBe("pass");
  expect(staleArray.artifacts?.console).toBeNull();
  expect(staleArray.tail).toContain("console: not captured");
  expect(existsSync(join(e2eDir, "console.json"))).toBe(false);
  writeFileSync(join(e2eDir, "console.jsonl"), '{"page":"/cart","type":"error","text":"stale"}\n');
  const staleLines = await run("exit 0");
  expect(staleLines.status).toBe("pass");
  expect(staleLines.artifacts?.console).toBeNull();
  expect(staleLines.tail).toContain("console: not captured");
  expect(existsSync(join(e2eDir, "console.jsonl"))).toBe(false);
  // The logs as a path: only the lines the run added are read.
  write(root, "app.log", "ERROR old\n");
  const appended = await run("sh e2e-append.sh", "app.log");
  expect(appended).toMatchObject({ status: "fail", reason: "logs: ERROR boom" });
  expect(readFileSync(join(e2eDir, "logs.txt"), "utf8")).toBe("ERROR boom\n");
  expect(appended.artifacts?.logs).toBe("review/e2e/logs.txt");
  // The logs as a command (it holds whitespace): its output after the run; its exit code is never the verdict.
  write(root, "app.log", "INFO fine\n");
  const byCommand = await run("exit 0", "cat app.log");
  expect(byCommand.status).toBe("pass");
  expect(byCommand.tail).toContain("logs: clean");
  expect(readFileSync(join(e2eDir, "logs.txt"), "utf8")).toBe("INFO fine\n");
  const failingCommand = await run("exit 0", "cat ../x");
  expect(failingCommand.status).toBe("pass");
  expect(failingCommand.artifacts?.logs).toBe("review/e2e/logs.txt");
  expect(readFileSync(join(e2eDir, "logs.txt"), "utf8")).toBe("");
  expect(failingCommand.tail).toContain("logs: clean");
  // A path outside the project, a missing one, or a link out of the project reads nothing and says so.
  for (const outside of ["/abs/app.log", "../x"]) {
    const kept = await run("exit 0", outside);
    expect(kept.status).toBe("pass");
    expect(kept.tail).toContain(`logs: ${outside} is outside the project; not read`);
    expect(kept.artifacts?.logs).toBeNull();
  }
  const missing = await run("exit 0", "missing.log");
  expect(missing.status).toBe("pass");
  expect(missing.tail).toContain("logs: missing.log not found; not read");
  const elsewhere = join(tempDir(), "secret.log");
  writeFileSync(elsewhere, "ERROR secret\n");
  symlinkSync(elsewhere, join(root, "link.log"));
  const linked = await run("exit 0", "link.log");
  expect(linked.status).toBe("pass");
  expect(linked.tail).toContain("logs: link.log is outside the project; not read");
  expect(existsSync(join(e2eDir, "logs.txt"))).toBe(false);
}, 60_000);

test("SP7b-T5 AC-1: runTaskGate returns the judgement the todo's scope plans, and runs none of it", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template/>",
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "standard";
  addCriterion(work, "x");
  write(root, "src/App.vue", "<template>hi</template>");
  const ui = await runTaskGate(paths, work, profile, DEFAULT_POLICY, ["src/App.vue"]);
  // SP9-T6 AC-9 edits this line: a todo's gate lints its interface file beside the scoped test.
  // 2026-11-17-001 edits this line: the detector runs over the todo's interface file too.
  expect(ui.runs.map((r) => r.gate)).toEqual(["design-lint", "design-detect", "test"]);
  expect(ui.judgement).toEqual([{ gate: "ui-ux", reason: "interface files: src/App.vue" }]);
  expect((await runTaskGate(paths, work, profile, DEFAULT_POLICY, ["src/a.ts"])).judgement).toEqual(
    [],
  );
});

test("SP3-T1 AC-2 (finding 81): a gate run merges its runs into the evidence as it stands at the save, so a tdd record made during the run survives and counts; a file rewritten by hand mid-run is not saved", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "sleep 1" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  const criterion = addCriterion(work, "x", "observed");
  write(root, "src/a.ts", "y");
  const running = runGates(paths, work, profile, DEFAULT_POLICY);
  await Bun.sleep(300);
  const mid = updateEvidence(paths, work.id, (e) => {
    e.tdd.push({
      criterion: criterion.id,
      observed: {
        command: "true",
        exit: 0,
        at: "t",
        durationMs: 1,
        log: "logs/x",
        tail: "",
        timedOut: false,
      },
      reason: "recorded while the gates ran",
    });
  });
  expect("saved" in mid).toBe(true);
  const outcome = await running;
  expect(outcome.saveRefused).toBeUndefined();
  const saved = loadEvidence(paths, work.id).evidence;
  expect(saved.runs.map((r) => r.gate)).toContain("test");
  expect(saved.tdd.map((t) => t.criterion)).toEqual([criterion.id]);
  expect(saved.unproven).not.toContain(`test-first record missing for ${criterion.id}`);
  const again = runGates(paths, work, profile, DEFAULT_POLICY);
  await Bun.sleep(300);
  const file = join(workDir(paths, work.id), "evidence.json");
  writeFileSync(file, '{"hand":true}');
  const second = await again;
  expect(second.saveRefused).toBe(
    `evidence.json of ${work.id} changed outside the engine (crew accept ${work.id}); nothing recorded`,
  );
  expect(second.verdict).toBe("unproven");
  expect(readFileSync(file, "utf8")).toBe('{"hand":true}');
}, 30_000);

test("SP8-T1 AC-7 (finding 87): a target whose test gate the user unset is planned without it, while a target with no test command still has test planned so the run says it is unavailable", () => {
  const target: Target = {
    path: "packages/engine",
    stack: "node",
    packageManager: "bun",
    gates: { lint: { command: "biome check .", source: "detected" } },
    timeoutMs: 1000,
  };
  expect(gatesForTarget(target, DEFAULT_POLICY, ["packages/engine/src/a.ts"])).toEqual([
    "test",
    "lint",
  ]);
  expect(
    gatesForTarget({ ...target, unset: ["test"] }, DEFAULT_POLICY, ["packages/engine/src/a.ts"]),
  ).toEqual(["lint"]);
});

test("SP6-T2 AC-3: a pack's gate command is not run while proposed and the gate says so; confirmed it runs; a core detector's own guess still runs", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  write(root, "src/a.ts", "y");
  const target = profile.targets[0] as Target;
  const sentinel = join(root, "ran.txt");
  target.gates.test = {
    command: "touch ran.txt && exit 0",
    source: "proposed",
    pack: "wizardingcode-pack-x",
  };
  const held = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  const run = held.evidence.runs.find((g) => g.gate === "test") as GateRun;
  expect(run.status).toBe("unavailable");
  expect(run.confirmed).toBe(false);
  expect(run.reason).toBe(
    "pack wizardingcode-pack-x's command is not confirmed (crew profile confirm test)",
  );
  expect(existsSync(sentinel)).toBe(false);
  expect(held.verdict).toBe("unproven");
  expect(held.unproven).toContainEqual(
    expect.stringContaining(
      "unavailable: pack wizardingcode-pack-x's command is not confirmed (crew profile confirm test)",
    ),
  );
  // Confirmed: it runs, the pack kept on the record.
  target.gates.test.source = "confirmed";
  const ran = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(ran.evidence.runs.find((g) => g.gate === "test")).toMatchObject({
    status: "pass",
    confirmed: true,
  });
  expect(existsSync(sentinel)).toBe(true);
  // A core detector's own guess (no pack) still runs unconfirmed, as it did.
  rmSync(sentinel);
  target.gates.test = { command: "touch ran.txt && exit 0", source: "proposed" };
  const guess = await runGates(paths, work, profile, DEFAULT_POLICY, { only: ["test"] });
  expect(guess.evidence.runs.find((g) => g.gate === "test")).toMatchObject({
    status: "pass",
    confirmed: false,
  });
  expect(existsSync(sentinel)).toBe(true);
});

test("SP6-T2 AC-3 (round 2): a pack's scoped test template is not run while proposed, whatever the whole test command; confirmed it runs", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  write(root, "src/a.ts", "y");
  const target = profile.targets[0] as Target;
  const scoped = join(root, "scoped.txt");
  // The core's detected whole command stays (a rule with no test gate), the pack's template arrives proposed.
  target.gates.test = { command: "touch whole.txt && exit 0", source: "detected" };
  target.testScoped = {
    command: "touch scoped.txt && exit 0 # {files}",
    source: "proposed",
    pack: "wizardingcode-pack-x",
  };
  const planned = { gate: "test" as const, target: "." };
  const held = await runOneGate(paths, work, profile, planned, "fp", ["src/a.ts"], DEFAULT_POLICY, [
    "src/a.ts",
  ]);
  expect(held.status).toBe("unavailable");
  expect(held.confirmed).toBe(false);
  expect(held.reason).toBe(
    "pack wizardingcode-pack-x's scoped test command is not confirmed (crew profile confirm test)",
  );
  expect(existsSync(scoped)).toBe(false);
  expect(existsSync(join(root, "whole.txt"))).toBe(false);
  // The whole command confirmed by a person changes nothing for the template: still held.
  target.gates.test = { command: "touch whole.txt && exit 0", source: "confirmed" };
  const stillHeld = await runOneGate(
    paths,
    work,
    profile,
    planned,
    "fp",
    ["src/a.ts"],
    DEFAULT_POLICY,
    ["src/a.ts"],
  );
  expect(stillHeld.status).toBe("unavailable");
  expect(existsSync(scoped)).toBe(false);
  // The template confirmed: it runs.
  target.testScoped.source = "confirmed";
  const ran = await runOneGate(paths, work, profile, planned, "fp", ["src/a.ts"], DEFAULT_POLICY, [
    "src/a.ts",
  ]);
  expect(ran.status).toBe("pass");
  expect(existsSync(scoped)).toBe(true);
  // Without a scope the whole command runs as before, the template untouched.
  // SP9-T6 AC-9: runOneGate takes the policy after the change (the argument order, no behaviour).
  const whole = await runOneGate(paths, work, profile, planned, "fp", ["src/a.ts"], DEFAULT_POLICY);
  expect(whole.status).toBe("pass");
  expect(existsSync(join(root, "whole.txt"))).toBe(true);
});

test("SP6-T2 AC-3 (round 3): a pack's proposed e2e command is held before the environment starts; confirmed it runs", async () => {
  const { root, paths, profile, target, work } = e2eRepo(E2E_OK);
  const sentinel = join(root, "e2e-ran.txt");
  target.gates.e2e = {
    command: `sh -c 'touch e2e-ran.txt; printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"'`,
    source: "proposed",
    pack: "wizardingcode-pack-x",
  };
  const planned = { gate: "e2e" as const, target: "." };
  const held = await runOneGate(
    paths,
    work,
    profile,
    planned,
    "fp",
    ["src/App.vue"],
    DEFAULT_POLICY,
  );
  expect(held.status).toBe("unavailable");
  expect(held.confirmed).toBe(false);
  expect(held.reason).toBe(
    "pack wizardingcode-pack-x's command is not confirmed (crew profile confirm e2e)",
  );
  expect(existsSync(sentinel)).toBe(false);
  // The hold stands before the runner: the environment was never started.
  expect(existsSync(join(root, "up.flag"))).toBe(false);
  target.gates.e2e.source = "confirmed";
  const ran = await runOneGate(
    paths,
    work,
    profile,
    planned,
    "fp",
    ["src/App.vue"],
    DEFAULT_POLICY,
  );
  expect(ran.status).toBe("pass");
  expect(existsSync(sentinel)).toBe(true);
});

test("SP6-T6 AC-4, AC-15: the gate run re-plans the seats with the registered templates merged and from the change's paths before the watch's exclusions, so an agent's Markdown under a template's glob seats the pack's expert; the watched list keeps excluding it", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "agents/triage.md": "# Triage\n",
  });
  const paths = repoPaths(root, testEnv());
  const agentic = writePack(
    {
      name: "wizardingcode-pack-agentic-os",
      kind: "team",
      detectors: [],
      checklists: ["checklists/agent.md"],
      knowledge: { agentic: "knowledge/agentic.md" },
      team: {
        template: "agentic-os",
        teams: { "agentic-os": { mandatory: { kind: "paths", globs: ["agents/**"] } } },
      },
    },
    { "checklists/agent.md": "# Agent\n", "knowledge/agentic.md": "# Agentic\n" },
  );
  expect("refused" in registerPack(paths.userDir, agentic, "command")).toBe(false);
  const policy: Policy = {
    ...DEFAULT_POLICY,
    team: {
      ...DEFAULT_POLICY.team,
      template: "agentic-os",
      specialists: ["wizardingcode-pack-agentic-os:agentic"],
    },
  };
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "feature");
  work.route = "standard";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  write(
    root,
    "agents/triage.md",
    "# Triage\n\n- a request naming an outage goes to the on-call queue\n",
  );
  // A watched change beside the Markdown, so the run's own output shows which list fed what.
  write(root, "src/a.ts", "y");
  const out = await runGates(paths, work, profile, policy);
  // AC-30: the risk areas read the watched list, so the agent's Markdown raises no risk area. The
  // review inputs read every changed path since finding 134 (CON3 AC-1), so the reviewers see it.
  const files = readFileSync(join(workDir(paths, work.id), "review", "files.txt"), "utf8");
  expect(files).toContain("src/a.ts");
  expect(files).toContain("agents/triage.md");
  expect(work.riskAreas).toEqual([]);
  expect(changedWatchedPaths(root, profile, work)).not.toContain("agents/triage.md");
  expect(out.evidence.runs.find((g) => g.gate === "test")?.status).toBe("pass");
  const expert = (work.seats ?? []).find((s) => s.role === "expert");
  expect(expert?.team).toBe("agentic-os");
  expect(expert?.reason).toBe("pack wizardingcode-pack-agentic-os (agents/**)");
  // AC-31: the primary team is recorded by the gate run as before (a regression of round 2's refactor).
  expect(work.primaryTeam).toBe("backend");
  // AC-27 (SP6 Task 6): the gate run records the packs and the expert's files as crew team does, and
  // the report prints them, so a session that never ran crew team still shows them at Deliver.
  expect(work.packs).toEqual(["wizardingcode-pack-agentic-os 0.1.0"]);
  expect(work.knowledgeFiles).toEqual([join(agentic, "knowledge", "agentic.md")]);
  expect(work.knowledgeLabels).toEqual(["wizardingcode-pack-agentic-os:knowledge/agentic.md"]);
  const report = renderReport(work, out.evidence, policy);
  expect(report).toContain("- Packs: wizardingcode-pack-agentic-os 0.1.0\n");
  // The report names the file by its pack and the path inside it (finding 118), never by a machine's path.
  expect(report).toContain(
    "- Knowledge files for the expert: wizardingcode-pack-agentic-os:knowledge/agentic.md\n",
  );
  expect(report).not.toContain(join(agentic, "knowledge"));
  expect(report).toContain(
    "| expert | agentic-os | pack wizardingcode-pack-agentic-os (agents/**) |",
  );
});

test("CON3-AC-1: the review cut lists and diffs every file the item changed outside .crew/, watched or not, so a changed Markdown file the profile does not watch reaches the reviewers (finding 134)", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
    "plugins/x/SKILL.md": "# Skill\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "standard";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  write(root, "src/a.ts", "y");
  write(root, "plugins/x/SKILL.md", "# Skill\n\nA new rule for the reviewers.\n");
  write(root, ".crew/notes.txt", "the engine's own file\n");
  // The default profile keeps Markdown out of the watch: the turn-end rule never sees the SKILL.md.
  expect(changedWatchedPaths(root, profile, work)).not.toContain("plugins/x/SKILL.md");
  // git's own list holds the engine's file, so the cut below leaves it out, not git.
  expect(changedPaths(root, work)).toContain(".crew/notes.txt");
  const out = await runGates(paths, work, profile, DEFAULT_POLICY);
  expect(out.review).toBe(join(paths.crewDir, "work", work.id, "review"));
  const review = out.review ?? "";
  const files = readFileSync(join(review, "files.txt"), "utf8").split("\n").filter(Boolean);
  expect(files).toContain("src/a.ts");
  expect(files).toContain("plugins/x/SKILL.md");
  expect(files.some((f) => f.toLowerCase().startsWith(".crew/"))).toBe(false);
  const patch = readFileSync(join(review, "diff.patch"), "utf8");
  expect(patch).toContain("+++ b/plugins/x/SKILL.md");
  expect(patch).toContain("+A new rule for the reviewers.");
  expect(patch).not.toContain(".crew/");
});

test("CON3-AC-1-case: the engine's folder as git names it in another case (.CREW/) stays out of the review cut, the list and the diff", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "fix");
  work.route = "standard";
  addCriterion(work, "x");
  addSkip(work, "gate:e2e", "no environment in the fixture");
  write(root, "src/a.ts", "y");
  // On a filesystem that ignores case the engine's own folder is renamed, so git lists it as .CREW/;
  // where case counts, a folder .CREW/ beside it.
  if (existsSync(join(root, ".CREW"))) {
    renameSync(join(root, ".crew"), join(root, ".crew-renamed"));
    renameSync(join(root, ".crew-renamed"), join(root, ".CREW"));
  }
  write(root, ".CREW/notes.txt", "the engine's own file\n");
  expect(changedPaths(root, work).filter((f) => f.startsWith(".CREW/"))).not.toEqual([]);
  const out = await runGates(paths, work, profile, DEFAULT_POLICY);
  const review = out.review ?? "";
  expect(review).not.toBe("");
  const files = readFileSync(join(review, "files.txt"), "utf8").split("\n").filter(Boolean);
  expect(files).toEqual(["src/a.ts"]);
  const patch = readFileSync(join(review, "diff.patch"), "utf8");
  expect(patch).toContain("+++ b/src/a.ts");
  expect(patch.toLowerCase()).not.toContain(".crew/");
});

test("AC-7 (finding 149): a change whose added lines name personal data gets the area and the security review, never silently, never twice", async () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/accounts.mjs": "export const accounts = new Map();\n",
    "src/legacy/old.mjs": "x\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const policy = { ...DEFAULT_POLICY, riskPathExclusions: ["src/legacy/**"] };
  const reasons = (w: { routeReasons: string[] }, start: string) =>
    w.routeReasons.filter((r) => r.startsWith(start));
  const NAMED = "the change's lines name personal data: ";
  const UNREAD = "personal data in lines not read for risk (test or excluded): ";

  // A standard item: the area, the reason, the security review; once over two runs
  const standard = createWork(paths, "audit");
  standard.route = "standard";
  write(
    root,
    "src/accounts.mjs",
    "export const accounts = new Map();\nexport const log = (a) => console.log(a.email, a.phoneNumber);\n",
  );
  await runGates(paths, standard, profile, policy, { only: ["test"] });
  await runGates(paths, standard, profile, policy, { only: ["test"] });
  expect(standard.route as string).toBe("standard");
  expect(standard.riskAreas).toEqual(["personal-data"]);
  expect(reasons(standard, NAMED)).toEqual([`${NAMED}email (src/accounts.mjs) and 1 more`]);
  expect(
    plannedJudgementGates(standard.route, standard.riskAreas, ["src/accounts.mjs"], policy).map(
      (g) => g.gate,
    ),
  ).toContain("security");
  // No reason holds the line's text
  expect(standard.routeReasons.join("\n")).not.toContain("console.log");

  // A fast item is raised to standard, its reason once over two runs
  const fast = createWork(paths, "audit fast");
  fast.route = "fast";
  await runGates(paths, fast, profile, policy, { only: ["test"] });
  await runGates(paths, fast, profile, policy, { only: ["test"] });
  expect(fast.route as string).toBe("standard");
  expect(reasons(fast, NAMED)).toHaveLength(1);
  expect(reasons(fast, "raised to standard: ")).toHaveLength(1);
  // ADR 0034: the raise is what a fast feature keeps, so the raised item has the security review planned
  expect(fast.riskAreas).toEqual(["personal-data"]);
  expect(
    plannedJudgementGates(fast.route, fast.riskAreas, ["src/accounts.mjs"], policy).map(
      (g) => g.gate,
    ),
  ).toContain("security");

  // An item whose answers already gave personal data gains nothing more
  const answered = createWork(paths, "answered");
  answered.route = "standard";
  answered.riskAreas = ["personal-data"];
  await runGates(paths, answered, profile, policy, { only: ["test"] });
  expect(answered.riskAreas).toEqual(["personal-data"]);
  expect(reasons(answered, NAMED)).toEqual([]);
  git(root, "checkout", "--", "src/accounts.mjs");

  // A test file's hit and an excluded path's hit raise nothing and are named once
  const quiet = createWork(paths, "tests only");
  quiet.route = "fast";
  write(root, "tests/accounts.test.mjs", "const fixture = { email: 'a@example.invalid' };\n");
  write(root, "src/legacy/old.mjs", "x\nexport const password = 1;\n");
  await runGates(paths, quiet, profile, policy, { only: ["test"] });
  await runGates(paths, quiet, profile, policy, { only: ["test"] });
  expect(quiet.route as string).toBe("fast");
  expect(quiet.riskAreas).toEqual([]);
  expect(reasons(quiet, UNREAD)).toEqual([
    // In the patch's order: the tracked files' diff, then the new files' additions
    `${UNREAD}password (src/legacy/old.mjs), email (tests/accounts.test.mjs)`,
  ]);

  // A real hit beside a test file's: the area rises and the unread hit is named too
  const mixed = createWork(paths, "mixed");
  mixed.route = "standard";
  write(
    root,
    "src/accounts.mjs",
    "export const accounts = new Map();\nexport const log = (a) => console.log(a.email);\n",
  );
  await runGates(paths, mixed, profile, policy, { only: ["test"] });
  expect(mixed.riskAreas).toEqual(["personal-data"]);
  expect(reasons(mixed, NAMED)).toEqual([`${NAMED}email (src/accounts.mjs)`]);
  expect(reasons(mixed, UNREAD)).toHaveLength(1);
  // An item whose answers gave personal data still names the unread hits
  const answeredUnread = createWork(paths, "answered, tests too");
  answeredUnread.route = "standard";
  answeredUnread.riskAreas = ["personal-data"];
  await runGates(paths, answeredUnread, profile, policy, { only: ["test"] });
  expect(reasons(answeredUnread, NAMED)).toEqual([]);
  expect(reasons(answeredUnread, UNREAD)).toHaveLength(1);
  git(root, "checkout", "--", "src/accounts.mjs");

  // A change with no term keeps its route and its gates
  rmSync(join(root, "tests"), { recursive: true });
  git(root, "checkout", "--", "src/legacy/old.mjs");
  const plain = createWork(paths, "plain");
  plain.route = "fast";
  write(root, "src/accounts.mjs", "export const accounts = new Map();\nexport const total = 1;\n");
  await runGates(paths, plain, profile, policy, { only: ["test"] });
  expect(plain.route as string).toBe("fast");
  expect(plain.riskAreas).toEqual([]);
  expect(plain.routeReasons.filter((r) => r.includes("personal data"))).toEqual([]);

  // A patch that could not be cut: said once, never read as a hit
  const unbased = createWork(paths, "no base");
  unbased.route = "standard";
  unbased.baseCommit = null;
  await runGates(paths, unbased, profile, policy, { only: ["test"] });
  await runGates(paths, unbased, profile, policy, { only: ["test"] });
  expect(unbased.riskAreas).toEqual([]);
  expect(reasons(unbased, "the change's lines were not read for personal data: ")).toEqual([
    "the change's lines were not read for personal data: no base commit: 1 tracked file not shown, untracked ones as additions",
  ]);
});

// SP9 Task 3: the ui plan, the two ui variables and the stale sweep around the e2e run.

test("SP9-T3 AC-2: the e2e run writes review/ui-plan.json first, names the ui folder and the plan to the command, sweeps an earlier fixture run's files and keeps the session's, and says the names it skipped", async () => {
  const fs = await import("node:fs");
  const { root, paths, profile, work } = e2eRepo(
    `sh -c 'printf "%s\\n%s\\n" "$WIZARDINGCODE_CREW_UI_DIR" "$WIZARDINGCODE_CREW_UI_PLAN" > ui-vars.txt; test -d "$WIZARDINGCODE_CREW_UI_DIR" && test -f "$WIZARDINGCODE_CREW_UI_PLAN" && printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"'`,
  );
  addCriterion(work, "the error state", "behavior", undefined, [
    { page: "checkout", state: "error" },
  ]);
  const review = join(workDir(paths, work.id), "review");
  const ui = join(review, "ui");
  fs.mkdirSync(ui, { recursive: true });
  // An earlier fixture run's capture, a session capture, and a forged metadata naming a path outside.
  fs.writeFileSync(join(ui, "old-default@360.png"), "png");
  fs.writeFileSync(join(ui, "console-old-default.json"), "[]");
  fs.writeFileSync(
    join(ui, "old-default.json"),
    JSON.stringify({
      page: "old",
      state: "default",
      by: "fixture",
      viewports: [{ light: "old-default@360.png", dark: null }],
      console: "console-old-default.json",
    }),
  );
  fs.writeFileSync(join(ui, "home-empty.png"), "png");
  fs.writeFileSync(join(review, "victim.txt"), "keep");
  fs.writeFileSync(
    join(ui, "evil-default.json"),
    JSON.stringify({
      page: "evil",
      state: "default",
      by: "fixture",
      viewports: [{ light: "../victim.txt", dark: null }],
    }),
  );
  const run = e2eRun((await runGates(paths, work, profile, DEFAULT_POLICY)).evidence.runs);
  if (!run) throw new Error("no e2e run");
  // The declared screen has no capture: since SP9 Task 4 the run fails on it, after the console and the logs.
  expect(run.status).toBe("fail");
  expect(run.reason).toBe("ui: screen checkout-error declared by AC-2 not captured");
  const vars = fs.readFileSync(join(root, "ui-vars.txt"), "utf8").trim().split("\n");
  expect(vars).toEqual([ui, join(review, "ui-plan.json")]);
  const plan = JSON.parse(fs.readFileSync(join(review, "ui-plan.json"), "utf8")) as Record<
    string,
    unknown
  >;
  expect(plan).toMatchObject({
    id: work.id,
    colorSchemes: ["light"],
    darkFrom: "none",
    screens: [{ page: "checkout", state: "error", criteria: ["AC-2"] }],
  });
  expect((plan.viewports as { width: number }[]).map((v) => v.width)).toEqual([360, 768, 1280]);
  const names = fs.readdirSync(ui).sort();
  expect(names).not.toContain("old-default@360.png");
  expect(names).not.toContain("old-default.json");
  expect(names).not.toContain("evil-default.json");
  expect(names).toContain("home-empty.png");
  expect(fs.existsSync(join(review, "victim.txt"))).toBe(true);
  expect(run.tail).toContain("ui: skipped 1 stale name outside the fixture's shape: ../victim.txt");
  expect(run.tail).toContain("ui plan: 1 screen declared; viewports 360, 768, 1280; schemes light");
  // AC-6: a project with nothing declared sees the tail as before, the two existing variables as before.
  const plain = e2eRepo(
    `sh -c 'printf "%s\\n%s\\n" "$WIZARDINGCODE_CREW_E2E_DIR" "$WIZARDINGCODE_CREW_CONSOLE_FILE" > vars.txt; printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"'`,
  );
  const plainRun = e2eRun(
    (await runGates(plain.paths, plain.work, plain.profile, DEFAULT_POLICY)).evidence.runs,
  );
  if (!plainRun) throw new Error("no e2e run");
  expect(plainRun.status).toBe("pass");
  expect(plainRun.tail.split("\n").filter((l) => l.startsWith("ui"))).toEqual([]);
  const plainReview = join(workDir(plain.paths, plain.work.id), "review");
  expect(fs.readFileSync(join(plain.root, "vars.txt"), "utf8").trim().split("\n")).toEqual([
    join(plainReview, "e2e"),
    join(plainReview, "e2e", "console.json"),
  ]);
}, 60_000);

// SP9 Task 7: the deep audit inside the e2e run.

test("SP9-T7 AC-2, AC-5, AC-6: the audit runs inside the e2e run after a passing command and before the stop when confirmed, says its line after the UI evidence's, fills the artifact and the manifest, and never outranks the console", async () => {
  const fs = await import("node:fs");
  const { fakeDevtoolsCli, DEVTOOLS_REPORT, DEVTOOLS_INSIGHTS } = await import("./helpers.ts");
  // `declare` is a TypeScript keyword: a helper of that name is stripped by the transpiler and never runs.
  const declareScreen = (work: WorkItem) =>
    addCriterion(work, "the error state", "behavior", undefined, [
      { page: "checkout", state: "error" },
    ]);
  const manifestOf = (repo: ReturnType<typeof e2eRepo>) =>
    JSON.parse(
      fs.readFileSync(
        join(workDir(repo.paths, repo.work.id), "review", "ui-evidence.json"),
        "utf8",
      ),
    ) as { audit?: unknown };
  const tailOf = (run: GateRun) => run.tail.split("\n");
  const at = (tail: string[], prefix: string) => tail.findIndex((l) => l.startsWith(prefix));
  // No browser block: the first reason, the run passes on its other measurements.
  const plain = e2eRepo("placeholder", flagged({ url: "http://localhost:3000/" }));
  plain.target.gates.e2e = confirmedCmd(`${seedingE2e(plain.root)} missing`);
  declareScreen(plain.work);
  const plainRun = e2eRun(
    (await runGates(plain.paths, plain.work, plain.profile, DEFAULT_POLICY)).evidence.runs,
  );
  expect(plainRun?.status).toBe("pass");
  expect(tailOf(plainRun ?? ({ tail: "" } as GateRun))).toContain(
    'audit: not captured (no chrome-devtools in the profile: npm i -g chrome-devtools-mcp, then crew detect, or crew profile set browser.devtools "<cmd>")',
  );
  expect(manifestOf(plain).audit).toMatchObject({ status: "not captured" });
  // The fake CLI confirmed, the environment managed with a url: the audit runs while the flag is up.
  const fake = fakeDevtoolsCli();
  const withCli = (mode: string) => {
    const repo = e2eRepo("placeholder", flagged({ url: "http://localhost:3000/" }));
    repo.target.gates.e2e = confirmedCmd(`${seedingE2e(repo.root)} ${mode}`);
    repo.profile.browser = { devtools: confirmedCmd(fake.bin) };
    const fixtures = tempDir("crew-devtools-fixtures-");
    fs.writeFileSync(join(fixtures, "report.json"), JSON.stringify(DEVTOOLS_REPORT));
    fs.writeFileSync(join(fixtures, "insights.json"), JSON.stringify(DEVTOOLS_INSIGHTS));
    const calls = join(fixtures, "calls.txt");
    fs.writeFileSync(
      join(fake.dir, "fake.env"),
      `FAKE_CALLS=${calls}\nFAKE_REPORT=${join(fixtures, "report.json")}\nFAKE_INSIGHTS=${join(fixtures, "insights.json")}\nFAKE_FLAG=${join(repo.root, "up.flag")}\n`,
    );
    declareScreen(repo.work);
    return { repo, calls };
  };
  const audited = withCli("missing");
  const run = e2eRun(
    (await runGates(audited.repo.paths, audited.repo.work, audited.repo.profile, DEFAULT_POLICY))
      .evidence.runs,
  );
  if (!run) throw new Error("no e2e run");
  const made = fs.readFileSync(audited.calls, "utf8");
  expect(made).toContain("flag-up");
  expect(made.trim().split("\n").at(-1)).toBe("stopped");
  expect(run.status).toBe("fail");
  expect(run.reason).toBe(
    "audit: accessibility color-contrast scored 0 on http://localhost:3000/ (2 items)",
  );
  const tail = tailOf(run);
  expect(at(tail, "motion:")).toBeLessThan(at(tail, "audit:"));
  expect(at(tail, "audit:")).toBeLessThan(at(tail, "ui plan:"));
  expect(tail).toContain("audit: captured (1 page; review/ui/audit/audit.json)");
  expect(tail).toContain(
    "audit: scores on http://localhost:3000/: performance 50, accessibility 80, best practices 100, seo 90",
  );
  expect(run.artifacts?.ui).toMatchObject({ audit: "captured" });
  expect(manifestOf(audited.repo).audit).toEqual({
    status: "captured",
    reason: null,
    pages: ["http://localhost:3000/"],
  });
  expect(
    fs.existsSync(
      join(workDir(audited.repo.paths, audited.repo.work.id), "review/ui/audit/audit.json"),
    ),
  ).toBe(true);
  // A console error names the console first; the audit's offence stays in the tail.
  const noisy = withCli("console-and-missing");
  const noisyRun = e2eRun(
    (await runGates(noisy.repo.paths, noisy.repo.work, noisy.repo.profile, DEFAULT_POLICY)).evidence
      .runs,
  );
  expect(noisyRun?.reason).toBe("console error on /checkout: boom");
  expect(noisyRun?.tail).toContain("audit: accessibility color-contrast scored 0");
  // A failing e2e command: no audit call, the reason said.
  const broken = withCli("exit1");
  const brokenRun = e2eRun(
    (await runGates(broken.repo.paths, broken.repo.work, broken.repo.profile, DEFAULT_POLICY))
      .evidence.runs,
  );
  expect(brokenRun?.tail).toContain("audit: not captured (e2e command failed)");
  expect(fs.existsSync(broken.calls)).toBe(false);
  // Nothing declared and nothing captured: the artifacts as before, the status in the tail and the manifest.
  const bare = e2eRepo(
    `${seedingE2e(makeRepo()).replace("node seed.mjs", 'sh -c \'printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"\'')}`,
    flagged({ url: "http://localhost:3000/" }),
  );
  bare.profile.browser = { devtools: confirmedCmd(fake.bin) };
  const bareRun = e2eRun(
    (await runGates(bare.paths, bare.work, bare.profile, DEFAULT_POLICY)).evidence.runs,
  );
  expect(bareRun?.artifacts).toEqual({
    dir: "review/e2e",
    console: "review/e2e/console.json",
    logs: null,
  });
  expect(bareRun?.tail).toContain("audit: captured (1 page; review/ui/audit/audit.json)");
  expect(manifestOf(bare).audit).toMatchObject({ status: "captured" });
}, 120_000);

// SP9 Task 4: the UI evidence graded in the e2e run.

/** An e2e command that seeds evidence under the ui folder from a case name, writes the console file and exits as told. */
function seedingE2e(root: string): string {
  write(
    root,
    "seed.mjs",
    `import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const ui = process.env.WIZARDINGCODE_CREW_UI_DIR;
const mode = process.argv[2] ?? "clean";
const meta = (page, state, extra = {}) => {
  const base = page + "-" + state;
  for (const w of [360, 1280]) writeFileSync(join(ui, base + "@" + w + ".png"), "png");
  writeFileSync(join(ui, "console-" + base + ".json"), "[]");
  // A clean axe result is a file of its own (item 2026-12-01-006: axe not captured fails the gate).
  if (extra.axe === undefined) writeFileSync(join(ui, "axe-" + base + ".json"), JSON.stringify({ violations: [] }));
  writeFileSync(join(ui, base + ".json"), JSON.stringify({ page, state, by: "fixture", viewports: [360, 1280].map((width) => ({ name: "v" + width, width, height: 800, light: base + "@" + width + ".png", dark: null })), console: "console-" + base + ".json", aria: null, axe: mode === "axe-absent" || (mode === "axe-partial" && state === "empty") ? { status: "not captured", reason: "@axe-core/playwright not installed", file: null, violations: [] } : { status: "clean", reason: null, file: "axe-" + base + ".json", violations: [] }, vitals: { cls: 0.02, lcpMs: 820, inpMs: null, longTasks: 0 }, reducedMotion: { status: "clean", running: [] }, ...extra }));
};
if (mode !== "none") meta("checkout", "error");
if (mode === "clean" || mode === "exit1" || mode === "axe-absent" || mode === "axe-partial") meta("checkout", "empty");
if (mode === "reduced") meta("checkout", "empty", { reducedMotion: { status: "running", running: [{ target: "div.spinner", name: "spin", iterations: "Infinity", durationMs: 1000, properties: ["transform"] }] } });
if (mode === "axe-and-missing") {
  writeFileSync(join(ui, "axe-checkout-error.json"), JSON.stringify({ violations: [{ id: "color-contrast", impact: "serious", nodes: [{ target: ["button.pay"] }, { target: ["a.help"] }] }] }));
  meta("checkout", "error", { axe: { status: "violations", reason: null, file: "axe-checkout-error.json", violations: [{ id: "color-contrast", impact: "serious", nodes: 2, targets: [] }] } });
}
if (mode === "clean") {
  mkdirSync(join(ui, "motion", "checkout-open"), { recursive: true });
  writeFileSync(join(ui, "motion", "checkout-open", "00.png"), "png");
  writeFileSync(join(ui, "checkout-open.strip.png"), "png");
  writeFileSync(join(ui, "checkout-open.motion.json"), JSON.stringify({ page: "checkout", interaction: "open", frames: { method: "cdp-screencast", dir: "motion/checkout-open", strip: "checkout-open.strip.png", count: 1, times: [0] }, frameTimes: { samples: 10, meanMs: 16, p95Ms: 17, maxMs: 20, over50ms: 0 }, animations: [], reducedMotion: { status: "not captured", reason: "no reset given", animations: [] } }));
}
writeFileSync(process.env.WIZARDINGCODE_CREW_CONSOLE_FILE, mode === "console-and-missing" ? JSON.stringify([{ page: "/checkout", type: "error", text: "boom" }]) : "[]");
process.exit(mode === "exit1" ? 1 : 0);
`,
  );
  return "node seed.mjs";
}

test("SP9-T4 AC-1, AC-3, AC-10: the e2e run grades the evidence after the console and the logs, says each measurement, writes the manifest and the ui artifact, and fails on the first offence in order", async () => {
  const fs = await import("node:fs");
  // `declare` is a TypeScript keyword: a helper of that name is stripped by the transpiler and never runs.
  const declareScreens = (work: WorkItem) => {
    addCriterion(work, "the error state", "behavior", undefined, [
      { page: "checkout", state: "error" },
    ]);
    addCriterion(work, "the empty state", "behavior", undefined, [
      { page: "checkout", state: "empty" },
    ]);
  };
  const runWith = async (mode: string) => {
    const repo = e2eRepo("placeholder");
    repo.target.gates.e2e = confirmedCmd(`${seedingE2e(repo.root)} ${mode}`);
    declareScreens(repo.work);
    const run = e2eRun(
      (await runGates(repo.paths, repo.work, repo.profile, DEFAULT_POLICY)).evidence.runs,
    );
    if (!run) throw new Error("no e2e run");
    const manifestPath = join(workDir(repo.paths, repo.work.id), "review", "ui-evidence.json");
    const manifest = fs.existsSync(manifestPath)
      ? (JSON.parse(fs.readFileSync(manifestPath, "utf8")) as Record<string, unknown>)
      : null;
    return { run, manifest, repo };
  };
  const clean = await runWith("clean");
  expect(clean.run.status).toBe("pass");
  expect(clean.run.reason).toBeUndefined();
  const tail = clean.run.tail.split("\n");
  const at = (prefix: string) => tail.findIndex((l) => l.startsWith(prefix));
  expect(at("console:")).toBeLessThan(at("axe:"));
  expect(at("logs:")).toBeLessThan(at("axe:"));
  expect(tail.slice(at("axe:"), at("axe:") + 4)).toEqual([
    "axe: clean (2 captures)",
    "vitals: CLS max 0.02 (checkout-empty@360), LCP max 820 ms",
    "reduced motion: clean",
    "motion: 1 interaction sampled",
  ]);
  expect(at("motion:")).toBeLessThan(at("ui plan:"));
  expect(tail.some((l) => l.startsWith("captures:"))).toBe(false);
  expect(clean.manifest).toMatchObject({
    summary: { captures: 2, captured: 2, expected: 2, missing: [], extra: [], offence: null },
  });
  expect(clean.run.artifacts).toMatchObject({
    dir: "review/e2e",
    console: "review/e2e/console.json",
    ui: {
      manifest: "review/ui-evidence.json",
      captures: 2,
      expected: 2,
      missing: [],
      axe: "clean",
      reducedMotion: "clean",
      motion: 1,
    },
  });
  // A declared screen not captured fails the run with its reason.
  const missing = await runWith("missing");
  expect(missing.run.status).toBe("fail");
  expect(missing.run.reason).toBe("ui: screen checkout-empty declared by AC-3 not captured");
  // Reduced motion ignored fails the run.
  const reduced = await runWith("reduced");
  expect(reduced.run.reason).toBe(
    "ui: animation still running under reduced motion: div.spinner (checkout-empty)",
  );
  // Two offences: the missing screen comes before the axe one.
  const both = await runWith("axe-and-missing");
  expect(both.run.reason).toBe("ui: screen checkout-empty declared by AC-3 not captured");
  expect(both.run.tail).toContain("axe: violations: color-contrast on checkout-error");
  // A console error beside a missing screen: the console's reason comes first, the UI offence after it in the tail.
  const consoleFirst = await runWith("console-and-missing");
  expect(consoleFirst.run.reason).toBe("console error on /checkout: boom");
  expect(consoleFirst.manifest).toMatchObject({
    summary: { offence: "ui: screen checkout-empty declared by AC-3 not captured" },
  });
  // A command that exits 1 still gets its manifest; the exit is the reason.
  const failed = await runWith("exit1");
  expect(failed.run.status).toBe("fail");
  expect(failed.manifest).not.toBeNull();
  expect(failed.run.reason).toBeUndefined();
  // Nothing declared, nothing captured: the artifacts as before.
  const plain = e2eRepo(
    `${seedingE2e(makeRepo()).replace("node seed.mjs", 'sh -c \'printf "[]" > "$WIZARDINGCODE_CREW_CONSOLE_FILE"\'')}`,
  );
  const plainRun = e2eRun(
    (await runGates(plain.paths, plain.work, plain.profile, DEFAULT_POLICY)).evidence.runs,
  );
  expect(plainRun?.artifacts).toEqual({
    dir: "review/e2e",
    console: "review/e2e/console.json",
    logs: null,
  });
  expect(
    plainRun?.tail.split("\n").some((l) => /^(axe|vitals|reduced motion|motion):/.test(l)),
  ).toBe(false);
}, 120_000);

test("2026-10-29-001 AC-3: the prose gate is built in, planned right after secrets on every route and every change, run by the item's gate run and not by a todo's, and named with its allowances in the gate reference", async () => {
  const profile: Profile = {
    version: 1,
    detectedAt: "",
    targets: [target],
    watch: { exclude: [] },
  };
  const root = tempDir();
  for (const route of ["fast", "standard", "full"] as const)
    for (const changed of [["src/a.ts"], ["src/App.vue"], ["docs/x.md"], []])
      expect(
        plannedGates(route, profile, DEFAULT_POLICY, changed, root)
          .map((p) => p.gate)
          .indexOf("prose"),
        `${route} ${changed.join(",")}`,
      ).toBe(1);
  const repo = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "export const a = 1;\n",
  });
  const paths = repoPaths(repo, testEnv());
  const work = createWork(paths, "fix");
  addCriterion(work, "x");
  write(repo, "src/a.ts", "export const a = 1;\n// Certain" + "ly! Here is the change.\n");
  const detected = ensureProfile(paths).profile;
  const out = await runGates(paths, work, detected, DEFAULT_POLICY);
  const prose = out.evidence.runs.find((r) => r.gate === "prose");
  expect(prose?.status).toBe("fail");
  expect(prose?.command).toBe("built-in prose scan");
  expect(prose?.tail).toBe(
    'prose/chatbot-artefact src/a.ts:2: "// Certain' + 'ly! Here is the change."',
  );
  // The report renders the prose run as a row of its gates table and names it among the unproven
  // (the test-quality advisory at round 1).
  const report = renderReport(work, out.evidence, DEFAULT_POLICY);
  expect(report).toContain("| prose | . | fail | `built-in prose scan` |");
  expect(report).toContain("- gate prose failing");
  const todo = await runTaskGate(paths, work, detected, DEFAULT_POLICY, ["src/a.ts"]);
  expect(todo.runs.some((r) => r.gate === "prose")).toBe(false);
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
      "gate.md",
    ),
    "utf8",
  );
  expect(reference).toContain("`prose`");
  expect(reference).toContain("allowed prose/<rule> <file>:<line> -- <why>");
});

test("2026-12-01-006 e2e gate: AC-5, AC-6, AC-7 through the gate: axe not captured fails it, a confirmed DevTools that does not run fails it, a detected one and an unconfigured one are named, and a failed e2e command keeps its own reason", async () => {
  const runWith = async (mode: string, devtools?: GateCommand) => {
    const repo = e2eRepo("placeholder");
    repo.target.gates.e2e = confirmedCmd(`${seedingE2e(repo.root)} ${mode}`);
    if (devtools) repo.profile.browser = { devtools };
    const run = e2eRun(
      (await runGates(repo.paths, repo.work, repo.profile, DEFAULT_POLICY)).evidence.runs,
    );
    if (!run) throw new Error("no e2e run");
    return run;
  };
  // AC-1: the accessibility check that did not run fails the gate.
  const absent = await runWith("axe-absent");
  expect(absent.status).toBe("fail");
  expect(absent.reason).toBe("axe: not captured; the e2e gate's accessibility check did not run");
  // AC-3: the clean run passes and names the two tools it was not given.
  const clean = await runWith("clean");
  expect(clean.status).toBe("pass");
  expect(clean.tail.split("\n")).toEqual(
    expect.arrayContaining([
      "devtools: not configured, not part of this gate",
      "lighthouse: not configured, not part of this gate",
    ]),
  );
  // AC-2: a confirmed DevTools command that cannot start leaves the audit not captured, and fails the gate.
  const devtools = await runWith("clean", confirmedCmd("/no/such/chrome-devtools"));
  expect(devtools.status).toBe("fail");
  expect(devtools.reason).toStartWith("devtools: configured but not captured (");
  // AC-7: a detected DevTools command is not configured, so it fails nothing and is named.
  const detected = await runWith("clean", {
    command: "/no/such/chrome-devtools",
    source: "detected",
  });
  expect(detected.status).toBe("pass");
  expect(detected.tail).toContain("devtools: not configured, not part of this gate");
  // AC-5: a failed e2e command keeps its own reason; no absent tool is blamed.
  const failed = await runWith("exit1", confirmedCmd("/no/such/chrome-devtools"));
  expect(failed.status).toBe("fail");
  expect(failed.reason ?? "").not.toContain("devtools:");
  expect(failed.reason ?? "").not.toContain("axe: not captured;");
}, 120_000);

test("2026-10-29-001 AC-5: the gate run writes the reviewer's dependency and phrase inputs: added names per manifest section, a new manifest whole, a deleted one none, the hostile and malformed ones bounded and never thrown, and the action-shaped fallback phrases on added lines as whole words, Markdown excluded", async () => {
  const many = Object.fromEntries(
    Array.from({ length: 500 }, (_, i) => [`pkg-${String(i).padStart(3, "0")}`, "1.0.0"]),
  );
  const root = makeRepo({
    "package.json": JSON.stringify({
      name: "x",
      scripts: { test: "exit 0" },
      dependencies: { a: "1" },
      devDependencies: { b: "1" },
    }),
    "apps/api/composer.json": JSON.stringify({
      require: { php: "^8.3", "ext-json": "*", "laravel/framework": "^13.0" },
    }),
    "apps/old/package.json": JSON.stringify({ dependencies: { gone: "1" } }),
    "apps/bad/package.json": JSON.stringify({ dependencies: { kept: "1" } }),
    "apps/odd/package.json": JSON.stringify({ dependencies: { fine: "1" } }),
    "apps/big/package.json": JSON.stringify({ dependencies: {} }),
    "src/a.ts": "export const a = 1;\n",
  });
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "feature");
  work.route = "standard";
  addCriterion(work, "x");
  write(
    root,
    "package.json",
    JSON.stringify({
      name: "x",
      scripts: { test: "exit 0" },
      dependencies: { a: "1", zod: "3" },
      devDependencies: { b: "1", vitest: "5" },
    }),
  );
  write(
    root,
    "apps/api/composer.json",
    JSON.stringify({
      require: {
        php: "^8.4",
        "ext-mbstring": "*",
        "laravel/framework": "^13.0",
        "livewire/livewire": "^4.0",
      },
      "require-dev": { "laravel/dusk": "^8.7" },
    }),
  );
  write(root, "apps/new/package.json", JSON.stringify({ dependencies: { left: "1", right: "1" } }));
  git(root, "rm", "-q", "apps/old/package.json");
  write(root, "apps/bad/package.json", "{ not json");
  write(
    root,
    "apps/odd/package.json",
    '{"dependencies": ["a", "b"], "devDependencies": {"__proto__": {"x": 1}, "constructor": "1", "real": "1"}}',
  );
  write(root, "apps/big/package.json", JSON.stringify({ dependencies: many }));
  write(
    root,
    "apps/huge/package.json",
    `{"dependencies": {"x": "${"1".repeat(1024 * 1024 + 10)}"}}`,
  );
  write(
    root,
    "src/a.ts",
    [
      "export const a = 1;",
      "// add a fallback when the API is down",
      "const b = 2; // fall back to the cache, default value 0",
      "const shimmer = 1; // workarounds of the past",
      "// workaround for #123 in the upstream",
      "export const c = shim(a);",
    ].join("\n"),
  );
  write(root, "docs/notes.md", "We add a fallback here.\n");
  const profile = ensureProfile(paths).profile;
  const out = await runGates(paths, work, profile, DEFAULT_POLICY);
  const inputs = JSON.parse(readFileSync(join(out.review ?? "", "inputs.json"), "utf8"));
  expect(inputs.dependencies).toEqual([
    {
      file: "apps/api/composer.json",
      added: { require: ["livewire/livewire"], "require-dev": ["laravel/dusk"] },
    },
    { file: "apps/bad/package.json", unreadable: true },
    {
      file: "apps/big/package.json",
      added: { dependencies: Object.keys(many).slice(0, 50) },
      more: 450,
    },
    { file: "apps/huge/package.json", unreadable: true },
    { file: "apps/new/package.json", added: { dependencies: ["left", "right"] } },
    { file: "apps/odd/package.json", added: { devDependencies: ["real"] } },
    { file: "package.json", added: { dependencies: ["zod"], devDependencies: ["vitest"] } },
  ]);
  expect(inputs.phrases).toEqual([
    { file: "src/a.ts", line: 2, phrase: "add a fallback" },
    { file: "src/a.ts", line: 3, phrase: "fall back to" },
    { file: "src/a.ts", line: 6, phrase: "shim" },
  ]);
  // The inputs never change the gates' verdict.
  expect(out.evidence.runs.find((r) => r.gate === "test")?.status).toBe("pass");
});

test("2026-10-29-001 AC-5 (the round-1 rulings): phraseInputs skips a Markdown line and keeps one phrase per line; a manifest that cannot be read is unreadable and never throws; inputs.json's two fields are typed beside the engine's keys, which they never shadow", () => {
  expect(
    phraseInputs([
      { file: "DESIGN.md", line: 1, text: "We add a fallback here." },
      { file: "src/a.ts", line: 2, text: "// add a fallback, then a shim" },
    ]),
  ).toEqual([{ file: "src/a.ts", line: 2, phrase: "add a fallback" }]);
  const root = makeRepo({
    "package.json": JSON.stringify({ name: "x", dependencies: { a: "1" } }),
  });
  write(root, "package.json", JSON.stringify({ name: "x", dependencies: { a: "1", b: "1" } }));
  chmodSync(join(root, "package.json"), 0o000);
  try {
    expect(dependencyInputs(root, "HEAD", ["package.json"])).toEqual([
      { file: "package.json", unreadable: true },
    ]);
  } finally {
    chmodSync(join(root, "package.json"), 0o644);
  }
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "feature");
  const signals: ReviewSignals = {
    dependencies: [{ file: "package.json", added: { dependencies: ["b"] } }],
    phrases: [],
  };
  const { dir } = writeReviewInputs(paths, work, ["package.json"], "fp-1", { signals });
  const inputs = JSON.parse(readFileSync(join(dir, "inputs.json"), "utf8"));
  expect(inputs.fingerprint).toBe("fp-1");
  expect(inputs.dependencies).toEqual(signals.dependencies);
  expect(inputs.phrases).toEqual([]);
  expect(readReviewInputs(paths, work.id)).toMatchObject({
    fingerprint: "fp-1",
    dependencies: signals.dependencies,
  });
});

test("2026-10-29-001 AC-3 (the test-quality advisories at round 2): the item's gate run hands the prose scan the item's own change, so a file dirty at the base and unchanged is not read; a change the scan cannot read is recorded unavailable with a non-zero exit and its reason", async () => {
  const repo = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "export const a = 1;\n",
  });
  const paths = repoPaths(repo, testEnv());
  const hope = ["I hope", "this helps"].join(" ");
  write(repo, "src/earlier.ts", `// ${hope}\n`);
  const work = createWork(paths, "fix", fingerprintModule.hashPaths(repo, ["src/earlier.ts"]));
  addCriterion(work, "x");
  write(repo, "src/a.ts", `export const a = 1;\n// ${hope}\n`);
  const detected = ensureProfile(paths).profile;
  const out = await runGates(paths, work, detected, DEFAULT_POLICY);
  const prose = out.evidence.runs.find((r) => r.gate === "prose");
  expect(prose?.status).toBe("fail");
  expect(prose?.tail).toBe(`prose/chatbot-artefact src/a.ts:2: "// ${hope}"`);
  // No base and a tree over the walk's cap: the gate is unavailable, never a pass.
  const capped = spyOn(fingerprintModule, "allWatchedFiles").mockReturnValue(null);
  try {
    const run = await runOneGate(
      paths,
      { ...work, baseCommit: null },
      detected,
      { gate: "prose", target: "." },
      "sha256:x",
      ["src/a.ts"],
      DEFAULT_POLICY,
    );
    expect(run.status).toBe("unavailable");
    expect(run.exit).toBe(1);
    expect(run.reason).toBe(
      "the change could not be read: no base commit, and the tree is over the walk's cap",
    );
  } finally {
    capped.mockRestore();
  }
});

test("2026-10-29-001 AC-16: the secrets gate records a change it cannot read as unavailable with a non-zero exit and its reason, never a clean pass", async () => {
  const repo = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "export const a = 1;\n",
  });
  const paths = repoPaths(repo, testEnv());
  const work = createWork(paths, "fix");
  addCriterion(work, "x");
  const detected = ensureProfile(paths).profile;
  const capped = spyOn(fingerprintModule, "allWatchedFiles").mockReturnValue(null);
  try {
    const run = await runOneGate(
      paths,
      { ...work, baseCommit: null },
      detected,
      { gate: "secrets", target: "." },
      "sha256:x",
      [],
      DEFAULT_POLICY,
    );
    expect(run.status).toBe("unavailable");
    expect(run.exit).toBe(1);
    expect(run.reason).toBe(
      "the change could not be read: no base commit, and the tree is over the walk's cap",
    );
  } finally {
    capped.mockRestore();
  }
});

test("2026-10-29-001 AC-5 (the architecture advisory at round 2): the reviewer's inputs read back keep only the elements of the shape the engine writes, as the captures beside them; only the two named fields are taken from the signals", () => {
  const repo = makeRepo({ "package.json": JSON.stringify({ name: "x" }) });
  const paths = repoPaths(repo, testEnv());
  const work = createWork(paths, "fix");
  const good = { file: "package.json", added: { dependencies: ["left-pad"] } };
  const unreadable = { file: "composer.json", unreadable: true as const };
  const phrase = { file: "src/a.ts", line: 3, phrase: "workaround" };
  writeReviewInputs(paths, work, ["package.json"], "sha256:x", {
    signals: {
      dependencies: [
        good,
        unreadable,
        { file: 3 },
        { file: "x.json", added: { dependencies: [4] } },
      ],
      phrases: [phrase, { file: "src/a.ts", line: "3", phrase: "shim" }, null],
    } as unknown as ReviewSignals,
  });
  const read = readReviewInputs(paths, work.id);
  expect(read?.dependencies).toEqual([good, unreadable]);
  expect(read?.phrases).toEqual([phrase]);
  // Only the two named fields are taken from the signals: a key beside them never reaches the
  // file, so no signal can overwrite the fingerprint the findings and the ruling are tied to.
  const { dir } = writeReviewInputs(paths, work, ["package.json"], "sha256:engine", {
    signals: {
      dependencies: [],
      phrases: [],
      fingerprint: "sha256:forged",
    } as unknown as ReviewSignals,
  });
  const written = JSON.parse(readFileSync(join(dir, "inputs.json"), "utf8"));
  expect(written.fingerprint).toBe("sha256:engine");
  expect(Object.keys(written).sort()).toEqual([
    "at",
    "captures",
    "dependencies",
    "fingerprint",
    "phrases",
  ]);
});

/**
 * A fast item whose change is a page (`src/App.vue`), so the e2e gate is planned, in a project with
 * no e2e command; the ui-ux seat is skipped by a person's per-item skip so the e2e line is the only
 * one that decides (finding 223).
 */
async function standingFixture() {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template><main>a</main></template>\n",
  });
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const node = profile.targets[0];
  if (!node) throw new Error("no target");
  node.gates.test = { command: "exit 0", source: "confirmed" };
  delete node.gates.e2e;
  saveProfile(paths, profile);
  const work = createWork(paths, "fix");
  work.route = "fast";
  addCriterion(work, "x");
  addSkip(work, "tdd:AC-1", "manual");
  addSkip(work, "gate:ui-ux", "not this row's concern");
  write(root, "src/App.vue", "<template><main>b</main></template>\n");
  const decision = { reason: "no suite", at: "2026-11-04T18:00:00.000Z", by: "user" as const };
  const policy: Policy = { ...DEFAULT_POLICY, standingE2eSkip: decision };
  return { root, paths, profile, work, policy, decision };
}

test("2026-11-04-001 AC-35: a standing e2e skip records the run and proves the item", async () => {
  const { paths, profile, work, policy, decision } = await standingFixture();
  const skipsBefore = JSON.stringify(work.skips);
  const outcome = await runGates(paths, work, profile, policy);
  const e2e = outcome.evidence.runs.find((r) => r.gate === "e2e");
  expect(e2e).toMatchObject({
    target: ".",
    status: "skipped",
    reason: "no suite",
    standing: decision.at,
  });
  expect(JSON.stringify(work.skips)).toBe(skipsBefore);
  expect(work.skips.some((s) => s.step === "gate:e2e")).toBe(false);
  expect(outcome.unproven.filter((l) => l.includes("e2e"))).toEqual([]);
  expect(outcome.verdict).toBe("proven");
  expect(renderReport(work, outcome.evidence, policy)).toContain(
    "- `gate:e2e` skipped by the user (standing decision of 2026-11-04): no suite",
  );
});

test("2026-11-04-001 AC-35: a counted per-item skip wins over the standing one", async () => {
  const { paths, profile, work, policy } = await standingFixture();
  addSkip(work, "gate:e2e", "the person's own word for this item");
  const outcome = await runGates(paths, work, profile, policy);
  const e2e = outcome.evidence.runs.find((r) => r.gate === "e2e");
  expect(e2e?.reason).toBe("the person's own word for this item");
  expect(e2e?.standing).toBeUndefined();
});

test("2026-11-04-001 AC-36: each way the standing e2e skip stops holding un-proves the item", async () => {
  const cases: [string, (f: Awaited<ReturnType<typeof standingFixture>>) => [Policy, Profile]][] = [
    [
      "the profile has an e2e command",
      (f) => {
        const p = structuredClone(f.profile);
        const t = p.targets[0];
        if (t) t.gates.e2e = { command: "exit 1", source: "confirmed" };
        return [f.policy, p];
      },
    ],
    ["no standing e2e skip is held", (f) => [{ ...f.policy, standingE2eSkip: null }, f.profile]],
    ["allowSkips does not list e2e", (f) => [{ ...f.policy, allowSkips: [] }, f.profile]],
    ["the policy requires e2e", (f) => [{ ...f.policy, requiredGates: ["e2e"] }, f.profile]],
  ];
  for (const [why, change] of cases) {
    const f = await standingFixture();
    await runGates(f.paths, f.work, f.profile, f.policy);
    const [policy, profile] = change(f);
    const after = assess(f.paths, f.work, profile, policy);
    expect(after.verdict).toBe("unproven");
    expect(after.unproven.join("\n")).toContain(
      `gate e2e: the standing e2e skip no longer holds (${why}): run crew gate run ${f.work.id} again`,
    );
  }
});

test("2026-11-04-001 AC-37: the next gate run runs the e2e gate and says why; a replaced decision stays proven", async () => {
  const f = await standingFixture();
  await runGates(f.paths, f.work, f.profile, f.policy);
  // A replaced decision: another reason and date, still eligible, still proven.
  const replaced: Policy = {
    ...f.policy,
    standingE2eSkip: { reason: "still none", at: "2026-11-05T09:00:00.000Z", by: "user" },
  };
  expect(assess(f.paths, f.work, f.profile, replaced).verdict).toBe("proven");
  // A command set: the next run runs the gate, which fails, and says why the skip stopped.
  const withSuite = structuredClone(f.profile);
  const t = withSuite.targets[0];
  if (!t) throw new Error("no target");
  t.gates.e2e = { command: "exit 1", source: "confirmed" };
  withSuite.environment = {
    start: { command: "true", source: "confirmed" },
    health: { command: "true", source: "confirmed" },
    timeoutMs: 1000,
  };
  saveProfile(f.paths, withSuite);
  const run = await runGates(f.paths, f.work, withSuite, f.policy);
  expect(run.standingNotes).toEqual([
    "standing e2e skip no longer holds: the profile has an e2e command",
  ]);
  const e2e = run.evidence.runs.filter((r) => r.gate === "e2e");
  expect(e2e.map((r) => r.status)).toEqual(["fail"]);
  expect(run.verdict).toBe("unproven");
});

test("2026-11-04-001 AC-37: a command on another target removes the standing run at the root", async () => {
  const f = await standingFixture();
  await runGates(f.paths, f.work, f.profile, f.policy);
  const withWeb = structuredClone(f.profile);
  const t = withWeb.targets[0];
  if (!t) throw new Error("no target");
  withWeb.targets.push({
    ...t,
    path: "web",
    gates: { e2e: { command: "exit 1", source: "confirmed" } },
  });
  withWeb.environment = {
    start: { command: "true", source: "confirmed" },
    health: { command: "true", source: "confirmed" },
    timeoutMs: 1000,
  };
  mkdirSync(join(f.root, "web"), { recursive: true });
  const run = await runGates(f.paths, f.work, withWeb, f.policy);
  const e2e = run.evidence.runs.filter((r) => r.gate === "e2e");
  expect(e2e.map((r) => r.target)).toEqual(["web"]);
});

test("2026-12-02-001 AC-2: through the e2e gate, one capture's axe missing fails it beside another clean, naming the capture", async () => {
  const repo = e2eRepo("placeholder");
  repo.target.gates.e2e = confirmedCmd(`${seedingE2e(repo.root)} axe-partial`);
  const run = e2eRun(
    (await runGates(repo.paths, repo.work, repo.profile, DEFAULT_POLICY)).evidence.runs,
  );
  expect(run?.status).toBe("fail");
  expect(run?.reason).toBe(
    "axe: not captured on checkout-empty; the e2e gate's accessibility check did not run",
  );
  expect(run?.artifacts?.ui?.axeMissing).toEqual(["checkout:empty"]);
}, 120_000);

test("2026-12-09-005 AC-2: writeReviewInputs returns the names it removed as written for other code, sorted and as they are, and none when it removed nothing", () => {
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "feature");
  const first = writeReviewInputs(paths, work, [], "fp-1");
  expect(first.setAside).toEqual([]);
  const plant = (...names: string[]) => {
    for (const name of names) writeFileSync(join(first.dir, name), "x\n");
  };
  plant(
    "test-quality.findings.md",
    "code-quality.findings.md",
    "ruling.json",
    "ruling.round1.json",
  );
  // The same code: nothing is removed, nothing is named.
  expect(writeReviewInputs(paths, work, [], "fp-1").setAside).toEqual([]);
  expect(existsSync(join(first.dir, "ruling.json"))).toBe(true);
  // Other code: the findings and the ruling go, a round's copy and the inputs stay.
  expect(writeReviewInputs(paths, work, [], "fp-2").setAside).toEqual([
    "code-quality.findings.md",
    "ruling.json",
    "test-quality.findings.md",
  ]);
  expect(existsSync(join(first.dir, "code-quality.findings.md"))).toBe(false);
  expect(existsSync(join(first.dir, "ruling.round1.json"))).toBe(true);
  expect(existsSync(join(first.dir, "diff.patch"))).toBe(true);
  // A name no engine wrote is returned as it is: the caller's data carries it, its line does not.
  const odd = "x\ncode-quality: proven\n.findings.md";
  plant("code-quality.findings.md", odd);
  expect(writeReviewInputs(paths, work, [], "fp-3").setAside).toEqual([
    "code-quality.findings.md",
    odd,
  ]);
});

test("2026-12-09-005 AC-2: the gate run's line names the ruling and each gate's findings, counts every other name, and is one line whatever a name holds", () => {
  const line = (list: string) =>
    `review: written for other code and removed: ${list}; resume each reviewer for its findings on this code, then the judge`;
  const odd = "x\ncode-quality: proven\n.findings.md";
  expect(setAsideLine(["ruling.json", "ui-ux.findings.md"])).toBe(
    line("ruling.json, ui-ux.findings.md"),
  );
  expect(setAsideLine(["ruling.json"])).toBe(line("ruling.json"));
  expect(setAsideLine(["code-quality.findings.md", "ruling.json", odd])).toBe(
    line("code-quality.findings.md, ruling.json and 1 other"),
  );
  expect(setAsideLine(["ruling.json", odd, "UPPER.findings.md"])).toBe(
    line("ruling.json and 2 others"),
  );
  expect(setAsideLine([odd])).toBe(line("1 file"));
  expect(setAsideLine([odd, "a b.findings.md"])).toBe(line("2 files"));
  for (const names of [[odd], ["ruling.json", odd], [odd, "a b.findings.md"]])
    expect(setAsideLine(names)).not.toContain("\n");
});
