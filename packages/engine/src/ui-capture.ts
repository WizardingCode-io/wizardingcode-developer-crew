// The engine's own capture (item 2026-12-08-001, finding 224): a project with no e2e command has
// the pages its criteria declare captured inside the gate run, so the ui-ux judgement gate has
// evidence with nothing taken by hand. The `default` state of each declared page, at the plan's
// viewports, with the console and axe; whatever is missing is said in one line.

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AXE_SHA256, AXE_VERSION, type AxePin, loadAxe } from "./axe-core.ts";
import {
  type BrowserPipe,
  ENDED,
  mebibytes,
  openPipe,
  type PipeEvent,
  type PipeKeep,
  seconds,
} from "./cdp.ts";
import { namedEnv, runFolder } from "./design-detect.ts";
import { NO_ENVIRONMENT_REASON } from "./e2e.ts";
import { startEnvironment, stopEnvironment } from "./environment.ts";
import { type CrewPaths, workDir } from "./paths.ts";
import { findBrowser } from "./pdf.ts";
import { quotedText } from "./quote.ts";
import type { Profile, Viewport, WorkItem } from "./types.ts";
import {
  expectedScreens,
  gradeUi,
  sweepStaleFixtureFiles,
  writeUiEvidence,
  writeUiPlan,
} from "./ui.ts";

export interface CaptureBounds {
  /** The browser's first answer. */
  firstAnswerMs: number;
  /** The page's load event. */
  loadMs: number;
  /** The wait after the load event. */
  settleMs: number;
  /** The axe run. */
  axeMs: number;
  /** Any other command's answer. */
  commandMs: number;
  /** One protocol message. */
  messageBytes: number;
  /** One image file. */
  imageBytes: number;
}

/** The gate run's bounds. An image of 32 MiB is 42.7 MiB in base64, under the message's bound. */
export const CAPTURE_BOUNDS: CaptureBounds = {
  firstAnswerMs: 20_000,
  loadMs: 30_000,
  settleMs: 500,
  axeMs: 60_000,
  commandMs: 30_000,
  messageBytes: 64 * 1024 * 1024,
  imageBytes: 32 * 1024 * 1024,
};

/** The tallest screenshot, in CSS pixels. */
export const PAGE_HEIGHT_MAX = 16_384;
/** The console file's bounds: its entries, and the bytes of each text's JSON string. */
export const CONSOLE_ENTRIES_MAX = 200;
export const CONSOLE_TEXT_JSON_MAX = 4000;
/** What the capture keeps of a tab's events. */
const PATH_MAX = 2048;
const TARGETS_MAX = 3;

export const PAGE_PATH_RULE =
  "a page's path starts with one / and holds no space, backslash or control character: /pricing";

/** Why a page's path is refused at the record, null when it is accepted. */
export function pagePathRefusal(path: string): string | null {
  const bad =
    !path.startsWith("/") ||
    path.startsWith("//") ||
    path.length > PATH_MAX ||
    // biome-ignore lint/suspicious/noControlCharactersInRegex: the control characters are what is refused
    /[\s\\\u0000-\u001f\u007f]/.test(path);
  return bad ? PAGE_PATH_RULE : null;
}

/** The url a page's path opens, inside the origin of the environment's url; `leaves` when it would not be. */
export function pageUrl(
  base: string,
  path: string,
): { url: string; origin: string } | { leaves: string } {
  const origin = new URL(base).origin;
  try {
    const url = new URL(path, `${origin}/`);
    if (path.startsWith("/") && url.origin === origin) return { url: url.href, origin };
  } catch {
    // not a url at all
  }
  return { leaves: origin };
}

export interface CaptureOptions {
  /** The axe-core the capture runs: the gate run's is the pinned one. */
  pin?: AxePin;
  bounds?: Partial<CaptureBounds>;
  /** Where a browser is looked for, when not the engine's own list. */
  browserCandidates?: readonly string[];
}

export interface CaptureInputs {
  paths: CrewPaths;
  work: WorkItem;
  profile: Profile;
  env: NodeJS.ProcessEnv;
  options?: CaptureOptions;
}

const notRun = (reason: string): { lines: string[] } => ({
  lines: [`ui capture: not run: ${reason}`],
});

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The capture of an item whose ui-ux gate is planned on a project with no e2e command. What it
 * needs is checked in order and the first thing missing ends it with one line; nothing is started
 * and no file is written before the last check passes. Then each declared `default` screen is
 * captured in a tab of its own, the folder is graded and the manifest written. The browser's
 * group and folder are gone and an environment the engine started is stopped, whatever happened.
 */
export async function captureUi(inputs: CaptureInputs): Promise<{ lines: string[] }> {
  const { paths, work, profile, env } = inputs;
  const bounds: CaptureBounds = { ...CAPTURE_BOUNDS, ...inputs.options?.bounds };
  const pin = inputs.options?.pin ?? { version: AXE_VERSION, sha256: AXE_SHA256 };
  const screens = expectedScreens(work);
  const pages = [
    ...new Set(screens.filter((s) => s.state === "default").map((s) => s.page)),
  ].sort();
  // 1 and 2: what the criteria declare and where each page is.
  if (pages.length === 0)
    return notRun(
      `no screen declared in the default state (crew criteria ${work.id} screen AC-n <page>:default)`,
    );
  const unplaced = pages.find((page) => typeof work.pages?.[page] !== "string");
  if (unplaced)
    return notRun(
      `no path for page ${unplaced} (crew criteria ${work.id} page ${unplaced} </path>)`,
    );
  // 3 to 5: the environment, its url, and each path inside its origin.
  const environment = profile.environment;
  if (!environment) return notRun(NO_ENVIRONMENT_REASON);
  let base: URL | null = null;
  try {
    base = environment.url ? new URL(environment.url) : null;
  } catch {
    base = null;
  }
  if (!base || (base.protocol !== "http:" && base.protocol !== "https:"))
    return notRun(
      'no environment.url in the profile (crew profile set environment.url "http://localhost:<port>")',
    );
  const urls = new Map<string, string>();
  for (const page of pages) {
    const joined = pageUrl(base.href, work.pages?.[page] ?? "");
    if ("leaves" in joined) return notRun(`the path of ${page} leaves ${joined.leaves}`);
    urls.set(page, joined.url);
  }
  const origin = base.origin;
  // 6 and 7: a browser, and the pinned axe-core.
  const browser = findBrowser(env, inputs.options?.browserCandidates);
  if (!browser)
    return notRun(
      "no browser found (google-chrome, chromium or chromium-browser on PATH, Chrome or Chromium in /Applications, or WIZARDINGCODE_CREW_BROWSER)",
    );
  const axe = await loadAxe(paths.root, env, pin);
  if ("why" in axe)
    return notRun(
      `axe-core@${pin.version} could not be loaded: ${axe.why} (npm cache add axe-core@${pin.version} where there is a network, then the gates again)`,
    );
  const folder = runFolder(paths.root, env, "crew-capture-");
  if (!folder)
    return notRun("the browser did not answer: no folder outside the project for its profile");
  // 8: the environment, the user's left alone.
  const started = await startEnvironment(paths, environment);
  if ("refused" in started) {
    rmSync(folder, { recursive: true, force: true });
    return notRun(started.refused);
  }
  const pipe = openPipe(browser, folder, namedEnv(env), bounds, CAPTURE_KEEP);
  const lines: string[] = [];
  try {
    // 9: the browser's first answer; downloads are denied with it.
    const first = await pipe.send("Browser.setDownloadBehavior", { behavior: "deny" }, undefined, {
      ms: bounds.firstAnswerMs,
      why: `no answer in ${seconds(bounds.firstAnswerMs)} seconds`,
    });
    if ("dead" in first) return notRun(`the browser did not answer: ${first.dead}`);
    if ("error" in first) return notRun(`the browser did not answer: ${first.error}`);
    const ui = join(workDir(paths, work.id), "review", "ui");
    mkdirSync(ui, { recursive: true });
    const sweep = sweepStaleFixtureFiles(ui, "engine");
    if (sweep.skipped.length)
      lines.push(
        `ui capture: skipped ${plural(sweep.skipped.length, "stale name")} outside the engine's shape: ${sweep.skipped.join(", ")}`,
      );
    const { plan } = writeUiPlan(paths, work, profile);
    const viewports = [...plan.viewports].sort((a, b) => a.width - b.width);
    let captured = 0;
    for (const page of pages) {
      const failed = pipe.dead()
        ? ENDED
        : await capturePage({
            pipe,
            ui,
            page,
            url: urls.get(page) ?? "",
            origin,
            viewports,
            dark: plan.colorSchemes.includes("dark"),
            axe: axe.source,
            bounds,
          });
      if (failed === null) captured += 1;
      else lines.push(`ui capture: ${page}-default not captured: ${failed}`);
    }
    lines.push(
      `ui capture: ${captured} of ${pages.length} screens captured by the engine; viewports ${viewports.map((v) => v.width).join(", ")}`,
    );
    for (const other of screens.filter((s) => s.state !== "default"))
      lines.push(
        `ui capture: ${other.page}-${other.state} is the session's to capture (references/gate.md, "UI/UX needs evidence")`,
      );
    const grade = gradeUi(paths, work.id, plan);
    writeUiEvidence(paths, work.id, grade.manifest);
    for (const line of grade.lines) lines.push(`ui capture: ${line}`);
    if (grade.offence) lines.push(`ui capture: ${grade.offence}`);
    return { lines };
  } finally {
    await pipe.close();
    if (started.managed) await stopEnvironment(paths, environment);
  }
}

interface PageInputs {
  pipe: BrowserPipe;
  ui: string;
  page: string;
  url: string;
  origin: string;
  viewports: Viewport[];
  dark: boolean;
  axe: string;
  bounds: CaptureBounds;
}

interface ConsoleEntry {
  page: string;
  type: string;
  text: string;
  at: string;
}

/** A failure that ends one page's capture: the words said of it. */
class NotCaptured extends Error {}

const GRAVE = new Set(["error", "warning", "warn"]);
const CONSOLE_TYPES = new Set([
  "log",
  "debug",
  "info",
  "error",
  "warning",
  "warn",
  "dir",
  "dirxml",
  "table",
  "trace",
  "clear",
  "startGroup",
  "startGroupCollapsed",
  "endGroup",
  "assert",
  "profile",
  "profileEnd",
  "count",
  "timeEnd",
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A text cut until its JSON string is inside the bound. A text of more characters than the bound
 * is always over it, so its length is shrunk on the number first and the text sliced once.
 */
function cutText(text: string): string {
  let length = text.length;
  while (length > CONSOLE_TEXT_JSON_MAX) length = Math.floor(length * 0.9);
  let cut = length === text.length ? text : text.slice(0, length);
  while (Buffer.byteLength(JSON.stringify(cut)) > CONSOLE_TEXT_JSON_MAX)
    cut = cut.slice(0, Math.floor(cut.length * 0.9));
  return cut;
}

/**
 * The console of a tab as the file holds it: of more entries than the bound, those that make a
 * row read `error` are kept first, then the others by arrival, written in their order of arrival;
 * so a page that floods its console never hides its own error.
 */
export function boundedConsole(entries: readonly ConsoleEntry[]): {
  kept: ConsoleEntry[];
  dropped: number;
} {
  const grave: number[] = [];
  const plain: number[] = [];
  entries.forEach((entry, index) => {
    (GRAVE.has(entry.type) ? grave : plain).push(index);
  });
  const keep = new Set([...grave.slice(0, CONSOLE_ENTRIES_MAX)]);
  for (const index of plain) {
    if (keep.size >= CONSOLE_ENTRIES_MAX) break;
    keep.add(index);
  }
  const kept = entries
    .filter((_, index) => keep.has(index))
    .map((entry) => ({ ...entry, text: cutText(entry.text) }));
  return { kept, dropped: entries.length - kept.length };
}

const LOADED = "Page.loadEventFired";
const ANSWERED = "Network.responseReceived";
const CONSOLE_CALLED = "Runtime.consoleAPICalled";
const THROWN = "Runtime.exceptionThrown";
/** The method of a kept console event, a call's or an exception's. */
const CONSOLE = "console";

/** A string of its own: a cut by `slice` keeps the whole text it was cut from alive. */
const copied = (text: string): string => Buffer.from(text, "utf8").toString("utf8");

/** The type a console call has in the file. */
function consoleType(event: PipeEvent): string {
  const type = String(event.params.type ?? "log");
  return CONSOLE_TYPES.has(type) ? type : "log";
}

/** A console call's type and text, or an exception's first line as an error. */
function consoleEntry(event: PipeEvent): { type: string; text: string } {
  if (event.method === THROWN) {
    const details = isRecord(event.params.exceptionDetails) ? event.params.exceptionDetails : {};
    const thrown = isRecord(details.exception) ? details.exception : {};
    const text = String(thrown.description ?? details.text ?? "uncaught exception");
    const end = text.indexOf("\n");
    return { type: "error", text: end === -1 ? text : text.slice(0, end) };
  }
  const args = Array.isArray(event.params.args) ? event.params.args : [];
  const text = args
    .map((arg) =>
      isRecord(arg) ? String(arg.value ?? arg.description ?? arg.type ?? "") : String(arg),
    )
    .join(" ");
  return { type: consoleType(event), text };
}

/**
 * What the capture keeps of a tab's events (finding 260): the load, the documents' answers and
 * the console, in two kinds so that a flood of plain lines never takes an error's place. Each is
 * kept as the fields the capture reads, every string a copy.
 */
export const CAPTURE_KEEP: PipeKeep = {
  kindOf(event) {
    if (event.method === LOADED) return "load";
    if (event.method === ANSWERED) return event.params.type === "Document" ? "document" : null;
    if (event.method === THROWN) return "console-grave";
    if (event.method === CONSOLE_CALLED)
      return GRAVE.has(consoleType(event)) ? "console-grave" : "console-plain";
    return null;
  },
  cut(event, kind) {
    if (kind === "load") return { method: LOADED, params: {} };
    if (kind === "document") {
      const { frameId, response } = event.params;
      const status = isRecord(response) ? response.status : undefined;
      return {
        method: ANSWERED,
        params: {
          type: "Document",
          ...(typeof frameId === "string" ? { frameId: copied(frameId) } : {}),
          response: typeof status === "number" ? { status } : {},
        },
      };
    }
    const { type, text } = consoleEntry(event);
    return { method: CONSOLE, params: { type: copied(type), text: copied(cutText(text)) } };
  },
  perKind: CONSOLE_ENTRIES_MAX,
};

function consoleOf(pipe: BrowserPipe, session: string, page: string): ConsoleEntry[] {
  const at = new Date().toISOString();
  return pipe
    .events(session)
    .filter((event) => event.method === CONSOLE)
    .map((event) => ({
      page,
      type: String(event.params.type),
      text: String(event.params.text),
      at,
    }));
}

/** One file of a capture, written after its name is removed so a link planted there is never followed. */
function writeNew(file: string, body: string | Buffer): void {
  rmSync(file, { force: true });
  writeFileSync(file, body, { flag: "wx" });
}

/**
 * One page's `default` state in a tab of its own: null when its files are written, else the words
 * said of why it was not captured, with none of its files left.
 */
async function capturePage(inputs: PageInputs): Promise<string | null> {
  const { pipe, ui, page, url, origin, viewports, bounds } = inputs;
  const base = `${page}-default`;
  /** A command whose answer the capture needs: its result, or the page is not captured. */
  const ask = async (
    method: string,
    params: Record<string, unknown>,
    session?: string,
    own?: { ms: number; why: string },
  ): Promise<Record<string, unknown>> => {
    const answer = await pipe.send(method, params, session, own);
    if ("dead" in answer) throw new NotCaptured(answer.dead);
    if ("error" in answer) throw new NotCaptured(`${method} failed: ${answer.error}`);
    return answer.result;
  };
  let target: string | null = null;
  try {
    target = String((await ask("Target.createTarget", { url: "about:blank" })).targetId ?? "");
    const session = String(
      (await ask("Target.attachToTarget", { targetId: target, flatten: true })).sessionId ?? "",
    );
    await ask("Runtime.enable", {}, session);
    await ask("Page.enable", {}, session);
    await ask("Network.enable", {}, session);
    const metrics = (viewport: Viewport) =>
      ask(
        "Emulation.setDeviceMetricsOverride",
        { width: viewport.width, height: viewport.height, deviceScaleFactor: 1, mobile: false },
        session,
      );
    const narrowest = viewports[0] as Viewport;
    const widest = viewports[viewports.length - 1] as Viewport;
    await metrics(narrowest);
    const navigated = await ask("Page.navigate", { url }, session);
    if (typeof navigated.errorText === "string" && navigated.errorText)
      throw new NotCaptured(navigated.errorText);
    if (!(await pipe.waitFor(session, LOADED, bounds.loadMs)))
      throw new NotCaptured(pipe.dead() ?? `no load event in ${seconds(bounds.loadMs)} seconds`);
    // The main document's last answer: a redirect's own answer comes before it.
    const documents = pipe
      .events(session)
      .filter(
        (e) =>
          e.method === ANSWERED &&
          e.params.type === "Document" &&
          (navigated.frameId === undefined || e.params.frameId === navigated.frameId),
      );
    // An answer the pipe did not keep may be the one that decides: the page is not judged by the others.
    if (pipe.dropped(session, "document") > 0)
      throw new NotCaptured(`more than ${CAPTURE_KEEP.perKind} document answers before the load`);
    const response = documents[documents.length - 1]?.params.response;
    const status = isRecord(response) && typeof response.status === "number" ? response.status : 0;
    if (status >= 400) throw new NotCaptured(`the page answered ${status}`);
    await sleep(bounds.settleMs);
    const where = async (): Promise<string> => {
      const read = await ask(
        "Runtime.evaluate",
        { expression: "location.href", returnByValue: true },
        session,
      );
      const href = isRecord(read.result) ? String(read.result.value ?? "") : "";
      let inside = false;
      try {
        inside = new URL(href).origin === origin;
      } catch {
        inside = false;
      }
      if (!inside) throw new NotCaptured(`the tab left ${origin}`);
      return href;
    };
    await where();
    const images: { name: string; bytes: Buffer }[] = [];
    const shoot = async (viewport: Viewport, name: string): Promise<void> => {
      const layout = await ask("Page.getLayoutMetrics", {}, session);
      const content = isRecord(layout.cssContentSize) ? Number(layout.cssContentSize.height) : 0;
      const height = Math.min(
        Math.max(Math.ceil(Number.isFinite(content) ? content : 0), viewport.height),
        PAGE_HEIGHT_MAX,
      );
      const answer = await pipe.send(
        "Page.captureScreenshot",
        {
          format: "png",
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: viewport.width, height, scale: 1 },
        },
        session,
      );
      if ("dead" in answer) throw new NotCaptured(answer.dead);
      if ("error" in answer) throw new NotCaptured(`the screenshot failed: ${answer.error}`);
      const bytes = Buffer.from(String(answer.result.data ?? ""), "base64");
      if (bytes.length === 0) throw new NotCaptured("the screenshot failed: no image");
      if (bytes.length > bounds.imageBytes)
        throw new NotCaptured(`the screenshot is over ${mebibytes(bounds.imageBytes)}`);
      images.push({ name, bytes });
    };
    const shots: { width: number; height: number; light: string; dark?: string }[] = [];
    for (const viewport of viewports) {
      if (viewport !== narrowest) {
        await metrics(viewport);
        await sleep(Math.min(bounds.settleMs, 250));
      }
      const light = `${base}@${viewport.width}.png`;
      await shoot(viewport, light);
      shots.push({ width: viewport.width, height: viewport.height, light });
    }
    // axe at the widest viewport, target-size on as the fixture runs it; only the pinned bytes are given.
    const options = JSON.stringify({ rules: { "target-size": { enabled: true } } });
    const ran = await pipe.send(
      "Runtime.evaluate",
      {
        expression: `${inputs.axe}\n;axe.run(document, ${options}).then((r) => JSON.stringify({ violations: r.violations.map((v) => ({ id: v.id, impact: v.impact ?? null, nodes: v.nodes.map((n) => ({ target: n.target })) })) }))`,
        awaitPromise: true,
        returnByValue: true,
      },
      session,
      { ms: bounds.axeMs, why: `axe gave no result in ${seconds(bounds.axeMs)} seconds` },
    );
    if ("dead" in ran) throw new NotCaptured(ran.dead);
    if ("error" in ran) throw new NotCaptured(`axe did not run: ${ran.error}`);
    if (isRecord(ran.result.exceptionDetails)) {
      const details = ran.result.exceptionDetails;
      const thrown = isRecord(details.exception) ? details.exception : {};
      // The page's own world threw it, so the page chose the text: quoted as one clean line, capped.
      const text = quotedText(thrown.description ?? details.text ?? "it threw");
      throw new NotCaptured(`axe did not run: ${text}`);
    }
    const violations = axeViolations(isRecord(ran.result.result) ? ran.result.result.value : null);
    if (!violations) throw new NotCaptured("axe did not run: no result");
    if (inputs.dark) {
      await ask(
        "Emulation.setEmulatedMedia",
        { features: [{ name: "prefers-color-scheme", value: "dark" }] },
        session,
      );
      await sleep(Math.min(bounds.settleMs, 250));
      const dark = `${base}@${widest.width}-dark.png`;
      await shoot(widest, dark);
      const last = shots[shots.length - 1];
      if (last) last.dark = dark;
    }
    // Read again: a page that moved its tab after the load is not captured under the first url.
    const href = await where();
    const bounded = boundedConsole(consoleOf(pipe, session, page));
    const kept = bounded.kept;
    // What the pipe did not keep was left out too.
    const dropped =
      bounded.dropped +
      pipe.dropped(session, "console-grave") +
      pipe.dropped(session, "console-plain");
    const consoleName = `console-${base}.json`;
    const axeName = `axe-${base}.json`;
    for (const image of images) writeNew(join(ui, image.name), image.bytes);
    writeNew(join(ui, consoleName), `${JSON.stringify(kept, null, 1)}\n`);
    writeNew(join(ui, axeName), `${JSON.stringify({ violations }, null, 1)}\n`);
    // The metadata last: a capture with no metadata is no engine capture.
    writeNew(
      join(ui, `${base}.json`),
      `${JSON.stringify(
        {
          page,
          state: "default",
          url: href,
          at: new Date().toISOString(),
          by: "engine",
          viewports: shots,
          console: consoleName,
          consoleDropped: dropped,
          axe: { status: violations.length ? "violations" : "clean", reason: null, file: axeName },
        },
        null,
        1,
      )}\n`,
    );
    return null;
  } catch (error) {
    // Nothing of this page is left: its files are written only after every step passed, and a
    // write that failed half way is undone here.
    for (const name of [
      `${base}.json`,
      `console-${base}.json`,
      `axe-${base}.json`,
      ...viewports.flatMap((v) => [`${base}@${v.width}.png`, `${base}@${v.width}-dark.png`]),
    ])
      rmSync(join(ui, name), { force: true });
    if (error instanceof NotCaptured) return error.message;
    return `the capture failed: ${error instanceof Error ? error.message : String(error)}`;
  } finally {
    if (target && pipe.dead() === null) await pipe.send("Target.closeTarget", { targetId: target });
  }
}

/** axe's answer in the fixture's shape, three targets a violation at most; null when it is not one. */
function axeViolations(
  value: unknown,
): { id: string; impact: string | null; nodes: number; targets: string[] }[] | null {
  if (typeof value !== "string") return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.violations)) return null;
  const out: { id: string; impact: string | null; nodes: number; targets: string[] }[] = [];
  for (const v of parsed.violations) {
    if (!isRecord(v) || typeof v.id !== "string") return null;
    const nodes = Array.isArray(v.nodes) ? v.nodes : [];
    out.push({
      id: v.id,
      impact: typeof v.impact === "string" ? v.impact : null,
      nodes: nodes.length,
      targets: nodes
        .slice(0, TARGETS_MAX)
        .map((n) =>
          isRecord(n) && Array.isArray(n.target)
            ? n.target.join(" ")
            : String(isRecord(n) ? n.target : n),
        ),
    });
  }
  return out;
}
