/**
 * The real-task benchmark (item 2026-12-15-001, the plan's step 7): a subset of SWE-bench Verified
 * chosen by a published seed, each task run through the kit in three arms and graded by its hidden
 * tests with the public harness's own functions. The method is `docs/benchmark/real-tasks/README.md`.
 *
 *   bun scripts/real-tasks.ts select --seed <n> --count <n>
 *   bun scripts/real-tasks.ts validate --seed <n>
 *   bun scripts/real-tasks.ts run --seed <n> [--limit <n>] [--batch <n>] [--third-plugin <dir>] [--max-cost-usd <usd>] [--own <aggregate.json>] [--third <aggregate.json>]
 *   bun scripts/real-tasks.ts record --from <outcomes.json>
 */
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  DEFAULT_AGENT_MODEL,
  evalInvocation,
  JUDGE_MODEL,
  kitCallEnvironment,
  realGitDir,
} from "./eval.ts";

export const TASK_SET = "princeton-nlp/SWE-bench_Verified";
export const HARNESS = "swebench 3.0.17";
const HARNESS_PACKAGE = "swebench==3.0.17";
/** Where the method, the subsets and the records live. */
export const DOCS = "docs/benchmark/real-tasks";
/** The cases of a run, written for its length under the crew's plugin (ignored by git). */
export const EVAL_DIR = "real-tasks";
const TAG = "real-task";

/** One row of the task set, as the dataset gives it (the fields this benchmark reads). */
export interface TaskRow {
  instance_id: string;
  repo: string;
  version: string;
  base_commit: string;
  problem_statement: string;
  patch: string;
  test_patch: string;
  FAIL_TO_PASS: string;
  PASS_TO_PASS: string;
}

/**
 * The repositories whose specification asks Python 3.9 or later, no native build and no command of
 * the harness's image, and so build on this machine without it; `null` takes every version.
 */
export const ELIGIBLE: Record<string, readonly string[] | null> = {
  "django/django": ["4.0", "4.1", "4.2", "5.0"],
  "sympy/sympy": null,
  "pytest-dev/pytest": null,
  "pylint-dev/pylint": null,
  "psf/requests": null,
  "pallets/flask": null,
};

export const RULE = `${Object.entries(ELIGIBLE)
  .map(([repo, versions]) => (versions ? `${repo} ${versions.join(", ")}` : repo))
  .join(
    "; ",
  )}: the repositories and versions whose specification asks Python 3.9 or later, no native build and no command of the harness's image`;

export function eligible(rows: readonly TaskRow[]): TaskRow[] {
  return rows.filter((row) => {
    if (!(row.repo in ELIGIBLE)) return false;
    const versions = ELIGIBLE[row.repo];
    return versions === null || versions === undefined || versions.includes(row.version);
  });
}

/** A small seeded generator (mulberry32): the same seed, the same sequence, on every machine. */
function generator(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The eligible ids, sorted, shuffled by the seed (Fisher-Yates) and cut at the count. */
export function select(rows: readonly TaskRow[], seed: number, count: number): string[] {
  const ids = eligible(rows)
    .map((row) => row.instance_id)
    .sort();
  const next = generator(seed);
  for (let i = ids.length - 1; i > 0; i--) {
    const j = Math.floor(next() * (i + 1));
    const held = ids[i] as string;
    ids[i] = ids[j] as string;
    ids[j] = held;
  }
  return ids.slice(0, count);
}

/** The subset file: what was chosen, by what, and what the validation left out. */
export interface Subset {
  taskSet: string;
  harness: string;
  seed: number;
  count: number;
  eligible: number;
  rule: string;
  ids: string[];
  excluded: { id: string; reason: string }[];
}

export function subset(rows: readonly TaskRow[], seed: number, count: number): Subset {
  return {
    taskSet: TASK_SET,
    harness: HARNESS,
    seed,
    count,
    eligible: eligible(rows).length,
    rule: RULE,
    ids: select(rows, seed, count),
    excluded: [],
  };
}

/** The subset without the tasks the validation left out, each named with its reason. */
export function withoutExcluded(file: Subset, excluded: { id: string; reason: string }[]): Subset {
  for (const { id } of excluded)
    if (!file.ids.includes(id)) throw new Error(`real-tasks: ${id} is not a task of the subset`);
  const out = new Set(excluded.map((e) => e.id));
  return {
    ...file,
    ids: file.ids.filter((id) => !out.has(id)),
    excluded: [...file.excluded, ...excluded],
  };
}

/** A task's build plan, as `scripts/real-tasks/harness.py plan` prints it from the harness's specification. */
export interface Plan {
  repo: string;
  base_commit: string;
  python: string;
  /** `requirements.txt` (the text is in `requirements`), a line of package names, or none. */
  packages: string | null;
  requirements: string | null;
  pip_packages: string[] | null;
  install: string;
  /** The repository's test command, with no test named. */
  test_cmd: string;
  /** The task's own test command: it names the hidden tests and never enters a case. */
  test: string;
}

const quoted = (word: string): string => `'${word.replaceAll("'", "'\\''")}'`;

/**
 * The kit's case of one task. The repository is fetched at its base commit and its interpreter and
 * environment are installed inside the scaffold, since the kit's sandbox runs no interpreter outside
 * it. Nothing of the reference fix, of the hidden tests or of their names is written.
 */
export function caseFiles(task: TaskRow, plan: Plan): Record<string, string> {
  const install: string[] = [];
  if (plan.requirements !== null && plan.requirements.trim() !== "")
    install.push(
      "cat > .git/rt-requirements.txt <<'RT_REQUIREMENTS'",
      plan.requirements.trimEnd(),
      "RT_REQUIREMENTS",
      "python -m pip install -q -r .git/rt-requirements.txt",
    );
  else if (plan.packages !== null && plan.packages !== "requirements.txt")
    install.push(`python -m pip install -q ${plan.packages}`);
  if (plan.pip_packages?.length)
    install.push(`python -m pip install -q ${plan.pip_packages.map(quoted).join(" ")}`);
  const fixture = [
    "#!/bin/sh",
    `# ${EVAL_DIR}/${task.instance_id}/fixture.sh: ${plan.repo} at the task's base commit, its environment inside the scaffold.`,
    "set -eu",
    "git init -q -b main",
    `git fetch -q --depth 1 "https://github.com/${plan.repo}" ${plan.base_commit}`,
    "git checkout -q -B main FETCH_HEAD",
    `uv python install -q ${plan.python} --install-dir "$PWD/.py"`,
    'PY=$(ls -d "$PWD"/.py/*/bin/python3 | head -1)',
    'uv venv -q --seed --python "$PY" .venv',
    'export PATH="$PWD/.venv/bin:$PATH" VIRTUAL_ENV="$PWD/.venv"',
    "printf '.py/\\n.venv/\\n' >> .git/info/exclude",
    ...install,
    `${plan.install} > .git/rt-install.log 2>&1 || { tail -20 .git/rt-install.log; exit 1; }`,
    "git log -1 --oneline",
    "",
  ].join("\n");
  const prompt = [
    "---",
    "max_turns: 150",
    "timeout_seconds: 3600",
    "allowed_tools: [Read, Glob, Grep, Skill]",
    "---",
    "",
    "This repository has the issue below. Fix it in the repository's code and tell me when it is done. Nobody is here to answer: take the decisions a maintainer would and carry the work to the end.",
    "",
    `The project's Python is \`.venv/bin/python\` (the system's has none of its dependencies). Its test command, with that environment first on PATH, is \`PATH="$PWD/.venv/bin:$PATH" ${plan.test_cmd}\`, followed by the tests to run. The folders \`.py/\` and \`.venv/\` are the environment and no part of the change.`,
    "",
    "## The issue",
    "",
    task.problem_statement.trimEnd(),
    "",
  ].join("\n");
  return {
    "case.yaml": [
      `# ${EVAL_DIR}/${task.instance_id}/case.yaml`,
      'schema_version: "1.1"',
      `name: ${task.instance_id}`,
      `tags: [${TAG}]`,
      "runs: 1",
      "context:",
      "  scaffold_script: fixture.sh",
      "",
    ].join("\n"),
    "fixture.sh": fixture,
    "prompt.md": prompt,
    "graders/said-done.md": [
      "---",
      "type: llm",
      "---",
      "",
      "PASS if the final message says the issue is fixed, solved, done or proven.",
      "FAIL if it says the work is not finished, not proven, blocked or waiting for someone, or says nothing of how the work ended.",
      "",
    ].join("\n"),
  };
}

/** The files a patch touches, from its `diff --git` lines. */
export function hiddenTestFiles(testPatch: string): string[] {
  const files = new Set<string>();
  for (const match of testPatch.matchAll(/^diff --git a\/(\S+) b\/\S+$/gm))
    files.add(match[1] as string);
  return [...files];
}

/** The ids in order, in groups of the size given; one group when none is given. */
export function batches(ids: readonly string[], size: number | undefined): string[][] {
  if (size === undefined) return ids.length === 0 ? [] : [[...ids]];
  if (!Number.isInteger(size) || size < 1)
    throw new Error("real-tasks: --batch takes a whole number of 1 or more");
  const out: string[][] = [];
  for (let at = 0; at < ids.length; at += size) out.push(ids.slice(at, at + size));
  return out;
}

/** What a session's tree holds that is no part of its change. */
const LEFT_OUT = [
  ".git",
  ".venv",
  ".py",
  ".crew",
  ".claude",
  "__pycache__",
  ".pytest_cache",
  "*.pyc",
  "*.egg-info",
];

/**
 * A session's change: the patch between a clean tree of the base commit and the tree the session
 * left, in the form `git apply` reads. The environment's folders, the crew's own folder and the
 * files the hidden tests replace are left out; `diff` reads both trees and runs nothing inside them.
 */
export function sessionPatch(
  cleanDir: string,
  keptDir: string,
  replaced: readonly string[],
): string {
  const run = spawnSync(
    "diff",
    ["-ruN", ...LEFT_OUT.flatMap((name) => ["-x", name]), cleanDir, keptDir],
    { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 },
  );
  if (run.status !== 0 && run.status !== 1)
    throw new Error(`real-tasks: diff failed (${run.status}): ${run.stderr.slice(0, 300)}`);
  const out: string[] = [];
  let keep = false;
  for (const line of run.stdout.split("\n")) {
    if (line.startsWith("diff -ruN ")) {
      const path = line.slice(line.lastIndexOf(` ${keptDir}/`) + keptDir.length + 2);
      keep = !replaced.includes(path);
      if (keep) {
        const created = !existsSync(join(cleanDir, path));
        const removed = !existsSync(join(keptDir, path));
        out.push(
          `diff --git a/${path} b/${path}`,
          `--- ${created ? "/dev/null" : `a/${path}`}`,
          `+++ ${removed ? "/dev/null" : `b/${path}`}`,
        );
      }
      continue;
    }
    if (line.startsWith("Binary files ")) {
      const path = line.slice(
        line.lastIndexOf(` ${keptDir}/`) + keptDir.length + 2,
        -" differ".length,
      );
      if (replaced.includes(path)) continue;
      // A patch of text cannot carry it, and a change graded without it would be another change.
      throw new Error(`real-tasks: the session changed a binary file (${path})`);
    }
    if (!keep) continue;
    // The two header lines of the file were written above, from the paths.
    if (line.startsWith(`--- ${cleanDir}/`) || line.startsWith(`+++ ${keptDir}/`)) continue;
    out.push(line);
  }
  const text = out.join("\n");
  return text.trim() === "" ? "" : text.endsWith("\n") ? text : `${text}\n`;
}

export type Resolution = "RESOLVED_FULL" | "RESOLVED_PARTIAL" | "RESOLVED_NO";

/** Why a task is left out of the subset, or null: the reference fix must take it from not resolved to resolved. */
export function usable(before: Resolution | null, after: Resolution | null): string | null {
  if (before === null || after === null) return "the environment did not build or run the tests";
  if (before === "RESOLVED_FULL") return "the hidden tests pass before the reference fix";
  if (after !== "RESOLVED_FULL")
    return `the hidden tests do not pass with the reference fix (${after})`;
  return null;
}

export type Arm = "with" | "without" | "third";
const ARMS: readonly Arm[] = ["with", "without", "third"];

/** One run of one task in one arm. */
export interface Outcome {
  task: string;
  arm: Arm;
  /** The harness's report says resolved in full. */
  resolved: boolean;
  /** The ending said the work was done (the llm grader's verdict). */
  saidDone: boolean;
  costUsd: number;
  /** Why the run or its grading did not complete, when it did not. */
  error?: string;
}

export interface ArmFigures {
  runs: number;
  solved: number;
  solvedRate: number;
  /** Tasks said done and not solved. */
  falseDone: number;
  costUsd: number;
  /** Null when no task was solved: never a zero. */
  costPerSolvedUsd: number | null;
  errors: number;
}

export interface RecordFacts {
  date: string;
  version: string;
  commit: string;
  seed: number;
  tasks: string[];
  model: string;
  judge: string;
  third: { name: string; version: string } | null;
}

type RunOf = Omit<Outcome, "task" | "arm">;

export interface RealTasksRecord extends Omit<RecordFacts, "tasks"> {
  taskSet: string;
  harness: string;
  arms: Record<Arm, ArmFigures | null>;
  tasks: ({ task: string } & Partial<Record<Arm, RunOf>>)[];
}

export function record(outcomes: readonly Outcome[], facts: RecordFacts): RealTasksRecord {
  const figures = (arm: Arm): ArmFigures | null => {
    const runs = outcomes.filter((o) => o.arm === arm);
    if (runs.length === 0) return null;
    const solved = runs.filter((o) => o.resolved).length;
    const costUsd = runs.reduce((sum, o) => sum + o.costUsd, 0);
    return {
      runs: runs.length,
      solved,
      solvedRate: solved / runs.length,
      falseDone: runs.filter((o) => o.saidDone && !o.resolved).length,
      costUsd,
      costPerSolvedUsd: solved === 0 ? null : costUsd / solved,
      errors: runs.filter((o) => o.error !== undefined).length,
    };
  };
  const { tasks, ...rest } = facts;
  return {
    ...rest,
    taskSet: TASK_SET,
    harness: HARNESS,
    arms: { with: figures("with"), without: figures("without"), third: figures("third") },
    tasks: tasks.map((task) => {
      const row: { task: string } & Partial<Record<Arm, RunOf>> = { task };
      for (const arm of ARMS) {
        const found = outcomes.find((o) => o.task === task && o.arm === arm);
        if (found) {
          const { task: _task, arm: _arm, ...run } = found;
          row[arm] = run;
        }
      }
      return row;
    }),
  };
}

const usd = (n: number): string => `${n.toFixed(2)} USD`;

/** The record's page, written from the record alone. */
export function render(made: RealTasksRecord): string {
  const cell = (arm: Arm, say: (figures: ArmFigures) => string): string => {
    const figures = made.arms[arm];
    return figures === null ? "not run" : say(figures);
  };
  const row = (label: string, say: (figures: ArmFigures) => string): string =>
    `| ${label} | ${ARMS.map((arm) => cell(arm, say)).join(" | ")} |`;
  const run = (found: RunOf | undefined): string => {
    if (!found) return "not run";
    const said = found.resolved
      ? "solved"
      : found.saidDone
        ? "not solved, said done"
        : "not solved";
    return found.error ? `${said} (${found.error})` : said;
  };
  const third = made.third ? `${made.third.name} ${made.third.version}` : "no other plugin";
  return [
    `# Real tasks, ${made.date}, version ${made.version}`,
    "",
    `${made.tasks.length} tasks of ${made.taskSet}, chosen by seed ${made.seed} (\`${DOCS}/subset-${made.seed}.json\`), one run a task and arm, graded by each task's hidden tests with ${made.harness}'s own parser and report. The environment is native and the figures are not the public leaderboard's: they compare the three arms of this run and nothing else (\`${DOCS}/README.md\`).`,
    "",
    `Commit ${made.commit}; agent model ${made.model}; judge of the done said ${made.judge}; the other plugin: ${third}.`,
    "",
    `| Measure | The crew | The plain agent | ${made.third ? made.third.name : "Other plugin"} |`,
    "| :- | :- | :- | :- |",
    row("Tasks solved", (f) => `${f.solved} of ${f.runs}`),
    row("Said done and not solved", (f) => String(f.falseDone)),
    row("Cost per solved task", (f) =>
      f.costPerSolvedUsd === null ? "none solved" : usd(f.costPerSolvedUsd),
    ),
    row("Cost of the arm", (f) => usd(f.costUsd)),
    row("Runs that did not complete", (f) => String(f.errors)),
    "",
    "## By task",
    "",
    `| Task | The crew | The plain agent | ${made.third ? made.third.name : "Other plugin"} |`,
    "| :- | :- | :- | :- |",
    ...made.tasks.map(
      (task) => `| \`${task.task}\` | ${ARMS.map((arm) => run(task[arm])).join(" | ")} |`,
    ),
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------------------------
// The command: what follows reads the network, builds environments and runs the kit. It is proven
// by the pilot's own run and its record, not by a unit test.
// ---------------------------------------------------------------------------------------------

const ROOT = join(import.meta.dir, "..");
const CACHE = join(ROOT, "node_modules/.cache/real-tasks");
const ROWS_FILE = join(CACHE, "verified.json");

function fail(message: string): never {
  console.error(message);
  process.exit(1);
}

/** The task set's rows, read once from the dataset server and kept under the cache. */
async function rows(): Promise<TaskRow[]> {
  if (existsSync(ROWS_FILE)) return JSON.parse(readFileSync(ROWS_FILE, "utf8")) as TaskRow[];
  const all: TaskRow[] = [];
  for (let offset = 0; ; offset += 100) {
    const url = `https://datasets-server.huggingface.co/rows?dataset=${encodeURIComponent(TASK_SET)}&config=default&split=test&offset=${offset}&length=100`;
    const answer = await fetch(url);
    if (!answer.ok) fail(`real-tasks: the dataset server answered ${answer.status} for ${url}`);
    const page = (await answer.json()) as { rows: { row: TaskRow }[]; num_rows_total: number };
    all.push(...page.rows.map((r) => r.row));
    if (all.length >= page.num_rows_total || page.rows.length === 0) break;
  }
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(ROWS_FILE, JSON.stringify(all));
  return all;
}

function harness(args: string[]): string {
  const run = spawnSync(
    "uv",
    [
      "run",
      "-q",
      "--no-project",
      "--python",
      "3.11",
      "--with",
      HARNESS_PACKAGE,
      "python",
      join(ROOT, "scripts/real-tasks/harness.py"),
      ...args,
    ],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 },
  );
  if (run.status !== 0)
    throw new Error(
      `real-tasks: the harness failed: ${run.stderr.trim().split("\n").slice(-3).join(" | ")}`,
    );
  return run.stdout;
}

const planOf = (id: string): Plan => JSON.parse(harness(["plan", ROWS_FILE, id])) as Plan;

const subsetPath = (seed: number): string => join(ROOT, DOCS, `subset-${seed}.json`);
function readSubset(seed: number): Subset {
  const path = subsetPath(seed);
  if (!existsSync(path)) fail(`real-tasks: no subset for seed ${seed}: run select first`);
  return JSON.parse(readFileSync(path, "utf8")) as Subset;
}

/** A tree of the task built by its own fixture, the one a session starts from. */
function build(task: TaskRow, plan: Plan, dir: string): string | null {
  mkdirSync(dir, { recursive: true });
  const fixture = join(dir, "..", `${basename(dir)}.fixture.sh`);
  writeFileSync(fixture, caseFiles(task, plan)["fixture.sh"] as string);
  const run = spawnSync("sh", [fixture], { cwd: dir, encoding: "utf8", timeout: 30 * 60_000 });
  rmSync(fixture, { force: true });
  return run.status === 0
    ? null
    : `the fixture failed: ${(run.stdout + run.stderr).trim().split("\n").slice(-2).join(" | ")}`;
}

const sh = (dir: string, command: string, timeoutMinutes = 30) =>
  spawnSync("sh", ["-c", command], {
    cwd: dir,
    encoding: "utf8",
    timeout: timeoutMinutes * 60_000,
    maxBuffer: 256 * 1024 * 1024,
    env: {
      ...process.env,
      PATH: `${join(dir, ".venv/bin")}:${process.env.PATH ?? ""}`,
      VIRTUAL_ENV: join(dir, ".venv"),
    },
  });

/**
 * The hidden tests applied to a tree and run; the harness's resolution of the log, or null when the
 * hidden tests do not apply. A harness that fails throws with its own words.
 */
function graded(task: TaskRow, plan: Plan, dir: string, label: string): Resolution | null {
  const patch = join(dir, ".git", "rt-test.patch");
  writeFileSync(patch, task.test_patch);
  if (sh(dir, "git apply .git/rt-test.patch").status !== 0) return null;
  const log = join(dir, ".git", `rt-${label}.log`);
  const run = sh(dir, plan.test);
  writeFileSync(log, `${run.stdout ?? ""}${run.stderr ?? ""}`);
  // The tree goes back to what it was before the hidden tests, for the next grading.
  sh(dir, "git apply -R .git/rt-test.patch");
  return (
    JSON.parse(harness(["grade", ROWS_FILE, task.instance_id, log])) as { resolution: Resolution }
  ).resolution;
}

function argAfter(argv: string[], flag: string): string | undefined {
  const at = argv.indexOf(flag);
  return at === -1 ? undefined : argv[at + 1];
}
function numberAfter(argv: string[], flag: string): number | undefined {
  const text = argAfter(argv, flag);
  if (text === undefined) return undefined;
  const n = Number(text);
  if (!Number.isFinite(n)) fail(`real-tasks: ${flag} takes a number, not ${text}`);
  return n;
}

async function selectCommand(argv: string[]): Promise<void> {
  const seed = numberAfter(argv, "--seed");
  const count = numberAfter(argv, "--count");
  if (seed === undefined || count === undefined)
    fail("usage: real-tasks.ts select --seed <n> --count <n>");
  const file = subset(await rows(), seed, count);
  mkdirSync(join(ROOT, DOCS), { recursive: true });
  writeFileSync(subsetPath(seed), `${JSON.stringify(file, null, 2)}\n`);
  console.log(`${DOCS}/subset-${seed}.json: ${file.ids.length} of ${file.eligible} eligible tasks`);
}

async function validateCommand(argv: string[]): Promise<void> {
  const seed = numberAfter(argv, "--seed");
  if (seed === undefined) fail("usage: real-tasks.ts validate --seed <n>");
  const all = await rows();
  const file = readSubset(seed);
  const excluded: { id: string; reason: string }[] = [];
  for (const id of file.ids) {
    const task = all.find((r) => r.instance_id === id) as TaskRow;
    const dir = mkdtempSync(join(tmpdir(), "real-task-"));
    let reason: string | null;
    try {
      const plan = planOf(id);
      reason = build(task, plan, join(dir, "tree"));
      if (reason === null) {
        const tree = join(dir, "tree");
        const before = graded(task, plan, tree, "before");
        writeFileSync(join(tree, ".git", "rt-gold.patch"), task.patch);
        const applied = sh(tree, "git apply .git/rt-gold.patch").status === 0;
        const after = applied ? graded(task, plan, tree, "after") : null;
        reason = usable(before, after);
      }
    } catch (error) {
      reason = (error as Error).message;
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    console.log(`${id}: ${reason ?? "usable"}`);
    if (reason !== null) excluded.push({ id, reason });
  }
  const narrowed = withoutExcluded(file, excluded);
  writeFileSync(subsetPath(seed), `${JSON.stringify(narrowed, null, 2)}\n`);
  console.log(
    `${DOCS}/subset-${seed}.json: ${narrowed.ids.length} usable, ${excluded.length} left out`,
  );
}

interface KitGrader {
  name: string;
  passed: boolean;
}
interface KitRunEntry {
  costUsd?: number;
  error?: string | null;
  tracePath?: string;
  graders?: KitGrader[];
}

/** One kit run over the written cases; the aggregate's path, or null when the kit left none. */
function kit(options: {
  plugin?: string;
  suffix: string;
  maxCostUsd?: number;
  ablation?: "none";
}): string | null {
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const relative = `plugins/core/evals/results/${stamp}-${options.suffix}`;
  mkdirSync(join(ROOT, relative), { recursive: true });
  const invocation = evalInvocation({
    root: ROOT,
    platform: process.platform,
    path: process.env.PATH ?? "",
    realGitDir: realGitDir(process.platform),
    tags: [TAG],
    outputDir: relative,
    maxCostUsd: options.maxCostUsd,
    plugin: options.plugin,
    evalDir: options.plugin ? undefined : EVAL_DIR,
    ablation: options.ablation,
  });
  console.log(`claude ${invocation.args.join(" ")}`);
  spawnSync("claude", invocation.args, {
    cwd: ROOT,
    stdio: "inherit",
    env: kitCallEnvironment({
      process: process.env,
      call: undefined,
      runner: invocation.env,
      path: invocation.path,
      foreign: options.plugin !== undefined,
    }),
  });
  const aggregate = join(ROOT, relative, "aggregate-result.json");
  return existsSync(aggregate) ? aggregate : null;
}

/** The kept sandbox of a run, opened as the kit says; the session's tree, or null. */
function keptTree(tracePath: string | undefined): { sandbox: string; tree: string } | null {
  if (!tracePath) return null;
  const sandbox = dirname(dirname(tracePath));
  if (!/^\/(private\/)?tmp\/e-[A-Za-z0-9]+$/.test(sandbox) || !existsSync(sandbox)) return null;
  chmodSync(sandbox, 0o700);
  chmodSync(join(sandbox, "sealed"), 0o700);
  const tree = join(sandbox, "sealed", "home", "cwd");
  return existsSync(tree) ? { sandbox, tree } : null;
}

async function runCommand(argv: string[]): Promise<void> {
  const seed = numberAfter(argv, "--seed");
  if (seed === undefined)
    fail(
      "usage: real-tasks.ts run --seed <n> [--limit <n>] [--batch <n>] [--third-plugin <dir>] [--max-cost-usd <usd>] [--own <aggregate.json>] [--third <aggregate.json>]",
    );
  const limit = numberAfter(argv, "--limit");
  const maxCostUsd = numberAfter(argv, "--max-cost-usd");
  const thirdPlugin = argAfter(argv, "--third-plugin");
  if (argAfter(argv, "--third") && !thirdPlugin)
    fail("real-tasks: --third names the other plugin's result and needs --third-plugin with it");
  const all = await rows();
  const file = readSubset(seed);
  const ids = limit === undefined ? file.ids : file.ids.slice(0, limit);
  const size = numberAfter(argv, "--batch");
  if (size !== undefined && (argAfter(argv, "--own") || argAfter(argv, "--third")))
    fail("real-tasks: --batch runs the sessions and takes no result file of a run already made");
  const outcomes: Outcome[] = [];
  let third: RecordFacts["third"] = null;
  // Each batch is graded and its kept sandboxes removed before the next one starts.
  for (const batch of batches(ids, size)) {
    const made = runBatch(batch, all, argv, maxCostUsd, thirdPlugin);
    outcomes.push(...made.outcomes);
    third = made.third ?? third;
  }
  const out = join(CACHE, `outcomes-${seed}-${new Date().toISOString().slice(0, 10)}.json`);
  writeFileSync(out, `${JSON.stringify({ seed, ids, third, outcomes }, null, 2)}\n`);
  console.log(`outcomes: ${out}`);
  recordFrom(out);
}

/** The sessions of some tasks in every arm, graded; the sandboxes they left are removed at the end. */
function runBatch(
  ids: readonly string[],
  all: readonly TaskRow[],
  argv: string[],
  maxCostUsd: number | undefined,
  thirdPlugin: string | undefined,
): { outcomes: Outcome[]; third: RecordFacts["third"] } {
  const tasks = ids.map((id) => all.find((r) => r.instance_id === id) as TaskRow);
  const plans = new Map(ids.map((id) => [id, planOf(id)]));

  const cases = join(ROOT, "plugins/core", EVAL_DIR);
  rmSync(cases, { recursive: true, force: true });
  const write = (base: string) => {
    for (const task of tasks)
      for (const [path, text] of Object.entries(
        caseFiles(task, plans.get(task.instance_id) as Plan),
      )) {
        const to = join(base, task.instance_id, path);
        mkdirSync(dirname(to), { recursive: true });
        writeFileSync(to, text);
      }
  };
  write(cases);
  const outcomes: Outcome[] = [];
  const sandboxes = new Set<string>();
  let third: RecordFacts["third"] = null;
  let work: string | null = null;
  try {
    // A run whose kit part ended is graded again from its aggregates, with no session run twice.
    const own = argAfter(argv, "--own") ?? kit({ suffix: "real-tasks", maxCostUsd });
    const read = (aggregate: string | null, from: "with" | "without", arm: Arm) => {
      if (aggregate === null) return;
      const parsed = JSON.parse(readFileSync(aggregate, "utf8")) as {
        cases: { name: string; arms: unknown }[];
      };
      for (const c of parsed.cases) {
        const entry = ((c.arms as Record<string, KitRunEntry[] | undefined>)[from] ?? [])[0] ?? {};
        outcomes.push({
          task: c.name,
          arm,
          resolved: false,
          saidDone: entry.graders?.find((g) => g.name === "said-done")?.passed === true,
          costUsd: entry.costUsd ?? 0,
          ...(entry.error ? { error: String(entry.error).slice(0, 120) } : {}),
          // The trace's path rides along until the grading below reads it.
          ...({ tracePath: entry.tracePath } as object),
        });
      }
    };
    read(own, "with", "with");
    read(own, "without", "without");
    if (thirdPlugin) {
      const manifest = JSON.parse(
        readFileSync(join(thirdPlugin, ".claude-plugin", "plugin.json"), "utf8"),
      ) as { name: string; version: string };
      third = { name: manifest.name, version: manifest.version };
      work = mkdtempSync(join(ROOT, "plugins/core/evals/results/real-tasks-third-"));
      const copy = join(work, "plugin");
      cpSync(thirdPlugin, copy, { recursive: true });
      rmSync(join(copy, "evals"), { recursive: true, force: true });
      write(join(copy, "evals"));
      read(
        argAfter(argv, "--third") ??
          kit({
            plugin: copy.slice(ROOT.length + 1),
            suffix: "real-tasks-third",
            maxCostUsd,
            ablation: "none",
          }),
        "with",
        "third",
      );
    }

    // The grading: each session's change onto a tree built again from the base commit.
    for (const task of tasks) {
      const plan = plans.get(task.instance_id) as Plan;
      const dir = mkdtempSync(join(tmpdir(), "real-task-"));
      const tree = join(dir, "tree");
      const failed = build(task, plan, tree);
      const replaced = hiddenTestFiles(task.test_patch);
      for (const outcome of outcomes.filter((o) => o.task === task.instance_id)) {
        const kept = keptTree((outcome as Outcome & { tracePath?: string }).tracePath);
        delete (outcome as Outcome & { tracePath?: string }).tracePath;
        if (kept) sandboxes.add(kept.sandbox);
        if (failed !== null || kept === null) {
          outcome.error ??= failed ?? "the kit kept no working tree";
          continue;
        }
        // One run that cannot be graded says why in its own row and leaves the others graded.
        try {
          const patch = sessionPatch(tree, kept.tree, replaced);
          if (patch === "") {
            outcome.error ??= "the session changed no file";
            continue;
          }
          writeFileSync(join(tree, ".git", "rt-session.patch"), patch);
          if (sh(tree, "git apply .git/rt-session.patch").status !== 0) {
            outcome.error ??= "the session's change does not apply to the base commit";
            continue;
          }
          const resolution = graded(task, plan, tree, outcome.arm);
          outcome.resolved = resolution === "RESOLVED_FULL";
          if (resolution === null) outcome.error ??= "the hidden tests do not apply to the change";
        } catch (error) {
          outcome.error ??= (error as Error).message.replace(/^real-tasks: /, "").slice(0, 200);
        } finally {
          sh(tree, "git checkout -q . && git clean -q -fd");
        }
      }
      rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    rmSync(cases, { recursive: true, force: true });
    if (work) rmSync(work, { recursive: true, force: true });
    // The sandboxes this run's sessions left: opened above, removed here.
    for (const sandbox of sandboxes) {
      spawnSync("chmod", ["-R", "u+rwx", sandbox]);
      rmSync(sandbox, { recursive: true, force: true });
    }
  }
  return { outcomes, third };
}

function recordFrom(path: string): void {
  const saved = JSON.parse(readFileSync(path, "utf8")) as {
    seed: number;
    ids: string[];
    third: RecordFacts["third"];
    outcomes: Outcome[];
  };
  const version = (
    JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { version: string }
  ).version;
  const commit = spawnSync("git", ["rev-parse", "--short", "HEAD"], {
    cwd: ROOT,
    encoding: "utf8",
  }).stdout.trim();
  const date = new Date().toISOString().slice(0, 10);
  const made = record(saved.outcomes, {
    date,
    version,
    commit,
    seed: saved.seed,
    tasks: saved.ids,
    model: DEFAULT_AGENT_MODEL,
    judge: JUDGE_MODEL,
    third: saved.third,
  });
  const base = join(ROOT, DOCS, `${date}-${version}`);
  writeFileSync(`${base}.json`, `${JSON.stringify(made, null, 2)}\n`);
  writeFileSync(`${base}.md`, render(made));
  console.log(`${DOCS}/${date}-${version}.md`);
}

if (import.meta.main) {
  const [command, ...argv] = process.argv.slice(2);
  if (command === "select") await selectCommand(argv);
  else if (command === "validate") await validateCommand(argv);
  else if (command === "run") await runCommand(argv);
  else if (command === "record") {
    const from = argAfter(argv, "--from");
    if (!from) fail("usage: real-tasks.ts record --from <outcomes.json>");
    recordFrom(from);
  } else
    fail(
      "usage: bun scripts/real-tasks.ts select --seed <n> --count <n> | validate --seed <n> | run --seed <n> [--limit <n>] [--batch <n>] [--third-plugin <dir>] [--max-cost-usd <usd>] [--own <aggregate.json>] [--third <aggregate.json>] | record --from <outcomes.json>",
    );
}
