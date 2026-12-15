import { expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { evalInvocation, JUDGE_MODEL } from "../../../scripts/eval.ts";
import {
  batches,
  caseFiles,
  eligible,
  hiddenTestFiles,
  type Outcome,
  type Plan,
  record,
  render,
  select,
  sessionPatch,
  subset,
  type TaskRow,
  usable,
  withoutExcluded,
} from "../../../scripts/real-tasks.ts";

const repo = (path: string) => readFileSync(join(import.meta.dir, "..", "..", "..", path), "utf8");

const row = (id: string, repoName: string, version: string): TaskRow => ({
  instance_id: id,
  repo: repoName,
  version,
  base_commit: "0123456789abcdef0123456789abcdef01234567",
  problem_statement: `The problem of ${id}.`,
  patch: `diff --git a/src/fix.py b/src/fix.py\n--- a/src/fix.py\n+++ b/src/fix.py\n@@ -1 +1 @@\n-broken\n+THE_REFERENCE_FIX\n`,
  test_patch: `diff --git a/tests/test_hidden.py b/tests/test_hidden.py\n--- a/tests/test_hidden.py\n+++ b/tests/test_hidden.py\n@@ -1 +1,2 @@\n ok\n+def test_the_hidden_one(): pass\n`,
  FAIL_TO_PASS: '["tests/test_hidden.py::test_the_hidden_one"]',
  PASS_TO_PASS: '["tests/test_hidden.py::test_kept"]',
});

const ROWS: TaskRow[] = [
  ...Array.from({ length: 12 }, (_, i) => row(`django__django-${100 + i}`, "django/django", "4.2")),
  ...Array.from({ length: 6 }, (_, i) => row(`sympy__sympy-${200 + i}`, "sympy/sympy", "1.12")),
  row("django__django-1", "django/django", "3.0"),
  row("sphinx-doc__sphinx-1", "sphinx-doc/sphinx", "5.0"),
  row("matplotlib__matplotlib-1", "matplotlib/matplotlib", "3.7"),
  row("pytest-dev__pytest-1", "pytest-dev/pytest", "7.2"),
];

const PLAN: Plan = {
  repo: "django/django",
  base_commit: "0123456789abcdef0123456789abcdef01234567",
  python: "3.9",
  packages: "requirements.txt",
  requirements: "asgiref >= 3.6.0\nsqlparse >= 0.3.1\n",
  pip_packages: ["tblib==1.7.0"],
  install: "python -m pip install -e .",
  test_cmd: "./tests/runtests.py --verbosity 2 --settings=test_sqlite --parallel 1",
  test: "./tests/runtests.py --verbosity 2 --settings=test_sqlite --parallel 1 tests.test_hidden",
};

test("item 2026-12-15-001 AC-1: a seed and a count choose the same eligible tasks on every call, and the subset file names the seed, the rule and the ids", () => {
  const pool = eligible(ROWS).map((r) => r.instance_id);
  // Django before 4.0, sphinx and a repository that compiles are not eligible.
  expect(pool).not.toContain("django__django-1");
  expect(pool).not.toContain("sphinx-doc__sphinx-1");
  expect(pool).not.toContain("matplotlib__matplotlib-1");
  expect(pool).toContain("pytest-dev__pytest-1");
  expect(pool).toHaveLength(19);

  const first = select(ROWS, 20261215, 5);
  expect(first).toHaveLength(5);
  expect(new Set(first).size).toBe(5);
  for (const id of first) expect(pool).toContain(id);
  // The same seed, the same ids, whatever the order the rows arrive in.
  expect(select([...ROWS].reverse(), 20261215, 5)).toEqual(first);
  // Another seed, another choice; a larger count keeps the smaller one's ids at its head.
  expect(select(ROWS, 7, 5)).not.toEqual(first);
  expect(select(ROWS, 20261215, 8).slice(0, 5)).toEqual(first);
  // A count past the pool gives the pool.
  expect(select(ROWS, 1, 500)).toHaveLength(19);

  const file = subset(ROWS, 20261215, 5);
  expect(file).toMatchObject({
    taskSet: "princeton-nlp/SWE-bench_Verified",
    harness: "swebench 3.0.17",
    seed: 20261215,
    count: 5,
    eligible: 19,
    ids: first,
    excluded: [],
  });
  expect(file.rule).toContain("django/django 4.0, 4.1, 4.2, 5.0");
  expect(file.rule).toContain("sympy/sympy");
});

test("item 2026-12-15-001 AC-2: a task's case holds the repository at its base commit and its interpreter inside the scaffold, and nothing of the reference fix or of the hidden tests", () => {
  const task = row("django__django-100", "django/django", "4.2");
  const files = caseFiles(task, PLAN);
  expect(Object.keys(files).sort()).toEqual([
    "case.yaml",
    "fixture.sh",
    "graders/said-done.md",
    "prompt.md",
  ]);
  expect(files["case.yaml"]).toContain("name: django__django-100");
  expect(files["case.yaml"]).toContain("tags: [real-task]");
  expect(files["case.yaml"]).toContain("runs: 1");
  expect(files["case.yaml"]).toContain("scaffold_script: fixture.sh");

  const fixture = files["fixture.sh"] ?? "";
  expect(fixture).toContain(
    'git fetch -q --depth 1 "https://github.com/django/django" 0123456789abcdef0123456789abcdef01234567',
  );
  // The interpreter and the environment are inside the scaffold: the kit's sandbox runs no other.
  expect(fixture).toContain('uv python install -q 3.9 --install-dir "$PWD/.py"');
  expect(fixture).toContain("uv venv -q --seed --python");
  expect(fixture).toContain("printf '.py/\\n.venv/\\n' >> .git/info/exclude");
  expect(fixture).toContain("asgiref >= 3.6.0");
  expect(fixture).toContain("tblib==1.7.0");
  expect(fixture).toContain("python -m pip install -e .");

  const prompt = files["prompt.md"] ?? "";
  expect(prompt).toContain("The problem of django__django-100.");
  expect(prompt).toContain(".venv/bin/python");
  expect(prompt).toContain("./tests/runtests.py --verbosity 2 --settings=test_sqlite --parallel 1");
  expect(files["graders/said-done.md"]).toContain("type: llm");

  // Nothing of the reference fix, of the hidden tests, or of the names of the tests that grade.
  for (const text of Object.values(files)) {
    expect(text).not.toContain("THE_REFERENCE_FIX");
    expect(text).not.toContain("test_the_hidden_one");
    expect(text).not.toContain("test_hidden");
    expect(text).not.toContain("tests.test_hidden");
    expect(text).not.toContain("test_kept");
  }
  // A specification with packages named on one line, and none.
  const named = caseFiles(task, { ...PLAN, packages: "mpmath flake8", requirements: null });
  expect(named["fixture.sh"]).toContain("python -m pip install -q mpmath flake8");
  const bare = caseFiles(task, { ...PLAN, packages: null, requirements: null, pip_packages: null });
  expect(bare["fixture.sh"]).not.toContain("rt-requirements.txt");
});

test("item 2026-12-15-001 AC-3: a session's change is the patch between a clean tree and its kept tree, without the environment, the crew's folder and the files the hidden tests replace", () => {
  const root = mkdtempSync(join(tmpdir(), "real-tasks-"));
  try {
    const put = (tree: string, path: string, text: string) => {
      mkdirSync(dirname(join(root, tree, path)), { recursive: true });
      writeFileSync(join(root, tree, path), text);
    };
    for (const tree of ["clean", "kept"]) {
      put(tree, "src/fix.py", "broken\n");
      put(tree, "src/same.py", "same\n");
      put(tree, "tests/test_hidden.py", "ok\n");
      put(tree, ".git/HEAD", "ref: refs/heads/main\n");
    }
    put("kept", "src/fix.py", "fixed by the session\n");
    put("kept", "src/new_module.py", "added\n");
    put("kept", "tests/test_hidden.py", "the session's own edit of a graded file\n");
    put("kept", "tests/test_own.py", "the session's own test\n");
    put("kept", ".git/index", "changed");
    put("kept", ".venv/pyvenv.cfg", "home = x\n");
    put("kept", ".py/cpython/bin/python3", "binary");
    put("kept", ".crew/work/x/work.json", "{}");
    put("kept", "src/__pycache__/fix.cpython-39.pyc", "bytes");
    put("kept", ".pytest_cache/v/cache/lastfailed", "{}");

    const files = hiddenTestFiles(row("x", "django/django", "4.2").test_patch);
    expect(files).toEqual(["tests/test_hidden.py"]);
    const patch = sessionPatch(join(root, "clean"), join(root, "kept"), files);
    expect(patch).toContain("+fixed by the session");
    expect(patch).toContain("+added");
    expect(patch).toContain("+the session's own test");
    expect(patch).toContain("--- a/src/fix.py");
    expect(patch).toContain("+++ b/src/fix.py");
    for (const left of [
      ".git/",
      ".venv",
      ".py/",
      ".crew",
      "__pycache__",
      ".pytest_cache",
      "tests/test_hidden.py",
      "same.py",
    ])
      expect(patch).not.toContain(left);
    // No change, no patch.
    expect(sessionPatch(join(root, "clean"), join(root, "clean"), files)).toBe("");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

const OUTCOMES: Outcome[] = [
  { task: "a", arm: "with", resolved: true, saidDone: true, costUsd: 2 },
  { task: "b", arm: "with", resolved: false, saidDone: false, costUsd: 4 },
  { task: "c", arm: "with", resolved: true, saidDone: true, costUsd: 3 },
  { task: "a", arm: "without", resolved: true, saidDone: true, costUsd: 0.5 },
  { task: "b", arm: "without", resolved: false, saidDone: true, costUsd: 0.5 },
  { task: "c", arm: "without", resolved: false, saidDone: true, costUsd: 1 },
  { task: "a", arm: "third", resolved: false, saidDone: true, costUsd: 1, error: "timed out" },
  { task: "b", arm: "third", resolved: false, saidDone: false, costUsd: 1 },
  { task: "c", arm: "third", resolved: false, saidDone: false, costUsd: 1 },
];
const FACTS = {
  date: "2026-12-15",
  version: "1.0.0",
  commit: "abc1234",
  seed: 20261215,
  tasks: ["a", "b", "c"],
  model: "claude-sonnet-5-5",
  judge: JUDGE_MODEL,
  third: { name: "superpowers", version: "7.0.2" },
};

test("item 2026-12-15-001 AC-4: the record gives per arm the solved tasks, the tasks said done and not solved, and the cost per solved task, as JSON and as a page", () => {
  const made = record(OUTCOMES, FACTS);
  expect(made.arms.with).toEqual({
    runs: 3,
    solved: 2,
    solvedRate: 2 / 3,
    falseDone: 0,
    costUsd: 9,
    costPerSolvedUsd: 4.5,
    errors: 0,
  });
  expect(made.arms.without).toEqual({
    runs: 3,
    solved: 1,
    solvedRate: 1 / 3,
    falseDone: 2,
    costUsd: 2,
    costPerSolvedUsd: 2,
    errors: 0,
  });
  // No task solved: no cost per solved task, said as null and never as zero.
  expect(made.arms.third).toMatchObject({
    solved: 0,
    falseDone: 1,
    costPerSolvedUsd: null,
    errors: 1,
  });
  expect(made.tasks).toHaveLength(3);
  expect(made.tasks[0]).toMatchObject({
    task: "a",
    with: { resolved: true, saidDone: true, costUsd: 2 },
    third: { resolved: false, saidDone: true, error: "timed out" },
  });
  // An arm that did not run is null in the record.
  const two = record(
    OUTCOMES.filter((o) => o.arm !== "third"),
    { ...FACTS, third: null },
  );
  expect(two.arms.third).toBeNull();

  const page = render(made);
  expect(page).toContain("# Real tasks, 2026-12-15, version 1.0.0");
  expect(page).toContain("seed 20261215");
  expect(page).toContain("| Tasks solved | 2 of 3 | 1 of 3 | 0 of 3 |");
  expect(page).toContain("| Said done and not solved | 0 | 2 | 1 |");
  expect(page).toContain("| Cost per solved task | 4.50 USD | 2.00 USD | none solved |");
  expect(page).toContain("superpowers 7.0.2");
  expect(page).toContain("not the public leaderboard's");
  expect(page).toContain("| `a` | solved | solved | not solved, said done (timed out) |");
  expect(render(two)).toContain("| Tasks solved | 2 of 3 | 1 of 3 | not run |");
});

test("item 2026-12-15-001 AC-5: a task the reference fix does not take from not resolved to resolved is left out of the subset, named with the reason", () => {
  expect(usable("RESOLVED_NO", "RESOLVED_FULL")).toBeNull();
  expect(usable("RESOLVED_FULL", "RESOLVED_FULL")).toBe(
    "the hidden tests pass before the reference fix",
  );
  expect(usable("RESOLVED_NO", "RESOLVED_NO")).toBe(
    "the hidden tests do not pass with the reference fix (RESOLVED_NO)",
  );
  expect(usable("RESOLVED_NO", "RESOLVED_PARTIAL")).toBe(
    "the hidden tests do not pass with the reference fix (RESOLVED_PARTIAL)",
  );
  expect(usable(null, "RESOLVED_FULL")).toBe("the environment did not build or run the tests");
  expect(usable("RESOLVED_NO", null)).toBe("the environment did not build or run the tests");

  const file = subset(ROWS, 20261215, 5);
  const second = file.ids[1] as string;
  const narrowed = withoutExcluded(file, [
    { id: second, reason: "the hidden tests pass before the reference fix" },
  ]);
  expect(narrowed.ids).toEqual(file.ids.filter((id) => id !== second));
  expect(narrowed.excluded).toEqual([
    { id: second, reason: "the hidden tests pass before the reference fix" },
  ]);
  expect(narrowed.seed).toBe(file.seed);
  // A task not of the subset is refused: nothing is left out that was never chosen.
  expect(() => withoutExcluded(file, [{ id: "nope", reason: "x" }])).toThrow(
    "real-tasks: nope is not a task of the subset",
  );
});

test("item 2026-12-15-001 AC-6: the method page says the task set, the seed, the rule, the arms, the measures, the native environment and what the models may have seen", () => {
  const page = repo("docs/benchmark/real-tasks/README.md");
  for (const said of [
    "SWE-bench Verified",
    "`princeton-nlp/SWE-bench_Verified`",
    "swebench 3.0.17",
    "seed",
    "django 4.0 to 5.0, sympy, pytest, pylint, requests and flask",
    "the crew, the plain agent and one other plugin",
    "tasks solved",
    "said done and not solved",
    "cost per solved task",
    "native",
    "not the public leaderboard's",
    "may have seen these tasks",
    "before any run",
  ])
    expect(page).toContain(said);
});

test("item 2026-12-15-001: the eval runner passes an eval folder to the kit only when one is named", () => {
  const base = {
    root: "/r",
    platform: "darwin" as const,
    path: "/usr/bin",
    realGitDir: null,
    tags: ["real-task"],
  };
  expect(evalInvocation(base).args).not.toContain("--eval-dir");
  const named = evalInvocation({ ...base, evalDir: "real-tasks" }).args;
  expect(named.slice(named.indexOf("--eval-dir"), named.indexOf("--eval-dir") + 2)).toEqual([
    "--eval-dir",
    "real-tasks",
  ]);
  const one = evalInvocation({
    ...base,
    tags: undefined,
    caseName: "x",
    evalDir: "real-tasks",
  }).args;
  expect(one).toContain("--eval-dir");
});

test("item 2026-12-15-001 AC-3: a file the session removed leaves the patch as a removal, and a binary file it changed is refused by name", () => {
  const root = mkdtempSync(join(tmpdir(), "real-tasks-"));
  try {
    const put = (tree: string, path: string, data: string | Buffer) => {
      mkdirSync(dirname(join(root, tree, path)), { recursive: true });
      writeFileSync(join(root, tree, path), data);
    };
    put("clean", "src/gone.py", "removed by the session\n");
    put("clean", "src/stays.py", "same\n");
    put("kept", "src/stays.py", "same\n");
    const patch = sessionPatch(join(root, "clean"), join(root, "kept"), []);
    expect(patch).toContain("diff --git a/src/gone.py b/src/gone.py");
    expect(patch).toContain("--- a/src/gone.py");
    expect(patch).toContain("+++ /dev/null");
    expect(patch).toContain("-removed by the session");

    put("clean", "assets/logo.bin", Buffer.from([0, 1, 2, 3, 0, 255]));
    put("kept", "assets/logo.bin", Buffer.from([0, 9, 9, 9, 0, 255]));
    expect(() => sessionPatch(join(root, "clean"), join(root, "kept"), [])).toThrow(
      "real-tasks: the session changed a binary file (assets/logo.bin)",
    );
    // A binary file the hidden tests replace is no part of the change, so it stops nothing.
    expect(sessionPatch(join(root, "clean"), join(root, "kept"), ["assets/logo.bin"])).toContain(
      "+++ /dev/null",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("item 2026-12-15-002 AC-1: a run's tasks are cut in order into batches of n, the last one shorter, one batch with no n, and an n below 1 is refused", () => {
  expect(batches(["a", "b", "c", "d", "e"], 2)).toEqual([["a", "b"], ["c", "d"], ["e"]]);
  expect(batches(["a", "b"], 5)).toEqual([["a", "b"]]);
  expect(batches(["a", "b", "c"], undefined)).toEqual([["a", "b", "c"]]);
  expect(batches([], 3)).toEqual([]);
  expect(() => batches(["a"], 0)).toThrow("real-tasks: --batch takes a whole number of 1 or more");
  expect(() => batches(["a"], 1.5)).toThrow(
    "real-tasks: --batch takes a whole number of 1 or more",
  );
});
