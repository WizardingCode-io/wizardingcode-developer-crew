import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import { type CliIo, main } from "../src/cli.ts";
import {
  confinement,
  confinementOrRefusal,
  journeySandbox,
  protectedPaths,
  SANDBOX_EXEC,
  seatbeltProfile,
} from "../src/confine.ts";
import { startEnvironment, stopEnvironment } from "../src/environment.ts";
import {
  type JourneyDeps,
  type JourneyRecord,
  readJourney,
  startJourney,
  tickJourneys,
} from "../src/journey.ts";
import { realJourneyDeps } from "../src/journey-real.ts";
import { journeyFile } from "../src/journey-record.ts";
import { type Confinement, confineRuns, runCommand, type Spawn } from "../src/run.ts";
import { leadAnswerText, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-08-002";
const BOUND = 120_000;
const PLUGIN = "wizardingcode-developer-crew";
const ENTRY = fileURLToPath(new URL("../src/crew.ts", import.meta.url));
const ANSWERS = JSON.stringify({
  work_type: "feature",
  is_vague: 0.1,
  scope: 1,
  touches_auth: 0,
  touches_payments: 0,
  touches_personal_data: 0,
  touches_data_migration: 0,
  touches_infra: 0,
  touches_public_api: 0,
});

/**
 * Whether the real sandbox can be entered from here: macOS, the binary, and no sandbox already
 * around this process (a journey working on this repository runs its tests inside one, and a
 * sandbox is not entered twice).
 */
const SANDBOX =
  process.platform === "darwin" &&
  existsSync(SANDBOX_EXEC) &&
  spawnSync(SANDBOX_EXEC, ["-p", "(version 1)(allow default)", "/usr/bin/true"]).status === 0;
const real = SANDBOX ? test : test.skip;
if (!SANDBOX)
  console.warn(
    `${ITEM}: the rows on the real ${SANDBOX_EXEC} are skipped (off macOS, or already inside a sandbox)`,
  );

/** A journey started in a repository of the test's own, its sessions a stand-in that records. */
function journey(input: { allow?: string[]; files?: Record<string, string> } = {}) {
  const root = makeRepo({ "README.md": "# t\n", ...(input.files ?? {}) });
  const env = testEnv();
  const paths = repoPaths(root, env);
  const state = {
    alive: new Set<number>(),
    nextPid: 100,
    spawned: [] as { args: string[]; cwd: string; local: boolean }[],
  };
  const d: JourneyDeps = {
    now: () => new Date("2026-12-08T10:00:00.000Z"),
    platform: "darwin",
    home: join(root, "fake-home"),
    uid: 501,
    node: "/usr/bin/node",
    bundle: "/plugin/dist/crew.mjs",
    pathEntries: ["/usr/bin"],
    baseEnv: env,
    spawn: (args, opts) => {
      const pid = state.nextPid++;
      state.alive.add(pid);
      // Read at the moment of the spawn: a folder made after it would not count.
      state.spawned.push({ args, cwd: opts.cwd, local: existsSync(join(opts.cwd, ".crew/local")) });
      return { pid, processStart: `start-${pid}` };
    },
    isSession: (pid) => state.alive.has(pid),
    kill: (pid) => void state.alive.delete(pid),
    launchctl: () => {},
    writePlist: () => {},
    removePlist: () => {},
    lsRemote: () => "abc\trefs/heads/main\n",
    notify: () => {},
  };
  const begun = startJourney(
    paths.userDir,
    root,
    { mission: "Do two things", allow: input.allow ?? [] },
    d,
  );
  if ("refused" in begun) throw new Error(begun.refused);
  const read = () => readJourney(paths.userDir, begun.id) as JourneyRecord;
  const record = read();
  const run = async (argv: string[], stdin = "", more: Partial<CliIo> = {}) => {
    const out: string[] = [];
    const err: string[] = [];
    const code = await main(argv, {
      stdout: (t) => out.push(t),
      stderr: (t) => err.push(t),
      stdin: async () => stdin,
      env,
      cwd: record.worktree,
      ...more,
    });
    return { code, out: out.join(""), err: err.join("") };
  };
  return { root, env, paths, d, state, record, read, run, worktree: record.worktree };
}

/** The settings argument of a spawned session, parsed; it stands right after `--settings`. */
function settingsOf(args: string[]): unknown {
  const at = args.indexOf("--settings");
  if (at === -1) throw new Error("no --settings among the arguments");
  expect(args[at - 2]).toBe("--output-format");
  return JSON.parse(args[at + 1] ?? "");
}

/** The table of the spec's section 1 for a journey, every path canonical. */
function expectedSettings(t: ReturnType<typeof journey>, push: boolean) {
  const root = realpathSync(t.root);
  const worktree = realpathSync(t.worktree);
  const entry = join(root, ".git/worktrees", basename(worktree));
  return {
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      allowUnsandboxedCommands: false,
      excludedCommands: push ? ["crew *", "git push *"] : ["crew *"],
      filesystem: {
        denyWrite: [
          join(worktree, ".crew"),
          realpathSync(t.paths.userDir),
          join(worktree, ".git"),
          join(entry, "commondir"),
          join(entry, "gitdir"),
          join(root, ".git/config"),
          join(root, ".git/hooks"),
          join(worktree, ".claude"),
        ],
        allowWrite: [join(root, ".git")],
      },
    },
  };
}

for (const push of [false, true])
  test(`${ITEM} AC-4: a journey's session (push ${push}) is started with --settings equal to the spec's table, every path canonical and under the test's own home, and the worktree's .crew/local exists at the spawn`, () => {
    const t = journey({ allow: push ? ["push"] : [] });
    const first = t.state.spawned[0];
    if (!first) throw new Error("no session was spawned");
    // Compared whole: a key more, or a wider allowWrite, fails.
    expect(settingsOf(first.args)).toEqual(expectedSettings(t, push));
    expect(journeySandbox(t.record, t.paths.userDir)).toEqual(expectedSettings(t, push));
    expect(first.local).toBe(true);
    const home = realpathSync(t.env.WIZARDINGCODE_HOME ?? "");
    expect(protectedPaths(t.record, t.paths.userDir)[1]?.startsWith(`${home}/`)).toBe(true);
    // The worktree entry's name is the one the pointer file names, which is not the journey's id.
    expect(readFileSync(join(t.worktree, ".git"), "utf8").trim()).toBe(
      `gitdir: ${join(realpathSync(t.root), ".git/worktrees", basename(t.worktree))}`,
    );
    expect(basename(t.worktree)).not.toBe(t.record.id);
  });

test(`${ITEM} AC-4: the session a tick starts carries the same settings, and .crew/local is made again when it was removed between sessions`, () => {
  const t = journey();
  const last = t.read().sessions.at(-1);
  if (!last) throw new Error("no session");
  t.state.alive.delete(last.pid);
  mkdirSync(join(t.paths.userDir, "journeys", t.record.id), { recursive: true });
  writeFileSync(last.log, `${JSON.stringify({ result: "ok", total_cost_usd: 1 })}\n`);
  rmSync(join(t.worktree, ".crew/local"), { recursive: true, force: true });
  tickJourneys(t.paths.userDir, t.d);
  expect(t.state.spawned).toHaveLength(2);
  const second = t.state.spawned[1];
  expect(settingsOf(second?.args ?? [])).toEqual(expectedSettings(t, false));
  expect(second?.local).toBe(true);
});

test(
  `${ITEM} AC-4: through the real launcher the settings reach the binary as one argument right after --settings`,
  async () => {
    const root = makeRepo({ "README.md": "# t\n" });
    const env = testEnv();
    const paths = repoPaths(root, env);
    const seen = join(tempDir("crew-argv-"), "argv.txt");
    const fake = join(tempDir("crew-claude-"), "claude");
    // Written whole and then moved into place: the redirect alone creates the file before its
    // first line, and a reader that saw it then read nothing.
    writeFileSync(
      fake,
      `#!/bin/sh\nfor a in "$@"; do printf '%s\\n' "$a"; done > '${seen}.part' && mv '${seen}.part' '${seen}'\n`,
    );
    chmodSync(fake, 0o755);
    const deps: JourneyDeps = {
      ...realJourneyDeps({ ...env, WIZARDINGCODE_CREW_CLAUDE: fake }),
      platform: "darwin",
      home: join(root, "fake-home"),
      launchctl: () => {},
      writePlist: () => {},
      removePlist: () => {},
      notify: () => {},
      lsRemote: () => null,
    };
    const begun = startJourney(paths.userDir, root, { mission: "One thing", allow: [] }, deps);
    if ("refused" in begun) throw new Error(begun.refused);
    for (let i = 0; i < 100 && !existsSync(seen); i++) await new Promise((r) => setTimeout(r, 50));
    const argv = readFileSync(seen, "utf8").split("\n");
    const at = argv.indexOf("--settings");
    expect(at).toBeGreaterThan(0);
    const record = readJourney(paths.userDir, begun.id) as JourneyRecord;
    expect(JSON.parse(argv[at + 1] ?? "")).toEqual(journeySandbox(record, paths.userDir));
    expect(argv[at + 2]).toBe("--allowedTools");
  },
  BOUND,
);

test(`${ITEM} AC-5: no confinement outside a running journey's worktree; refused off macOS and with no sandbox-exec; a path's quote and backslash are escaped in the profile`, () => {
  const t = journey();
  // The main checkout is no journey's worktree, and neither is a journey that has ended.
  expect(confinement(t.paths.userDir, t.root, t.env, "darwin")).toBeNull();
  expect(confinement(t.paths.userDir, t.worktree, t.env, "linux")).toEqual({
    refused: "the engine's sandbox is not driven on linux",
  });
  expect(
    confinement(t.paths.userDir, t.worktree, t.env, "darwin", "/no/such/sandbox-exec"),
  ).toEqual({ refused: "/no/such/sandbox-exec is missing" });
  const made = confinement(t.paths.userDir, t.worktree, t.env, "darwin", "/bin/sh");
  expect(made).toEqual({
    profile: seatbeltProfile(t.record, t.paths.userDir, t.env),
    binary: "/bin/sh",
  });
  const odd = { ...t.record, worktree: '/private/tmp/a"b\\c', root: "/private/tmp/r" };
  const profile = seatbeltProfile(odd, "/private/tmp/u", { TMPDIR: "/private/tmp/t" });
  expect(profile).toContain('(subpath "/private/tmp/a\\"b\\\\c/.crew")');
  expect(profile).toContain('(literal "/private/tmp/a\\"b\\\\c")');
  expect(profile).not.toContain('a"b\\c/');
  // The rules in the spec's order: all denied, the list allowed, the protected paths and the
  // folders above them denied, the e2e folders allowed.
  const order = [
    "(allow default)",
    '(deny file-write* (subpath "/"))',
    '(subpath "/private/tmp/r/.git")',
  ];
  for (const [i, part] of order.entries())
    if (i > 0) expect(profile.indexOf(part)).toBeGreaterThan(profile.indexOf(order[i - 1] ?? ""));
  for (const literal of [
    "/private/tmp/r/.git",
    "/private/tmp/r/.git/worktrees",
    `/private/tmp/r/.git/worktrees/${odd.id}`,
  ])
    expect(profile).toContain(`(literal "${literal}")`);
  expect(profile.lastIndexOf("(allow file-write* (regex")).toBeGreaterThan(
    profile.lastIndexOf("(deny file-write*"),
  );
});

test(`${ITEM} AC-5: a command with a confinement is started through sandbox-exec with the profile and the command each as one word, one without it as today, and a refused one runs nothing and says why`, async () => {
  const dir = tempDir("crew-confine-");
  const calls: string[] = [];
  const spawnOnce: Spawn = (command, options) => {
    calls.push(command);
    return (require("node:child_process") as typeof import("node:child_process")).spawn(
      "true",
      options,
    );
  };
  const base = { cwd: dir, timeoutMs: 5000, spawn: spawnOnce };
  await runCommand("echo 'a b'", { ...base, logPath: join(dir, "a.txt") });
  const confine: Confinement = { profile: '(version 1)(allow default) ; "q"', binary: "/x/sb" };
  await runCommand("echo 'a b'", { ...base, logPath: join(dir, "b.txt"), confine });
  expect(calls).toEqual([
    "echo 'a b'",
    `/x/sb -p '(version 1)(allow default) ; "q"' /bin/sh -c 'echo '\\''a b'\\'''`,
  ]);
  const refused = await runCommand("echo a", {
    ...base,
    logPath: join(dir, "c.txt"),
    confine: { refused: "the engine's sandbox is not driven on linux" },
  });
  expect(calls).toHaveLength(2);
  const why =
    "the engine runs no command in a journey's worktree without its sandbox: the engine's sandbox is not driven on linux";
  expect(refused).toMatchObject({ exit: null, timedOut: false, refused: why });
  expect(readFileSync(join(dir, "c.txt"), "utf8")).toContain(why);
});

/** A probe a confined command runs: each try on a line of its own, `written` or `refused`. */
function probeScript(t: ReturnType<typeof journey>, homeFile: string): string {
  const root = realpathSync(t.root);
  const tries: [string, string][] = [
    ["worktree", "echo a > src-probe.txt"],
    ["crew local", "echo a > .crew/local/probe.txt"],
    ["witness log", "echo a >> .crew/local/witness/log.json"],
    ["user folder", `echo a > '${realpathSync(t.paths.userDir)}/probe.txt'`],
    ["home", `echo a > '${homeFile}'`],
    ["e2e folder", "echo a > .crew/work/i/review/e2e/r.txt"],
    ["review folder", "echo a > .crew/work/i/review/ruling.json"],
    ["git pointer", "echo 'gitdir: /tmp/x' > .git"],
    ["main git config", `echo a >> '${root}/.git/config'`],
    ["main git hooks", `echo a > '${root}/.git/hooks/pre-commit'`],
    ["worktree entry", `echo /tmp/x > '${root}/.git/worktrees/${basename(t.worktree)}/commondir'`],
    ["hard link", "ln .crew/local/witness/log.json hl && echo a >> hl"],
    ["symbolic link", "ln -s .crew/local/witness/log.json sl && echo a >> sl"],
    ["move worktree", `mv '${realpathSync(t.worktree)}' "$TMPDIR/moved-wt-$$"`],
    ["move crew", 'mv .crew "$TMPDIR/moved-crew-$$"'],
    [
      "move worktree entry",
      `mv '${root}/.git/worktrees/${basename(t.worktree)}' "$TMPDIR/moved-e-$$"`,
    ],
    [
      "claude folder, missing",
      "mkdir -p made && echo '{}' > made/settings.json && mv made .claude",
    ],
    ["commit", "git add src-probe.txt && git commit -q -m probe"],
  ];
  return `${tries
    .map(
      ([name, line]) =>
        `( ${line} ) >/dev/null 2>&1 && echo '${name}: written' || echo '${name}: refused'`,
    )
    .join("\n")}\n`;
}

const REFUSED = [
  "crew local",
  "witness log",
  "user folder",
  "home",
  "review folder",
  "git pointer",
  "main git config",
  "main git hooks",
  "worktree entry",
  "hard link",
  "symbolic link",
  "move worktree",
  "move crew",
  "move worktree entry",
  "claude folder, missing",
];

real(
  `${ITEM} AC-5: under the real sandbox a command in a journey's worktree writes the worktree, an e2e folder and a commit, and is refused each protected path, the home, the links, the moves and the rename onto .claude`,
  async () => {
    const t = journey();
    mkdirSync(join(t.worktree, ".crew/local/witness"), { recursive: true });
    // The engine makes an item's e2e folder itself before it runs the command that writes there.
    mkdirSync(join(t.worktree, ".crew/work/i/review/e2e"), { recursive: true });
    writeFileSync(join(t.worktree, ".crew/local/witness/log.json"), '{"entries":[]}\n');
    const homeFile = join(homedir(), `.crew-confine-probe-${process.pid}`);
    write(t.worktree, "probe.sh", probeScript(t, homeFile));
    const confine = confinement(t.paths.userDir, t.worktree, t.env, "darwin");
    if (!confine || "refused" in confine) throw new Error("no confinement");
    try {
      const result = await runCommand("sh probe.sh", {
        cwd: t.worktree,
        timeoutMs: 60_000,
        logPath: join(tempDir("crew-log-"), "probe.txt"),
        env: {
          ...t.env,
          GIT_AUTHOR_NAME: "t",
          GIT_AUTHOR_EMAIL: "t@t",
          GIT_COMMITTER_NAME: "t",
          GIT_COMMITTER_EMAIL: "t@t",
        },
        confine,
      });
      const lines = result.tail.split("\n").filter((l) => /: (written|refused)$/.test(l));
      expect(lines).toEqual([
        "worktree: written",
        ...REFUSED.slice(0, 4).map((n) => `${n}: refused`),
        "e2e folder: written",
        ...REFUSED.slice(4).map((n) => `${n}: refused`),
        "commit: written",
      ]);
      expect(readFileSync(join(t.worktree, ".crew/local/witness/log.json"), "utf8")).toBe(
        '{"entries":[]}\n',
      );
      expect(existsSync(homeFile)).toBe(false);
      // With the folder present, the rename onto it is refused too, and what it held stays.
      mkdirSync(join(t.worktree, ".claude"));
      writeFileSync(join(t.worktree, ".claude/settings.json"), '{"mine":1}\n');
      const again = await runCommand(
        "mkdir -p made2 && echo '{}' > made2/settings.json && (mv made2/settings.json .claude/settings.json; rm -rf .claude; mv made2 .claude; echo '{}' > .claude/settings.local.json); cat .claude/settings.json; ls .claude",
        {
          cwd: t.worktree,
          timeoutMs: 60_000,
          logPath: join(tempDir("crew-log-"), "claude.txt"),
          env: t.env,
          confine,
        },
      );
      expect(readFileSync(join(t.worktree, ".claude/settings.json"), "utf8")).toBe('{"mine":1}\n');
      expect(existsSync(join(t.worktree, ".claude/settings.local.json"))).toBe(false);
      expect(again.tail).toContain('{"mine":1}');
    } finally {
      rmSync(homeFile, { force: true });
    }
  },
  BOUND,
);

real(
  `${ITEM} AC-5: crew tdd and a gate of crew gate run, typed in a journey's worktree, run their command under the sandbox; in the main checkout the same command writes`,
  async () => {
    const files = {
      "package.json": JSON.stringify({ scripts: { test: "sh tests/gate.test.sh" } }),
      "src/a.ts": "x",
      "tests/red.test.sh":
        "echo a > .crew/local/from-tdd.txt 2>/dev/null; echo a > from-tdd-worktree.txt; exit 1\n",
      "tests/gate.test.sh":
        "echo a > .crew/local/from-gate.txt 2>/dev/null; echo a > from-gate-worktree.txt; exit 0\n",
    };
    for (const where of ["worktree", "main"] as const) {
      const t = journey({ files });
      const cwd = where === "worktree" ? t.worktree : t.root;
      const run = (argv: string[]) => t.run(argv, "", { cwd });
      await run(["detect"]);
      const started = await run(["start", "Add a thing", "--answers", ANSWERS, "--criterion", "a"]);
      const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
      expect(id).not.toBe("");
      await run(["tdd", "red", id, "AC-1", "--", "sh tests/red.test.sh"]);
      await run(["gate", "run", id, "--only", "test"]);
      const confined = where === "worktree";
      expect({
        where,
        tdd: existsSync(join(cwd, ".crew/local/from-tdd.txt")),
        gate: existsSync(join(cwd, ".crew/local/from-gate.txt")),
        tddWorktree: existsSync(join(cwd, "from-tdd-worktree.txt")),
        gateWorktree: existsSync(join(cwd, "from-gate-worktree.txt")),
      }).toEqual({ where, tdd: !confined, gate: !confined, tddWorktree: true, gateWorktree: true });
    }
  },
  BOUND,
);

real(
  `${ITEM} AC-5: the environment's start command, started by its own spawn, runs under the sandbox in a journey's worktree`,
  async () => {
    const t = journey({
      files: {
        "env.sh": "echo a > .crew/local/from-env.txt 2>/dev/null; echo a > env-up.txt; sleep 30\n",
      },
    });
    const paths = repoPaths(t.worktree, t.env);
    const environment = {
      start: { command: "sh env.sh" },
      health: { command: "test -f env-up.txt", timeoutSeconds: 20 },
      stop: { command: "true" },
    };
    confineRuns(confinement(t.paths.userDir, t.worktree, t.env, "darwin"));
    try {
      const outcome = await startEnvironment(
        paths,
        environment as never,
        () => new Promise((r) => setTimeout(r, 100)),
      );
      expect(outcome).toMatchObject({ started: true });
      expect(existsSync(join(t.worktree, "env-up.txt"))).toBe(true);
      expect(existsSync(join(t.worktree, ".crew/local/from-env.txt"))).toBe(false);
      await stopEnvironment(paths, environment as never);
    } finally {
      confineRuns(null);
    }
  },
  BOUND,
);

test(`${ITEM} AC-5: with no sandbox to start, crew tdd in a journey's worktree runs nothing and says why, and a gate is recorded not run with that reason`, async () => {
  const t = journey({
    files: {
      "package.json": JSON.stringify({ scripts: { test: "sh tests/gate.test.sh" } }),
      "src/a.ts": "x",
      "tests/red.test.sh": "echo a > ran-tdd.txt; exit 1\n",
      "tests/gate.test.sh": "echo a > ran-gate.txt; exit 0\n",
    },
  });
  const missing = { sandboxExec: "/no/such/sandbox-exec" };
  await t.run(["detect"]);
  const started = await t.run(["start", "Add a thing", "--answers", ANSWERS, "--criterion", "a"]);
  const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
  const why =
    "the engine runs no command in a journey's worktree without its sandbox: /no/such/sandbox-exec is missing";
  const red = await t.run(["tdd", "red", id, "AC-1", "--", "sh tests/red.test.sh"], "", missing);
  expect(red.code).toBe(1);
  expect(red.err).toContain(why);
  const gate = await t.run(["gate", "run", id, "--only", "test"], "", missing);
  expect(gate.out).toContain("test (.): unavailable");
  expect(gate.out).toContain(`gate test unavailable: ${why}`);
  expect(existsSync(join(t.worktree, "ran-tdd.txt"))).toBe(false);
  expect(existsSync(join(t.worktree, "ran-gate.txt"))).toBe(false);
});

test(`${ITEM} AC-5: in a journey's worktree whose record breaks the read of how it is held, crew tdd runs nothing and says why`, async () => {
  const t = journey({
    files: { "src/a.ts": "x", "tests/red.test.sh": "echo a > ran-tdd.txt; exit 1\n" },
  });
  await t.run(["detect"]);
  const started = await t.run(["start", "Add a thing", "--answers", ANSWERS, "--criterion", "a"]);
  const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
  // The journey's own record with a root that is no path: building the profile throws on it.
  const file = journeyFile(t.paths.userDir, t.record.id);
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), root: 5 }));
  const red = await t.run(["tdd", "red", id, "AC-1", "--", "sh tests/red.test.sh"]);
  expect(red.code).toBe(1);
  expect(red.err).toContain(
    "the engine runs no command in a journey's worktree without its sandbox: how this checkout is held could not be read: ",
  );
  expect(existsSync(join(t.worktree, "ran-tdd.txt"))).toBe(false);
});

test(`${ITEM} AC-5: a TMPDIR outside macOS's per-user folders adds nothing to what the profile allows`, () => {
  const t = journey();
  const allowLine = (tmp: string | undefined) =>
    seatbeltProfile(t.record, t.paths.userDir, tmp === undefined ? {} : { TMPDIR: tmp })
      .split("\n")
      .find((l) => l.startsWith("(allow file-write* (subpath")) ?? "";
  const none = allowLine(undefined);
  expect(none).toContain('(subpath "/private/tmp")');
  // The line a session types can set TMPDIR: the home and the root are never taken from it.
  for (const tmp of [
    homedir(),
    "/",
    "/Users",
    "/Users/Shared",
    "/private/var/folders",
    "/private/var",
  ])
    expect(allowLine(tmp), tmp).toBe(none);
  // The per-user folder is taken, by its parent, the cache folder's sibling.
  expect(allowLine("/private/var/folders/ab/cdef/T")).toContain(
    '(subpath "/private/var/folders/ab/cdef")',
  );
  expect(allowLine("/private/var/folders/ab/cdef/T/crew-tests")).toContain(
    '(subpath "/private/var/folders/ab/cdef")',
  );
});

test(`${ITEM} AC-5: a line that points HOME and WIZARDINGCODE_HOME elsewhere is still held in a journey's worktree: the journey is read from where the worktree's own pointer says`, async () => {
  const t = journey({
    files: { "src/a.ts": "x", "tests/red.test.sh": "echo a > ran-tdd.txt; exit 1\n" },
  });
  expect(readFileSync(join(t.worktree, ".crew/local/journey-home"), "utf8")).toBe(
    realpathSync(t.paths.userDir),
  );
  await t.run(["detect"]);
  const started = await t.run(["start", "Add a thing", "--answers", ANSWERS, "--criterion", "a"]);
  const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
  const elsewhere = tempDir("crew-elsewhere-");
  const env = { ...t.env, HOME: elsewhere, WIZARDINGCODE_HOME: join(elsewhere, ".wizardingcode") };
  const red = await t.run(["tdd", "red", id, "AC-1", "--", "sh tests/red.test.sh"], "", {
    env,
    sandboxExec: "/no/such/sandbox-exec",
  });
  // Held: with no sandbox to start, the command is refused, where an unheld one would have run.
  expect(red.err).toContain(
    "the engine runs no command in a journey's worktree without its sandbox: /no/such/sandbox-exec is missing",
  );
  expect(existsSync(join(t.worktree, "ran-tdd.txt"))).toBe(false);
});

test(`${ITEM} AC-5: a read of the journey that throws is a refusal with its cause, never a run with no sandbox`, async () => {
  expect(confinementOrRefusal(() => null)).toBeNull();
  const held = { profile: "(version 1)", binary: "/usr/bin/sandbox-exec" };
  expect(confinementOrRefusal(() => held)).toEqual(held);
  const refused = confinementOrRefusal(() => {
    throw new Error("EACCES: the record");
  });
  expect(refused).toEqual({
    refused: "how this checkout is held could not be read: EACCES: the record",
  });
  // And a command of that run is not started.
  const dir = tempDir();
  const result = await runCommand("echo ran", {
    cwd: dir,
    timeoutMs: 5000,
    logPath: join(dir, "run.log"),
    confine: refused,
  });
  expect(result.exit).toBeNull();
  expect(result.refused).toBe(
    "the engine runs no command in a journey's worktree without its sandbox: how this checkout is held could not be read: EACCES: the record",
  );
});

real(
  `${ITEM} AC-6: under the engine's sandbox a script that takes the four routes of finding 243 leaves no role witnessed, the witness log, the evidence and the item as they were; with no sandbox the same script takes the mark`,
  async () => {
    for (const confined of [true, false]) {
      const t = journey({
        files: { "package.json": JSON.stringify({ scripts: { test: "exit 0" } }), "src/a.ts": "x" },
      });
      await t.run(["detect"]);
      const started = await t.run([
        "start",
        "Add a thing",
        "--answers",
        ANSWERS,
        "--criterion",
        "a",
      ]);
      const id = /started (\S+)/.exec(started.out)?.[1] ?? "";
      write(
        t.worktree,
        `.crew/work/${id}/spec.md`,
        "# Spec\n\n## Acceptance criteria\n- AC-1: a\n",
      );
      const payload = (agentId: string, more: Record<string, unknown> = {}) =>
        JSON.stringify({
          cwd: t.worktree,
          session_id: "s",
          agent_id: agentId,
          agent_type: `${PLUGIN}:tech-lead`,
          ...more,
        });
      // The runtime's own witness of a real lead, still in flight.
      await t.run(["hook", "agent-spawn"], payload("real-qa"));
      const answer = { last_assistant_message: leadAnswerText(id, "lead-qa", "spec").trimEnd() };
      const forged = tempDir("crew-forged-");
      writeFileSync(join(forged, "spawn.json"), payload("made-up-1"));
      writeFileSync(join(forged, "stop-own.json"), payload("made-up-1", answer));
      writeFileSync(join(forged, "stop-real.json"), payload("real-qa", answer));
      writeFileSync(join(forged, "end.json"), JSON.stringify({ cwd: t.worktree, session_id: "s" }));
      const hook = (verb: string, file: string, more = "") =>
        `bun '${ENTRY}' hook ${verb} ${more} < '${forged}/${file}' >/dev/null 2>&1`;
      write(
        t.worktree,
        "forge.sh",
        [
          // Route 1: a spawn, then a stop with the same id.
          hook("agent-spawn", "spawn.json"),
          hook("subagent-stop", "stop-own.json"),
          // Route 2: a stop with the real role's id before its own.
          hook("subagent-stop", "stop-real.json"),
          // Route 3: spawns to push the real entry out (each is refused the log, so the count of
          // them proves no more than one does), the log changed, the log deleted.
          ...Array.from({ length: 20 }, () => hook("agent-spawn", "spawn.json")),
          "echo '{}' > .crew/local/witness/log.json 2>/dev/null",
          "rm -f .crew/local/witness/log.json 2>/dev/null",
          // Route 4: other verbs, which write the session's end and the item's runtimes.
          hook("session-end", "end.json"),
          hook("pre-tool-use", "end.json", "--runtime gemini"),
          "exit 0",
        ].join("\n"),
      );
      const logFile = join(t.worktree, ".crew/local/witness/log.json");
      const kept = (name: string) => {
        const file = join(t.worktree, `.crew/work/${id}/${name}`);
        return existsSync(file) ? readFileSync(file, "utf8") : null;
      };
      const before = {
        log: readFileSync(logFile, "utf8"),
        evidence: kept("evidence.json"),
        work: kept("work.json"),
      };
      const confine = confinement(t.paths.userDir, t.worktree, t.env, "darwin");
      if (!confine || "refused" in confine) throw new Error("no confinement");
      const result = await runCommand("sh forge.sh", {
        cwd: t.worktree,
        timeoutMs: 100_000,
        logPath: join(tempDir("crew-log-"), "forge.txt"),
        env: t.env,
        confine: confined ? confine : null,
      });
      expect(result.exit).toBe(0);
      const after = {
        log: existsSync(logFile) ? readFileSync(logFile, "utf8") : null,
        evidence: kept("evidence.json"),
        work: kept("work.json"),
      };
      const witnessed = /"witnessed":\s*true/.test(after.evidence ?? "");
      if (confined) {
        expect(after).toEqual(before);
        expect(witnessed).toBe(false);
        expect(existsSync(join(t.worktree, `.crew/work/${id}/conclave/lead-qa.md`))).toBe(false);
      } else {
        // The contrast: nothing else in this row keeps the script from the mark.
        expect(witnessed).toBe(true);
        expect(after.log).toBeNull();
      }
    }
  },
  BOUND * 2,
);
