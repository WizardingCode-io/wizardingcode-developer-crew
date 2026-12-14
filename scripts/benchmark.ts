#!/usr/bin/env bun
/**
 * The public benchmark (SP6 Task 5; the plan's decision 11; the vision's §15 and rule 18): the
 * cases tagged `benchmark` run through the eval kit as the whole suite runs, with the tag list
 * alone replaced, and a record is written from the kit's aggregate result and nothing else.
 * `bun scripts/benchmark.ts` runs the kit and writes `docs/benchmark/<date>-<version>.md` and
 * `.json`; `--from <aggregate.json>` writes the report alone; `--out <dir>` names another folder.
 * The record reads a fixed list of the aggregate's fields (`readAggregate`): a trace path, the
 * suite's root, a plugin's path or an error's text is never read, and a grader's explanation is
 * tested for one prefix (`JUDGE_FAILED`) and never copied, so none of them enters the record;
 * `<version>` is the plugin version the aggregate names and `<date>` the UTC day of the run's
 * start, so a record can never name a version that did not run.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { scanText } from "../packages/engine/src/secrets.ts";
import { type KitRun, runKit, scanResults, unjudgedGraders } from "./eval.ts";

export type Category = "functional" | "security" | "cost";
export const CATEGORIES: Category[] = ["functional", "security", "cost"];
export interface BenchmarkSet {
  cases: Record<string, Category>;
  /** The cases the third arm runs: those whose scored graders read an outcome any method can reach. */
  neutral: string[];
  models: { agent: string; judge: string };
  runs: number;
  /** Per case, the most one run of it with the plugin may cost on average, in USD (ADR 0037). */
  ceilings: Record<string, number>;
}
export const SET_PATH = "plugins/core/evals/benchmark.json";
export const PLUGIN_NAME = "wizardingcode-developer-crew";
/** The kit's aggregate schema the report reads. */
export const SCHEMA_VERSION = 1;
/** The record's own schema: 2 since the third arm and the cost per successful run. */
export const RECORD_SCHEMA_VERSION = 2;
const ROOT = join(import.meta.dir, "..");

/** A run as the record reads it: the figures of a run that finished, or `errored` with nothing else read. */
export interface Run {
  errored: boolean;
  /** A grader's judge call failed: the run finished and was paid for, and its score says nothing (2026-11-09-004). */
  unjudged: boolean;
  /** The kit's verdict on the run at the run's threshold. */
  passed: boolean;
  turns: number;
  costUsd: number;
  judgeCostUsd: number;
  durationSeconds: number;
}
export interface AggregateCase {
  name: string;
  runsPerCase: number;
  with: Run[];
  without: Run[];
  passRate: number;
  passRateWithout: number;
  delta: number;
}
/** The aggregate as the record reads it: the allow-list of fields, and no other. */
export interface Aggregate {
  schemaVersion: 1;
  claudeVersion: string;
  startedAt: string;
  durationSeconds: number;
  costUsd: number;
  partial: boolean;
  suite: {
    ablation: string;
    modelOverride: string | null;
    judgeModel: string | null;
    tagFilters: string[];
    threshold: number;
    pluginName: string;
    pluginVersion: string;
  };
  cases: AggregateCase[];
}

type Expected = "string" | "number" | "boolean" | "array" | "object";
const typeOf = (value: unknown): string =>
  value === null ? "null" : Array.isArray(value) ? "array" : typeof value;
/** The field at `path` as the type the record reads, or the refusal naming the field and both types. */
function field<T>(value: unknown, path: string, expected: Expected): T {
  const found = typeOf(value);
  if (found !== expected) throw new Error(`benchmark: ${path} is ${found}, not ${expected}`);
  return value as T;
}
const optionalString = (value: unknown, path: string): string | null =>
  value === null || value === undefined ? null : field<string>(value, path, "string");
/** A string field that must have a shape, since it reaches a file name: refused naming the value. */
function shaped(value: unknown, path: string, pattern: RegExp, expected: string): string {
  const text = field<string>(value, path, "string");
  if (!pattern.test(text))
    throw new Error(`benchmark: ${path} is ${JSON.stringify(text)}, not ${expected}`);
  return text;
}
const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}T/;
const VERSION_SHAPE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;

function readRun(raw: unknown, path: string): Run {
  const run = field<Record<string, unknown>>(raw, path, "object");
  // A run with an error: counted, its figures never read (the error's text neither).
  if (run.error !== null && run.error !== undefined)
    return {
      errored: true,
      unjudged: false,
      passed: false,
      turns: 0,
      costUsd: 0,
      judgeCostUsd: 0,
      durationSeconds: 0,
    };
  // The score is read for its type, as the allow-list names it; no formula uses it.
  field(run.score, `${path}.score`, "number");
  return {
    errored: false,
    unjudged: unjudgedGraders(run).length > 0,
    passed: field(run.passed, `${path}.passed`, "boolean"),
    turns: field(run.turns, `${path}.turns`, "number"),
    costUsd: field(run.costUsd, `${path}.costUsd`, "number"),
    judgeCostUsd: field(run.judgeCostUsd, `${path}.judgeCostUsd`, "number"),
    durationSeconds: field(run.durationSeconds, `${path}.durationSeconds`, "number"),
  };
}

function readCase(raw: unknown, path: string): AggregateCase {
  const c = field<Record<string, unknown>>(raw, path, "object");
  const arms = field<Record<string, unknown>>(c.arms, `${path}.arms`, "object");
  const aggregates = field<Record<string, unknown>>(c.aggregates, `${path}.aggregates`, "object");
  const runs = (arm: "with" | "without") =>
    field<unknown[]>(arms[arm], `${path}.arms.${arm}`, "array").map((r, i) =>
      readRun(r, `${path}.arms.${arm}[${i}]`),
    );
  return {
    name: field(c.name, `${path}.name`, "string"),
    runsPerCase: field(c.runsPerCase, `${path}.runsPerCase`, "number"),
    with: runs("with"),
    without: runs("without"),
    passRate: field(aggregates.passRate, `${path}.aggregates.passRate`, "number"),
    passRateWithout: field(
      aggregates.passRateWithout,
      `${path}.aggregates.passRateWithout`,
      "number",
    ),
    delta: field(aggregates.delta, `${path}.aggregates.delta`, "number"),
  };
}

const PLUGIN_NAME_SHAPE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * The kit's aggregate read for the plugin `pick` takes from the list it names: refused when it is
 * not the schema the report reads, when its arms are not with and without, when a read field has
 * the wrong type, or when the run's start or the plugin's name or version, which reach the record
 * and its file name, is not an ISO instant, a plugin name or a version (each refusal names what it found).
 */
function readFor(text: string, pick: (plugins: Record<string, unknown>[]) => number): Aggregate {
  const raw: unknown = JSON.parse(text);
  if (typeOf(raw) !== "object") throw new Error("benchmark: the aggregate is not an object");
  const top = raw as Record<string, unknown>;
  if (!("schemaVersion" in top)) throw new Error("benchmark: the aggregate has no schemaVersion");
  if (top.schemaVersion !== SCHEMA_VERSION)
    throw new Error(
      `benchmark: aggregate schemaVersion ${String(top.schemaVersion)} is not the one the report reads (${SCHEMA_VERSION})`,
    );
  const suite = field<Record<string, unknown>>(top.suite, "suite", "object");
  const ablation = field<string>(suite.ablation, "suite.ablation", "string");
  if (ablation !== "with-without")
    throw new Error(
      `benchmark: the aggregate's suite.ablation is ${ablation}, not with-without (a one-case run has no without arm)`,
    );
  const plugins = field<unknown[]>(suite.plugins, "suite.plugins", "array").map((p, i) =>
    field<Record<string, unknown>>(p, `suite.plugins[${i}]`, "object"),
  );
  const at = pick(plugins);
  const plugin = plugins[at] as Record<string, unknown>;
  return {
    schemaVersion: 1,
    claudeVersion: field(top.claudeVersion, "claudeVersion", "string"),
    startedAt: shaped(top.startedAt, "startedAt", ISO_INSTANT, "an ISO instant (YYYY-MM-DDT…)"),
    durationSeconds: field(top.durationSeconds, "durationSeconds", "number"),
    costUsd: field(top.costUsd, "costUsd", "number"),
    partial: field(top.partial, "partial", "boolean"),
    suite: {
      ablation,
      modelOverride: optionalString(suite.modelOverride, "suite.modelOverride"),
      judgeModel: optionalString(suite.judgeModel, "suite.judgeModel"),
      tagFilters: field<unknown[]>(suite.tagFilters, "suite.tagFilters", "array").map((t, i) =>
        field<string>(t, `suite.tagFilters[${i}]`, "string"),
      ),
      threshold: field(suite.threshold, "suite.threshold", "number"),
      pluginName: shaped(
        plugin.name,
        `suite.plugins[${at}].name`,
        PLUGIN_NAME_SHAPE,
        "a plugin name",
      ),
      pluginVersion: shaped(
        plugin.version,
        `suite.plugins[${at}].version`,
        VERSION_SHAPE,
        "a version (X.Y.Z)",
      ),
    },
    cases: field<unknown[]>(top.cases, "cases", "array").map((c, i) => readCase(c, `cases[${i}]`)),
  };
}

/** The crew's own aggregate: the one that names the crew's plugin, refused when it names none of ours. */
export function readAggregate(text: string): Aggregate {
  return readFor(text, (plugins) => {
    const at = plugins.findIndex((p) => p.name === PLUGIN_NAME);
    if (at < 0) throw new Error(`benchmark: the aggregate names no plugin ${PLUGIN_NAME}`);
    return at;
  });
}

/**
 * The third arm's aggregate: a run of one other plugin, under the crew reader's refusals. Refused
 * as well when it names no plugin, several, or the crew's own, since the record's third column is
 * one plugin that is not the crew.
 */
export function readThirdAggregate(text: string): Aggregate {
  return readFor(text, (plugins) => {
    if (plugins.length === 0) throw new Error("benchmark: the third aggregate names no plugin");
    if (plugins.length > 1)
      throw new Error(`benchmark: the third aggregate names ${plugins.length} plugins, not one`);
    if (plugins[0]?.name === PLUGIN_NAME)
      throw new Error(`benchmark: the third aggregate names ${PLUGIN_NAME}, the crew's own plugin`);
    return 0;
  });
}

export interface ArmFigures {
  runs: number;
  errored: number;
  /** The runs, among those that finished, with a grader not judged. */
  unjudged: number;
  /** The runs, among those that finished, the kit marked passed. */
  passed: number;
  passRate: number;
  costUsd: number | null;
  judgeCostUsd: number | null;
  durationSeconds: number | null;
  turns: number | null;
}
export interface CaseRecord {
  name: string;
  category: Category;
  with: ArmFigures;
  without: ArmFigures;
  /** The third arm's figures for a neutral case it ran; null otherwise. */
  third: ArmFigures | null;
  delta: number;
}
export interface CategoryRecord {
  cases: string[];
  ran: number;
  /** The cases of `ran` left in the totals: the rates are means over these. */
  counted: number;
  passRateWith: number | null;
  passRateWithout: number | null;
  /** The cost of every finished run over the passed runs, across the counted cases; null when none passed. */
  costPerSuccessWith: number | null;
  costPerSuccessWithout: number | null;
}
export interface Totals {
  costWith: number;
  costWithout: number;
  costRatio: number | null;
  judgeCostWith: number;
  judgeCostWithout: number;
  durationWith: number;
  durationWithout: number;
  turnsWith: number;
  turnsWithout: number;
}
export type Arm = "without" | "third" | "with";
export interface ThirdArm {
  plugin: { name: string; version: string };
  /** The set's neutral cases, the ones the third arm is asked to run. */
  cases: string[];
  notRun: string[];
  run: {
    startedAt: string;
    durationSeconds: number;
    costUsd: number;
    partial: boolean;
    threshold: number;
    claudeVersion: string;
    models: { agent: string | null; judge: string | null };
    runsPerCase: number | null;
    /** Where the third run's facts differ from the crew run's. */
    drift: string[];
  };
}
/** One category of the three-arm table: the neutral cases counted in all three arms. */
export interface ComparisonRecord {
  cases: string[];
  counted: number;
  passRate: Record<Arm, number | null>;
  costPerSuccess: Record<Arm, number | null>;
}
export interface BenchmarkRecord {
  schemaVersion: 2;
  version: string;
  writtenAt: string;
  kit: { schemaVersion: 1; claudeVersion: string };
  run: {
    startedAt: string;
    durationSeconds: number;
    costUsd: number;
    partial: boolean;
    ablation: string;
    tagFilters: string[];
    threshold: number;
    command: string | null;
    reportCommit: string;
    models: { agent: string | null; judge: string | null };
    runsPerCase: number | null;
    drift: string[];
  };
  categories: Record<Category, CategoryRecord>;
  cases: CaseRecord[];
  totals: Totals;
  /** The cases left out of the totals: an arm whose every run errored, named with that arm (finding 116). */
  excluded: { case: string; arm: Arm; reason: "errored" | "unjudged" }[];
  notRun: string[];
  /** The other plugin's run; null when the record holds two arms. */
  thirdArm: ThirdArm | null;
  /** The three-arm table, per category; null when the record holds two arms. */
  comparison: Record<Category, ComparisonRecord> | null;
}
export interface RecordMeta {
  command: string | null;
  reportCommit: string;
  writtenAt: string;
}

/**
 * The benchmark set read from `plugins/core/evals/benchmark.json`, refused by field as the
 * aggregate is: `benchmark: the set is not an object`, `benchmark: set.<path> is <found>, not
 * <expected>`, and a category outside the three named with its value. A ceiling is refused when it
 * is no number above zero, when a case of the set has none, and when its name is no case of the set.
 */
export function readSet(text: string): BenchmarkSet {
  const raw: unknown = JSON.parse(text);
  if (typeOf(raw) !== "object") throw new Error("benchmark: the set is not an object");
  const s = raw as Record<string, unknown>;
  const cases: Record<string, Category> = {};
  for (const [name, category] of Object.entries(
    field<Record<string, unknown>>(s.cases, "set.cases", "object"),
  )) {
    if (!CATEGORIES.includes(category as Category))
      throw new Error(
        `benchmark: set.cases.${name} is ${JSON.stringify(category)}, not one of ${CATEGORIES.join(", ")}`,
      );
    cases[name] = category as Category;
  }
  const neutral = field<unknown[]>(s.neutral, "set.neutral", "array").map((n, i) =>
    field<string>(n, `set.neutral[${i}]`, "string"),
  );
  for (const name of neutral)
    if (!(name in cases))
      throw new Error(`benchmark: set.neutral names ${name}, which is not a case of the set`);
  const models = field<Record<string, unknown>>(s.models, "set.models", "object");
  const ceilings: Record<string, number> = {};
  for (const [name, figure] of Object.entries(
    field<Record<string, unknown>>(s.ceilings, "set.ceilings", "object"),
  )) {
    if (!(name in cases))
      throw new Error(`benchmark: set.ceilings names ${name}, which is not a case of the set`);
    if (typeof figure !== "number" || !(figure > 0))
      throw new Error(
        `benchmark: set.ceilings.${name} is ${JSON.stringify(figure)}, not a number above zero`,
      );
    ceilings[name] = figure;
  }
  for (const name of Object.keys(cases))
    if (!(name in ceilings)) throw new Error(`benchmark: set.ceilings has no figure for ${name}`);
  return {
    cases,
    neutral,
    models: {
      agent: field(models.agent, "set.models.agent", "string"),
      judge: field(models.judge, "set.models.judge", "string"),
    },
    runs: field(s.runs, "set.runs", "number"),
    ceilings,
  };
}

/** What the ceilings read of a record: each case's mean cost a run with the plugin. */
export interface RecordCosts {
  cases: { name: string; with: { costUsd: number | null } }[];
}
export interface OverCeiling {
  case: string;
  costUsd: number;
  ceilingUsd: number;
}
/**
 * The cases of a record over their ceiling (ADR 0037): the mean cost of a run with the plugin above
 * the set's figure for the case. A case with no run that finished has no cost and is not named: the
 * record's `excluded` names it. Read from the set as it stands, so a ceiling lowered after a
 * record was written judges that record too.
 */
export function overCeiling(record: RecordCosts, set: BenchmarkSet): OverCeiling[] {
  return record.cases.flatMap((c) => {
    const ceilingUsd = set.ceilings[c.name];
    const costUsd = c.with.costUsd;
    return ceilingUsd !== undefined && costUsd !== null && costUsd > ceilingUsd
      ? [{ case: c.name, costUsd, ceilingUsd }]
      : [];
  });
}
/** A cost as the command's and the release's lines print it: two decimals and the currency. */
export const usd = (figure: number): string => `${figure.toFixed(2)} USD`;

const mean = (xs: number[]): number | null =>
  xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null;
const sum = (xs: (number | null)[]): number => xs.reduce<number>((a, b) => a + (b ?? 0), 0);
/** One arm of a case: the kit's pass rate, the means over the runs that finished, the errored and the unjudged ones counted. */
function armFigures(runs: Run[], passRate: number): ArmFigures {
  const done = runs.filter((r) => !r.errored);
  return {
    runs: done.length,
    errored: runs.length - done.length,
    unjudged: done.filter((r) => r.unjudged).length,
    passed: done.filter((r) => r.passed).length,
    passRate,
    costUsd: mean(done.map((r) => r.costUsd)),
    judgeCostUsd: mean(done.map((r) => r.judgeCostUsd)),
    durationSeconds: mean(done.map((r) => r.durationSeconds)),
    turns: mean(done.map((r) => r.turns)),
  };
}

/**
 * The record of a run: one formula per field. A case's pass rate per arm is the kit's; its cost,
 * judge cost, time and turns per arm are means over the runs that finished; a case with an arm
 * whose every run errored, or with a run whose judge call failed, is named in `excluded` with its
 * arm and its reason and left out of the category rates and the totals; a category's rates are
 * means over its cases left in (`counted`; null when none), beside `ran`, every case of it that
 * ran; the totals are the sums of the case means (one run of the set per arm) and the cost ratio
 * with over without (null on a zero without), over the cases left in; a case of the set the run
 * did not cover is `notRun`, a case outside the set counts nowhere; the models and the runs per
 * case are the aggregate's, and `drift` names where they differ from the set's. A category's cost
 * per successful run, per arm, is the cost of every finished run of its counted cases (a case's
 * mean times its finished runs) over the runs the kit marked passed, null when none passed.
 *
 * With `third`, the other plugin's aggregate: a neutral case it ran carries its with arm's figures
 * as `third` (its without arm is not read: the record's baseline is the crew run's), `thirdArm`
 * names the plugin, the run and where the run differs from the crew's, and `comparison` gives, per
 * category, the three arms over the neutral cases counted in all three. A third arm that errored
 * or went unjudged leaves the comparison alone, never the two-arm figures.
 */
export function benchmarkRecord(
  aggregate: Aggregate,
  set: BenchmarkSet,
  meta: RecordMeta,
  third?: Aggregate,
): BenchmarkRecord {
  const names = Object.keys(set.cases);
  const byName = new Map(aggregate.cases.map((c) => [c.name, c]));
  const thirdByName = new Map((third?.cases ?? []).map((c) => [c.name, c]));
  const cases: CaseRecord[] = [];
  const notRun: string[] = [];
  for (const [name, category] of Object.entries(set.cases)) {
    const c = byName.get(name);
    if (!c) {
      notRun.push(name);
      continue;
    }
    cases.push({
      name,
      category,
      with: armFigures(c.with, c.passRate),
      without: armFigures(c.without, c.passRateWithout),
      third: null,
      delta: c.delta,
    });
  }
  for (const c of cases) {
    const ran = set.neutral.includes(c.name) ? thirdByName.get(c.name) : undefined;
    if (ran) c.third = armFigures(ran.with, ran.passRate);
  }
  // A case leaves the totals and the category rates when an arm has no run that finished, or a
  // run whose judge call failed: the kit's pass rate of such an arm measures no behaviour.
  const reasonOf = (a: ArmFigures): "errored" | "unjudged" | null =>
    a.runs === 0 && a.errored > 0 ? "errored" : a.unjudged > 0 ? "unjudged" : null;
  const excluded = cases.flatMap((c) =>
    (["with", "without", "third"] as const).flatMap((arm) => {
      const figures = c[arm];
      const reason = figures ? reasonOf(figures) : null;
      return reason ? [{ case: c.name, arm, reason }] : [];
    }),
  );
  const counted = cases.filter((c) => !reasonOf(c.with) && !reasonOf(c.without));
  const costPerSuccess = (arms: ArmFigures[]): number | null => {
    const passed = sum(arms.map((a) => a.passed));
    return passed > 0 ? sum(arms.map((a) => (a.costUsd ?? 0) * a.runs)) / passed : null;
  };
  const categories = Object.fromEntries(
    CATEGORIES.map((category) => {
      const ran = cases.filter((c) => c.category === category);
      const left = counted.filter((c) => c.category === category);
      return [
        category,
        {
          cases: names.filter((n) => set.cases[n] === category),
          ran: ran.length,
          counted: left.length,
          passRateWith: mean(left.map((c) => c.with.passRate)),
          passRateWithout: mean(left.map((c) => c.without.passRate)),
          costPerSuccessWith: costPerSuccess(left.map((c) => c.with)),
          costPerSuccessWithout: costPerSuccess(left.map((c) => c.without)),
        },
      ];
    }),
  ) as Record<Category, CategoryRecord>;
  const costWith = sum(counted.map((c) => c.with.costUsd));
  const costWithout = sum(counted.map((c) => c.without.costUsd));
  const totals: Totals = {
    costWith,
    costWithout,
    costRatio: costWithout > 0 ? costWith / costWithout : null,
    judgeCostWith: sum(counted.map((c) => c.with.judgeCostUsd)),
    judgeCostWithout: sum(counted.map((c) => c.without.judgeCostUsd)),
    durationWith: sum(counted.map((c) => c.with.durationSeconds)),
    durationWithout: sum(counted.map((c) => c.without.durationSeconds)),
    turnsWith: sum(counted.map((c) => c.with.turns)),
    turnsWithout: sum(counted.map((c) => c.without.turns)),
  };
  const perCase = [
    ...new Set(aggregate.cases.filter((c) => names.includes(c.name)).map((c) => c.runsPerCase)),
  ];
  const drift: string[] = [];
  const agent = aggregate.suite.modelOverride;
  const judge = aggregate.suite.judgeModel;
  if (agent !== set.models.agent)
    drift.push(`agent model ${agent ?? "unset"} (the set names ${set.models.agent})`);
  if (judge !== set.models.judge)
    drift.push(`judge model ${judge ?? "unset"} (the set names ${set.models.judge})`);
  if (perCase.length !== 1 || perCase[0] !== set.runs)
    drift.push(`runsPerCase ${perCase.join(", ") || "none"} (the set names ${set.runs})`);
  const runsPerCase = perCase.length === 1 ? (perCase[0] as number) : null;
  let thirdArm: ThirdArm | null = null;
  let comparison: Record<Category, ComparisonRecord> | null = null;
  if (third) {
    const thirdPerCase = [
      ...new Set(third.cases.filter((c) => set.neutral.includes(c.name)).map((c) => c.runsPerCase)),
    ];
    const thirdRuns = thirdPerCase.length === 1 ? (thirdPerCase[0] as number) : null;
    // Each fact of the third run beside the crew run's: a difference is a line, never a refusal.
    const facts: [string, string, string][] = [
      ["agent model", third.suite.modelOverride ?? "unset", agent ?? "unset"],
      ["judge model", third.suite.judgeModel ?? "unset", judge ?? "unset"],
      ["runsPerCase", thirdPerCase.join(", ") || "none", perCase.join(", ") || "none"],
      ["threshold", fmt(third.suite.threshold), fmt(aggregate.suite.threshold)],
      ["Claude Code", third.claudeVersion, aggregate.claudeVersion],
    ];
    thirdArm = {
      plugin: { name: third.suite.pluginName, version: third.suite.pluginVersion },
      cases: set.neutral,
      notRun: set.neutral.filter((n) => !thirdByName.has(n)),
      run: {
        startedAt: third.startedAt,
        durationSeconds: third.durationSeconds,
        costUsd: third.costUsd,
        partial: third.partial,
        threshold: third.suite.threshold,
        claudeVersion: third.claudeVersion,
        models: { agent: third.suite.modelOverride, judge: third.suite.judgeModel },
        runsPerCase: thirdRuns,
        drift: facts
          .filter(([, theirs, ours]) => theirs !== ours)
          .map(([what, theirs, ours]) => `${what} ${theirs} (the crew run's ${ours})`),
      },
    };
    comparison = Object.fromEntries(
      CATEGORIES.map((category) => {
        const left = counted.filter(
          (c): c is CaseRecord & { third: ArmFigures } =>
            c.category === category && c.third !== null && !reasonOf(c.third),
        );
        return [
          category,
          {
            cases: left.map((c) => c.name),
            counted: left.length,
            passRate: {
              without: mean(left.map((c) => c.without.passRate)),
              third: mean(left.map((c) => c.third.passRate)),
              with: mean(left.map((c) => c.with.passRate)),
            },
            costPerSuccess: {
              without: costPerSuccess(left.map((c) => c.without)),
              third: costPerSuccess(left.map((c) => c.third)),
              with: costPerSuccess(left.map((c) => c.with)),
            },
          },
        ];
      }),
    ) as Record<Category, ComparisonRecord>;
  }
  return {
    schemaVersion: RECORD_SCHEMA_VERSION,
    version: aggregate.suite.pluginVersion,
    writtenAt: meta.writtenAt,
    kit: { schemaVersion: 1, claudeVersion: aggregate.claudeVersion },
    run: {
      startedAt: aggregate.startedAt,
      durationSeconds: aggregate.durationSeconds,
      costUsd: aggregate.costUsd,
      partial: aggregate.partial,
      ablation: aggregate.suite.ablation,
      tagFilters: aggregate.suite.tagFilters,
      threshold: aggregate.suite.threshold,
      command: meta.command,
      reportCommit: meta.reportCommit,
      models: { agent, judge },
      runsPerCase,
      drift,
    },
    categories,
    cases,
    totals,
    excluded,
    notRun,
    thirdArm,
    comparison,
  };
}

/** The one way a figure is printed: an integer whole, a fraction to four places, trailing zeros gone. */
export const fmt = (n: number): string =>
  Number.isInteger(n) ? String(n) : n.toFixed(4).replace(/0+$/, "").replace(/\.$/, "");
const cell = (n: number | null): string => (n === null ? "none" : fmt(n));
/** The record's stem: the UTC day the run started and the plugin version it ran. */
export const recordStem = (record: BenchmarkRecord): string =>
  `${record.run.startedAt.slice(0, 10)}-${record.version}`;

/** The record as Markdown, rendered from the record alone: every figure of the JSON appears through `fmt`. */
export function renderMarkdown(record: BenchmarkRecord): string {
  const { run, totals } = record;
  const lines: string[] = [
    `# Benchmark ${run.startedAt.slice(0, 10)}, ${PLUGIN_NAME} ${record.version}`,
    "",
    `Written ${record.writtenAt} from the eval kit's aggregate result (kit schema ${fmt(record.kit.schemaVersion)}, Claude Code ${record.kit.claudeVersion}); record schema ${fmt(record.schemaVersion)}. The figures are the aggregate's and nothing else: a case the set names and the run did not cover is listed as not run, a case outside the set counts nowhere.`,
    "",
    "## The run",
    "",
    `- Started ${run.startedAt}; ${fmt(run.durationSeconds)} s; ${fmt(run.costUsd)} USD in all, the kit's own total.`,
    `- Models: agent ${run.models.agent ?? "unset"}, judge ${run.models.judge ?? "unset"}; runs per case ${cell(run.runsPerCase)}; threshold ${fmt(run.threshold)}; ablation ${run.ablation}; tags ${run.tagFilters.join(", ")}.`,
    run.command === null
      ? "- The report was written from a saved aggregate (`--from`): the run's tags above name it."
      : `- Command: \`${run.command}\``,
    `- Commit of the repository when the report was written: ${run.reportCommit}`,
    `- Drift from the set: ${run.drift.length ? run.drift.join("; ") : "none"}.`,
    "",
  ];
  if (run.partial)
    lines.push(
      "## Partial run",
      "",
      "The kit stopped at its cost cap: the figures below cover the cases it reached.",
      "",
    );
  lines.push(
    "## Categories",
    "",
    "| Category | Cases | Ran | Pass rate with | Pass rate without | Cost per success with | Cost per success without |",
    "| :- | -: | -: | -: | -: | -: | -: |",
  );
  for (const category of CATEGORIES) {
    const c = record.categories[category];
    lines.push(
      `| ${category} | ${fmt(c.cases.length)} | ${fmt(c.ran)} | ${cell(c.passRateWith)} | ${cell(c.passRateWithout)} | ${cell(c.costPerSuccessWith)} | ${cell(c.costPerSuccessWithout)} |`,
    );
  }
  lines.push(
    "",
    "## Cases",
    "",
    "Per arm: the runs that finished (the errored ones in parentheses), the pass rate, the mean cost and judge cost in USD, the mean time in seconds and the mean turns; the delta is the kit's.",
    "",
    "| Case | Category | Runs with | Pass with | Cost with | Judge with | Time with | Turns with | Runs without | Pass without | Cost without | Judge without | Time without | Turns without | Delta |",
    "| :- | :- | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: | -: |",
  );
  const arm = (a: ArmFigures) =>
    `${fmt(a.runs)} (${fmt(a.errored)}) | ${fmt(a.passRate)} | ${cell(a.costUsd)} | ${cell(a.judgeCostUsd)} | ${cell(a.durationSeconds)} | ${cell(a.turns)}`;
  for (const c of record.cases)
    lines.push(
      `| ${c.name} | ${c.category} | ${arm(c.with)} | ${arm(c.without)} | ${fmt(c.delta)} |`,
    );
  // The passed runs have a table of their own: the rows above keep the shape the earlier records have.
  lines.push(
    "",
    "The runs the kit marked passed, of those that finished, which a cost per success divides by:",
    "",
    "| Case | Passed with | Passed without |",
    "| :- | -: | -: |",
  );
  for (const c of record.cases)
    lines.push(`| ${c.name} | ${fmt(c.with.passed)} | ${fmt(c.without.passed)} |`);
  lines.push(
    "",
    "## Totals",
    "",
    "One run of the set per arm: the sums of the case means.",
    "",
    "| | With | Without |",
    "| :- | -: | -: |",
    `| Cost (USD) | ${fmt(totals.costWith)} | ${fmt(totals.costWithout)} |`,
    `| Judge cost (USD) | ${fmt(totals.judgeCostWith)} | ${fmt(totals.judgeCostWithout)} |`,
    `| Time (s) | ${fmt(totals.durationWith)} | ${fmt(totals.durationWithout)} |`,
    `| Turns | ${fmt(totals.turnsWith)} | ${fmt(totals.turnsWithout)} |`,
    "",
    `Cost ratio, with over without: ${cell(totals.costRatio)}.`,
    "",
  );
  if (record.excluded.length)
    lines.push(
      `Left out of the totals and the category rates: ${record.excluded.map((e) => `${e.case} (${e.arm}, ${e.reason})`).join(", ")}.`,
      "",
    );
  lines.push("## Three arms", "");
  const thirdArm = record.thirdArm;
  if (!thirdArm || !record.comparison)
    lines.push("No third arm ran: this record holds two arms.", "");
  else {
    const t = thirdArm.run;
    lines.push(
      `The third arm is ${thirdArm.plugin.name} ${thirdArm.plugin.version}, run on the set's neutral cases alone (${thirdArm.cases.join(", ")}): the cases whose scored graders read an outcome any method can reach. The without and with columns are the crew run's arms over the same cases; a cost per success is the cost of every finished run over the runs the kit marked passed.`,
      "",
      `- Started ${t.startedAt}; ${fmt(t.durationSeconds)} s; ${fmt(t.costUsd)} USD in all, the kit's own total, its baseline arm among it${t.partial ? "; the kit stopped at its cost cap" : ""}.`,
      `- Models: agent ${t.models.agent ?? "unset"}, judge ${t.models.judge ?? "unset"}; runs per case ${cell(t.runsPerCase)}; threshold ${fmt(t.threshold)}; Claude Code ${t.claudeVersion}.`,
      `- Drift from the crew run: ${t.drift.length ? t.drift.join("; ") : "none"}.`,
      `- Not run by the third arm: ${thirdArm.notRun.length ? thirdArm.notRun.join(", ") : "none"}.`,
      "",
      "| Category | Cases | Counted | Pass without | Pass third | Pass with | Cost per success without | Cost per success third | Cost per success with |",
      "| :- | -: | -: | -: | -: | -: | -: | -: | -: |",
    );
    for (const category of CATEGORIES) {
      const c = record.comparison[category];
      lines.push(
        `| ${category} | ${fmt(c.cases.length)} | ${fmt(c.counted)} | ${cell(c.passRate.without)} | ${cell(c.passRate.third)} | ${cell(c.passRate.with)} | ${cell(c.costPerSuccess.without)} | ${cell(c.costPerSuccess.third)} | ${cell(c.costPerSuccess.with)} |`,
      );
    }
    lines.push(
      "",
      "The third arm per case, as the cases' table reads an arm, with its passed runs:",
      "",
      "| Case | Category | Runs third | Pass third | Cost third | Judge third | Time third | Turns third | Passed third |",
      "| :- | :- | -: | -: | -: | -: | -: | -: | -: |",
    );
    for (const c of record.cases)
      if (c.third)
        lines.push(`| ${c.name} | ${c.category} | ${arm(c.third)} | ${fmt(c.third.passed)} |`);
    lines.push("");
  }
  lines.push(
    "## Not run",
    "",
    record.notRun.length ? `not run: ${record.notRun.join(", ")}` : "Every case of the set ran.",
    "",
  );
  return lines.join("\n");
}

/**
 * The two files of a record under `dir`, the JSON the record and the Markdown rendered from it;
 * their paths. Refused, writing neither, when a file of the same stem exists (a record is never
 * overwritten) or when either text holds a value the secrets scan flags, named by file and rule
 * and never quoted (finding 116).
 */
export function writeRecord(record: BenchmarkRecord, dir: string): string[] {
  // The stem comes from the aggregate: it names a file in `dir` and nothing else, whatever it holds.
  const name = recordStem(record);
  if (dirname(resolve(dir, name)) !== resolve(dir))
    throw new Error(`benchmark: the record's stem ${name} is not a file name`);
  const stem = join(dir, name);
  const files: [string, string][] = [
    [`${stem}.json`, `${JSON.stringify(record, null, 2)}\n`],
    [`${stem}.md`, renderMarkdown(record)],
  ];
  for (const [path] of files)
    if (existsSync(path))
      throw new Error(`benchmark: ${path} exists; a record is never overwritten`);
  for (const [path, text] of files) {
    const found = scanText(text, basename(path))[0];
    if (found)
      throw new Error(
        `benchmark: ${basename(path)} line ${found.line} holds a value the secrets scan flags (${found.rule}); no record written`,
      );
  }
  mkdirSync(dir, { recursive: true });
  for (const [path, text] of files) writeFileSync(path, text);
  return files.map(([path]) => path);
}

/** Why a folder cannot be the third arm's plugin, or null: no manifest, the crew's own, or a suite of its own where the cases would go. */
export function thirdPluginRefusal(pluginDir: string): string | null {
  const manifest = join(pluginDir, ".claude-plugin", "plugin.json");
  let name: unknown;
  try {
    name = (JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown }).name;
  } catch {
    return `benchmark: ${pluginDir} is no plugin (no .claude-plugin/plugin.json)`;
  }
  if (name === PLUGIN_NAME) return `benchmark: ${pluginDir} is the crew's own plugin`;
  if (existsSync(join(pluginDir, "evals")))
    return `benchmark: ${pluginDir} already has an evals folder`;
  return null;
}

/**
 * The plugin the third arm runs: a copy of `pluginDir` at `dest`, with the set's neutral cases and
 * the shared `fixtures/` of the crew's suite added under `evals/`, byte for byte, since the kit
 * runs a suite only from below the plugin under test. Nothing of the plugin itself is changed.
 * Refused, writing nothing, for a folder `thirdPluginRefusal` names or a `dest` that exists.
 */
export function assembleThirdPlugin(
  pluginDir: string,
  set: BenchmarkSet,
  root: string,
  dest: string,
): void {
  const refusal = thirdPluginRefusal(pluginDir);
  if (refusal) throw new Error(refusal);
  if (existsSync(dest)) throw new Error(`benchmark: ${dest} exists`);
  cpSync(pluginDir, dest, { recursive: true });
  const evals = join(root, dirname(SET_PATH));
  for (const folder of [...set.neutral, "fixtures"])
    cpSync(join(evals, folder), join(dest, "evals", folder), { recursive: true });
}

/** What the kit's exit status says (`claude plugin eval --help`): the aggregate is written under each. */
const KIT_EXIT: Record<number, string> = {
  0: "every case at the threshold",
  1: "a case below the threshold",
  2: "the cost cap reached, a partial run",
};

const USAGE =
  "usage: bun scripts/benchmark.ts [--from <aggregate.json>] [--out <dir>] [--third <aggregate.json> | --third-plugin <dir>]";

/**
 * What one run of the kit leaves for the record, the crew's or (with `flag` `--third`) another
 * plugin's: the aggregate's text and the command line. The record comes from the aggregate the run
 * wrote into a folder of its own (finding 118), whatever the kit's status: 1 says a case scored
 * below the threshold and 2 a partial run, both figures the record carries. Exits 5 when no judge
 * answered, and 1, writing no record, when the run left no aggregate or the runner flags it.
 */
function kitAggregate(run: KitRun, flag: "--from" | "--third"): { text: string; command: string } {
  // No judge answered (2026-11-09-004): the kit was not called and no folder was made.
  if (run.folder === null) process.exit(5);
  if (!run.aggregate) {
    console.error(
      `benchmark: the kit exited ${String(run.status)} and wrote no aggregate in ${run.relative}`,
    );
    process.exit(1);
  }
  // A run the suite's runner would flag is not a benchmark record (finding 95's rule in the
  // evals README): the person reruns it, or writes the record from its aggregate on purpose.
  const flagged = scanResults(run.folder);
  if (flagged.length) {
    for (const line of flagged) console.error(line);
    console.error(
      `benchmark: a run the runner flags needs-rerun is run once more; no record written (to write it from this aggregate anyway: bun scripts/benchmark.ts ${flag} ${run.aggregate})`,
    );
    process.exit(1);
  }
  console.log(
    `benchmark: the kit exited ${String(run.status)} (${KIT_EXIT[run.status ?? -1] ?? "not a status the kit documents"}); the record is written from its aggregate`,
  );
  return { text: readFileSync(run.aggregate, "utf8"), command: run.command };
}

if (import.meta.main) {
  const argv = process.argv.slice(2);
  const flags = ["--from", "--out", "--third", "--third-plugin"];
  // The word after a flag, and never a flag itself: `--from --out x` is a missing value.
  const argAfter = (flag: string): string | undefined => {
    const next = argv[argv.indexOf(flag) + 1];
    return argv.includes(flag) && next !== undefined && !next.startsWith("--") ? next : undefined;
  };
  const wellFormed = argv.every(
    (a, i) => flags.includes(a) || (i > 0 && flags.includes(argv[i - 1] ?? "")),
  );
  if (
    !wellFormed ||
    flags.some((f) => argv.includes(f) && !argAfter(f)) ||
    (argv.includes("--third") && argv.includes("--third-plugin"))
  ) {
    console.error(USAGE);
    process.exit(1);
  }
  const from = argAfter("--from");
  const thirdFrom = argAfter("--third");
  const thirdPlugin = argAfter("--third-plugin");
  const out = argAfter("--out") ?? join(ROOT, "docs", "benchmark");
  const set = readSet(readFileSync(join(ROOT, SET_PATH), "utf8"));
  // The other plugin's folder is checked before any run is paid for.
  const refusal = thirdPlugin ? thirdPluginRefusal(thirdPlugin) : null;
  if (refusal) {
    console.error(refusal);
    process.exit(1);
  }
  let text: string;
  let command: string | null = null;
  if (from) text = readFileSync(from, "utf8");
  else
    ({ text, command } = kitAggregate(
      runKit({ root: ROOT, suffix: "benchmark", tags: ["benchmark"] }),
      "--from",
    ));
  const aggregate = readAggregate(text);
  let third: Aggregate | undefined;
  if (thirdFrom) third = readThirdAggregate(readFileSync(thirdFrom, "utf8"));
  else if (thirdPlugin)
    third = readThirdAggregate(
      kitAggregate(
        runKit({
          root: ROOT,
          suffix: "benchmark-third",
          tags: ["benchmark"],
          third: { assemble: (dest) => assembleThirdPlugin(thirdPlugin, set, ROOT, dest) },
        }),
        "--third",
      ).text,
    );
  const head = spawnSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" });
  const record = benchmarkRecord(
    aggregate,
    set,
    {
      command,
      reportCommit: head.status === 0 ? head.stdout.trim() : "unknown",
      writtenAt: new Date().toISOString(),
    },
    third,
  );
  for (const path of writeRecord(record, out)) console.log(path);
  // The cost is a gate (ADR 0037): the record is written all the same, since it is the evidence.
  const over = overCeiling(record, set);
  for (const o of over)
    console.log(
      `over its cost ceiling: ${o.case} ${usd(o.costUsd)} a run, ceiling ${usd(o.ceilingUsd)}`,
    );
  if (over.length > 0) process.exit(3);
}
