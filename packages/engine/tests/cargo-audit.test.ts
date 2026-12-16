import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  symlinkSync,
  utimesSync,
} from "node:fs";
import { join, resolve } from "node:path";
import type { AdvisoryDbSource } from "../src/advisory-db.ts";
import { ADVISORY_DB_BOUND_MS, ADVISORY_DB_ORIGIN } from "../src/advisory-db.ts";
import { parseAudit } from "../src/audit.ts";
import { runAudit } from "../src/audit-run.ts";
import { detectProfile } from "../src/detect/index.ts";
import { renderReport } from "../src/evidence.ts";
import {
  auditsLeftOut,
  depsAuditCommand,
  plannedGates,
  runGates,
  runTaskGate,
} from "../src/gates.ts";
import { workDir } from "../src/paths.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { ensureProfile } from "../src/profile.ts";
import { confineRuns } from "../src/run.ts";
import type { Policy, Route, Target } from "../src/types.ts";
import { createWork } from "../src/work.ts";
import { childEnv, git, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-16-001";
const COMMAND =
  "cargo-audit audit --json --no-fetch --no-yanked --file Cargo.lock --db ../../advisory-db";
const INSTALL = "cargo-audit not on PATH (cargo install cargo-audit --locked)";
const UNBASED = "the base commit could not be audited, so every advisory counts";
const FETCH =
  /^the advisory database could not be fetched from github\.com\/rustsec\/advisory-db \(log: logs\/deps-db-\d+\.txt\): check the network, then run the gate again$/;
const OLD = "RUSTSEC-2020-0001";
const NEW = "RUSTSEC-2024-0002";
const LOCK = "version = 3\n";
const crate = (name: string, extra = "") =>
  `[package]\nname = "${name}"\nversion = "0.1.0"\nedition = "2021"\n${extra}`;
const CRATE_FILES = {
  "Cargo.toml": crate("app"),
  "Cargo.lock": LOCK,
  "src/lib.rs": "pub fn f() {}\n",
};
const FAKE = join(import.meta.dir, "fixtures", "fake-cargo-audit.mjs");

/** A folder holding `cargo-audit`, a wrapper that starts the fixture with node. */
function fakeBin(): string {
  const bin = tempDir("bin-");
  write(bin, "cargo-audit", `#!/bin/sh\nexec node ${FAKE} "$@"\n`);
  chmodSync(join(bin, "cargo-audit"), 0o755);
  return bin;
}

/** An environment whose PATH holds the faked tool and nothing else, and one whose PATH holds nothing. */
const withTool = (): NodeJS.ProcessEnv => ({ ...childEnv(), PATH: fakeBin() });
const without = (): NodeJS.ProcessEnv => ({ ...childEnv(), PATH: tempDir("empty-") });

/** A local repository that stands for the advisory database's origin. */
function origin() {
  const root = makeRepo({ "README.md": "db\n" });
  return {
    root,
    url: `file://${root}`,
    head: () => git(root, "rev-parse", "HEAD"),
    head12: () => git(root, "rev-parse", "HEAD").slice(0, 12),
  };
}

interface Call {
  args: string[];
  cwd: string;
  names: string[];
  lock: string;
  cargoHome: string | null;
  home: string | null;
  homeNames: string[] | null;
}

/** A repository with one item on the full route, whose gate run reaches the faked tool and a local origin. */
function harness(
  files: Record<string, string> = CRATE_FILES,
  options: Partial<AdvisoryDbSource> = {},
) {
  const root = makeRepo(files);
  const paths = repoPaths(root, testEnv());
  const { profile } = ensureProfile(paths);
  const work = createWork(paths, "chore");
  work.route = "full";
  const db = origin();
  const log = join(tempDir("calls-"), "calls.jsonl");
  const env = {
    ...childEnv(),
    PATH: `${fakeBin()}:${process.env.PATH}`,
    FAKE_CARGO_AUDIT_LOG: log,
  };
  const advisoryDb = { origin: options.origin ?? db.url, boundMs: options.boundMs ?? 20_000 };
  const run = async () => {
    const outcome = await runGates(paths, work, profile, DEFAULT_POLICY, {
      only: ["deps"],
      env,
      advisoryDb,
    });
    return outcome.evidence.runs.filter((r) => r.gate === "deps");
  };
  const line = async () => (await run())[0];
  const calls = (): Call[] =>
    existsSync(log)
      ? readFileSync(log, "utf8")
          .split("\n")
          .filter(Boolean)
          .map((l) => JSON.parse(l) as Call)
      : [];
  const touch = () =>
    write(root, "Cargo.toml", `${readFileSync(join(root, "Cargo.toml"), "utf8")}# touched\n`);
  const runFolders = () => {
    const dir = join(paths.crewDir, "local", "audit-run", work.id);
    return existsSync(dir) ? readdirSync(dir) : [];
  };
  return { root, paths, profile, work, db, env, advisoryDb, run, line, calls, touch, runFolders };
}

const targetOf = (root: string, path = "."): Target => {
  const target = detectProfile(root).targets.find((t) => t.path === path);
  if (!target) throw new Error(`no target at ${path}`);
  return target;
};

const deps = (
  root: string,
  route: Route,
  changed: string[],
  env: NodeJS.ProcessEnv,
  policy: Policy = DEFAULT_POLICY,
): string[] =>
  plannedGates(route, detectProfile(root), policy, changed, root, env)
    .filter((g) => g.gate === "deps")
    .map((g) => g.target);

const leftOut = (
  root: string,
  route: Route,
  changed: string[],
  env: NodeJS.ProcessEnv,
  policy: Policy = DEFAULT_POLICY,
) => auditsLeftOut(route, detectProfile(root), policy, changed, root, env);

test(`${ITEM} AC-23: a cargo target with a lockfile and the tool on PATH gets one fixed command, at the root, in a nested folder and for a pack's cargo stack; with no tool, the install reason`, () => {
  expect(ADVISORY_DB_ORIGIN).toBe("https://github.com/rustsec/advisory-db.git");
  expect(ADVISORY_DB_BOUND_MS).toBe(120_000);
  const tool = withTool();
  const none = without();
  const resolved = { command: COMMAND, tool: "cargo-audit" as const, files: ["Cargo.lock"] };
  const atRoot = makeRepo(CRATE_FILES);
  expect(depsAuditCommand(targetOf(atRoot), atRoot, tool)).toEqual(resolved);
  expect(depsAuditCommand(targetOf(atRoot), atRoot, none)).toEqual({ reason: INSTALL });
  const nested = makeRepo({
    "package.json": JSON.stringify({ name: "x", scripts: { test: "exit 0" } }),
    "backend/api/Cargo.toml": crate("api"),
    "backend/api/Cargo.lock": LOCK,
  });
  expect(depsAuditCommand(targetOf(nested, "backend/api"), nested, tool)).toEqual(resolved);
  // A pack's stack that extends rust keeps cargo as its package manager.
  const packed = { ...targetOf(atRoot), stack: "laravel-rust" } as Target;
  expect(depsAuditCommand(packed, atRoot, tool)).toEqual(resolved);
  expect(depsAuditCommand(packed, atRoot, none)).toEqual({ reason: INSTALL });
});

test(`${ITEM} AC-28: a Cargo.lock git ignores, one that is a symbolic link and a missing one each give their reason, are left out on the standard route and unavailable on the full route, and never reach the tool`, async () => {
  const cases: [string, () => ReturnType<typeof harness>][] = [
    [
      "Cargo.lock is ignored by git: no lockfile is committed",
      () => {
        const h = harness({ "Cargo.toml": crate("app"), ".gitignore": "Cargo.lock\n" });
        write(h.root, "Cargo.lock", LOCK);
        return h;
      },
    ],
    [
      "Cargo.lock is not a regular file",
      () => {
        const h = harness({ "Cargo.toml": crate("app"), "real.lock": LOCK });
        symlinkSync("real.lock", join(h.root, "Cargo.lock"));
        return h;
      },
    ],
    ["no lockfile", () => harness({ "Cargo.toml": crate("app") })],
  ];
  for (const [reason, make] of cases) {
    const h = make();
    const tool = withTool();
    expect(depsAuditCommand(targetOf(h.root), h.root, tool)).toEqual({ reason });
    expect(deps(h.root, "standard", ["Cargo.toml"], tool)).toEqual([]);
    expect(leftOut(h.root, "standard", ["Cargo.toml"], tool)).toEqual([{ target: ".", reason }]);
    expect(deps(h.root, "full", ["Cargo.toml"], tool)).toEqual(["."]);
    h.touch();
    expect(await h.line()).toMatchObject({ status: "unavailable", reason });
    expect(h.calls()).toEqual([]);
  }
}, 60_000);

test(`${ITEM} AC-10: a Cargo file plans the audit on the cargo target that holds the lockfile and on no other stack's target, another stack's manifest plans none on a cargo target, and Go is as before`, () => {
  const tool = withTool();
  const none = without();
  const atRoot = makeRepo(CRATE_FILES);
  for (const route of ["standard", "full"] as const)
    for (const file of ["Cargo.toml", "Cargo.lock"])
      expect({ route, file, planned: deps(atRoot, route, [file], tool) }).toEqual({
        route,
        file,
        planned: ["."],
      });
  // No tool: the standard route leaves the audit out and says how to get it; the full route plans it.
  expect(deps(atRoot, "standard", ["Cargo.lock"], none)).toEqual([]);
  expect(leftOut(atRoot, "standard", ["Cargo.lock"], none)).toEqual([
    { target: ".", reason: INSTALL },
  ]);
  expect(deps(atRoot, "full", ["Cargo.lock"], none)).toEqual(["."]);
  // A Node root covers the crate's path: a Cargo file must not plan npm's audit there.
  const nodeRoot = makeRepo({
    "package.json": JSON.stringify({ name: "x", scripts: { test: "exit 0" } }),
    "package-lock.json": "{}",
    "crate/Cargo.toml": crate("c"),
    "crate/Cargo.lock": LOCK,
  });
  const both = { ...childEnv(), PATH: `${fakeBin()}:${pathOf("npm")}` };
  for (const route of ["standard", "full"] as const)
    expect(deps(nodeRoot, route, ["crate/Cargo.lock"], both)).toEqual(["crate"]);
  // A cargo root covers web/: another stack's manifest must not plan cargo's audit.
  const cargoRoot = makeRepo({
    ...CRATE_FILES,
    "web/package.json": JSON.stringify({ name: "w", scripts: { test: "exit 0" } }),
    "web/package-lock.json": "{}",
  });
  for (const route of ["standard", "full"] as const)
    expect(deps(cargoRoot, route, ["web/package.json"], both)).toEqual(["web"]);
  // Go has no audit tool: nothing of it changed.
  const go = makeRepo({
    "go.mod": "module example.com/m\n\ngo 1.21\n",
    "go.sum": "",
    "web/package.json": JSON.stringify({ name: "w", scripts: { test: "exit 0" } }),
  });
  for (const route of ["standard", "full"] as const)
    expect(deps(go, route, ["go.mod"], none)).toEqual([]);
  expect(depsAuditCommand(targetOf(go), go, none)).toEqual({ reason: "no audit tool for go" });
  expect(deps(go, "standard", ["web/package.json"], none)).not.toContain(".");
  expect(deps(go, "full", ["web/package.json"], none)).toContain(".");
});

/** A folder holding one stand-in program, as a PATH entry. */
function pathOf(name: string): string {
  const dir = tempDir("bin-");
  write(dir, name, "#!/bin/sh\nexit 0\n");
  chmodSync(join(dir, name), 0o755);
  return dir;
}

test(`${ITEM} AC-11: a workspace's member with no lockfile is planned on no route, required or not, and listed with the target its audit belongs to; a lone crate with no lockfile follows the missing-lockfile rule`, () => {
  const tool = withTool();
  const workspace = makeRepo({
    "Cargo.toml": crate("root", '\n[workspace]\nmembers = ["crates/core"]\n'),
    "Cargo.lock": LOCK,
    "crates/core/Cargo.toml": crate("core"),
  });
  const changed = ["crates/core/Cargo.toml"];
  const required: Policy = {
    ...DEFAULT_POLICY,
    requiredGates: [...DEFAULT_POLICY.requiredGates, "deps"],
  };
  const member = {
    target: "crates/core",
    reason: "its dependencies are locked in ./Cargo.lock, so its audit belongs to the target .",
    auditedAt: ".",
  };
  for (const [route, policy] of [
    ["standard", DEFAULT_POLICY],
    ["full", DEFAULT_POLICY],
    ["standard", required],
  ] as const) {
    expect(deps(workspace, route, changed, tool, policy)).toEqual(["."]);
    expect(leftOut(workspace, route, changed, tool, policy)).toEqual([member]);
  }
  // The other forms cargo reads as a workspace root, as the Rust detector reads them: a table under
  // `workspace` alone, the dotted key before the first table, and spaces inside the brackets.
  for (const manifest of [
    crate("root", '\n[workspace.package]\nedition = "2021"\n'),
    `workspace.members = ["crates/core"]\n${crate("root")}`,
    crate("root", "\n[ workspace ]\n"),
  ]) {
    const root = makeRepo({
      "Cargo.toml": manifest,
      "Cargo.lock": LOCK,
      "crates/core/Cargo.toml": crate("core"),
    });
    expect({ manifest, planned: deps(root, "full", changed, tool) }).toEqual({
      manifest,
      planned: ["."],
    });
    expect(leftOut(root, "full", changed, tool)).toEqual([member]);
  }
  const lone = makeRepo({
    "package.json": JSON.stringify({ name: "x", scripts: { test: "exit 0" } }),
    "lib/Cargo.toml": crate("lib"),
  });
  expect(deps(lone, "standard", ["lib/Cargo.toml"], tool)).toEqual([]);
  expect(leftOut(lone, "standard", ["lib/Cargo.toml"], tool)).toEqual([
    { target: "lib", reason: "no lockfile" },
  ]);
  expect(deps(lone, "full", ["lib/Cargo.toml"], tool)).toEqual(["lib"]);
});

test(`${ITEM} AC-36: a nested crate with its own workspace table, and one under a covering crate that has none, are not members and follow the missing-lockfile rule`, () => {
  const tool = withTool();
  const ownWorkspace = makeRepo({
    "Cargo.toml": crate("root", '\n[workspace]\nmembers = ["a"]\n'),
    "Cargo.lock": LOCK,
    "crates/core/Cargo.toml": crate("core", "\n[workspace]\n"),
  });
  const noWorkspace = makeRepo({
    ...CRATE_FILES,
    "tools/gen/Cargo.toml": crate("gen"),
  });
  for (const [root, path] of [
    [ownWorkspace, "crates/core"],
    [noWorkspace, "tools/gen"],
  ] as const) {
    const changed = [`${path}/Cargo.toml`];
    expect(deps(root, "standard", changed, tool)).toEqual(["."]);
    expect(leftOut(root, "standard", changed, tool)).toEqual([
      { target: path, reason: "no lockfile" },
    ]);
    expect(deps(root, "full", changed, tool).sort()).toEqual([".", path].sort());
    expect(leftOut(root, "full", changed, tool)).toEqual([]);
  }
});

test(`${ITEM} AC-12: the cargo-audit reader takes the RUSTSEC ids of the vulnerability list alone, never an alias, a url or a warning, and a report it cannot place is unreadable`, () => {
  const report = (vulnerabilities: unknown, warnings: unknown = {}) =>
    JSON.stringify({ database: {}, lockfile: {}, settings: {}, vulnerabilities, warnings });
  const measured = report(
    {
      found: true,
      count: 1,
      list: [
        {
          advisory: {
            id: "RUSTSEC-2020-0071",
            url: "https://github.com/time-rs/time/issues/293",
            aliases: ["CVE-2020-26235", "GHSA-wcg3-cvx6-7396"],
          },
        },
      ],
    },
    { unmaintained: [{ advisory: { id: "RUSTSEC-2021-0139" } }] },
  );
  expect(parseAudit("cargo-audit", measured)).toEqual({
    readable: true,
    advisories: ["RUSTSEC-2020-0071"],
    abandoned: [],
  });
  // A line of the tool's own messages before the report changes nothing.
  expect(parseAudit("cargo-audit", `warning: x\n${measured}`).advisories).toEqual([
    "RUSTSEC-2020-0071",
  ]);
  expect(parseAudit("cargo-audit", report({ found: false, count: 0, list: [] }))).toEqual({
    readable: true,
    advisories: [],
    abandoned: [],
  });
  for (const text of [
    "error: x",
    "{}",
    report({ found: true, count: 1, list: [{ advisory: {} }] }),
    report({ found: true, count: 1, list: [{ advisory: { id: "GHSA-wcg3-cvx6-7396" } }] }),
    report({ found: true, count: 0, list: [] }),
  ])
    expect({ text, readable: parseAudit("cargo-audit", text).readable }).toEqual({
      text,
      readable: false,
    });
});

test(`${ITEM} AC-13: the deps line fails for an id the tree's lockfile has and the base commit's lacks and passes for one both have, each run in a folder that holds the lockfile alone, with no fetch and an empty home`, async () => {
  const based = { ...CRATE_FILES, "Cargo.lock": `${LOCK}# ${OLD}\n` };
  const h = harness(based);
  write(h.root, "Cargo.lock", `${LOCK}# ${OLD}\n# ${NEW}\n`);
  const failed = await h.line();
  expect(failed).toMatchObject({
    status: "fail",
    command: COMMAND,
    advisories: { current: 2, known: 1, fresh: [NEW], baselined: true },
  });
  expect(failed?.reason).toBe(`1 new: ${NEW}; 1 known before; advisory-db ${h.db.head12()}`);
  const calls = h.calls();
  expect(calls.map((c) => c.cwd.split("/").pop())).toEqual(["current", "base"]);
  expect(calls.map((c) => c.names)).toEqual([["Cargo.lock"], ["Cargo.lock"]]);
  expect(calls.map((c) => c.lock)).toEqual([`${LOCK}# ${OLD}\n# ${NEW}\n`, `${LOCK}# ${OLD}\n`]);
  for (const call of calls) {
    expect(call.args).toEqual(COMMAND.split(" ").slice(1));
    expect(call.cargoHome).toBe(calls[0]?.cargoHome ?? "");
    expect(call.home).toBe(call.cargoHome);
    expect(call.cargoHome).toContain(join(".crew", "local"));
    expect(call.homeNames).toEqual([]);
  }
  // The manifest changed and the lockfile did not: the known advisory is debt, not failure.
  const same = harness(based);
  same.touch();
  const passed = await same.line();
  expect(passed).toMatchObject({
    status: "pass",
    advisories: { current: 1, known: 1, fresh: [], baselined: true },
  });
  expect(passed?.reason).toBe(
    `1 known before this item, none introduced; Cargo.lock is unchanged since the base commit; advisory-db ${same.db.head12()}`,
  );
}, 60_000);

test(`${ITEM} AC-14: a project's audit.toml reaches neither run, and an item that ignores the advisory it adds still fails for it`, async () => {
  const h = harness({ ...CRATE_FILES, ".cargo/audit.toml": "[advisories]\nignore = []\n" });
  write(h.root, "Cargo.lock", `${LOCK}# ${NEW}\n`);
  write(h.root, ".cargo/audit.toml", `[advisories]\nignore = ["${NEW}"]\n`);
  expect(await h.line()).toMatchObject({ status: "fail", advisories: { fresh: [NEW] } });
  const calls = h.calls();
  expect(calls).toHaveLength(2);
  for (const call of calls) expect(call.names).toEqual(["Cargo.lock"]);
}, 60_000);

test(`${ITEM} AC-17: a judged line's reason ends with the database's commit, says when the lockfile is unchanged, and says when the base commit had no lockfile, every advisory then counting`, async () => {
  const added = harness({ "Cargo.toml": crate("app"), "src/lib.rs": "pub fn f() {}\n" });
  write(added.root, "Cargo.lock", `${LOCK}# ${OLD}\n`);
  const line = await added.line();
  expect(line).toMatchObject({
    status: "fail",
    advisories: { current: 1, known: 0, fresh: [OLD], baselined: true },
  });
  expect(line?.reason).toBe(
    `1 new: ${OLD}; Cargo.lock is not in the base commit; advisory-db ${added.db.head12()}`,
  );
  const clean = harness();
  clean.touch();
  const passed = await clean.line();
  expect(passed?.status).toBe("pass");
  expect(passed?.reason).toBe(
    `Cargo.lock is unchanged since the base commit; advisory-db ${clean.db.head12()}`,
  );
}, 60_000);

test(`${ITEM} AC-30: a run with no report is unavailable with the sentence of its cause and counts nothing, on the current side and on the base's, and an item with no base commit counts every advisory`, async () => {
  const exit2 = harness();
  write(exit2.root, "Cargo.lock", "# exit 2\n");
  const lockfile = await exit2.line();
  expect(lockfile).toMatchObject({ status: "unavailable", exit: 2 });
  expect(lockfile?.reason).toBe(
    `cargo-audit could not read Cargo.lock or write its report (exit 2, log: ${lockfile?.log}): update cargo-audit or regenerate the lockfile`,
  );
  expect(lockfile?.log).toMatch(/^logs\/deps-/);
  expect(lockfile?.advisories).toBeUndefined();

  const garbage = harness();
  write(garbage.root, "Cargo.lock", "# garbage\n");
  const noReport = await garbage.line();
  expect(noReport).toMatchObject({ status: "unavailable", exit: 1 });
  expect(noReport?.reason).toBe(
    `cargo-audit gave no report (log: ${noReport?.log}): run the gate again`,
  );
  expect(noReport?.advisories).toBeUndefined();

  const BASE =
    /^the base commit's Cargo\.lock could not be audited \(log: logs\/deps-base-_-\d+\.txt\): run the gate again$/;
  const badBase = harness({ ...CRATE_FILES, "Cargo.lock": "# garbage\n" });
  write(badBase.root, "Cargo.lock", `${LOCK}# ${OLD}\n`);
  const unbased = await badBase.line();
  expect(unbased?.status).toBe("unavailable");
  expect(unbased?.reason).toMatch(BASE);
  expect(unbased?.advisories).toBeUndefined();

  const slowBase = harness({ ...CRATE_FILES, "Cargo.lock": "# sleep\n" });
  write(slowBase.root, "Cargo.lock", `${LOCK}# ${OLD}\n`);
  for (const target of slowBase.profile.targets) target.timeoutMs = 1500;
  const timedOut = await slowBase.line();
  expect(timedOut?.status).toBe("unavailable");
  expect(timedOut?.reason).toMatch(BASE);
  expect(timedOut?.advisories).toBeUndefined();

  const noBase = harness();
  noBase.work.baseCommit = null;
  write(noBase.root, "Cargo.lock", `${LOCK}# ${OLD}\n`);
  const counted = await noBase.line();
  expect(counted).toMatchObject({
    status: "fail",
    advisories: { current: 1, known: 0, fresh: [OLD], baselined: false },
  });
  expect(counted?.reason).toBe(`1 new: ${OLD}; ${UNBASED}; advisory-db ${noBase.db.head12()}`);
}, 60_000);

test(`${ITEM} AC-32: each gate run clones the origin into a folder of its own and removes it, names the commit it judged with, is unavailable when the origin cannot be reached, and clears an old run's leftover`, async () => {
  const h = harness();
  h.touch();
  const first = await h.line();
  expect(first?.advisories?.note).toBe(
    `Cargo.lock is unchanged since the base commit; advisory-db ${h.db.head12()}`,
  );
  expect(h.runFolders()).toEqual([]);
  const before = h.db.head();
  write(h.db.root, "crates/x.md", "new advisory\n");
  git(h.db.root, "add", "-A");
  git(h.db.root, "commit", "-q", "-m", "more");
  expect(h.db.head()).not.toBe(before);
  h.touch();
  const second = await h.line();
  expect(second?.advisories?.note).toEndWith(`advisory-db ${h.db.head12()}`);
  expect(h.runFolders()).toEqual([]);
  // A run a killed engine left: removed once it is an hour old, left alone while young.
  // And never while the process that made it lives, however old: this test's own process stands for one.
  const others = join(h.paths.crewDir, "local", "audit-run", "other");
  const dead = "999999999-1";
  const live = `${process.pid}-1`;
  mkdirSync(join(others, dead, "advisory-db"), { recursive: true });
  mkdirSync(join(others, live), { recursive: true });
  mkdirSync(join(others, "999999998-2"), { recursive: true });
  const twoHoursAgo = new Date(Date.now() - 2 * 60 * 60 * 1000);
  for (const name of [dead, live]) utimesSync(join(others, name), twoHoursAgo, twoHoursAgo);
  // The origin is gone: no audit, whatever ran before.
  const made = h.calls().length;
  renameSync(h.db.root, `${h.db.root}-gone`);
  h.touch();
  const unreachable = await h.line();
  expect(unreachable).toMatchObject({ status: "unavailable", command: COMMAND });
  expect(unreachable?.reason).toMatch(FETCH);
  const dbLog = /\(log: (logs\/deps-db-\d+\.txt)\)/.exec(unreachable?.reason ?? "")?.[1] ?? "";
  expect(existsSync(join(workDir(h.paths, h.work.id), dbLog))).toBe(true);
  expect(h.calls()).toHaveLength(made);
  expect(h.runFolders()).toEqual([]);
  expect(readdirSync(others).sort()).toEqual(["999999998-2", live].sort());
}, 60_000);

test.skipIf(process.platform !== "darwin" || !existsSync("/usr/bin/sandbox-exec"))(
  `${ITEM} AC-33: where no command may write under .crew, the deps line is still judged, against a database under that .crew`,
  async () => {
    const h = harness({ ...CRATE_FILES, "Cargo.lock": `${LOCK}# ${OLD}\n` });
    h.touch();
    const crew = join(realpathSync(h.root), ".crew");
    confineRuns({
      binary: "/usr/bin/sandbox-exec",
      profile: `(version 1)(allow default)(deny file-write* (subpath "${crew}"))`,
    });
    try {
      expect(await h.line()).toMatchObject({
        status: "pass",
        advisories: { current: 1, known: 1, fresh: [] },
      });
    } finally {
      confineRuns(null);
    }
    const calls = h.calls();
    expect(calls).toHaveLength(2);
    for (const call of calls) {
      const db = resolve(call.cwd, call.args[call.args.indexOf("--db") + 1] ?? "");
      expect(db.startsWith(`${crew}/`)).toBe(true);
    }
  },
  60_000,
);

test(`${ITEM} AC-34: a clone past its bound is killed and the line is unavailable with no audit and no folder left; a gate run with two cargo lines clones once; a todo's gate clones once and judges its line`, async () => {
  const silent = Bun.listen({
    hostname: "127.0.0.1",
    port: 0,
    socket: { data() {}, open() {} },
  });
  try {
    const stalled = harness(CRATE_FILES, {
      origin: `http://127.0.0.1:${silent.port}/x.git`,
      boundMs: 1500,
    });
    stalled.touch();
    const started = Date.now();
    const line = await stalled.line();
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(line?.status).toBe("unavailable");
    expect(line?.reason).toMatch(FETCH);
    expect(stalled.calls()).toEqual([]);
    expect(stalled.runFolders()).toEqual([]);
  } finally {
    silent.stop(true);
  }
  const two = harness({
    "a/Cargo.toml": crate("a"),
    "a/Cargo.lock": LOCK,
    "b/Cargo.toml": crate("b"),
    "b/Cargo.lock": LOCK,
  });
  for (const name of ["a", "b"]) write(two.root, `${name}/Cargo.toml`, `${crate(name)}# touched\n`);
  const lines = await two.run();
  expect(lines.map((l) => [l.target, l.status])).toEqual([
    ["a", "pass"],
    ["b", "pass"],
  ]);
  const logs = () =>
    readdirSync(join(workDir(two.paths, two.work.id), "logs")).filter((n) =>
      n.startsWith("deps-db-"),
    );
  expect(logs()).toHaveLength(1);
  expect(lines[0]?.advisories?.note).toBe(lines[1]?.advisories?.note ?? "none");
  expect(lines[0]?.advisories?.note).toEndWith(`advisory-db ${two.db.head12()}`);
  // A todo's gate over one crate is a run of its own.
  const todo = harness();
  todo.touch();
  const gate = await runTaskGate(
    todo.paths,
    todo.work,
    todo.profile,
    DEFAULT_POLICY,
    ["Cargo.toml"],
    todo.env,
    todo.advisoryDb,
  );
  const dep = gate.runs.find((r) => r.gate === "deps");
  expect(dep).toMatchObject({ status: "pass", command: COMMAND });
  expect(
    readdirSync(join(workDir(todo.paths, todo.work.id), "logs")).filter((n) =>
      n.startsWith("deps-db-"),
    ),
  ).toHaveLength(1);
  expect(todo.runFolders()).toEqual([]);
}, 60_000);

test(`${ITEM} AC-29, AC-35: crew audit lists every advisory of a cargo target under the audit's own log name, and its row and the delivery report's row both name the database that judged the line`, async () => {
  const h = harness({ ...CRATE_FILES, "Cargo.lock": `${LOCK}# ${OLD}\n` });
  // Only the audit of dependencies runs: the crate's build and test commands are taken out.
  for (const target of h.profile.targets) {
    target.gates = {};
    target.unset = ["test"];
  }
  const audited = await runAudit(h.paths, h.work, h.profile, DEFAULT_POLICY, {
    env: h.env,
    advisoryDb: h.advisoryDb,
  });
  if (!("runs" in audited)) throw new Error("the audit did not run");
  const row = audited.runs.find((r) => r.gate === "deps");
  expect(row).toMatchObject({
    status: "fail",
    advisories: [OLD],
    log: "logs/audit-deps-root.txt",
  });
  expect(row?.reason).toBe(`1 advisory; no baseline on an audit; advisory-db ${h.db.head12()}`);
  expect(existsSync(join(workDir(h.paths, h.work.id), "logs", "audit-deps-root-db.txt"))).toBe(
    true,
  );
  expect(h.runFolders()).toEqual([]);
  // The delivery report prints the note after the count it already prints.
  const item = harness({ ...CRATE_FILES, "Cargo.lock": `${LOCK}# ${OLD}\n` });
  item.touch();
  const outcome = await runGates(item.paths, item.work, item.profile, DEFAULT_POLICY, {
    only: ["deps"],
    env: item.env,
    advisoryDb: item.advisoryDb,
  });
  const note = `Cargo.lock is unchanged since the base commit; advisory-db ${item.db.head12()}`;
  expect(renderReport(item.work, outcome.evidence, DEFAULT_POLICY)).toContain(
    `pass: 1 known before, none new; ${note}`,
  );
  // A line with no note, as every other tool's, is printed as before.
  for (const run of outcome.evidence.runs) if (run.advisories) delete run.advisories.note;
  const plain = renderReport(item.work, outcome.evidence, DEFAULT_POLICY);
  expect(plain).toContain("pass: 1 known before, none new");
  expect(plain).not.toContain(note);
  expect(plain).not.toContain(`advisory-db ${item.db.head12()}`);
}, 60_000);

test(`${ITEM} AC-26: the two decisions and the gate's page say how a Rust target is audited`, () => {
  const read = (rel: string) => readFileSync(join(import.meta.dir, "..", "..", "..", rel), "utf8");
  const adr6 = read("docs/adr/0006-gates-judge-the-item.md");
  const adr2 = read("docs/adr/0002-dependency-audit-on-dependency-changes.md");
  const gate = read("plugins/core/skills/crew/references/gate.md");
  for (const adr of [adr6, adr2]) {
    expect(adr).toContain("Note of 2026-12-16 (item `2026-12-16-001`)");
    expect(adr).toContain("cargo-audit");
  }
  for (const words of ["audit.toml", "unavailable", "--no-fetch --no-yanked"])
    expect(adr6).toContain(words);
  for (const words of ["Cargo.lock", "no route"]) expect(adr2).toContain(words);
  for (const words of ["cargo-audit", "audit.toml", "unavailable", "runs its gates again"])
    expect(gate).toContain(words);
});

test(`${ITEM} AC-39: a lockfile over 16 MB is not read, now or at the base commit, each with its own sentence and never reaching the tool, and an old run folder of a live process is left alone`, async () => {
  const LARGE =
    "Cargo.lock is larger than 16 MB and is not read: check that it is the lockfile cargo wrote";
  const huge = `${LOCK}${"# padding\n".repeat(Math.ceil((16 * 1024 * 1024) / 10) + 1)}`;
  expect(huge.length).toBeGreaterThan(16 * 1024 * 1024);
  const big = harness();
  write(big.root, "Cargo.lock", huge);
  const tool = withTool();
  expect(depsAuditCommand(targetOf(big.root), big.root, tool)).toEqual({ reason: LARGE });
  expect(deps(big.root, "standard", ["Cargo.lock"], tool)).toEqual([]);
  expect(leftOut(big.root, "standard", ["Cargo.lock"], tool)).toEqual([
    { target: ".", reason: LARGE },
  ]);
  expect(deps(big.root, "full", ["Cargo.lock"], tool)).toEqual(["."]);
  expect(await big.line()).toMatchObject({ status: "unavailable", reason: LARGE });
  expect(big.calls()).toEqual([]);
  // The base commit's lockfile over the cap: the tree's is read, the base's is not.
  const bigBase = harness({ ...CRATE_FILES, "Cargo.lock": huge });
  write(bigBase.root, "Cargo.lock", `${LOCK}# ${OLD}\n`);
  const line = await bigBase.line();
  expect(line).toMatchObject({
    status: "unavailable",
    reason:
      "the base commit's Cargo.lock is larger than 16 MB and is not read: run the gate again once the item's base holds the lockfile cargo wrote",
  });
  expect(line?.advisories).toBeUndefined();
  expect(bigBase.calls().map((c) => c.cwd.split("/").pop())).toEqual(["current"]);
  // A live process's run folder, however old, is no leftover.
  const h = harness();
  const others = join(h.paths.crewDir, "local", "audit-run", "other");
  const live = `${process.pid}-7`;
  mkdirSync(join(others, live), { recursive: true });
  const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
  utimesSync(join(others, live), old, old);
  h.touch();
  expect((await h.line())?.status).toBe("pass");
  expect(readdirSync(others)).toEqual([live]);
}, 60_000);
