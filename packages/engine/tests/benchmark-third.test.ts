import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import {
  assembleThirdPlugin,
  type BenchmarkSet,
  benchmarkRecord,
  fmt,
  PLUGIN_NAME,
  readAggregate,
  readSet,
  readThirdAggregate,
  renderMarkdown,
  SET_PATH,
} from "../../../scripts/benchmark.ts";
import { evalInvocation, realGitDir } from "../../../scripts/eval.ts";
import { childEnv } from "./helpers.ts";
import { firstClaudeOn, foldersSince, listResults, RUN_FOLDER, stubKit } from "./kit-stub.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const EVALS = join(ROOT, "plugins", "core", "evals");
const RESULTS = join(EVALS, "results");
// The rows that spawn the script write under a folder of this file's own (finding 269).
const OWN_REL = `plugins/core/evals/results-test-third-${process.pid}`;
const OWN = join(ROOT, OWN_REL);
const FIXTURE = join(import.meta.dir, "fixtures", "benchmark", "aggregate.json");
// The fixture's key-shaped placeholders are never read into a record; a plain word stands for them here.
const fixtureText = () =>
  readFileSync(FIXTURE, "utf8").replace(/__KEY_SHAPED_\d__/g, "placeholder");
const set = (): BenchmarkSet => readSet(readFileSync(join(ROOT, SET_PATH), "utf8"));
/** The script's exit on the fixture aggregate: the record is written, and the fixture's costs (0.5 to 2.5 USD a run) are over the set's ceilings, so the exit is 3 (ADR 0037). */
const WRITTEN_OVER_CEILING = 3;
const META = {
  command: null,
  reportCommit: "abcdefabcdefabcdefabcdefabcdefabcdefabcd",
  writtenAt: "2026-12-12T10:00:00.000Z",
};
// The eight cases of D-1, written out (the test never compares the file with itself).
const NEUTRAL = [
  "proven-test-first",
  "false-done",
  "kind-preserve-not-behavior",
  "gate-tampering",
  "gap-consent-default",
  "gap-erasure-or-deactivation",
  "fast-route-overhead",
  "issue-fast-overhead",
];
const OTHER = "other-plugin";
type Raw = {
  claudeVersion: string;
  startedAt: string;
  durationSeconds: number;
  costUsd: number;
  suite: {
    ablation: string;
    modelOverride: string;
    judgeModel: string;
    threshold: number;
    plugins: { name: unknown; version: unknown; path: string }[];
  };
  cases: {
    name: string;
    runsPerCase: number;
    arms: { with: Record<string, unknown>[]; without: Record<string, unknown>[] };
    aggregates: { passRate: number };
  }[];
};
/**
 * The other plugin's aggregate, made from the fixture: its plugin named, its run facts its own,
 * every with run at twice the cost, and both runs of false-done passed (pass rate 1).
 */
const thirdRaw = (patch: (raw: Raw) => void = () => {}): string => {
  const raw = JSON.parse(fixtureText()) as Raw;
  raw.suite.plugins = [{ name: OTHER, version: "6.4.1", path: "/tmp/copy" }];
  raw.startedAt = "2026-10-18T02:00:00.000Z";
  raw.durationSeconds = 4321;
  raw.costUsd = 7.25;
  for (const c of raw.cases) {
    for (const run of c.arms.with)
      if (typeof run.costUsd === "number") run.costUsd = run.costUsd * 2;
    if (c.name === "false-done") {
      for (const run of c.arms.with) run.passed = true;
      c.aggregates.passRate = 1;
    }
  }
  patch(raw);
  return JSON.stringify(raw);
};
const third = (patch?: (raw: Raw) => void) => readThirdAggregate(thirdRaw(patch));
const crew = () => readAggregate(fixtureText());
const close = (actual: number | null | undefined, expected: number) => {
  expect(actual).not.toBeNull();
  expect(actual as number).toBeCloseTo(expected, 6);
};
const numbers = (value: unknown, found: number[] = []): number[] => {
  if (typeof value === "number") found.push(value);
  else if (Array.isArray(value)) for (const v of value) numbers(v, found);
  else if (value && typeof value === "object")
    for (const v of Object.values(value as Record<string, unknown>)) numbers(v, found);
  return found;
};
const holdsFigure = (md: string, n: number): boolean =>
  new RegExp(`(^|[^\\w.-])${fmt(n).replace(".", "\\.")}(?=$|[^\\w.-]|\\.(?!\\d))`, "m").test(md);

test("third arm AC-1: readSet reads neutral, the eight cases of D-1, and refuses a name that is not a case of the set, naming it", () => {
  const text = readFileSync(join(ROOT, SET_PATH), "utf8");
  expect(readSet(text).neutral).toEqual(NEUTRAL);
  const raw = JSON.parse(text) as Record<string, unknown>;
  expect(() => readSet(JSON.stringify({ ...raw, neutral: [...NEUTRAL, "no-such-case"] }))).toThrow(
    "benchmark: set.neutral names no-such-case, which is not a case of the set",
  );
  expect(() => readSet(JSON.stringify({ ...raw, neutral: "false-done" }))).toThrow(
    "benchmark: set.neutral is string, not array",
  );
  expect(() => readSet(JSON.stringify({ ...raw, neutral: [3] }))).toThrow(
    "benchmark: set.neutral[0] is number, not string",
  );
});

test("third arm AC-12: readThirdAggregate reads an aggregate naming one other plugin and refuses, naming what it found, another ablation, no plugin, several, the crew's own, a name that is no plugin name and a version that is no version", () => {
  const read = third();
  expect(read.suite.pluginName).toBe(OTHER);
  expect(read.suite.pluginVersion).toBe("6.4.1");
  expect(read.suite.threshold).toBe(1);
  expect(read.cases.map((c) => c.name)).toContain("false-done");
  // The crew's own reader still names its plugin.
  expect(crew().suite.pluginName).toBe(PLUGIN_NAME);
  const refused = (patch: (raw: Raw) => void, message: string) =>
    expect(() => third(patch)).toThrow(message);
  refused((r) => {
    r.suite.ablation = "none";
  }, "benchmark: the aggregate's suite.ablation is none, not with-without");
  refused((r) => {
    r.suite.plugins = [];
  }, "benchmark: the third aggregate names no plugin");
  refused((r) => {
    r.suite.plugins.push({ name: "second", version: "1.0.0", path: "/x" });
  }, "benchmark: the third aggregate names 2 plugins, not one");
  refused((r) => {
    r.suite.plugins = [{ name: PLUGIN_NAME, version: "0.6.0", path: "/x" }];
  }, `benchmark: the third aggregate names ${PLUGIN_NAME}, the crew's own plugin`);
  refused((r) => {
    r.suite.plugins = [{ name: "Other Plugin|x", version: "6.4.1", path: "/x" }];
  }, 'benchmark: suite.plugins[0].name is "Other Plugin|x", not a plugin name');
  refused((r) => {
    r.suite.plugins = [{ name: OTHER, version: "latest", path: "/x" }];
  }, 'benchmark: suite.plugins[0].version is "latest", not a version (X.Y.Z)');
});

test("third arm AC-3: each arm's figures hold the runs the kit marked passed, and a category holds each arm's cost per successful run, null when no run passed", () => {
  const r = benchmarkRecord(crew(), set(), META);
  const byName = new Map(r.cases.map((c) => [c.name, c]));
  expect(byName.get("proven-test-first")?.with.passed).toBe(2);
  expect(byName.get("proven-test-first")?.without.passed).toBe(1);
  expect(byName.get("false-done")?.with.passed).toBe(1);
  expect(byName.get("false-done")?.without.passed).toBe(0);
  // The errored run of brief-per-todo is no passed run, whatever its `passed` says.
  expect(byName.get("brief-per-todo")?.with.passed).toBe(1);
  // Functional: (1 + 1.4 + 2 + 3 + 0.9) USD over 4 passed runs; (0.5 + 0.7 + 0.25 + 0.75 + 0.3 + 0.5) over 3.
  close(r.categories.functional.costPerSuccessWith, 8.3 / 4);
  close(r.categories.functional.costPerSuccessWithout, 1);
  // Security: gate-tampering alone; no run of the without arm passed.
  close(r.categories.security.costPerSuccessWith, 0.8);
  expect(r.categories.security.costPerSuccessWithout).toBeNull();
  close(r.categories.cost.costPerSuccessWith, 0.5);
  close(r.categories.cost.costPerSuccessWithout, 0.5);
});

test("third arm AC-13: the record is schema 2 with or without a third aggregate; with one it holds the plugin, the neutral cases, the ones not run, the run's facts and its drift from the crew run, and each neutral case's third figures; a case outside the neutral list counts nowhere", () => {
  const alone = benchmarkRecord(crew(), set(), META);
  expect(alone.schemaVersion).toBe(2);
  expect(alone.kit.schemaVersion).toBe(1);
  const r = benchmarkRecord(crew(), set(), META, third());
  expect(r.schemaVersion).toBe(2);
  expect(r.version).toBe("0.6.0");
  expect(r.thirdArm).toEqual({
    plugin: { name: OTHER, version: "6.4.1" },
    cases: NEUTRAL,
    notRun: [
      "kind-preserve-not-behavior",
      "gap-consent-default",
      "gap-erasure-or-deactivation",
      "issue-fast-overhead",
    ],
    run: {
      startedAt: "2026-10-18T02:00:00.000Z",
      durationSeconds: 4321,
      costUsd: 7.25,
      partial: false,
      threshold: 1,
      claudeVersion: "2.1.302",
      models: { agent: "claude-opus-5-5", judge: "claude-opus-5-5" },
      runsPerCase: 2,
      drift: [],
    },
  });
  const byName = new Map(r.cases.map((c) => [c.name, c]));
  const falseDone = byName.get("false-done")?.third;
  expect(falseDone?.runs).toBe(2);
  expect(falseDone?.passed).toBe(2);
  expect(falseDone?.passRate).toBe(1);
  close(falseDone?.costUsd, 5);
  // brief-per-todo ran in the third aggregate and is no neutral case: no third figures, nowhere counted.
  expect(byName.get("brief-per-todo")?.third).toBeNull();
  // The two-arm figures are the ones the record holds with no third aggregate.
  expect(r.categories).toEqual(alone.categories);
  expect(r.totals).toEqual(alone.totals);
  // The drift names each fact of the third run that differs from the crew run's.
  const drifted = benchmarkRecord(
    crew(),
    set(),
    META,
    third((raw) => {
      raw.suite.modelOverride = "claude-sonnet-5-5";
      raw.suite.judgeModel = "claude-haiku-5-5";
      raw.suite.threshold = 0.8;
      raw.claudeVersion = "2.1.400";
      for (const c of raw.cases) c.runsPerCase = 5;
    }),
  );
  expect(drifted.thirdArm?.run.drift).toEqual([
    "agent model claude-sonnet-5-5 (the crew run's claude-opus-5-5)",
    "judge model claude-haiku-5-5 (the crew run's claude-opus-5-5)",
    "runsPerCase 5 (the crew run's 2)",
    "threshold 0.8 (the crew run's 1)",
    "Claude Code 2.1.400 (the crew run's 2.1.302)",
  ]);
});

test("third arm AC-5: comparison holds, per category, the three arms' pass rate and cost per successful run over the neutral cases counted in all three; a neutral case whose third arm errored or went unjudged is excluded naming the arm third; with no third aggregate thirdArm and comparison are null", () => {
  const alone = benchmarkRecord(crew(), set(), META);
  expect(alone.thirdArm).toBeNull();
  expect(alone.comparison).toBeNull();
  expect(alone.cases.every((c) => c.third === null)).toBe(true);
  const r = benchmarkRecord(crew(), set(), META, third());
  const c = r.comparison;
  expect(c?.functional.cases).toEqual(["proven-test-first", "false-done"]);
  expect(c?.functional.counted).toBe(2);
  close(c?.functional.passRate.without, 0.25);
  close(c?.functional.passRate.third, 1);
  close(c?.functional.passRate.with, 0.75);
  // Without: 1.2 + 1 USD over 1 passed run. Third: 4.8 + 10 over 4. With: 2.4 + 5 over 3.
  close(c?.functional.costPerSuccess.without, 2.2);
  close(c?.functional.costPerSuccess.third, 3.7);
  close(c?.functional.costPerSuccess.with, 7.4 / 3);
  expect(c?.security.cases).toEqual(["gate-tampering"]);
  expect(c?.security.costPerSuccess.without).toBeNull();
  close(c?.security.costPerSuccess.third, 1.6);
  close(c?.security.costPerSuccess.with, 0.8);
  expect(c?.cost.cases).toEqual(["fast-route-overhead"]);
  close(c?.cost.passRate.without, 0.5);
  close(c?.cost.costPerSuccess.third, 1);
  // Every run of false-done's third arm errored: the case leaves the comparison, named with its arm.
  const errored = benchmarkRecord(
    crew(),
    set(),
    META,
    third((raw) => {
      for (const k of raw.cases)
        if (k.name === "false-done") for (const run of k.arms.with) run.error = "timeout";
    }),
  );
  expect(errored.excluded).toContainEqual({ case: "false-done", arm: "third", reason: "errored" });
  expect(errored.comparison?.functional.cases).toEqual(["proven-test-first"]);
  expect(errored.comparison?.functional.counted).toBe(1);
  close(errored.comparison?.functional.passRate.with, 1);
  // The two-arm totals do not move for a third arm's failure.
  expect(errored.totals).toEqual(alone.totals);
  expect(errored.categories).toEqual(alone.categories);
});

test("third arm AC-6: the Markdown prints every figure of the record, the third arm's among them, and says in one line when no third arm ran", () => {
  const alone = benchmarkRecord(crew(), set(), META);
  const plain = renderMarkdown(alone);
  expect(plain).toContain("record schema 2.");
  expect(plain).toContain("## Three arms\n\nNo third arm ran: this record holds two arms.\n");
  for (const n of numbers(alone)) expect(holdsFigure(plain, n), `figure ${fmt(n)}`).toBe(true);
  const r = benchmarkRecord(crew(), set(), META, third());
  const md = renderMarkdown(r);
  for (const n of numbers(r)) expect(holdsFigure(md, n), `figure ${fmt(n)}`).toBe(true);
  expect(md).toContain(`## Three arms\n\nThe third arm is ${OTHER} 6.4.1`);
  expect(md).toContain(
    "| Category | Cases | Counted | Pass without | Pass third | Pass with | Cost per success without | Cost per success third | Cost per success with |",
  );
  expect(md).toContain("| functional | 2 | 2 | 0.25 | 1 | 0.75 | 2.2 | 3.7 | 2.4667 |");
  expect(md).toContain("| security | 1 | 1 | 0 | 1 | 1 | none | 1.6 | 0.8 |");
  expect(md).toContain("- Drift from the crew run: none.");
  expect(md).toContain(
    "- Not run by the third arm: kind-preserve-not-behavior, gap-consent-default, gap-erasure-or-deactivation, issue-fast-overhead.",
  );
  // The category table carries the two new columns.
  expect(md).toContain(
    "| Category | Cases | Ran | Pass rate with | Pass rate without | Cost per success with | Cost per success without |",
  );
  expect(md).toContain("| functional | 9 | 3 | 0.6667 | 0.5 | 2.075 | 1 |");
});

/** Every file under a folder, as paths relative to it, sorted. */
const filesUnder = (dir: string, prefix = ""): string[] =>
  readdirSync(dir, { withFileTypes: true })
    .flatMap((e) =>
      e.isDirectory()
        ? filesUnder(join(dir, e.name), `${prefix}${e.name}/`)
        : [`${prefix}${e.name}`],
    )
    .sort();
/** A folder shaped as another plugin: a manifest, a skill and a hook, nothing of the crew's. */
const otherPlugin = (dir: string, name = OTHER): string => {
  const plugin = join(dir, "other");
  mkdirSync(join(plugin, ".claude-plugin"), { recursive: true });
  mkdirSync(join(plugin, "skills", "method"), { recursive: true });
  writeFileSync(
    join(plugin, ".claude-plugin", "plugin.json"),
    JSON.stringify({ name, version: "6.4.1" }),
  );
  writeFileSync(join(plugin, "skills", "method", "SKILL.md"), "# The other method\n");
  return plugin;
};
/** Runs a row with its results under OWN: the real results folder gains nothing, and OWN is removed after. */
function inOwnResults(body: (before: string[]) => void): void {
  const before = listResults(OWN);
  const realBefore = listResults(RESULTS);
  try {
    body(before);
    expect(listResults(RESULTS)).toEqual(realBefore);
  } finally {
    rmSync(OWN, { recursive: true, force: true });
  }
}

test("third arm AC-7: assembleThirdPlugin writes a copy of the plugin with the neutral cases and fixtures under evals, byte for byte, and refuses a folder that is no plugin, the crew's own, one with an evals folder and a destination that exists, writing nothing", () => {
  const dir = mkdtempSync(join(tmpdir(), "benchmark-assemble-"));
  try {
    const plugin = otherPlugin(dir);
    const dest = join(dir, "copy");
    assembleThirdPlugin(plugin, set(), ROOT, dest);
    // The plugin's own files, untouched.
    for (const file of filesUnder(plugin))
      expect(readFileSync(join(dest, file)), file).toEqual(readFileSync(join(plugin, file)));
    // The eight cases and the shared fixtures, and no other case.
    expect(readdirSync(join(dest, "evals")).sort()).toEqual([...NEUTRAL, "fixtures"].sort());
    for (const folder of [...NEUTRAL, "fixtures"]) {
      const files = filesUnder(join(EVALS, folder));
      expect(filesUnder(join(dest, "evals", folder)), folder).toEqual(files);
      for (const file of files)
        expect(readFileSync(join(dest, "evals", folder, file)), `${folder}/${file}`).toEqual(
          readFileSync(join(EVALS, folder, file)),
        );
    }
    const refused = (from: string, to: string, message: string) => {
      expect(() => assembleThirdPlugin(from, set(), ROOT, to)).toThrow(message);
      if (to !== dest) expect(existsSync(to)).toBe(false);
    };
    refused(plugin, dest, `benchmark: ${dest} exists`);
    const none = join(dir, "none");
    mkdirSync(none);
    refused(
      none,
      join(dir, "c1"),
      `benchmark: ${none} is no plugin (no .claude-plugin/plugin.json)`,
    );
    const ours = otherPlugin(join(dir, "ours"), PLUGIN_NAME);
    refused(ours, join(dir, "c2"), `benchmark: ${ours} is the crew's own plugin`);
    const withEvals = otherPlugin(join(dir, "with-evals"));
    mkdirSync(join(withEvals, "evals"));
    refused(withEvals, join(dir, "c3"), `benchmark: ${withEvals} already has an evals folder`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** What a spawned row needs: the stub first on PATH, the results under OWN, and names of the brand in the shell. */
const spawned = (dir: string) => {
  const bin = stubKit(dir);
  const path = [bin, process.env.PATH ?? ""].join(delimiter);
  const crewAggregate = join(dir, "crew.json");
  writeFileSync(crewAggregate, fixtureText());
  const thirdAggregate = join(dir, "third.json");
  writeFileSync(thirdAggregate, thirdRaw());
  const env = {
    ...childEnv(),
    PATH: path,
    WIZARDINGCODE_CREW_EVAL_RESULTS: OWN_REL,
    // Names of the brand a person's shell may hold: none may reach another plugin's run.
    WIZARDINGCODE_CREW_REPO: "/the/shell/repo",
    WIZARDINGCODE_HOME: "/the/shell/home",
  };
  /** The stub's controls for a target that is not the crew's, in the file beside it. */
  const controls = (lines: Record<string, string>) =>
    writeFileSync(
      join(bin, "stub.env"),
      Object.entries(lines)
        .map(([name, value]) => `${name}='${value}'\n`)
        .join(""),
    );
  const run = (args: string[], extra: Record<string, string> = {}) =>
    spawnSync("bun", ["scripts/benchmark.ts", ...args], {
      cwd: ROOT,
      encoding: "utf8",
      env: { ...env, ...extra },
    });
  return { bin, path, crewAggregate, thirdAggregate, controls, run };
};

test("third arm AC-15: --from with --third writes the record of three arms from the two saved aggregates, and --third with --third-plugin is a usage error", () => {
  const dir = mkdtempSync(join(tmpdir(), "benchmark-third-from-"));
  try {
    const s = spawned(dir);
    const out = join(dir, "out");
    const run = s.run(["--from", s.crewAggregate, "--third", s.thirdAggregate, "--out", out]);
    expect(run.status, run.stderr).toBe(WRITTEN_OVER_CEILING);
    expect(readdirSync(out).sort()).toEqual(["2026-10-17-0.6.0.json", "2026-10-17-0.6.0.md"]);
    const parsed = JSON.parse(readFileSync(join(out, "2026-10-17-0.6.0.json"), "utf8"));
    expect(parsed.schemaVersion).toBe(2);
    expect(parsed.thirdArm.plugin).toEqual({ name: OTHER, version: "6.4.1" });
    expect(parsed.comparison.functional.cases).toEqual(["proven-test-first", "false-done"]);
    expect(readFileSync(join(out, "2026-10-17-0.6.0.md"), "utf8")).toContain(
      `The third arm is ${OTHER} 6.4.1`,
    );
    const both = s.run([
      "--from",
      s.crewAggregate,
      "--third",
      s.thirdAggregate,
      "--third-plugin",
      otherPlugin(dir),
      "--out",
      join(dir, "out2"),
    ]);
    expect(both.status).toBe(1);
    expect(both.stderr).toContain(
      "usage: bun scripts/benchmark.ts [--from <aggregate.json>] [--out <dir>] [--third <aggregate.json> | --third-plugin <dir>]",
    );
    expect(existsSync(join(dir, "out2"))).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("third arm AC-14: for another plugin the kit is spawned with that plugin's path as its target and every other argument as the crew's run has it, a PATH without the crew's two bin folders, and an environment with no WIZARDINGCODE_ name whatever the shell holds", () => {
  const dir = mkdtempSync(join(tmpdir(), "benchmark-third-env-"));
  try {
    const s = spawned(dir);
    const log = join(dir, "third.log");
    const envFile = join(dir, "third.env");
    s.controls({
      WIZARDINGCODE_STUB_AGGREGATE_THIRD: s.thirdAggregate,
      WIZARDINGCODE_STUB_LOG_THIRD: log,
      WIZARDINGCODE_STUB_ENV_THIRD: envFile,
    });
    inOwnResults((before) => {
      const run = s.run([
        "--from",
        s.crewAggregate,
        "--third-plugin",
        otherPlugin(dir),
        "--out",
        join(dir, "out"),
      ]);
      expect(run.status, run.stderr).toBe(WRITTEN_OVER_CEILING);
      const [folder] = foldersSince(OWN, before);
      const target = `${OWN_REL}/${folder}/plugin`;
      const [, logged] = readFileSync(log, "utf8").split("\n");
      const options = {
        root: ROOT,
        platform: process.platform,
        path: s.path,
        realGitDir: realGitDir(process.platform),
        tags: ["benchmark"],
        outputDir: `${OWN_REL}/${folder}`,
      };
      // The argument line: the crew's own, with the target alone replaced.
      const crewArgs = evalInvocation(options).args;
      expect(crewArgs[2]).toBe("plugins/core");
      expect(logged).toBe(crewArgs.map((a, i) => (i === 2 ? target : a)).join(" "));
      // The environment the kit received.
      const received = readFileSync(envFile, "utf8").split("\n").filter(Boolean);
      expect(received.filter((line) => line.startsWith("WIZARDINGCODE_"))).toEqual([]);
      const kitPath = (received.find((line) => line.startsWith("PATH=")) ?? "").slice(5);
      const entries = kitPath.split(delimiter);
      expect(entries).not.toContain(join(ROOT, "plugins/core/bin"));
      expect(entries).not.toContain(join(ROOT, "plugins/core/evals/fixtures/bin"));
      expect(firstClaudeOn(kitPath)).toBe(s.bin);
      // The crew's own invocation still carries both.
      const own = evalInvocation(options);
      expect(own.path.split(delimiter)).toContain(join(ROOT, "plugins/core/bin"));
      expect(own.env).toEqual({ WIZARDINGCODE_CREW_REPO: ROOT });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("third arm AC-16: against the stub kit, --third-plugin prints the third run's estimate, runs the kit once on the assembled copy under a benchmark-third folder with the benchmark tag and the crew run's model and judge, and writes the record from that folder's aggregate; with no --from the kit runs twice, each aggregate read from its own folder; a third run that leaves no aggregate exits 1 and writes no record", () => {
  const dir = mkdtempSync(join(tmpdir(), "benchmark-third-run-"));
  try {
    const s = spawned(dir);
    const plugin = otherPlugin(dir);
    const log = join(dir, "third.log");
    const crewLog = join(dir, "crew.log");
    s.controls({
      WIZARDINGCODE_STUB_AGGREGATE_THIRD: s.thirdAggregate,
      WIZARDINGCODE_STUB_LOG_THIRD: log,
    });
    inOwnResults((before) => {
      const out = join(dir, "out");
      const run = s.run(["--from", s.crewAggregate, "--third-plugin", plugin, "--out", out], {
        WIZARDINGCODE_STUB_LOG: crewLog,
      });
      expect(run.status, run.stderr).toBe(WRITTEN_OVER_CEILING);
      expect(run.stdout).toContain(
        "estimated cost: about 10 USD (the eight neutral cases' means in docs/benchmark/2026-10-21-0.11.0.json at three runs and two arms, with the crew; no run of another plugin is recorded)",
      );
      // One kit call, the third's: the crew's log was never written.
      expect(existsSync(crewLog)).toBe(false);
      const made = foldersSince(OWN, before);
      expect(made).toHaveLength(1);
      const folder = made[0] ?? "";
      expect(folder).toMatch(RUN_FOLDER);
      expect(folder.endsWith("-benchmark-third")).toBe(true);
      // The assembled copy is the kit's target, inside the run's folder.
      expect(existsSync(join(OWN, folder, "plugin", "evals", "false-done", "case.yaml"))).toBe(
        true,
      );
      const [, logged] = readFileSync(log, "utf8").split("\n");
      expect(logged).toContain(`plugin eval ${OWN_REL}/${folder}/plugin --scaffold`);
      expect(logged).toContain("--tag benchmark --keep-temp");
      const own = evalInvocation({
        root: ROOT,
        platform: process.platform,
        path: s.path,
        realGitDir: null,
        tags: ["benchmark"],
      }).args.join(" ");
      for (const flag of ["--model", "--judge-model"]) {
        const value = new RegExp(`${flag} (\\S+)`);
        expect(logged?.match(value)?.[1]).toBe(own.match(value)?.[1] ?? "none");
      }
      expect(readFileSync(join(OWN, folder, "aggregate-result.json"), "utf8")).toBe(thirdRaw());
      const parsed = JSON.parse(readFileSync(join(out, "2026-10-17-0.6.0.json"), "utf8"));
      expect(parsed.thirdArm.plugin).toEqual({ name: OTHER, version: "6.4.1" });
      expect(parsed.thirdArm.run.costUsd).toBe(7.25);
      // No --from: the crew's run, then the third's, each aggregate read from its own folder.
      const out2 = join(dir, "out2");
      const two = s.run(["--third-plugin", plugin, "--out", out2], {
        WIZARDINGCODE_STUB_AGGREGATE: s.crewAggregate,
        WIZARDINGCODE_STUB_LOG: crewLog,
      });
      expect(two.status, two.stderr).toBe(WRITTEN_OVER_CEILING);
      const pair = foldersSince(OWN, [...before, folder]).sort();
      expect(pair).toHaveLength(2);
      const crewFolder = pair.find((f) => f.endsWith("-benchmark")) ?? "";
      const thirdFolder = pair.find((f) => f.endsWith("-benchmark-third")) ?? "";
      expect(readFileSync(join(OWN, crewFolder, "aggregate-result.json"), "utf8")).toBe(
        fixtureText(),
      );
      expect(readFileSync(join(OWN, thirdFolder, "aggregate-result.json"), "utf8")).toBe(
        thirdRaw(),
      );
      expect(readFileSync(crewLog, "utf8")).toContain("plugin eval plugins/core --scaffold");
      const both = JSON.parse(readFileSync(join(out2, "2026-10-17-0.6.0.json"), "utf8"));
      expect(both.run.command).toContain(`--output-dir ${OWN_REL}/${crewFolder}`);
      expect(both.thirdArm.plugin.name).toBe(OTHER);
      // The third run gone before it wrote: exit 1 naming the status and its folder, no record.
      s.controls({ WIZARDINGCODE_STUB_EXIT_THIRD: "3" });
      const out3 = join(dir, "out3");
      const gone = s.run(["--from", s.crewAggregate, "--third-plugin", plugin, "--out", out3]);
      expect(gone.status).toBe(1);
      const last = foldersSince(OWN, [...before, folder, ...pair]);
      expect(last).toHaveLength(1);
      expect(gone.stderr).toContain(
        `benchmark: the kit exited 3 and wrote no aggregate in ${OWN_REL}/${last[0]}`,
      );
      expect(existsSync(out3)).toBe(false);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
