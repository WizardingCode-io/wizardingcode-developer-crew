// Item 2026-12-09-002 (finding 260): the engine's pipe keeps of what a tab sends only what its
// client names, cut as it arrives and bounded for each session and kind. The browser is the
// stand-in of tests/fixtures/fake-browser.mjs.

import { heapStats } from "bun:jsc";
import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
  type BrowserPipe,
  KEEP_FAILED,
  openPipe,
  type PipeEvent,
  type PipeKeep,
} from "../src/cdp.ts";
import { isAlive } from "../src/open.ts";
import { CAPTURE_KEEP } from "../src/ui-capture.ts";
import { tempDir, testEnv } from "./helpers.ts";

const ITEM = "2026-12-09-002";
const REPO = join(import.meta.dir, "..", "..", "..");
const FAKE = resolve(import.meta.dir, "fixtures", "fake-browser.mjs");
const NODE = execFileSync("sh", ["-c", "command -v node"], { encoding: "utf8" }).trim();
const ORIGIN = "http://127.0.0.1:4173";
const LOAD = "Page.loadEventFired";
const MIB = 1024 * 1024;

/** A pipe over the stand-in browser under a configuration of pages. */
function pipeOver(pages: Record<string, unknown>, keep: PipeKeep, commandMs = 10_000): BrowserPipe {
  const dir = tempDir("crew-pipe-keep-");
  writeFileSync(join(dir, "config.json"), JSON.stringify({ pages }));
  const browser = join(dir, "browser.sh");
  writeFileSync(
    browser,
    `#!/bin/sh\nexec "${NODE}" "${FAKE}" "${join(dir, "config.json")}" "$@"\n`,
  );
  chmodSync(browser, 0o755);
  return openPipe(
    browser,
    tempDir("crew-pipe-keep-profile-"),
    testEnv(),
    { commandMs, messageBytes: 64 * MIB },
    keep,
  );
}

/** A tab of its own, navigated to a path: its session, once the load event was seen. */
async function tabAt(pipe: BrowserPipe, path: string): Promise<string> {
  const created = await pipe.send("Target.createTarget", { url: "about:blank" });
  if (!("result" in created)) throw new Error("no target");
  const attached = await pipe.send("Target.attachToTarget", {
    targetId: created.result.targetId,
    flatten: true,
  });
  if (!("result" in attached)) throw new Error("no session");
  const session = String(attached.result.sessionId);
  await pipe.send("Page.navigate", { url: `${ORIGIN}${path}` }, session);
  expect(await pipe.waitFor(session, LOAD, 10_000)).toBe(true);
  return session;
}

const consoleCall = (type: string, text: string): PipeEvent => ({
  method: "Runtime.consoleAPICalled",
  params: { type, args: [{ type: "string", value: text }] },
  sessionId: "S",
});
const textOf = (event: PipeEvent): string => String(event.params.text);

/** The cut of a console text as the engine made it before this item, written here as the reference. */
function referenceCut(text: string): string {
  let cut = text;
  while (Buffer.byteLength(JSON.stringify(cut)) > 4000)
    cut = cut.slice(0, Math.floor(cut.length * 0.9));
  return cut;
}

test(`${ITEM} AC-1: the capture names four kinds of event and no other, by the method and the type alone`, () => {
  const kind = (method: string, params: Record<string, unknown> = {}) =>
    CAPTURE_KEEP.kindOf({ method, params, sessionId: "S" });
  expect(kind("Network.requestWillBeSent", { requestId: "R1" })).toBeNull();
  expect(kind("Network.responseReceived", { type: "Script" })).toBeNull();
  expect(kind("Target.targetCreated")).toBeNull();
  expect(kind(LOAD)).toBe("load");
  expect(kind("Network.responseReceived", { type: "Document" })).toBe("document");
  expect(kind("Runtime.consoleAPICalled", { type: "warning" })).toBe("console-grave");
  expect(kind("Runtime.consoleAPICalled", { type: "error" })).toBe("console-grave");
  expect(kind("Runtime.consoleAPICalled", { type: "log" })).toBe("console-plain");
  expect(kind("Runtime.consoleAPICalled", { type: "no-such-type" })).toBe("console-plain");
  expect(kind("Runtime.exceptionThrown")).toBe("console-grave");
  expect(CAPTURE_KEEP.perKind).toBe(200);
});

test(`${ITEM} AC-1: an event is kept as the fields the capture reads and nothing else, a console text cut as the engine cut it before, half of a pair at the cut written as U+FFFD`, () => {
  expect(
    CAPTURE_KEEP.cut({ method: LOAD, params: { timestamp: 1 }, sessionId: "S" }, "load"),
  ).toEqual({ method: LOAD, params: {} });
  const answer: PipeEvent = {
    method: "Network.responseReceived",
    params: {
      type: "Document",
      frameId: "F1",
      response: { url: `${ORIGIN}/`, status: 404, headers: { big: "h".repeat(100_000) } },
    },
    sessionId: "S",
  };
  expect(CAPTURE_KEEP.cut(answer, "document")).toEqual({
    method: "Network.responseReceived",
    params: { type: "Document", frameId: "F1", response: { status: 404 } },
  });
  expect(CAPTURE_KEEP.cut(consoleCall("no-such-type", "hello"), "console-plain")).toEqual({
    method: "console",
    params: { type: "log", text: "hello" },
  });
  expect(CAPTURE_KEEP.cut(consoleCall("warning", "careful"), "console-grave")).toEqual({
    method: "console",
    params: { type: "warning", text: "careful" },
  });
  const long = textOf(CAPTURE_KEEP.cut(consoleCall("log", "x".repeat(MIB)), "console-plain"));
  expect(Buffer.byteLength(JSON.stringify(long))).toBeLessThanOrEqual(4000);
  expect(long).toBe(referenceCut("x".repeat(MIB)));
  // Over the bound in characters and, once under it, still over it in bytes: both loops run.
  const mixed = 'ab"\u0001'.repeat(1500);
  expect(mixed).toHaveLength(6000);
  expect(referenceCut(mixed).length).toBeLessThan(3936);
  expect(textOf(CAPTURE_KEEP.cut(consoleCall("log", mixed), "console-plain"))).toBe(
    referenceCut(mixed),
  );
  // A text of emoji whose cut ends in the first half of a pair.
  const emoji = `a${"😀".repeat(1500)}`;
  const reference = referenceCut(emoji);
  const last = reference.charCodeAt(reference.length - 1);
  expect(last >= 0xd800 && last < 0xdc00).toBe(true);
  expect(textOf(CAPTURE_KEEP.cut(consoleCall("log", emoji), "console-plain"))).toBe(
    `${reference.slice(0, -1)}�`,
  );
  const thrown: PipeEvent = {
    method: "Runtime.exceptionThrown",
    params: {
      exceptionDetails: {
        text: "Uncaught",
        exception: { description: "TypeError: x is not a function\n    at a\n    at b" },
      },
    },
    sessionId: "S",
  };
  expect(CAPTURE_KEEP.cut(thrown, "console-grave")).toEqual({
    method: "console",
    params: { type: "error", text: "TypeError: x is not a function" },
  });
});

test(`${ITEM} AC-1: a hundred kept console events of two mebibytes each hold nothing of their messages`, () => {
  const kept: PipeEvent[] = [];
  Bun.gc(true);
  const before = heapStats().heapSize;
  for (let i = 0; i < 100; i++) {
    // A message of its own each turn, parsed as the pipe parses it; only the kept event outlives the turn.
    const message = JSON.stringify(
      consoleCall("log", String.fromCharCode(0x41 + i).repeat(2 * MIB)),
    );
    kept.push(CAPTURE_KEEP.cut(JSON.parse(message) as PipeEvent, "console-plain"));
  }
  Bun.gc(true);
  const grown = heapStats().heapSize - before;
  expect(kept).toHaveLength(100);
  // Measured on 2026-12-09: about 200 MiB for a cut that shares its source, about 3 for a copy.
  expect(grown).toBeLessThan(50 * MIB);
});

test(`${ITEM} AC-1: over a flooding tab the pipe keeps two hundred events of each kind for its session, counts the rest, keeps nothing the capture does not read, and a second tab is bounded by itself`, async () => {
  const pipe = pipeOver(
    {
      "/": {
        consoleRepeat: { n: 1000, type: "log", text: "noise" },
        consoleAfter: [
          { type: "error", text: "one" },
          { type: "error", text: "two" },
          { type: "error", text: "three" },
        ],
        exception: "Error: thrown",
        noise: 500,
      },
      "/two": {
        console: [
          { type: "log", text: "a" },
          { type: "log", text: "b" },
        ],
      },
    },
    CAPTURE_KEEP,
  );
  try {
    const first = await tabAt(pipe, "/");
    const second = await tabAt(pipe, "/two");
    expect(second).not.toBe(first);
    const events = pipe.events(first);
    expect(events).toHaveLength(206);
    const count = (method: string) => events.filter((e) => e.method === method).length;
    expect(count("Network.requestWillBeSent")).toBe(0);
    expect(count("Network.responseReceived")).toBe(1);
    expect(count(LOAD)).toBe(1);
    expect(count("console")).toBe(204);
    expect(events.filter((e) => e.params.type === "error").map(textOf)).toEqual([
      "one",
      "two",
      "three",
      "Error: thrown",
    ]);
    const document = events.find((e) => e.method === "Network.responseReceived");
    expect(document?.params).toEqual({
      type: "Document",
      frameId: "F1",
      response: { status: 200 },
    });
    expect(pipe.dropped(first, "console-plain")).toBe(800);
    expect(pipe.dropped(first, "console-grave")).toBe(0);
    // The second tab: its document, its two lines and its load, with nothing counted against it.
    expect(pipe.events(second)).toHaveLength(4);
    expect(
      pipe
        .events(second)
        .filter((e) => e.method === "console")
        .map(textOf),
    ).toEqual(["a", "b"]);
    expect(pipe.dropped(second, "console-plain")).toBe(0);
    expect(pipe.dropped(second, "console-grave")).toBe(0);
    expect(pipe.dropped("no-such-session", "console-plain")).toBe(0);
  } finally {
    await pipe.close();
  }
}, 60_000);

test(`${ITEM} AC-1: the bound is the pipe's: with two events a kind it keeps the first two in their order, counts the others and asks no cut of them`, async () => {
  const cuts: string[] = [];
  const keep: PipeKeep = {
    kindOf: () => "any",
    cut: (event) => {
      if (event.sessionId) cuts.push(event.method);
      return { method: event.method, params: {} };
    },
    perKind: 2,
  };
  const pipe = pipeOver({ "/": { consoleRepeat: { n: 5, type: "log", text: "noise" } } }, keep);
  try {
    const session = await pipeSession(pipe);
    expect(pipe.events(session).map((e) => e.method)).toEqual([
      "Network.responseReceived",
      "Runtime.consoleAPICalled",
    ]);
    expect(pipe.dropped(session, "any")).toBe(5);
    expect(cuts).toEqual(["Network.responseReceived", "Runtime.consoleAPICalled"]);
  } finally {
    await pipe.close();
  }
}, 60_000);

/** A tab navigated to `/` whose load event may not be kept: the session, once the navigation is answered and the page's events have arrived. */
async function pipeSession(pipe: BrowserPipe): Promise<string> {
  const created = await pipe.send("Target.createTarget", { url: "about:blank" });
  if (!("result" in created)) throw new Error("no target");
  const attached = await pipe.send("Target.attachToTarget", {
    targetId: created.result.targetId,
    flatten: true,
  });
  if (!("result" in attached)) throw new Error("no session");
  const session = String(attached.result.sessionId);
  await pipe.send("Page.navigate", { url: `${ORIGIN}/` }, session);
  // A later command's answer comes after every event of the navigation.
  await pipe.send("Runtime.evaluate", { expression: "1" }, session);
  return session;
}

test(`${ITEM} AC-4: finding 260 is closed by this item, with what bounds a tab's events and the tests that prove it`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const from = findings.slice(findings.indexOf("\n### 260. "));
  const finding = from.slice(0, from.indexOf("\n### ", 1));
  for (const sentence of [
    "- Outcome: closed by item `2026-12-09-002`",
    "200 of each kind for a session",
    "copies that share nothing with the message",
    "more than 200 document answers before the load",
    "every message is still parsed whole",
    "packages/engine/tests/pipe-keep.test.ts",
  ])
    expect(finding, sentence).toContain(sentence);
});

// Item 2026-12-09-003 (finding 264): a keep that throws ends the pipe, with fixed words.
const GUARD = "2026-12-09-003";

/** A tab of its own, attached and not navigated: its session. */
async function attach(pipe: BrowserPipe): Promise<string> {
  const created = await pipe.send("Target.createTarget", { url: "about:blank" });
  if (!("result" in created)) throw new Error("no target");
  const attached = await pipe.send("Target.attachToTarget", {
    targetId: created.result.targetId,
    flatten: true,
  });
  if (!("result" in attached)) throw new Error("no session");
  return String(attached.result.sessionId);
}

async function gone(pid: number | undefined): Promise<boolean> {
  if (pid === undefined) return false;
  const until = Date.now() + 4000;
  while (isAlive(pid) && Date.now() < until) await new Promise((r) => setTimeout(r, 50));
  return !isAlive(pid);
}

/** What a pipe whose keep threw answers, with `kept` events of the session read before the throw. */
async function endsThePipe(keep: PipeKeep, kept: number): Promise<void> {
  const pipe = pipeOver({ "/": { console: [{ type: "log", text: "a line" }] } }, keep, 2000);
  try {
    const session = await attach(pipe);
    // Sent together: the stand-in answers the navigation, writes the page's events, then answers
    // the second command, so the second is waiting when the keep throws.
    const [, second] = await Promise.all([
      pipe.send("Page.navigate", { url: `${ORIGIN}/` }, session),
      pipe.send("Runtime.evaluate", { expression: "1" }, session),
    ]);
    expect(second).toEqual({ dead: KEEP_FAILED });
    expect(pipe.dead()).toBe(KEEP_FAILED);
    expect(await pipe.send("Runtime.evaluate", { expression: "1" }, session)).toEqual({
      dead: KEEP_FAILED,
    });
    expect(await pipe.waitFor(session, LOAD, 200)).toBe(false);
    expect(pipe.events(session)).toHaveLength(kept);
    expect(await gone(pipe.pid)).toBe(true);
  } finally {
    await pipe.close();
  }
}

test(`${GUARD} AC-1: a keep whose cut throws on an event ends the pipe: the command waiting and the next one answer the fixed words, the load is never seen, what was kept before is still read and the browser is gone`, async () => {
  expect(KEEP_FAILED).toBe("an event of the browser could not be kept");
  expect(KEEP_FAILED).not.toContain("SECRET");
  await endsThePipe(
    {
      kindOf: (event) =>
        event.method === "Runtime.consoleAPICalled"
          ? "console"
          : event.method === "Network.responseReceived"
            ? "document"
            : null,
      cut: (event, kind) => {
        if (kind === "console") throw new Error("SECRET-FROM-THE-PAGE");
        return { method: event.method, params: {} };
      },
      perKind: 10,
    },
    1,
  );
}, 60_000);

test(`${GUARD} AC-1: a keep whose kindOf throws on the first event of a tab ends the pipe the same way, with nothing kept`, async () => {
  await endsThePipe(
    {
      kindOf: (event) => {
        if (event.sessionId) throw new Error("SECRET-FROM-THE-PAGE");
        return null;
      },
      cut: (event) => ({ method: event.method, params: {} }),
      perKind: 10,
    },
    0,
  );
}, 60_000);

test(`${GUARD} AC-3: finding 264 is filed and closed by this item, with what ends the pipe and the test that proves it`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "\n### 264. A keep that throws inside the pipe's reader is an uncaught exception\n";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ", 1);
  const finding = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "Category: `defect`. Severity: low.",
    "- Outcome: closed by item `2026-12-09-003`",
    "an event of the browser could not be kept",
    "never the error's own text",
    "packages/engine/tests/pipe-keep.test.ts",
  ])
    expect(finding, sentence).toContain(sentence);
});
