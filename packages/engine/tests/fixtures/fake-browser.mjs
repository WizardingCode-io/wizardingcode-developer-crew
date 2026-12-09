// A browser stand-in for the engine's own capture (item 2026-12-08-001): it speaks the DevTools
// protocol over descriptors 3 and 4, JSON messages ended by a NUL byte, as Chrome does under
// --remote-debugging-pipe. Its first argument is a JSON file that says how it behaves; every
// message it receives is appended to the file's `log`, one JSON line each, after a first line
// with its pid and its arguments. It runs no axe: the axe call is answered from the page's `axe`.
// A page's `noise` and `documents` (item 2026-12-09-002) flood the pipe at a navigation.
import { appendFileSync, createReadStream, createWriteStream, readFileSync } from "node:fs";

const config = JSON.parse(readFileSync(process.argv[2], "utf8"));
const note = (line) => {
  if (config.log) appendFileSync(config.log, `${JSON.stringify(line)}\n`);
};
note({ pid: process.pid, args: process.argv.slice(3) });

// A 1x1 PNG: what every screenshot answers.
const PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGBgAAAABQABh6FO1AAAAABJRU5ErkJggg==";

const input = createReadStream(null, { fd: 3 });
const output = createWriteStream(null, { fd: 4 });
const write = (message) => output.write(`${JSON.stringify(message)}\0`);

let targets = 0;
/** Per session: the page the tab is on, its url and how often the url was asked. */
const sessions = new Map();

function pageOf(url) {
  try {
    const parsed = new URL(url);
    return (config.pages ?? {})[`${parsed.pathname}${parsed.search}`] ?? null;
  } catch {
    return null;
  }
}

function consoleOf(page) {
  const entries = [...(page?.console ?? [])];
  const repeat = page?.consoleRepeat;
  if (repeat)
    for (let i = 0; i < repeat.n; i++) entries.unshift({ type: repeat.type, text: repeat.text });
  return [...entries, ...(page?.consoleAfter ?? [])];
}

function navigate(message) {
  const { id, sessionId, params } = message;
  const page = pageOf(params.url);
  const state = { asked: 0 };
  sessions.set(sessionId, state);
  if (page?.refuse) {
    write({ id, sessionId, result: { frameId: "F1", errorText: page.refuse } });
    return;
  }
  state.page = page;
  state.url = page?.finalUrl ?? params.url;
  write({ id, sessionId, result: { frameId: "F1", loaderId: "L1" } });
  write({
    sessionId,
    method: "Network.responseReceived",
    params: {
      type: "Document",
      frameId: "F1",
      response: { url: state.url, status: page ? (page.status ?? 200) : 404 },
    },
  });
  // More document answers than the page's own: other frames', then one of the page's own frame.
  for (let i = 0; i < (page?.documents ?? 0); i++)
    write({
      sessionId,
      method: "Network.responseReceived",
      params: { type: "Document", frameId: "F2", response: { url: state.url, status: 200 } },
    });
  if (page?.documents && page.lastStatus !== undefined)
    write({
      sessionId,
      method: "Network.responseReceived",
      params: {
        type: "Document",
        frameId: "F1",
        response: { url: state.url, status: page.lastStatus },
      },
    });
  // Traffic the capture never reads.
  for (let i = 0; i < (page?.noise ?? 0); i++) {
    const filler = "n".repeat(1000);
    write({ sessionId, method: "Network.requestWillBeSent", params: { requestId: `R${i}`, filler } });
    write({
      sessionId,
      method: "Network.responseReceived",
      params: { type: "Script", frameId: "F1", response: { url: state.url, status: 200 }, filler },
    });
  }
  for (const entry of consoleOf(page))
    write({
      sessionId,
      method: "Runtime.consoleAPICalled",
      params: { type: entry.type, args: [{ type: "string", value: entry.text }] },
    });
  if (page?.exception)
    write({
      sessionId,
      method: "Runtime.exceptionThrown",
      params: {
        exceptionDetails: { text: "Uncaught", exception: { description: page.exception } },
      },
    });
  if (page?.load !== false) write({ sessionId, method: "Page.loadEventFired", params: {} });
}

function evaluate(message) {
  const { id, sessionId, params } = message;
  const state = sessions.get(sessionId) ?? { asked: 0 };
  const expression = String(params.expression ?? "");
  if (expression.includes("axe.run")) {
    if (state.page?.axe === "throws") {
      write({
        id,
        sessionId,
        result: { exceptionDetails: { text: state.page.axeThrows ?? "axe is not defined" } },
      });
      return;
    }
    if (state.page?.axe === "silent") return;
    const violations = state.page?.axe ?? [];
    write({
      id,
      sessionId,
      result: { result: { type: "string", value: JSON.stringify({ violations }) } },
    });
    return;
  }
  if (expression.includes("location.href")) {
    state.asked += 1;
    const url = state.asked > 1 && state.page?.laterUrl ? state.page.laterUrl : state.url;
    write({ id, sessionId, result: { result: { type: "string", value: url ?? "" } } });
    return;
  }
  write({ id, sessionId, result: { result: { type: "undefined" } } });
}

function answer(message) {
  note(message);
  if (config.silent) return;
  const { id, sessionId, method } = message;
  if (config.closeOn === method) process.exit(0);
  if (config.silentOn === method) return;
  if (config.bigOn === method) {
    write({ id, sessionId, result: { data: "x".repeat(config.bigBytes) } });
    return;
  }
  switch (method) {
    case "Target.createTarget":
      targets += 1;
      write({ id, result: { targetId: `T${targets}` } });
      return;
    case "Target.attachToTarget":
      write({ id, result: { sessionId: `S${message.params.targetId}` } });
      return;
    case "Page.navigate":
      navigate(message);
      return;
    case "Runtime.evaluate":
      evaluate(message);
      return;
    case "Page.getLayoutMetrics": {
      const height = sessions.get(sessionId)?.page?.height ?? 1200;
      write({ id, sessionId, result: { cssContentSize: { x: 0, y: 0, width: 360, height } } });
      return;
    }
    case "Page.captureScreenshot": {
      const page = sessions.get(sessionId)?.page;
      if (page?.screenshot === "fails")
        write({ id, sessionId, error: { code: -32000, message: "Unable to capture screenshot" } });
      else if (typeof page?.screenshotBytes === "number")
        write({
          id,
          sessionId,
          result: { data: Buffer.alloc(page.screenshotBytes, 1).toString("base64") },
        });
      else write({ id, sessionId, result: { data: PNG } });
      return;
    }
    case "Browser.close":
      write({ id, result: {} });
      output.end(() => process.exit(0));
      return;
    default:
      write({ id, sessionId, result: {} });
  }
}

let buffer = "";
input.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  for (let end = buffer.indexOf("\0"); end !== -1; end = buffer.indexOf("\0")) {
    const text = buffer.slice(0, end);
    buffer = buffer.slice(end + 1);
    try {
      answer(JSON.parse(text));
    } catch (error) {
      note({ unreadable: String(error) });
    }
  }
});
input.on("end", () => process.exit(0));
