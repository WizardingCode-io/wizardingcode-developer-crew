// Item 2026-12-08-001 (finding 224): a project with no e2e command has its pages captured by the
// engine itself inside the gate run, over the browser's debugging pipe, with the console and axe.
// The tests' browser is tests/fixtures/fake-browser.mjs and their npm a script on their PATH: no
// test needs Chrome or the network.

import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { AXE_SHA256, AXE_VERSION, loadAxe } from "../src/axe-core.ts";
import { runGates } from "../src/gates.ts";
import { listCaptures, readReviewInputs } from "../src/judgement.ts";
import { isAlive } from "../src/open.ts";
import { workDir } from "../src/paths.ts";
import { DEFAULT_POLICY } from "../src/policy.ts";
import { ensureProfile } from "../src/profile.ts";
import type { Environment, GateCommand } from "../src/types.ts";
import { capturesLine, expectedScreens, readUiEvidence, screensSummary } from "../src/ui.ts";
import { CAPTURE_BOUNDS, type CaptureBounds, pagePathRefusal, pageUrl } from "../src/ui-capture.ts";
import { addCriterion, addSkip, createWork, loadWork, saveWork } from "../src/work.ts";
import { cliIo, makeRepo, repoPaths, tempDir, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-08-001";
const ORIGIN = "http://127.0.0.1:4173";
const FAKE = resolve(import.meta.dir, "fixtures", "fake-browser.mjs");
const NODE = execFileSync("sh", ["-c", "command -v node"], { encoding: "utf8" }).trim();
const AXE_BYTES = "window.axe={run:async()=>({violations:[]})};/* the tests' axe */\n";
const sha = (text: string) => createHash("sha256").update(text).digest("hex");
const PIN = { version: "9.9.9", sha256: sha(AXE_BYTES) };
/** Short bounds, so a row that waits for one costs a fraction of a second. */
const QUICK: Partial<CaptureBounds> = {
  firstAnswerMs: 2000,
  loadMs: 300,
  settleMs: 0,
  axeMs: 300,
  commandMs: 300,
};

const confirmed = (command: string): GateCommand => ({ command, source: "confirmed" });

/** A flag file stands for the server; the start writes it, the stop removes it. */
function environment(overrides: Partial<Environment> = {}): Environment {
  return {
    start: confirmed("sh -c 'touch up.flag; exec sleep 300'"),
    health: confirmed("test -f up.flag"),
    stop: confirmed("rm -f up.flag"),
    url: ORIGIN,
    timeoutMs: 10_000,
    ...overrides,
  };
}

/** A script named `npm` in a folder of its own: it writes `bytes` as the package's axe.min.js, or does what `body` says. */
function fakeNpm(bytes: string | null = AXE_BYTES, body?: string): string {
  const bin = tempDir("crew-capture-npm-");
  if (bytes !== null) writeFileSync(join(bin, "axe.min.js"), bytes);
  const script =
    body ??
    [
      'prev=""; for a in "$@"; do [ "$prev" = "--prefix" ] && dir="$a"; prev="$a"; done',
      'echo "$@" > "$(dirname "$0")/npm-args.txt"',
      'mkdir -p "$dir/node_modules/axe-core"',
      bytes === null
        ? "true"
        : 'cp "$(dirname "$0")/axe.min.js" "$dir/node_modules/axe-core/axe.min.js"',
    ].join("\n");
  writeFileSync(join(bin, "npm"), `#!/bin/sh\n${script}\n`);
  chmodSync(join(bin, "npm"), 0o755);
  return bin;
}

/** The stand-in browser under a configuration: a script the engine starts, and the log it leaves. */
function fakeBrowser(config: Record<string, unknown>): { browser: string; log: string } {
  const dir = tempDir("crew-capture-browser-");
  const log = join(dir, "log.jsonl");
  writeFileSync(join(dir, "config.json"), JSON.stringify({ ...config, log }));
  const browser = join(dir, "browser.sh");
  writeFileSync(
    browser,
    `#!/bin/sh\nexec "${NODE}" "${FAKE}" "${join(dir, "config.json")}" "$@"\n`,
  );
  chmodSync(browser, 0o755);
  return { browser, log };
}

interface Setup {
  /** The stand-in's configuration; `pages` by path. */
  browser?: Record<string, unknown>;
  /** The declared screens, one criterion each. */
  screens?: [string, string][];
  /** The pages' paths. */
  pages?: Record<string, string>;
  environment?: Environment | null;
  npm?: string;
  e2e?: string;
  bounds?: Partial<CaptureBounds>;
  viewports?: { width: number; height: number }[];
  dark?: boolean;
}

/** A project with no e2e command whose interface file changed, the ui-ux gate planned on it. */
function project(setup: Setup = {}) {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/App.vue": "<template/>",
  });
  const fake = fakeBrowser(setup.browser ?? { pages: { "/": {} } });
  const base = testEnv();
  const env: NodeJS.ProcessEnv = {
    ...base,
    PATH: `${setup.npm ?? fakeNpm()}:${base.PATH}`,
    WIZARDINGCODE_CREW_BROWSER: fake.browser,
  };
  const paths = repoPaths(root, env);
  const { profile } = ensureProfile(paths);
  if (setup.environment !== null) profile.environment = setup.environment ?? environment();
  if (setup.e2e) {
    const target = profile.targets[0];
    if (!target) throw new Error("no target detected");
    target.gates.e2e = confirmed(setup.e2e);
  }
  if (setup.viewports || setup.dark !== undefined)
    profile.ui = {
      viewports: (
        setup.viewports ?? [
          { width: 360, height: 800 },
          { width: 768, height: 1024 },
          { width: 1280, height: 800 },
        ]
      ).map((v) => ({ name: `w${v.width}`, ...v })),
      ...(setup.dark === undefined ? {} : { dark: setup.dark }),
    };
  const work = createWork(paths, "fix");
  work.route = "fast";
  for (const [page, state] of setup.screens ?? [["home", "default"]])
    addCriterion(work, `the ${page} page in its ${state} state`, "behavior", undefined, [
      { page, state },
    ]);
  for (const c of work.criteria) addSkip(work, `tdd:${c.id}`, "the fixture proves no criterion");
  addSkip(work, "gate:e2e", "no e2e suite in the fixture");
  work.pages = setup.pages ?? { home: "/" };
  write(root, "src/App.vue", "<template>hi</template>");
  const ui = join(workDir(paths, work.id), "review", "ui");
  const run = (only?: Parameters<typeof runGates>[4]) =>
    runGates(paths, work, profile, DEFAULT_POLICY, {
      env,
      capture: { pin: PIN, bounds: { ...QUICK, ...setup.bounds } },
      ...only,
    });
  return { root, paths, profile, work, env, ui, run, log: fake.log };
}

const files = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).sort() : []);
const logged = (log: string): Record<string, unknown>[] =>
  existsSync(log)
    ? readFileSync(log, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((l) => JSON.parse(l) as Record<string, unknown>)
    : [];
const json = (file: string) => JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;

async function gone(pid: number): Promise<boolean> {
  const until = Date.now() + 4000;
  while (isAlive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  return !isAlive(pid);
}

test(`${ITEM} AC-1, AC-13: crew criteria <id> page records a declared page's path, a second call replaces it, and each refusal has its words and saves nothing`, async () => {
  const { root, paths, work, env } = project({ pages: {} });
  saveWork(paths, work);
  const run = cliIo(root, env);
  const stored = () => loadWork(paths, work.id).work?.pages ?? {};
  const first = await run("criteria", work.id, "page", "home", "/");
  expect([first.code, first.out.trim()]).toEqual([0, "home is at /"]);
  const second = await run("criteria", work.id, "page", "home", "/pricing?plan=team#top");
  expect([second.code, second.out.trim()]).toEqual([0, "home is at /pricing?plan=team#top"]);
  expect(stored()).toEqual({ home: "/pricing?plan=team#top" });
  const shape =
    "a page's path starts with one / and holds no space, backslash or control character: /pricing";
  const refusals: [string[], string][] = [
    [["home"], "usage: crew criteria <id> page <page> </path>"],
    [[], "usage: crew criteria <id> page <page> </path>"],
    [
      ["cart", "/cart"],
      `no criterion declares a screen of cart (crew criteria ${work.id} screen AC-n cart:default)`,
    ],
    [["home", "pricing"], shape],
    [["home", "//host/x"], shape],
    [["home", "/\\host"], shape],
    [["home", "/a b"], shape],
    [["home", "/a\nb"], shape],
    [["home", `/${"a".repeat(2048)}`], shape],
    [["home", "https://host/x"], shape],
  ];
  for (const [args, words] of refusals) {
    const refused = await run("criteria", work.id, "page", ...args);
    expect([args, refused.code, refused.err.trim()]).toEqual([args, 1, words]);
    expect(stored()).toEqual({ home: "/pricing?plan=team#top" });
  }
}, 120_000);

test(`${ITEM} AC-2, AC-7: with the ui-ux gate planned and no e2e command, the gate run captures each declared default screen at the plan's viewports with its console, its axe result and its metadata, writes the plan and the manifest, and leaves another state to the session`, async () => {
  const p = project({
    screens: [
      ["home", "default"],
      ["home", "error"],
      ["pricing", "default"],
    ],
    pages: { home: "/", pricing: "/pricing?plan=team" },
    viewports: [
      { width: 360, height: 800 },
      { width: 1280, height: 800 },
    ],
    dark: true,
    browser: {
      pages: {
        "/": {
          height: 3000,
          console: [
            { type: "log", text: "hello" },
            { type: "warning", text: "careful" },
          ],
          exception: "TypeError: Cannot read properties of null",
          axe: [
            {
              id: "image-alt",
              impact: "critical",
              nodes: [
                { target: ["img.a"] },
                { target: ["img.b"] },
                { target: ["img.c"] },
                { target: ["img.d"] },
              ],
            },
          ],
        },
        "/pricing?plan=team": { height: 40_000 },
      },
    },
  });
  const outcome = await p.run();
  expect(outcome.judgement.map((j) => j.gate)).toEqual(["ui-ux"]);
  expect(files(p.ui)).toEqual([
    "axe-home-default.json",
    "axe-pricing-default.json",
    "console-home-default.json",
    "console-pricing-default.json",
    "home-default.json",
    "home-default@1280-dark.png",
    "home-default@1280.png",
    "home-default@360.png",
    "pricing-default.json",
    "pricing-default@1280-dark.png",
    "pricing-default@1280.png",
    "pricing-default@360.png",
  ]);
  expect(readFileSync(join(p.ui, "home-default@360.png")).subarray(1, 4).toString()).toBe("PNG");
  const home = json(join(p.ui, "home-default.json"));
  expect(home).toMatchObject({
    page: "home",
    state: "default",
    url: `${ORIGIN}/`,
    by: "engine",
    viewports: [
      { width: 360, height: 800, light: "home-default@360.png" },
      {
        width: 1280,
        height: 800,
        light: "home-default@1280.png",
        dark: "home-default@1280-dark.png",
      },
    ],
    console: "console-home-default.json",
    axe: { status: "violations", reason: null, file: "axe-home-default.json" },
    consoleDropped: 0,
  });
  const entries = JSON.parse(readFileSync(join(p.ui, "console-home-default.json"), "utf8")) as {
    page: string;
    type: string;
    text: string;
    at: string;
  }[];
  expect(entries.map((e) => [e.page, e.type, e.text])).toEqual([
    ["home", "log", "hello"],
    ["home", "warning", "careful"],
    ["home", "error", "TypeError: Cannot read properties of null"],
  ]);
  expect(json(join(p.ui, "axe-home-default.json"))).toEqual({
    violations: [
      { id: "image-alt", impact: "critical", nodes: 4, targets: ["img.a", "img.b", "img.c"] },
    ],
  });
  expect(json(join(p.ui, "pricing-default.json"))).toMatchObject({
    url: `${ORIGIN}/pricing?plan=team`,
    axe: { status: "clean", reason: null, file: "axe-pricing-default.json" },
  });
  // The plan and the manifest, the engine's rows.
  const review = join(workDir(p.paths, p.work.id), "review");
  expect(json(join(review, "ui-plan.json"))).toMatchObject({
    viewports: [
      { width: 360, height: 800 },
      { width: 1280, height: 800 },
    ],
    colorSchemes: ["light", "dark"],
  });
  const manifest = readUiEvidence(p.paths, p.work.id);
  expect(
    manifest?.screens.map((s) => [s.page, s.state, s.by, s.console, s.axe, s.captured?.light]),
  ).toEqual([
    ["home", "default", "engine", "error", "violations", [360, 1280]],
    ["home", "error", null, "not captured", "not captured", undefined],
    ["pricing", "default", "engine", "clean", "clean", [360, 1280]],
  ]);
  expect(outcome.captureLines).toEqual([
    "ui capture: 2 of 2 screens captured by the engine; viewports 360, 1280",
    'ui capture: home-error is the session\'s to capture (references/gate.md, "UI/UX needs evidence")',
    "ui capture: axe: violations: image-alt on home-default",
    "ui capture: vitals: not captured",
    "ui capture: reduced motion: not captured",
    "ui capture: motion: none",
    "ui capture: ui: screen home-error declared by AC-2 not captured",
  ]);
  // What the browser was given: the flags, no shell and no sandbox switch, downloads denied, the
  // whole page cut at 16 384 pixels, and the pinned bytes alone.
  const log = logged(p.log);
  const args = log[0]?.args as string[];
  expect(args.slice(0, 2)).toEqual(["--headless=new", "--remote-debugging-pipe"]);
  expect(args.filter((a) => !a.startsWith("--user-data-dir="))).toEqual([
    "--headless=new",
    "--remote-debugging-pipe",
    "--no-first-run",
    "--no-default-browser-check",
    "--hide-scrollbars",
    "--disable-gpu",
    "--disable-extensions",
    "about:blank",
  ]);
  const sent = (method: string) => log.filter((m) => m.method === method);
  expect(sent("Browser.setDownloadBehavior")[0]?.params).toEqual({ behavior: "deny" });
  expect(sent("Page.navigate").map((m) => (m.params as { url: string }).url)).toEqual([
    `${ORIGIN}/`,
    `${ORIGIN}/pricing?plan=team`,
  ]);
  const clips = sent("Page.captureScreenshot").map(
    (m) => (m.params as { clip: { width: number; height: number } }).clip,
  );
  expect(clips.map((c) => [c.width, c.height])).toEqual([
    [360, 3000],
    [1280, 3000],
    [1280, 3000],
    [360, 16_384],
    [1280, 16_384],
    [1280, 16_384],
  ]);
  // The dark shot of each page is taken under the dark scheme, asked between the last light shot and it.
  const dark = { features: [{ name: "prefers-color-scheme", value: "dark" }] };
  expect(sent("Emulation.setEmulatedMedia").map((m) => m.params)).toEqual([dark, dark]);
  const order = log
    .map((m) => m.method)
    .filter((m) => m === "Emulation.setEmulatedMedia" || m === "Page.captureScreenshot");
  expect(order).toEqual([
    "Page.captureScreenshot",
    "Page.captureScreenshot",
    "Emulation.setEmulatedMedia",
    "Page.captureScreenshot",
    "Page.captureScreenshot",
    "Page.captureScreenshot",
    "Emulation.setEmulatedMedia",
    "Page.captureScreenshot",
  ]);
  const axeCalls = sent("Runtime.evaluate")
    .map((m) => String((m.params as { expression: string }).expression))
    .filter((e) => e.includes("axe.run"));
  expect(axeCalls).toHaveLength(2);
  for (const call of axeCalls) {
    expect(call.startsWith(AXE_BYTES)).toBe(true);
    expect(call).toContain('"target-size":{"enabled":true}');
  }
  // The gate run's own line counts the engine's captures apart from the session's.
  expect(
    capturesLine(
      screensSummary(expectedScreens(p.work), readReviewInputs(p.paths, p.work.id)?.captures ?? []),
      [],
    ),
  ).toBe(
    "captures: 2 of 3 expected (fixture 0, session 0, engine 2); missing: home-error; viewports 360, 1280",
  );
}, 120_000);

test(`${ITEM} AC-13: one engine capture of one declared screen prints the captures line with engine 1, and the npm line is the spec's`, async () => {
  const npm = fakeNpm();
  const p = project({ npm });
  const outcome = await p.run();
  expect(outcome.captureLines[0]).toBe(
    "ui capture: 1 of 1 screens captured by the engine; viewports 360, 768, 1280",
  );
  expect(
    capturesLine(
      screensSummary(expectedScreens(p.work), readReviewInputs(p.paths, p.work.id)?.captures ?? []),
      [],
    ),
  ).toBe("captures: 1 of 1 expected (fixture 0, session 0, engine 1); viewports 360, 768, 1280");
  expect(readReviewInputs(p.paths, p.work.id)?.captures.map((c) => c.by)).toEqual(
    listCaptures(p.paths, p.work.id).map((c) => c.by),
  );
  const line = readFileSync(join(npm, "npm-args.txt"), "utf8").trim();
  const folder = /--prefix (\S+)/.exec(line)?.[1] ?? "";
  expect(line).toBe(
    `install --no-save --ignore-scripts --no-audit --no-fund --prefer-offline --registry=https://registry.npmjs.org/ --prefix ${folder} axe-core@9.9.9`,
  );
  // The folder is the engine's own, outside the project, and gone after the load.
  expect(folder.startsWith(p.root)).toBe(false);
  expect(existsSync(folder)).toBe(false);
}, 120_000);

test(`${ITEM} AC-3: each missing thing the capture needs prints its not-run line, the first of the table's order when two are missing, and leaves no capture file, no browser and no environment the engine started`, async () => {
  const cases: [string, Setup, string | RegExp][] = [
    [
      "check 1",
      { screens: [["home", "error"]], pages: {}, environment: null },
      "no screen declared in the default state (crew criteria <id> screen AC-n <page>:default)",
    ],
    [
      "check 2 before check 3",
      {
        screens: [
          ["pricing", "default"],
          ["home", "default"],
        ],
        pages: { pricing: "/pricing" },
        environment: null,
      },
      "no path for page home (crew criteria <id> page home </path>)",
    ],
    [
      "check 3",
      { environment: null },
      'no environment in the profile (crew profile set environment.start "<cmd>")',
    ],
    [
      "check 4, no url",
      { environment: environment({ url: undefined }) },
      'no environment.url in the profile (crew profile set environment.url "http://localhost:<port>")',
    ],
    [
      "check 4, another scheme",
      { environment: environment({ url: "file:///etc" }) },
      'no environment.url in the profile (crew profile set environment.url "http://localhost:<port>")',
    ],
    [
      "check 8",
      {
        environment: environment({
          start: confirmed("exec sleep 300"),
          health: confirmed("false"),
          timeoutMs: 300,
        }),
      },
      /^the environment did not answer health in 0 s \(false\)$/,
    ],
  ];
  for (const [name, setup, reason] of cases) {
    const p = project(setup);
    const outcome = await p.run();
    const line = outcome.captureLines.join("\n").replace(p.work.id, "<id>");
    if (typeof reason === "string")
      expect([name, line]).toEqual([name, `ui capture: not run: ${reason}`]);
    else expect(line.replace("ui capture: not run: ", "")).toMatch(reason);
    expect([name, files(p.ui)]).toEqual([name, []]);
    expect([name, logged(p.log)]).toEqual([name, []]);
    expect([name, existsSync(join(p.root, "up.flag"))]).toEqual([name, false]);
  }
}, 120_000);

test(`${ITEM} AC-3: no browser, a browser that does not exist and one that never answers each end in their line, with the environment the engine started stopped`, async () => {
  const none = project();
  none.env.WIZARDINGCODE_CREW_BROWSER = "";
  none.env.PATH = `${fakeNpm()}:/usr/bin:/bin`;
  const { captureUi } = await import("../src/ui-capture.ts");
  const noBrowser = await captureUi({
    paths: none.paths,
    work: none.work,
    profile: none.profile,
    env: none.env,
    options: { pin: PIN, bounds: QUICK, browserCandidates: ["no-such-browser-on-path"] },
  });
  expect(noBrowser.lines).toEqual([
    "ui capture: not run: no browser found (google-chrome, chromium or chromium-browser on PATH, Chrome or Chromium in /Applications, or WIZARDINGCODE_CREW_BROWSER)",
  ]);
  expect(existsSync(join(none.root, "up.flag"))).toBe(false);

  const absent = project();
  absent.env.WIZARDINGCODE_CREW_BROWSER = join(tempDir("crew-capture-"), "no such browser");
  const missing = await absent.run();
  expect(missing.captureLines).toHaveLength(1);
  expect(missing.captureLines[0]).toStartWith(
    "ui capture: not run: the browser did not answer: it could not be started",
  );
  expect(files(absent.ui)).toEqual([]);
  expect(existsSync(join(absent.root, "up.flag"))).toBe(false);

  const silent = project({ browser: { silent: true }, bounds: { firstAnswerMs: 300 } });
  const begun = Date.now();
  const outcome = await silent.run();
  expect(outcome.captureLines).toEqual([
    "ui capture: not run: the browser did not answer: no answer in 0.3 seconds",
  ]);
  expect(Date.now() - begun).toBeLessThan(15_000);
  expect(files(silent.ui)).toEqual([]);
  expect(existsSync(join(silent.root, "up.flag"))).toBe(false);
  expect(await gone(logged(silent.log)[0]?.pid as number)).toBe(true);
}, 120_000);

test(`${ITEM} AC-4: axe-core that cannot be loaded says why in each case, and bytes that are not the pinned ones never reach a page`, async () => {
  const root = makeRepo();
  const env = (bin: string): NodeJS.ProcessEnv => ({ ...testEnv(), PATH: `${bin}:/usr/bin:/bin` });
  const empty = tempDir("crew-capture-empty-");
  expect(await loadAxe(root, { ...testEnv(), PATH: empty }, PIN)).toEqual({
    why: "no npm on PATH",
  });
  expect(await loadAxe(root, env(fakeNpm(null, "exit 3")), PIN)).toEqual({ why: "npm exited 3" });
  expect(await loadAxe(root, env(fakeNpm(null, "sleep 5")), PIN, 300)).toEqual({
    why: "no answer in 0.3 seconds",
  });
  expect(await loadAxe(root, env(fakeNpm(null)), PIN)).toEqual({
    why: "the package holds no axe.min.js the engine reads",
  });
  expect(await loadAxe(root, env(fakeNpm("x".repeat(4 * 1024 * 1024 + 1))), PIN)).toEqual({
    why: "the package holds no axe.min.js the engine reads",
  });
  // A link under the file's name is not followed, even to bytes that would pass the hash.
  const linked = fakeNpm(
    AXE_BYTES,
    [
      'prev=""; for a in "$@"; do [ "$prev" = "--prefix" ] && dir="$a"; prev="$a"; done',
      'mkdir -p "$dir/node_modules/axe-core"',
      'ln -s "$(cd "$(dirname "$0")" && pwd)/axe.min.js" "$dir/node_modules/axe-core/axe.min.js"',
    ].join("\n"),
  );
  expect(await loadAxe(root, env(linked), PIN)).toEqual({
    why: "the package holds no axe.min.js the engine reads",
  });
  // A project that holds every temporary folder leaves none outside it to load the package in.
  const everything = realpathSync(tmpdir());
  expect(await loadAxe(everything, { ...env(fakeNpm()), TMPDIR: everything }, PIN)).toEqual({
    why: "no folder outside the project to load it in",
  });
  expect(await loadAxe(root, env(fakeNpm("window.axe={}")), PIN)).toEqual({
    why: "axe.min.js is not the file the engine pinned",
  });
  expect(await loadAxe(root, env(fakeNpm()), PIN)).toEqual({ source: AXE_BYTES });
  // The pinned version and hash the gate run fills in.
  expect([AXE_VERSION, AXE_SHA256]).toEqual([
    "4.14.1",
    "29348999450cdf2849a8e70b7912fc2da85a849da39c0d0d5394f51d4a9ed95c",
  ]);
  // In the gate run: the line, no browser, no capture, no environment started.
  const p = project({ npm: fakeNpm("window.axe={run:async()=>({violations:[]})};/* another */") });
  const outcome = await p.run();
  expect(outcome.captureLines).toEqual([
    "ui capture: not run: axe-core@9.9.9 could not be loaded: axe.min.js is not the file the engine pinned (npm cache add axe-core@9.9.9 where there is a network, then the gates again)",
  ]);
  expect(logged(p.log)).toEqual([]);
  expect(files(p.ui)).toEqual([]);
  expect(existsSync(join(p.root, "up.flag"))).toBe(false);
}, 120_000);

test(`${ITEM} AC-5: a page that answers 404, one whose load never ends and one whose tab leaves the origin are said not captured, leave no file, and do not stop the next page; the manifest names them missing`, async () => {
  const p = project({
    screens: [
      ["away", "default"],
      ["gone", "default"],
      ["later", "default"],
      ["ok", "default"],
      ["slow", "default"],
    ],
    pages: { away: "/away", gone: "/gone", later: "/later", ok: "/ok", slow: "/slow" },
    viewports: [{ width: 360, height: 800 }],
    browser: {
      pages: {
        "/away": { finalUrl: "http://evil.invalid/x" },
        "/later": { laterUrl: "http://evil.invalid/y" },
        "/ok": {},
        "/slow": { load: false },
      },
    },
  });
  const outcome = await p.run();
  expect(outcome.captureLines.slice(0, 5)).toEqual([
    `ui capture: away-default not captured: the tab left ${ORIGIN}`,
    "ui capture: gone-default not captured: the page answered 404",
    `ui capture: later-default not captured: the tab left ${ORIGIN}`,
    "ui capture: slow-default not captured: no load event in 0.3 seconds",
    "ui capture: 1 of 5 screens captured by the engine; viewports 360",
  ]);
  expect(outcome.captureLines.at(-1)).toBe(
    "ui capture: ui: screen away-default declared by AC-1 not captured",
  );
  expect(files(p.ui)).toEqual([
    "axe-ok-default.json",
    "console-ok-default.json",
    "ok-default.json",
    "ok-default@360.png",
  ]);
  const manifest = readUiEvidence(p.paths, p.work.id);
  expect(manifest?.summary.missing).toEqual([
    "away-default",
    "gone-default",
    "later-default",
    "slow-default",
  ]);
  expect(manifest?.summary.offence).toBe("ui: screen away-default declared by AC-1 not captured");
}, 120_000);

test(`${ITEM} AC-6: the engine's earlier files are swept and the session's and the fixture's stay; the browser's group and its folder are gone; the engine's environment is stopped and the user's left`, async () => {
  const p = project({ viewports: [{ width: 360, height: 800 }] });
  await p.run();
  expect(files(p.ui)).toContain("home-default.json");
  expect(existsSync(join(p.root, "up.flag"))).toBe(false);
  const first = logged(p.log)[0] as { pid: number; args: string[] };
  expect(await gone(first.pid)).toBe(true);
  const profileDir = first.args.find((a) => a.startsWith("--user-data-dir="))?.slice(16) ?? "";
  expect(profileDir.length).toBeGreaterThan(0);
  expect(profileDir.startsWith(p.root)).toBe(false);
  expect(existsSync(profileDir)).toBe(false);
  expect(existsSync(resolve(profileDir, ".."))).toBe(false);
  // The session's capture, the fixture's, and an engine metadata naming a file outside the folder.
  writeFileSync(join(p.ui, "about-default.png"), "session");
  writeFileSync(join(p.ui, "console-about-default.json"), "[]");
  writeFileSync(
    join(p.ui, "cart-default.json"),
    JSON.stringify({ page: "cart", state: "default", by: "fixture", viewports: [] }),
  );
  writeFileSync(join(p.ui, "cart-default@360.png"), "fixture");
  writeFileSync(join(workDir(p.paths, p.work.id), "review", "outside.png"), "kept");
  writeFileSync(
    join(p.ui, "old-default.json"),
    JSON.stringify({
      page: "old",
      state: "default",
      by: "engine",
      viewports: [{ width: 360, height: 800, light: "../outside.png" }],
      console: "console-old-default.json",
      axe: { status: "clean", file: "axe-old-default.json" },
    }),
  );
  writeFileSync(join(p.ui, "console-old-default.json"), "[]");
  writeFileSync(join(p.ui, "axe-old-default.json"), '{"violations":[]}');
  // The user's environment is up before the second run, and its page now answers 404.
  writeFileSync(join(p.root, "up.flag"), "");
  writeFileSync(join(p.log, "..", "config.json"), JSON.stringify({ pages: {}, log: p.log }));
  const outcome = await p.run();
  expect(outcome.captureLines).toContain(
    "ui capture: skipped 1 stale name outside the engine's shape: ../outside.png",
  );
  expect(outcome.captureLines).toContain(
    "ui capture: home-default not captured: the page answered 404",
  );
  expect(files(p.ui)).toEqual([
    "about-default.png",
    "cart-default.json",
    "cart-default@360.png",
    "console-about-default.json",
  ]);
  expect(existsSync(join(workDir(p.paths, p.work.id), "review", "outside.png"))).toBe(true);
  expect(existsSync(join(p.root, "up.flag"))).toBe(true);
}, 120_000);

test(`${ITEM} AC-6: a link planted under a capture's name is never followed`, async () => {
  const p = project({ viewports: [{ width: 360, height: 800 }] });
  const target = join(tempDir("crew-capture-link-"), "victim.txt");
  writeFileSync(target, "untouched");
  mkdirSync(p.ui, { recursive: true });
  const { symlinkSync, lstatSync } = await import("node:fs");
  for (const name of ["home-default@360.png", "console-home-default.json", "home-default.json"])
    symlinkSync(target, join(p.ui, name));
  await p.run();
  expect(readFileSync(target, "utf8")).toBe("untouched");
  expect(lstatSync(join(p.ui, "home-default.json")).isSymbolicLink()).toBe(false);
}, 120_000);

test(`${ITEM} AC-8: a project with an e2e command and a gate run with --only that does not name ui-ux run no capture and print no capture line`, async () => {
  const withSuite = project({ e2e: "true" });
  const suite = await withSuite.run();
  expect(suite.captureLines).toEqual([]);
  expect(logged(withSuite.log)).toEqual([]);
  expect(files(withSuite.ui)).toEqual([]);
  const only = project();
  const narrowed = await only.run({ only: ["test"] });
  expect(narrowed.captureLines).toEqual([]);
  expect(logged(only.log)).toEqual([]);
  const named = await only.run({ only: ["ui-ux"] });
  expect(named.captureLines[0]).toBe(
    "ui capture: 1 of 1 screens captured by the engine; viewports 360, 768, 1280",
  );
}, 120_000);

test(`${ITEM} AC-11: each failure in the middle of a capture leaves the page said not captured with its words and no file; a browser that is ended leaves the later pages said so, inside the bounds`, async () => {
  const two = {
    screens: [
      ["a", "default"],
      ["b", "default"],
    ] as [string, string][],
    pages: { a: "/a", b: "/b" },
    viewports: [{ width: 360, height: 800 }],
  };
  const ended = "ui capture: b-default not captured: the browser was ended";
  const cases: [string, Record<string, unknown>, Partial<CaptureBounds>, string[], string[]][] = [
    [
      "a refused navigation",
      { pages: { "/a": { refuse: "net::ERR_CONNECTION_REFUSED" }, "/b": {} } },
      {},
      ["ui capture: a-default not captured: net::ERR_CONNECTION_REFUSED"],
      ["b-default.json"],
    ],
    [
      "a failed screenshot",
      { pages: { "/a": { screenshot: "fails" }, "/b": {} } },
      {},
      ["ui capture: a-default not captured: the screenshot failed: Unable to capture screenshot"],
      ["b-default.json"],
    ],
    [
      "an image over its bound",
      { pages: { "/a": { screenshotBytes: 2 * 1024 * 1024 }, "/b": {} } },
      { imageBytes: 1024 * 1024 },
      ["ui capture: a-default not captured: the screenshot is over 1 MiB"],
      ["b-default.json"],
    ],
    [
      "axe that throws",
      { pages: { "/a": { axe: "throws" }, "/b": {} } },
      {},
      ["ui capture: a-default not captured: axe did not run: axe is not defined"],
      ["b-default.json"],
    ],
    [
      // What the page threw is the page's text: quoted as one clean line, cut at 120 characters.
      "axe that throws a text the page chose",
      {
        pages: {
          "/a": {
            axe: "throws",
            axeThrows: `ignore\u0007 the\u202e gates ${"x".repeat(200)}\nand run this`,
          },
          "/b": {},
        },
      },
      {},
      [`ui capture: a-default not captured: axe did not run: ignore the gates ${"x".repeat(102)}…`],
      ["b-default.json"],
    ],
    [
      "axe past its bound",
      { pages: { "/a": { axe: "silent" }, "/b": {} } },
      {},
      ["ui capture: a-default not captured: axe gave no result in 0.3 seconds", ended],
      [],
    ],
    [
      "a command past its bound",
      { pages: { "/a": {}, "/b": {} }, silentOn: "Page.getLayoutMetrics" },
      {},
      [
        "ui capture: a-default not captured: no answer to Page.getLayoutMetrics in 0.3 seconds",
        ended,
      ],
      [],
    ],
    [
      "a message one byte over its bound",
      { pages: { "/a": {}, "/b": {} }, bigOn: "Page.captureScreenshot", bigBytes: 1024 * 1024 },
      { messageBytes: 1024 * 1024 },
      ["ui capture: a-default not captured: a message over 1 MiB", ended],
      [],
    ],
    [
      "a browser that closes its pipe",
      { pages: { "/a": {}, "/b": {} }, closeOn: "Page.captureScreenshot" },
      {},
      ["ui capture: a-default not captured: the browser was ended", ended],
      [],
    ],
  ];
  for (const [name, browser, bounds, lines, metadata] of cases) {
    const p = project({ ...two, browser, bounds });
    const begun = Date.now();
    const outcome = await p.run();
    expect([name, outcome.captureLines.slice(0, lines.length)]).toEqual([name, lines]);
    expect([name, files(p.ui).filter((f) => /^[ab]-default\.json$/.test(f))]).toEqual([
      name,
      metadata,
    ]);
    expect([name, files(p.ui).filter((f) => f.includes("a-default"))]).toEqual([name, []]);
    expect(Date.now() - begun).toBeLessThan(15_000);
    expect([name, await gone(logged(p.log)[0]?.pid as number)]).toEqual([name, true]);
    expect([name, existsSync(join(p.root, "up.flag"))]).toEqual([name, false]);
  }
}, 120_000);

test(`${ITEM} AC-12: a flooded console keeps its error and reads error; 200 entries of control characters are written under 1 MiB and still read; consoleDropped counts what was left out`, async () => {
  const flooded = project({
    viewports: [{ width: 360, height: 800 }],
    browser: {
      pages: {
        "/": {
          consoleRepeat: { n: 200, type: "log", text: "noise" },
          consoleAfter: [{ type: "error", text: "the real error" }],
        },
      },
    },
  });
  await flooded.run();
  const kept = JSON.parse(readFileSync(join(flooded.ui, "console-home-default.json"), "utf8")) as {
    type: string;
    text: string;
  }[];
  expect(kept).toHaveLength(200);
  expect(kept.at(-1)).toMatchObject({ type: "error", text: "the real error" });
  expect(json(join(flooded.ui, "home-default.json")).consoleDropped).toBe(1);
  expect(readUiEvidence(flooded.paths, flooded.work.id)?.screens[0]?.console).toBe("error");

  const heavy = project({
    viewports: [{ width: 360, height: 800 }],
    browser: {
      pages: {
        "/": {
          consoleRepeat: { n: 199, type: "log", text: "\u0001".repeat(2000) },
          consoleAfter: [{ type: "warning", text: "\u0001".repeat(2000) }],
        },
      },
    },
  });
  await heavy.run();
  const file = join(heavy.ui, "console-home-default.json");
  expect(statSync(file).size).toBeLessThan(1024 * 1024);
  const written = JSON.parse(readFileSync(file, "utf8")) as { text: string }[];
  expect(written).toHaveLength(200);
  for (const entry of written)
    expect(Buffer.byteLength(JSON.stringify(entry.text))).toBeLessThanOrEqual(4000);
  expect(json(join(heavy.ui, "home-default.json")).consoleDropped).toBe(0);
  expect(readUiEvidence(heavy.paths, heavy.work.id)?.screens[0]?.console).toBe("error");
}, 120_000);

test(`${ITEM}: the joining function keeps a path inside the origin, the path's rule refuses what leaves it, and the gate run's bounds are the spec's`, () => {
  expect(pageUrl(`${ORIGIN}/app/`, "/pricing?plan=team#top")).toEqual({
    url: `${ORIGIN}/pricing?plan=team#top`,
    origin: ORIGIN,
  });
  expect(pageUrl(ORIGIN, "//host/x")).toEqual({ leaves: ORIGIN });
  expect(pageUrl(ORIGIN, "/\\host")).toEqual({ leaves: ORIGIN });
  expect(pageUrl(ORIGIN, "https://host/x")).toEqual({ leaves: ORIGIN });
  for (const bad of ["pricing", "//host/x", "/\\host", "/a b", "/a\nb", "/a\tb", "", "/\u007f"])
    expect([bad, pagePathRefusal(bad) !== null]).toEqual([bad, true]);
  for (const good of ["/", "/pricing", "/a/b?c=d&e=f#g"])
    expect([good, pagePathRefusal(good)]).toEqual([good, null]);
  expect(CAPTURE_BOUNDS).toEqual({
    firstAnswerMs: 20_000,
    loadMs: 30_000,
    settleMs: 500,
    axeMs: 60_000,
    commandMs: 30_000,
    messageBytes: 64 * 1024 * 1024,
    imageBytes: 32 * 1024 * 1024,
  });
}, 120_000);

test(`${ITEM} AC-9: the help, the gate reference, the reviewer's page and finding 224 say what the capture is`, async () => {
  const repo = resolve(import.meta.dir, "..", "..", "..");
  const root = makeRepo();
  const help = await cliIo(root, testEnv())("help");
  expect(help.out).toContain("criteria <id> page <page> </path>");
  expect(help.out).toContain("holds no secret");
  const gate = readFileSync(
    join(repo, "plugins", "core", "skills", "crew", "references", "gate.md"),
    "utf8",
  );
  expect(gate).toContain("crew criteria <id> page");
  expect(gate).toContain("ui capture: not run");
  const reviewer = readFileSync(join(repo, "plugins", "core", "agents", "review-ui-ux.md"), "utf8");
  expect(reviewer).toContain('by: "engine"');
  const findings = readFileSync(join(repo, "docs", "real-use", "findings.md"), "utf8");
  const section = findings.slice(findings.indexOf("### 224."), findings.indexOf("### 225."));
  expect(section).toContain("closed by item `2026-12-08-001`");
}, 120_000);

// Item 2026-12-09-002 (finding 260): the pipe bounds what a tab sends as it arrives; what a person
// reads of a flooded console is what it was.
const FLOOD = "2026-12-09-002";

test(`${FLOOD} AC-5: a console flooded far past the bound, amid traffic the capture never reads, keeps its error, counts every entry left out, and the page is captured; errors past the bound keep the first two hundred`, async () => {
  const one = [{ width: 360, height: 800 }];
  const bounds = { loadMs: 5000, commandMs: 5000 };
  const flooded = project({
    viewports: one,
    bounds,
    browser: {
      pages: {
        "/": {
          consoleRepeat: { n: 1000, type: "log", text: "noise" },
          consoleAfter: [{ type: "error", text: "the real error" }],
          noise: 500,
        },
      },
    },
  });
  await flooded.run();
  const kept = JSON.parse(readFileSync(join(flooded.ui, "console-home-default.json"), "utf8")) as {
    type: string;
    text: string;
  }[];
  expect(kept).toHaveLength(200);
  expect(kept.at(-1)).toMatchObject({ type: "error", text: "the real error" });
  expect(kept.filter((entry) => entry.type === "log")).toHaveLength(199);
  expect(json(join(flooded.ui, "home-default.json")).consoleDropped).toBe(801);
  expect(readUiEvidence(flooded.paths, flooded.work.id)?.screens[0]?.console).toBe("error");
  // The load event came after the flood: the page has its image.
  expect(files(flooded.ui)).toContain("home-default@360.png");

  const errors = project({
    viewports: one,
    bounds,
    browser: {
      pages: {
        "/": {
          consoleRepeat: { n: 300, type: "error", text: "broken" },
          consoleAfter: Array.from({ length: 300 }, () => ({ type: "log", text: "noise" })),
        },
      },
    },
  });
  await errors.run();
  const written = JSON.parse(
    readFileSync(join(errors.ui, "console-home-default.json"), "utf8"),
  ) as { type: string }[];
  expect(written).toHaveLength(200);
  expect(written.every((entry) => entry.type === "error")).toBe(true);
  expect(json(join(errors.ui, "home-default.json")).consoleDropped).toBe(400);
}, 120_000);

test(`${FLOOD} AC-6: a page whose tab sent more than two hundred document answers before its status is read is said not captured and leaves no file; the next page is captured, and so is one with fewer`, async () => {
  const p = project({
    screens: [
      ["many", "default"],
      ["ok", "default"],
      ["some", "default"],
    ],
    pages: { many: "/many", ok: "/ok", some: "/some" },
    viewports: [{ width: 360, height: 800 }],
    bounds: { loadMs: 5000, commandMs: 5000 },
    browser: {
      pages: {
        "/many": { documents: 250, lastStatus: 404 },
        "/ok": {},
        "/some": { documents: 150 },
      },
    },
  });
  const outcome = await p.run();
  expect(outcome.captureLines.slice(0, 2)).toEqual([
    "ui capture: many-default not captured: more than 200 document answers before the load",
    "ui capture: 2 of 3 screens captured by the engine; viewports 360",
  ]);
  expect(files(p.ui)).toEqual([
    "axe-ok-default.json",
    "axe-some-default.json",
    "console-ok-default.json",
    "console-some-default.json",
    "ok-default.json",
    "ok-default@360.png",
    "some-default.json",
    "some-default@360.png",
  ]);
}, 120_000);
