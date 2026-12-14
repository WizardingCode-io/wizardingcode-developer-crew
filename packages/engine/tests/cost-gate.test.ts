import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import {
  type BenchmarkRecord,
  type BenchmarkSet,
  overCeiling,
  readSet,
  SET_PATH,
} from "../../../scripts/benchmark.ts";
import { benchmarkRefusal } from "../../../scripts/release.ts";
import { childEnv } from "./helpers.ts";

const ROOT = join(import.meta.dir, "..", "..", "..");
const setText = () => readFileSync(join(ROOT, SET_PATH), "utf8");
const raw = () =>
  JSON.parse(setText()) as Record<string, unknown> & { cases: Record<string, string> };
const FIXTURE = join(import.meta.dir, "fixtures", "benchmark", "aggregate.json");

/** A set of two cases with a ceiling each. */
const twoCases = (): BenchmarkSet => ({
  cases: { cheap: "functional", dear: "security" },
  neutral: [],
  models: { agent: "a", judge: "j" },
  runs: 3,
  ceilings: { cheap: 0.3, dear: 1 },
});
/** As much of a record as the ceilings read: the version, the cases not run and each case's mean cost with the plugin. */
const recordOf = (
  costs: Record<string, number | null>,
  version = "1.0.0",
  notRun: string[] = [],
): BenchmarkRecord =>
  ({
    version,
    notRun,
    cases: Object.entries(costs).map(([name, costUsd]) => ({ name, with: { costUsd } })),
  }) as unknown as BenchmarkRecord;

test("item 2026-12-14-003 AC-1: the set holds a ceiling in USD for each of its cases, and readSet refuses a set with none, a case with none, a figure not above zero and a name that is no case", () => {
  const set = readSet(setText());
  expect(Object.keys(set.ceilings).sort()).toEqual(Object.keys(set.cases).sort());
  for (const figure of Object.values(set.ceilings)) expect(figure).toBeGreaterThan(0);
  const s = raw();
  const ceilings = s.ceilings as Record<string, number>;
  const altered = (change: Record<string, unknown>) => JSON.stringify({ ...s, ...change });
  const { ceilings: _none, ...without } = s;
  expect(() => readSet(JSON.stringify(without))).toThrow(
    "benchmark: set.ceilings is undefined, not object",
  );
  const { "false-done": _dropped, ...oneLess } = ceilings;
  expect(() => readSet(altered({ ceilings: oneLess }))).toThrow(
    "benchmark: set.ceilings has no figure for false-done",
  );
  for (const [bad, found] of [
    [0, "0"],
    [-1, "-1"],
    ["0.5", '"0.5"'],
    [null, "null"],
  ] as const)
    expect(() => readSet(altered({ ceilings: { ...ceilings, "false-done": bad } }))).toThrow(
      `benchmark: set.ceilings.false-done is ${found}, not a number above zero`,
    );
  expect(() => readSet(altered({ ceilings: { ...ceilings, "no-such-case": 1 } }))).toThrow(
    "benchmark: set.ceilings names no-such-case, which is not a case of the set",
  );
});

test("item 2026-12-14-003 AC-2: overCeiling names each case whose mean cost a run with the plugin is above its ceiling, with the cost and the ceiling", () => {
  const set = twoCases();
  expect(overCeiling(recordOf({ cheap: 0.3, dear: 0.99 }), set)).toEqual([]);
  expect(overCeiling(recordOf({ cheap: 0.31, dear: 2.5 }), set)).toEqual([
    { case: "cheap", costUsd: 0.31, ceilingUsd: 0.3 },
    { case: "dear", costUsd: 2.5, ceilingUsd: 1 },
  ]);
  // A case with no run that finished has no cost: the record's `excluded` names it, the ceiling does not.
  expect(overCeiling(recordOf({ cheap: null, dear: 1.01 }), set)).toEqual([
    { case: "dear", costUsd: 1.01, ceilingUsd: 1 },
  ]);
});

/** The fixture aggregate with every run's cost replaced: the script reads the repository's own set. */
function aggregateAt(costUsd: number): string {
  const aggregate = JSON.parse(readFileSync(FIXTURE, "utf8")) as {
    cases: { arms: Record<string, { costUsd: number }[]> }[];
  };
  for (const c of aggregate.cases)
    for (const runs of Object.values(c.arms)) for (const run of runs) run.costUsd = costUsd;
  return JSON.stringify(aggregate);
}
const scriptOn = (costUsd: number) => {
  const out = mkdtempSync(join(tmpdir(), "cost-gate-"));
  const from = join(out, "aggregate-result.json");
  writeFileSync(from, aggregateAt(costUsd));
  const run = spawnSync("bun", ["scripts/benchmark.ts", "--from", from, "--out", out], {
    cwd: ROOT,
    encoding: "utf8",
    env: childEnv(),
  });
  return { run, written: readdirSync(out).filter((name) => name !== "aggregate-result.json") };
};

test("item 2026-12-14-003 AC-2: bun scripts/benchmark.ts writes the record, prints a line per case over its ceiling and exits 3; with none over, it exits 0", () => {
  const over = scriptOn(1000);
  expect(over.run.status, over.run.stderr).toBe(3);
  expect(over.written).toHaveLength(2);
  const ceiling = readSet(setText()).ceilings["false-done"] as number;
  expect(over.run.stdout).toContain(
    `over its cost ceiling: false-done 1000.00 USD a run, ceiling ${ceiling.toFixed(2)} USD`,
  );
  // The fixture runs five cases of the set: one line each, none for the case outside it.
  expect(over.run.stdout.match(/^over its cost ceiling: /gm)).toHaveLength(5);
  expect(over.run.stdout).not.toContain("personalities-differ");
  const under = scriptOn(0.001);
  expect(under.run.status, under.run.stderr).toBe(0);
  expect(under.written).toHaveLength(2);
  expect(under.run.stdout).not.toContain("over its cost ceiling");
});

/** A root with the set and the records given, as the release reads them. */
function rootWith(records: Record<string, unknown>, set: unknown = twoCases()): string {
  const root = mkdtempSync(join(tmpdir(), "cost-gate-root-"));
  const files: Record<string, string> = {
    [SET_PATH]: typeof set === "string" ? set : JSON.stringify(set),
    ...Object.fromEntries(
      Object.entries(records).map(([name, record]) => [
        `docs/benchmark/${name}`,
        typeof record === "string" ? record : JSON.stringify(record),
      ]),
    ),
  };
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  return root;
}
const NEEDS =
  "a release that raises the minor or the major needs a benchmark record inside the cost ceilings: ";

test("item 2026-12-14-003 AC-3: benchmarkRefusal lets a patch through unread, and refuses a minor or major whose newest record is absent, unreadable, of another version, short of a case or over a ceiling", () => {
  const inside = recordOf({ cheap: 0.2, dear: 0.9 }, "1.0.3");
  // A patch reads nothing: a root with no set and no record is let through.
  expect(
    benchmarkRefusal(mkdtempSync(join(tmpdir(), "cost-gate-bare-")), "1.0.3", "1.0.4"),
  ).toBeNull();
  // Inside the ceilings, of the version the release starts from.
  const good = rootWith({ "2026-12-14-1.0.3.json": inside, "README.md": "# not a record" });
  expect(benchmarkRefusal(good, "1.0.3", "1.1.0")).toBeNull();
  expect(benchmarkRefusal(good, "1.0.3", "2.0.0")).toBeNull();
  // No record.
  expect(benchmarkRefusal(rootWith({}), "1.0.3", "1.1.0")).toBe(
    `${NEEDS}docs/benchmark holds no record (bun scripts/benchmark.ts writes one)`,
  );
  // The newest by its day, then by its version: an older record inside the ceilings does not count.
  const stale = rootWith({
    "2026-12-13-1.0.3.json": inside,
    "2026-12-14-1.0.2.json": recordOf({ cheap: 0.2, dear: 0.9 }, "1.0.2"),
  });
  expect(benchmarkRefusal(stale, "1.0.3", "1.1.0")).toBe(
    `${NEEDS}the newest record, docs/benchmark/2026-12-14-1.0.2.json, is of version 1.0.2, not 1.0.3, the version this release starts from`,
  );
  const sameDay = rootWith({
    "2026-12-14-1.0.10.json": recordOf({ cheap: 0.2, dear: 0.9 }, "1.0.10"),
    "2026-12-14-1.0.9.json": recordOf({ cheap: 0.2, dear: 0.9 }, "1.0.9"),
  });
  expect(benchmarkRefusal(sameDay, "1.0.10", "1.1.0")).toBeNull();
  // A case of the set the run did not cover.
  const short = rootWith({ "2026-12-14-1.0.3.json": recordOf({ cheap: 0.2 }, "1.0.3", ["dear"]) });
  expect(benchmarkRefusal(short, "1.0.3", "1.1.0")).toBe(
    `${NEEDS}the newest record, docs/benchmark/2026-12-14-1.0.3.json, did not run dear`,
  );
  // A case of the set the record holds neither as run nor as not run.
  const silent = rootWith({ "2026-12-14-1.0.3.json": recordOf({ cheap: 0.2 }, "1.0.3") });
  expect(benchmarkRefusal(silent, "1.0.3", "1.1.0")).toBe(
    `${NEEDS}the newest record, docs/benchmark/2026-12-14-1.0.3.json, did not run dear`,
  );
  // Over a ceiling.
  const over = rootWith({ "2026-12-14-1.0.3.json": recordOf({ cheap: 0.456, dear: 3 }, "1.0.3") });
  expect(benchmarkRefusal(over, "1.0.3", "1.1.0")).toBe(
    `${NEEDS}in the newest record, docs/benchmark/2026-12-14-1.0.3.json, cheap cost 0.46 USD a run over its ceiling of 0.30 USD; dear cost 3.00 USD a run over its ceiling of 1.00 USD`,
  );
  // A record or a set that cannot be read.
  const broken = rootWith({ "2026-12-14-1.0.3.json": "{ not json" });
  expect(benchmarkRefusal(broken, "1.0.3", "1.1.0")).toStartWith(
    `${NEEDS}docs/benchmark/2026-12-14-1.0.3.json cannot be read (`,
  );
  const shapeless = rootWith({ "2026-12-14-1.0.3.json": { version: "1.0.3" } });
  expect(benchmarkRefusal(shapeless, "1.0.3", "1.1.0")).toStartWith(
    `${NEEDS}docs/benchmark/2026-12-14-1.0.3.json cannot be read (`,
  );
  const noSet = rootWith({ "2026-12-14-1.0.3.json": inside }, "[]");
  expect(benchmarkRefusal(noSet, "1.0.3", "1.1.0")).toBe(
    `${NEEDS}${SET_PATH} cannot be read (benchmark: the set is not an object)`,
  );
});

test("item 2026-12-14-003 AC-4: the benchmark's README, CLAUDE.md's Releasing section and ADR 0037 say the gate", () => {
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\s+/g, " ");
  const readme = read("docs/benchmark/README.md");
  expect(readme).toContain("`ceilings`");
  expect(readme).toContain(
    "exits 3 when a case's mean cost a run with the plugin is over its ceiling, the record written all the same",
  );
  const claude = read("CLAUDE.md");
  const releasing = claude.slice(claude.indexOf("## Releasing"), claude.indexOf("## Conventions"));
  expect(releasing).toContain(
    "A release that raises the minor or the major stops before step 1 unless the newest record under `docs/benchmark/` is of the version the release starts from, ran every case of the benchmark set and holds no case over its cost ceiling (ADR 0037)",
  );
  const adr = read("docs/adr/0037-the-cost-is-a-gate.md");
  expect(adr).toContain("one and a half times");
  expect(adr).toContain("0.25 USD");
  const set = readSet(setText());
  // Each case's row ends with its own ceiling: the figure is read in the row, never anywhere in the page.
  for (const [name, ceiling] of Object.entries(set.ceilings))
    expect(adr, name).toMatch(
      new RegExp(
        `\\| \`${name}\` \\| \\d+ \\| \\d+\\.\\d{2} \\| ${ceiling.toFixed(2).replace(".", "\\.")} \\|`,
      ),
    );
  expect(readme).not.toContain(",,");
});
