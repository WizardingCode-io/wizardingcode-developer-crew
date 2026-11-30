// The e2e gate's Lighthouse step (item 2026-11-30-004, the user's decision of 2026-11-30): a fake
// `lighthouse` on the environment's PATH writes a report from a queue of canned values and records
// its calls, so the runs, the median, the limits, the files and the grading are proven without the
// tool or a Chrome.

import { expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { detectBrowser, mergeProfile } from "../src/detect/index.ts";
import { AUDIT_DIR } from "../src/devtools.ts";
import { runE2e } from "../src/e2e.ts";
import { PERFORMANCE_FILE, runLighthouse } from "../src/lighthouse.ts";
import { loadProfile, saveProfile } from "../src/profile.ts";
import type { Budgets, GateCommand, GateRun, Profile } from "../src/types.ts";
import { readUiEvidence } from "../src/ui.ts";
import { addCriterion, createWork } from "../src/work.ts";
import {
  DEVTOOLS_INSIGHTS,
  DEVTOOLS_REPORT,
  fakeDevtoolsCli,
  makeRepo,
  repoPaths,
  tempDir,
  testEnv,
} from "./helpers.ts";

const confirmed = (command: string): GateCommand => ({ command, source: "confirmed" });
const proposed = (command: string): GateCommand => ({ command, source: "proposed" });

const bareProfile = (browser?: Profile["browser"]): Profile => ({
  version: 1,
  detectedAt: "",
  targets: [],
  watch: { exclude: [] },
  ...(browser ? { browser } : {}),
});

test("2026-11-30-004 AC-10: a browser block with only lighthouse loads with it, and a lighthouse key that is not a command with a known source is dropped alone", () => {
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "x" } }) });
  const paths = repoPaths(root, testEnv());
  saveProfile(paths, bareProfile({ lighthouse: confirmed("lighthouse") }));
  expect(loadProfile(paths).profile?.browser).toEqual({ lighthouse: confirmed("lighthouse") });
  saveProfile(paths, {
    ...bareProfile(),
    browser: { devtools: confirmed("chrome-devtools"), lighthouse: { command: 3 } },
  } as unknown as Profile);
  expect(loadProfile(paths).profile?.browser).toEqual({ devtools: confirmed("chrome-devtools") });
  saveProfile(paths, {
    ...bareProfile(),
    browser: { lighthouse: { command: "lighthouse", source: "odd" } },
  } as unknown as Profile);
  expect(loadProfile(paths).profile?.browser).toBeUndefined();
});

/** A folder of stand-in commands for PATH, each exiting 0. */
function binDir(...names: string[]): string {
  const dir = tempDir("crew-lighthouse-bin-");
  for (const name of names) {
    writeFileSync(join(dir, name), "#!/bin/sh\nexit 0\n");
    chmodSync(join(dir, name), 0o755);
  }
  return dir;
}

test("2026-11-30-004 AC-8: detection proposes lighthouse when it is on PATH and a Chrome is found, each key on its own, and a refresh keeps each confirmed key", () => {
  const dir = binDir("lighthouse", "chrome");
  const chrome = join(dir, "chrome");
  const env = { ...testEnv(), PATH: `${dir}:/usr/bin:/bin` };
  expect(detectBrowser(env, [chrome])).toEqual({ lighthouse: proposed("lighthouse") });
  expect(detectBrowser(env, [])).toBeNull();
  const both = binDir("lighthouse", "chrome-devtools");
  expect(detectBrowser({ ...testEnv(), PATH: `${both}:/usr/bin:/bin` }, [chrome])).toEqual({
    devtools: proposed("chrome-devtools"),
    lighthouse: proposed("lighthouse"),
  });
  // A refresh: each confirmed key kept whole, the fresh detection taken for the other.
  const previous = bareProfile({
    devtools: confirmed("npx chrome-devtools-mcp"),
    lighthouse: proposed("lighthouse"),
  });
  expect(mergeProfile(previous, [], null, null).browser).toEqual({
    devtools: confirmed("npx chrome-devtools-mcp"),
  });
  const lighthouseKept = bareProfile({
    devtools: proposed("chrome-devtools"),
    lighthouse: confirmed("npx lighthouse@13.6.0"),
  });
  expect(
    mergeProfile(lighthouseKept, [], null, { devtools: proposed("chrome-devtools") }).browser,
  ).toEqual({
    devtools: proposed("chrome-devtools"),
    lighthouse: confirmed("npx lighthouse@13.6.0"),
  });
  expect(mergeProfile(lighthouseKept, [], null, null).browser).toEqual({
    lighthouse: confirmed("npx lighthouse@13.6.0"),
  });
});

/**
 * A stand-in `lighthouse`: each call takes the next line of `$FAKE_QUEUE` ("<lcp> <cls> <tbt>
 * <score> [mode]", the defaults "1000 0 0 0.9") and writes a report to its `--output-path`; a mode
 * makes it fail instead: `exit1`, `hang`, `none` (no file), `partial` (no audits), `link` (a link
 * to `$FAKE_TARGET`), `big` (over 8 MiB). Each call's arguments go to `$FAKE_CALLS`. Item
 * 2026-11-30-005: `b=S,I,F` adds a `resource-summary` whose script, image and font rows carry S, I
 * and F (a number, `null`, or `absent` for no row); `junk` adds one whose items are not rows;
 * `real` copies `$FAKE_REAL`, a real report, whole. With none of them the report has no summary.
 */
function fakeLighthouse(): string {
  const dir = tempDir("crew-lighthouse-fake-");
  writeFileSync(
    join(dir, "lighthouse"),
    `#!/bin/sh
here="$(dirname "$0")"
[ -f "$here/fake.env" ] && . "$here/fake.env"
echo "$*" >> "$FAKE_CALLS"
out=""
for a in "$@"; do case "$a" in --output-path=*) out="\${a#--output-path=}" ;; esac; done
n=$(cat "$FAKE_COUNT" 2>/dev/null || echo 0); n=$((n+1)); echo "$n" > "$FAKE_COUNT"
line=$(sed -n "\${n}p" "$FAKE_QUEUE" 2>/dev/null)
[ -z "$line" ] && line="1000 0 0 0.9"
set -- $line
case "$5" in
  exit1) exit 1 ;;
  hang) sleep 30; exit 0 ;;
  none) exit 0 ;;
  partial) echo '{"audits":{}}' > "$out"; exit 0 ;;
  link) ln -s "$FAKE_TARGET" "$out"; exit 0 ;;
  big) head -c 9000000 /dev/zero | tr '\\0' ' ' > "$out"; exit 0 ;;
  real) cp "$FAKE_REAL" "$out"; exit 0 ;;
esac
row() { [ "$2" = absent ] && return; printf ',{"resourceType":"%s","transferSize":%s}' "$1" "$2"; }
rs=""
case "$5" in
  b=*) v="\${5#b=}"; s="\${v%%,*}"; r="\${v#*,}"; i="\${r%%,*}"; f="\${r#*,}"
    rs=",\\"resource-summary\\":{\\"details\\":{\\"items\\":[{\\"resourceType\\":\\"total\\",\\"transferSize\\":1}$(row script "$s")$(row image "$i")$(row font "$f")]}}" ;;
  junk) rs=',"resource-summary":{"details":{"items":[null,3,{"resourceType":"script","transferSize":"x"}]}}' ;;
esac
printf '{"categories":{"performance":{"score":%s}},"audits":{"largest-contentful-paint":{"numericValue":%s},"cumulative-layout-shift":{"numericValue":%s},"total-blocking-time":{"numericValue":%s}%s}}' "$4" "$1" "$2" "$3" "$rs" > "$out"
`,
  );
  chmodSync(join(dir, "lighthouse"), 0o755);
  return dir;
}

/** The fake's environment: PATH with the fake first, its queue of runs, its call log and counter. */
function fakeEnv(runs: string[] = [], extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const files = tempDir("crew-lighthouse-files-");
  writeFileSync(join(files, "queue.txt"), runs.length ? `${runs.join("\n")}\n` : "");
  writeFileSync(join(files, "target.json"), "untouched");
  return {
    ...testEnv(),
    ...extra,
    PATH: `${fakeLighthouse()}:/usr/bin:/bin`,
    FAKE_QUEUE: join(files, "queue.txt"),
    FAKE_CALLS: join(files, "calls.txt"),
    FAKE_COUNT: join(files, "count.txt"),
    FAKE_TARGET: join(files, "target.json"),
  };
}

const calls = (env: NodeJS.ProcessEnv): string[] =>
  existsSync(env.FAKE_CALLS ?? "")
    ? readFileSync(env.FAKE_CALLS ?? "", "utf8")
        .trim()
        .split("\n")
    : [];

/** An item with a managed environment; `url: null` leaves `environment.url` out. */
function item(
  browser?: Profile["browser"],
  url: string | null = "http://localhost:3000/",
  budgets?: Budgets,
) {
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "exit 0" } }) });
  const paths = repoPaths(root, testEnv());
  const work = createWork(paths, "feature");
  addCriterion(work, "x");
  const profile: Profile = {
    ...bareProfile(browser),
    environment: {
      start: confirmed("true"),
      health: confirmed("true"),
      timeoutMs: 1000,
      ...(url ? { url } : {}),
    },
    ...(budgets ? { budgets } : {}),
  };
  return { root, paths, work, profile };
}

type Item = ReturnType<typeof item>;

function step(
  it: Item,
  env: NodeJS.ProcessEnv,
  extra: Partial<Parameters<typeof runLighthouse>[0]> = {},
) {
  return runLighthouse({
    paths: it.paths,
    work: it.work,
    profile: it.profile,
    pages: [it.profile.environment?.url ?? ""].filter(Boolean),
    env,
    log: "logs/e2e-test.txt",
    limits: { commandMs: 10_000, totalMs: 60_000 },
    ...extra,
  });
}

const record = (it: Item) =>
  JSON.parse(
    readFileSync(join(it.paths.crewDir, "work", it.work.id, PERFORMANCE_FILE), "utf8"),
  ) as {
    status: string;
    reason: string | null;
    pages: {
      url: string;
      runs: { lcpMs: number; cls: number; tbtMs: number; score: number | null }[];
      median: { lcpMs: number; cls: number; tbtMs: number; score: number | null } | null;
      reason: string | null;
    }[];
    offences: string[];
    advisories: string[];
    budgets?: Budgets | null;
  } & { pages: { transfer: Transfer }[] };

type Bytes = { script: number | null; image: number | null; font: number | null };
type Transfer = {
  runs: Bytes[];
  median: Bytes | null;
  missing: Partial<Record<keyof Bytes, { run: number; cause: string }>>;
};

const runsOf = (
  lcp: number[],
  cls = [0, 0, 0, 0, 0],
  tbt = [0, 0, 0, 0, 0],
  score = [0.9, 0.9, 0.9, 0.9, 0.9],
) => lcp.map((v, i) => `${v} ${cls[i]} ${tbt[i]} ${score[i]}`);

test("2026-11-30-004 AC-1: a confirmed lighthouse runs five times per page with the URL and the flags, and the record holds each page's five values and the medians", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const env = fakeEnv([
    ...runsOf(
      [1200, 1100, 1300, 1000, 1400],
      [0.01, 0.02, 0.03, 0.04, 0.05],
      [10, 20, 30, 40, 50],
      [0.9, 0.8, 0.7, 0.6, 0.5],
    ),
    ...runsOf([500, 500, 500, 500, 500]),
  ]);
  const result = await step(it, env, {
    pages: ["http://localhost:3000/", "http://localhost:3000/cart"],
  });
  const lines = calls(env);
  expect(lines).toHaveLength(10);
  const dir = join(it.paths.crewDir, "work", it.work.id, AUDIT_DIR);
  for (const [i, line] of lines.entries()) {
    const n = i < 5 ? 1 : 2;
    const k = (i % 5) + 1;
    const url = n === 1 ? "http://localhost:3000/" : "http://localhost:3000/cart";
    expect(line).toBe(
      `${url} --output=json --output-path=${join(dir, `lighthouse-perf-${n}-${k}.json`)} --only-categories=performance --form-factor=mobile --chrome-flags=--headless=new --quiet --no-enable-error-reporting`,
    );
  }
  expect(result.status).toBe("captured");
  const file = record(it);
  expect(file.status).toBe("captured");
  expect(file.pages[0]?.runs.map((r) => r.lcpMs)).toEqual([1200, 1100, 1300, 1000, 1400]);
  expect(file.pages[0]?.runs.map((r) => r.cls)).toEqual([0.01, 0.02, 0.03, 0.04, 0.05]);
  expect(file.pages[0]?.median).toEqual({ lcpMs: 1200, cls: 0.03, tbtMs: 30, score: 70 });
  expect(file.pages[1]?.median).toEqual({ lcpMs: 500, cls: 0, tbtMs: 0, score: 90 });
});

const URL1 = "http://localhost:3000/";

/** Whether the text holds a control character other than a tab or a newline. */
const hasControl = (text: string): boolean =>
  [...text].some((c) => {
    const code = c.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10) || code === 127;
  });

test("2026-11-30-004 AC-4: the median performance score is an advisory line and a score of 10 fails nothing", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const result = await step(
    it,
    fakeEnv(
      runsOf([1000, 1000, 1000, 1000, 1000], undefined, undefined, [0.1, 0.1, 0.1, 0.1, 0.1]),
    ),
  );
  expect(result.offence).toBeNull();
  expect(result.lines).toContain(`performance: score 10 on ${URL1} (median of 5)`);
  expect(record(it).advisories).toEqual([`performance: score 10 on ${URL1} (median of 5)`]);
});

test("2026-11-30-004 AC-5: no lighthouse, a proposed one, no environment.url or a failed e2e command run nothing and say why", async () => {
  const env = fakeEnv();
  const reasons: [Item, string, boolean?][] = [
    [
      item(),
      'no lighthouse in the profile: npm i -g lighthouse@13.6.0, then crew detect, or crew profile set browser.lighthouse "<cmd>"',
    ],
    [
      item({ lighthouse: proposed("lighthouse") }),
      "lighthouse proposed; crew profile confirm browser",
    ],
    [
      item({ lighthouse: proposed("lighthouse") }, null),
      "lighthouse proposed; crew profile confirm browser",
    ],
    [item({ lighthouse: confirmed("lighthouse") }, null), "no environment.url"],
    [item({ lighthouse: confirmed("lighthouse") }), "e2e command failed", true],
  ];
  for (const [it, reason, failed] of reasons) {
    const result = await step(it, env, { e2eFailed: failed ?? false });
    expect(result.status).toBe("not captured");
    expect(result.reason).toBe(reason);
    expect(result.offence).toBeNull();
    expect(result.lines).toEqual([`performance: not captured (${reason})`]);
    expect(record(it)).toMatchObject({ status: "not captured", reason });
  }
  expect(calls(env)).toEqual([]);
});

test("2026-11-30-004 AC-7: past the step's budget a page after the first is not captured (time budget) and none of its runs starts", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const env = fakeEnv();
  const result = await step(it, env, {
    pages: [URL1, "http://localhost:3000/cart"],
    limits: { commandMs: 10_000, totalMs: 1 },
  });
  expect(calls(env)).toHaveLength(5);
  expect(calls(env).every((line) => line.startsWith(URL1))).toBe(true);
  expect(record(it).pages[1]).toMatchObject({ median: null, reason: "time budget", runs: [] });
  expect(result.lines).toContain(
    "performance: not captured on http://localhost:3000/cart (time budget)",
  );
});

test("2026-11-30-004 AC-14: the gate reads the median of five LCP runs, not their mean, minimum or third run, and 2500 ms passes", async () => {
  const pass = item({ lighthouse: confirmed("lighthouse") });
  expect((await step(pass, fakeEnv(runsOf([9000, 1000, 9000, 1000, 1000])))).offence).toBeNull();
  expect(record(pass).pages[0]?.median?.lcpMs).toBe(1000);
  const fail = item({ lighthouse: confirmed("lighthouse") });
  const failed = await step(fail, fakeEnv(runsOf([3000, 1000, 3000, 1000, 3000])));
  expect(failed.offence).toBe(`performance: LCP 3000 ms on ${URL1} (median of 5, limit 2500 ms)`);
  expect(record(fail).offences).toEqual([failed.offence ?? ""]);
  const edge = item({ lighthouse: confirmed("lighthouse") });
  expect((await step(edge, fakeEnv(runsOf([2500, 2500, 2500, 2500, 2500])))).offence).toBeNull();
});

test("2026-11-30-004 AC-15: a median CLS above 0.1 or TBT above 200 ms fails, 0.1 and 200 pass, and each metric's median is its own", async () => {
  const cls = item({ lighthouse: confirmed("lighthouse") });
  expect(
    (await step(cls, fakeEnv(runsOf([1000, 1000, 1000, 1000, 1000], [0.2, 0.2, 0.2, 0.2, 0.2]))))
      .offence,
  ).toBe(`performance: CLS 0.2 on ${URL1} (median of 5, limit 0.1)`);
  const tbt = item({ lighthouse: confirmed("lighthouse") });
  expect(
    (
      await step(
        tbt,
        fakeEnv(runsOf([1000, 1000, 1000, 1000, 1000], undefined, [300, 300, 300, 300, 300])),
      )
    ).offence,
  ).toBe(`performance: TBT 300 ms on ${URL1} (median of 5, limit 200 ms)`);
  const edge = item({ lighthouse: confirmed("lighthouse") });
  expect(
    (
      await step(
        edge,
        fakeEnv(
          runsOf(
            [1000, 1000, 1000, 1000, 1000],
            [0.1, 0.1, 0.1, 0.1, 0.1],
            [200, 200, 200, 200, 200],
          ),
        ),
      )
    ).offence,
  ).toBeNull();
  // Each median from another run: LCP from run 3, CLS from run 2, TBT from run 5.
  const own = item({ lighthouse: confirmed("lighthouse") });
  await step(
    own,
    fakeEnv(
      runsOf([100, 500, 300, 400, 200], [0.05, 0.03, 0.01, 0.04, 0.02], [10, 20, 40, 50, 30]),
    ),
  );
  expect(record(own).pages[0]?.median).toMatchObject({ lcpMs: 300, cls: 0.03, tbtMs: 30 });
  // All three over: the offences in the order LCP, CLS, TBT.
  const all = item({ lighthouse: confirmed("lighthouse") });
  const three = await step(
    all,
    fakeEnv(
      runsOf([3000, 3000, 3000, 3000, 3000], [0.3, 0.3, 0.3, 0.3, 0.3], [400, 400, 400, 400, 400]),
    ),
  );
  expect(record(all).offences).toEqual([
    `performance: LCP 3000 ms on ${URL1} (median of 5, limit 2500 ms)`,
    `performance: CLS 0.3 on ${URL1} (median of 5, limit 0.1)`,
    `performance: TBT 400 ms on ${URL1} (median of 5, limit 200 ms)`,
  ]);
  expect(three.offence).toBe(record(all).offences[0] ?? null);
});

test("2026-11-30-004 AC-16: a run that fails, times out or leaves no report stops its page with no median and no offence, and the next page is still audited", async () => {
  const cases: [string, string, Partial<Parameters<typeof runLighthouse>[0]>?][] = [
    ["exit1", `2 of 5 runs; run 3: lighthouse failed on ${URL1} (exit 1)`],
    [
      "hang",
      `2 of 5 runs; run 3: lighthouse failed on ${URL1} (timed out)`,
      { limits: { commandMs: 500, totalMs: 60_000 } },
    ],
    ["none", "2 of 5 runs; run 3: no report"],
    ["partial", "2 of 5 runs; run 3: report without the three audits' values"],
  ];
  for (const [mode, reason, extra] of cases) {
    const it = item({ lighthouse: confirmed("lighthouse") });
    const env = fakeEnv(["3000 0 0 0.9", "3000 0 0 0.9", `3000 0 0 0.9 ${mode}`]);
    const result = await step(it, env, { pages: [URL1, "http://localhost:3000/cart"], ...extra });
    expect(calls(env)).toHaveLength(3 + 5);
    const page = record(it).pages[0];
    expect(page).toMatchObject({ median: null, reason });
    expect(page?.runs).toHaveLength(2);
    expect(result.offence).toBeNull();
    expect(result.lines).toContain(`performance: not captured on ${URL1} (${reason})`);
    expect(record(it).pages[1]?.median).not.toBeNull();
  }
});

test("2026-11-30-004 AC-18: an earlier run's report file is swept and any other name left; a report that is a link or over 8 MiB does not count", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const dir = join(it.paths.crewDir, "work", it.work.id, AUDIT_DIR);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "lighthouse-perf-3-2.json"), "{}");
  writeFileSync(join(dir, "lighthouse-perf-x.json"), "{}");
  writeFileSync(join(dir, "lighthouse-perf-3-2.json.bak"), "{}");
  await step(it, fakeEnv());
  expect(existsSync(join(dir, "lighthouse-perf-3-2.json"))).toBe(false);
  expect(existsSync(join(dir, "lighthouse-perf-x.json"))).toBe(true);
  expect(existsSync(join(dir, "lighthouse-perf-3-2.json.bak"))).toBe(true);
  const link = item({ lighthouse: confirmed("lighthouse") });
  const env = fakeEnv(["1000 0 0 0.9 link"]);
  await step(link, env);
  expect(record(link).pages[0]).toMatchObject({
    median: null,
    reason: "0 of 5 runs; run 1: report not a regular file",
  });
  expect(readFileSync(env.FAKE_TARGET ?? "", "utf8")).toBe("untouched");
  const big = item({ lighthouse: confirmed("lighthouse") });
  await step(big, fakeEnv(["1000 0 0 0.9 big"]));
  expect(record(big).pages[0]).toMatchObject({
    median: null,
    reason: "0 of 5 runs; run 1: report over 8 MiB",
  });
});

test("2026-11-30-004 AC-19: control characters of a page's URL are stripped in the record, the lines and a run's failure; an unforeseen error's reason is stripped too", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const raw = "http://localhost:3000/a\u0007b\u001b[31m";
  const result = await step(it, fakeEnv(["1000 0 0 0.9 exit1"]), { pages: [raw] });
  const page = record(it).pages[0];
  expect(page?.url).toBe("http://localhost:3000/ab[31m");
  expect(page?.reason).toBe(
    "0 of 5 runs; run 1: lighthouse failed on http://localhost:3000/ab[31m (exit 1)",
  );
  for (const line of result.lines) expect(hasControl(line)).toBe(false);
  expect(hasControl(JSON.stringify(record(it)))).toBe(false);
  expect(JSON.stringify(record(it))).not.toContain("\\u0007");
  // An unforeseen error whose message names a path with a control character: the work folder sits
  // under a file, so the step cannot make it, and the reason keeps the path's text without the character.
  const broken = item({ lighthouse: confirmed("lighthouse") });
  // `/dev/null` is a file on every POSIX machine, and a short path keeps the message whole.
  const thrown = await step(broken, fakeEnv(), {
    paths: { ...broken.paths, crewDir: "/dev/null/x\u0007y" },
  });
  expect(thrown.status).toBe("not captured");
  expect(thrown.reason ?? "").toContain("xy");
  expect(hasControl(thrown.reason ?? "")).toBe(false);
});

test("2026-11-30-004 AC-22: a performance.json that is a link is replaced by a file and its target is unchanged", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  const env = fakeEnv();
  const dir = join(it.paths.crewDir, "work", it.work.id, AUDIT_DIR);
  mkdirSync(dir, { recursive: true });
  symlinkSync(env.FAKE_TARGET ?? "", join(dir, "performance.json"));
  await step(it, env);
  expect(lstatSync(join(dir, "performance.json")).isFile()).toBe(true);
  expect(readFileSync(env.FAKE_TARGET ?? "", "utf8")).toBe("untouched");
  expect(record(it).status).toBe("captured");
});

/**
 * The e2e run with both steps: the e2e command `exit 0`, a managed environment, and the two fakes
 * named by their absolute paths (the run hands the steps the process's own environment, so neither
 * PATH nor a variable is the test's: each fake reads its `fake.env`).
 */
async function e2eWithBoth(
  lcp: number,
  url = "http://localhost:3000/",
  opts: { budgets?: Budgets; bytes?: string; devtools?: boolean } = {},
) {
  const devtools = fakeDevtoolsCli();
  const fixtures = tempDir("crew-lighthouse-e2e-");
  writeFileSync(join(fixtures, "report.json"), JSON.stringify(DEVTOOLS_REPORT));
  writeFileSync(join(fixtures, "insights.json"), JSON.stringify(DEVTOOLS_INSIGHTS));
  writeFileSync(
    join(devtools.dir, "fake.env"),
    `FAKE_CALLS=${join(fixtures, "devtools-calls.txt")}\nFAKE_REPORT=${join(fixtures, "report.json")}\nFAKE_INSIGHTS=${join(fixtures, "insights.json")}\n`,
  );
  const env = fakeEnv(
    runsOf([lcp, lcp, lcp, lcp, lcp]).map((l) => (opts.bytes ? `${l} ${opts.bytes}` : l)),
  );
  const lighthouseDir = (env.PATH ?? "").split(":")[0] ?? "";
  writeFileSync(
    join(lighthouseDir, "fake.env"),
    ["FAKE_QUEUE", "FAKE_CALLS", "FAKE_COUNT", "FAKE_TARGET"]
      .map((k) => `${k}=${env[k]}`)
      .join("\n"),
  );
  const it = item(
    {
      ...(opts.devtools === false ? {} : { devtools: confirmed(devtools.bin) }),
      lighthouse: confirmed(join(lighthouseDir, "lighthouse")),
    },
    url,
    opts.budgets,
  );
  const target = {
    path: ".",
    stack: "node" as const,
    packageManager: "npm",
    gates: { e2e: confirmed("exit 0") },
    timeoutMs: 60_000,
  };
  const base: GateRun = {
    gate: "e2e",
    target: ".",
    command: null,
    commandSource: null,
    confirmed: false,
    exit: null,
    status: "unavailable",
    durationMs: 0,
    at: "",
    log: null,
    tail: "",
    fingerprint: "",
  };
  const run = await runE2e({
    paths: it.paths,
    work: it.work,
    profile: it.profile,
    target,
    base,
    timeoutMs: 60_000,
    log: "logs/e2e-test.txt",
  });
  return { it, run };
}

test("2026-11-30-004 AC-20: a run with both an audit offence and an LCP over its limit fails on the audit's, and the step's lines follow the audit's under their head", async () => {
  const { run } = await e2eWithBoth(3000);
  expect(run.status).toBe("fail");
  expect(run.reason).toBe(
    "audit: accessibility color-contrast scored 0 on http://localhost:3000/ (2 items)",
  );
  const lines = run.tail.split("\n");
  const head = lines.indexOf("performance: captured (1 page; review/ui/audit/performance.json)");
  expect(head).toBeGreaterThan(lines.findIndex((l) => l.startsWith("audit: captured")));
  expect(lines[head + 1]).toBe(
    "performance: LCP 3000 ms on http://localhost:3000/ (median of 5, limit 2500 ms)",
  );
}, 60_000);

test("2026-11-30-004 AC-21: the UI evidence manifest holds the step's status, reason and pages beside the audit's", async () => {
  const { it } = await e2eWithBoth(1000);
  const manifest = readUiEvidence(it.paths, it.work.id) as unknown as {
    audit?: unknown;
    performance?: unknown;
  };
  expect(manifest.audit).toMatchObject({ status: "captured" });
  expect(manifest.performance).toEqual({
    status: "captured",
    reason: null,
    pages: ["http://localhost:3000/"],
  });
}, 60_000);

test("2026-11-30-004 AC-19 (the manifest): a page URL with control characters reaches the UI evidence manifest's performance pages stripped", async () => {
  const { it } = await e2eWithBoth(1000, "http://localhost:3000/a\u0007b");
  const manifest = readUiEvidence(it.paths, it.work.id) as unknown as {
    performance?: { pages: string[] };
  };
  expect(manifest.performance?.pages).toEqual(["http://localhost:3000/ab"]);
}, 60_000);

// Item 2026-11-30-005: budgets for JavaScript, images and fonts where the project sets them.

const FIXTURE = join(import.meta.dir, "fixtures/lighthouse/report-13.6.0.json");
const five = (line: string): string[] => [line, line, line, line, line];
const pageOf = (it: Item) => record(it).pages[0] as ReturnType<typeof record>["pages"][number];

test("2026-11-30-005 AC-13: detection keeps the budgets block, and the loader keeps only budgets in their shape", () => {
  const previous: Profile = { ...bareProfile(), budgets: { script: 300 } };
  expect(mergeProfile(previous, [], null, null).budgets).toEqual({ script: 300 });
  const root = makeRepo({ "package.json": JSON.stringify({ scripts: { test: "x" } }) });
  const paths = repoPaths(root, testEnv());
  saveProfile(paths, {
    ...bareProfile(),
    budgets: { script: 0, css: 5, image: 10 },
  } as unknown as Profile);
  expect(loadProfile(paths).profile?.budgets).toEqual({ image: 10 });
  saveProfile(paths, { ...bareProfile(), budgets: { script: -1 } } as unknown as Profile);
  expect(Object.keys(loadProfile(paths).profile ?? {})).not.toContain("budgets");
});

test("2026-11-30-005 AC-16: each counted run's transfer bytes per type, the median of each type, and the budgets applied are recorded", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300 });
  await step(
    it,
    fakeEnv([
      "1000 0 0 0.9 b=100,10,1",
      "1000 0 0 0.9 b=300,10,1",
      "1000 0 0 0.9 b=200,20,2",
      "1000 0 0 0.9 b=500,20,2",
      "1000 0 0 0.9 b=400,30,3",
    ]),
  );
  const page = pageOf(it);
  expect(page.transfer.runs).toEqual([
    { script: 100, image: 10, font: 1 },
    { script: 300, image: 10, font: 1 },
    { script: 200, image: 20, font: 2 },
    { script: 500, image: 20, font: 2 },
    { script: 400, image: 30, font: 3 },
  ]);
  expect(page.transfer.median).toEqual({ script: 300, image: 20, font: 2 });
  expect(record(it).budgets).toEqual({ script: 300 });

  // A run with no summary: its bytes are null, each type's median is null, the run still counts.
  const gap = item({ lighthouse: confirmed("lighthouse") });
  await step(
    gap,
    fakeEnv(["1000 0 0 0.9 b=1,1,1", "1000 0 0 0.9", ...Array(3).fill("1000 0 0 0.9 b=1,1,1")]),
  );
  const gapPage = pageOf(gap);
  expect(gapPage.transfer.runs[1]).toEqual({ script: null, image: null, font: null });
  expect(gapPage.transfer.median).toEqual({ script: null, image: null, font: null });
  expect(gapPage.median?.lcpMs).toBe(1000);

  // Items that are not rows are skipped: null bytes, never a throw, and the run counts.
  const junk = item({ lighthouse: confirmed("lighthouse") });
  await step(junk, fakeEnv(["1000 0 0 0.9 junk", ...Array(4).fill("1000 0 0 0.9 b=1,1,1")]));
  const junkPage = pageOf(junk);
  expect(junkPage.transfer.runs[0]).toEqual({ script: null, image: null, font: null });
  expect(junkPage.median?.lcpMs).toBe(1000);
});

test("2026-11-30-005 AC-14: the bytes are read at the real 13.6.0 report's own path, and a renamed audit is seen", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") });
  await step(it, fakeEnv(five("0 0 0 0 real"), { FAKE_REAL: FIXTURE }));
  const page = pageOf(it);
  expect(page.transfer.median).toEqual({ script: 206, image: 254, font: 0 });
  expect(page.median?.lcpMs).toBe(751.0084999999999);
  const renamed = join(tempDir("crew-lighthouse-renamed-"), "report.json");
  writeFileSync(
    renamed,
    readFileSync(FIXTURE, "utf8").replace('"resource-summary": {', '"resource-summary-renamed": {'),
  );
  const moved = item({ lighthouse: confirmed("lighthouse") });
  await step(moved, fakeEnv(five("0 0 0 0 real"), { FAKE_REAL: renamed }));
  const movedPage = pageOf(moved);
  expect(movedPage.transfer.median).toEqual({ script: null, image: null, font: null });
  expect(movedPage.transfer.missing.script).toEqual({ run: 1, cause: "no resource-summary" });
});

const BUDGET_LINE =
  "performance: script transfer 412.3 KiB on http://localhost:3000/ (median of 5, budget 300 KiB)";

test("2026-11-30-005 AC-10: a median over its budget is an offence after the page's LCP, CLS and TBT offences, and the e2e run fails on it", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300 });
  await step(it, fakeEnv(five("3000 0.2 300 0.9 b=422195,0,0")));
  expect(record(it).offences).toEqual([
    "performance: LCP 3000 ms on http://localhost:3000/ (median of 5, limit 2500 ms)",
    "performance: CLS 0.2 on http://localhost:3000/ (median of 5, limit 0.1)",
    "performance: TBT 300 ms on http://localhost:3000/ (median of 5, limit 200 ms)",
    BUDGET_LINE,
  ]);
  const at = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300 });
  await step(at, fakeEnv(five("1000 0 0 0.9 b=307200,0,0")));
  expect(record(at).offences).toEqual([]);

  const failing = await e2eWithBoth(1000, URL1, {
    budgets: { script: 300 },
    bytes: "b=422195,0,0",
    devtools: false,
  });
  expect(failing.run.status).toBe("fail");
  expect(failing.run.reason).toBe(BUDGET_LINE);
  const lines = failing.run.tail.split("\n");
  const head = lines.indexOf("performance: captured (1 page; review/ui/audit/performance.json)");
  expect(head).toBeGreaterThanOrEqual(0);
  expect(lines.indexOf(BUDGET_LINE)).toBeGreaterThan(head);
  const passing = await e2eWithBoth(1000, URL1, { bytes: "b=422195,0,0", devtools: false });
  expect(passing.run.status).toBe("pass");
}, 60_000);

test("2026-11-30-005 AC-11: with no budget the lines and offences are those of item 2026-11-30-004, whatever the bytes", async () => {
  const heavy = item({ lighthouse: confirmed("lighthouse") });
  const heavyResult = await step(heavy, fakeEnv(five("1000 0 0 0.9 b=9999999,9999999,9999999")));
  const bare = item({ lighthouse: confirmed("lighthouse") });
  const bareResult = await step(bare, fakeEnv(five("1000 0 0 0.9")));
  expect(heavyResult.lines).toEqual(bareResult.lines);
  expect(record(heavy).offences).toEqual(record(bare).offences);
  expect(record(heavy).advisories).toEqual(record(bare).advisories);
  expect(record(heavy).budgets).toBeNull();
});

test("2026-11-30-005 AC-17: a budgeted type with no median gives one advisory with each type's own first run and cause, before the score line", async () => {
  const it = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300 });
  const ok = "1000 0 0 0.9 b=1,1,1";
  await step(it, fakeEnv([ok, ok, "1000 0 0 0.9", ok, ok]));
  const file = record(it);
  const line =
    "performance: transfer not measured on http://localhost:3000/ (script, run 3: no resource-summary)";
  expect(file.advisories).toContain(line);
  expect(file.advisories.indexOf(line)).toBeLessThan(
    file.advisories.findIndex((a) => a.startsWith("performance: score")),
  );
  expect(file.offences).toEqual([]);

  const mixed = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300, font: 10 });
  await step(mixed, fakeEnv(["1000 0 0 0.9 b=1,1,absent", ok, "1000 0 0 0.9", ok, ok]));
  expect(record(mixed).advisories).toContain(
    "performance: transfer not measured on http://localhost:3000/ (script, run 3: no resource-summary; font, run 1: no font bytes)",
  );
});

test("2026-11-30-005 AC-18: budgets the step cannot grade are said, and with no budgets the lines stay those of item 2026-11-30-004", async () => {
  const stopped = item({ lighthouse: proposed("lighthouse") }, URL1, { script: 300 });
  expect((await step(stopped, fakeEnv())).lines).toEqual([
    "performance: not captured (lighthouse proposed; crew profile confirm browser)",
    "performance: budgets not graded (lighthouse proposed; crew profile confirm browser)",
  ]);
  const stoppedBare = item({ lighthouse: proposed("lighthouse") });
  expect((await step(stoppedBare, fakeEnv())).lines).toEqual([
    "performance: not captured (lighthouse proposed; crew profile confirm browser)",
  ]);

  const pages = ["http://localhost:3000/", "http://localhost:3000/b"];
  const timed = item({ lighthouse: confirmed("lighthouse") }, URL1, { script: 300 });
  await step(timed, fakeEnv(five("1000 0 0 0.9 b=1,1,1")), {
    pages,
    limits: { commandMs: 10_000, totalMs: 0 },
  });
  expect(record(timed).advisories).toContain(
    "performance: not captured on http://localhost:3000/b (time budget; budgets not graded)",
  );
  const timedBare = item({ lighthouse: confirmed("lighthouse") });
  await step(timedBare, fakeEnv(five("1000 0 0 0.9")), {
    pages,
    limits: { commandMs: 10_000, totalMs: 0 },
  });
  expect(record(timedBare).advisories).toContain(
    "performance: not captured on http://localhost:3000/b (time budget)",
  );
});
