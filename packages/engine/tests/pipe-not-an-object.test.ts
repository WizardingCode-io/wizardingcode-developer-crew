// Item 2026-12-09-007 (finding 265): a message of the browser pipe that is JSON and no object is
// passed over, as a message that does not parse is. The browser is a stand-in the test writes:
// before each answer it writes the messages it was given, so they are read before the answer.

import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { chmodSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserPipe, openPipe, type PipeKeep } from "../src/cdp.ts";
import { tempDir, testEnv } from "./helpers.ts";

const ITEM = "2026-12-09-007";
const REPO = join(import.meta.dir, "..", "..", "..");
const NODE = execFileSync("sh", ["-c", "command -v node"], { encoding: "utf8" }).trim();
const MIB = 1024 * 1024;

const STAND_IN = `
import { createReadStream, readFileSync, writeSync } from "node:fs";
const before = JSON.parse(readFileSync(process.argv[2], "utf8"));
const write = (text) => writeSync(4, Buffer.concat([Buffer.from(text, "utf8"), Buffer.from([0])]));
let rest = Buffer.alloc(0);
createReadStream("", { fd: 3 }).on("data", (chunk) => {
  rest = Buffer.concat([rest, chunk]);
  for (let at = rest.indexOf(0); at !== -1; at = rest.indexOf(0)) {
    const command = JSON.parse(rest.subarray(0, at).toString("utf8"));
    rest = rest.subarray(at + 1);
    for (const text of before) write(text);
    write(JSON.stringify({ id: command.id, result: { method: command.method } }));
  }
});
`;

const KEEPS_NOTHING: PipeKeep = {
  kindOf: () => null,
  cut: (event) => ({ method: event.method, params: {} }),
  perKind: 10,
};

/** A pipe over a stand-in that writes the given messages, as they are, before each answer. */
function pipeWriting(before: string[]): BrowserPipe {
  const dir = tempDir("crew-pipe-not-an-object-");
  writeFileSync(join(dir, "stand-in.mjs"), STAND_IN);
  writeFileSync(join(dir, "before.json"), JSON.stringify(before));
  const browser = join(dir, "browser.sh");
  writeFileSync(
    browser,
    `#!/bin/sh\nexec "${NODE}" "${join(dir, "stand-in.mjs")}" "${join(dir, "before.json")}"\n`,
  );
  chmodSync(browser, 0o755);
  return openPipe(
    browser,
    tempDir("crew-pipe-not-an-object-profile-"),
    testEnv(),
    { commandMs: 3000, messageBytes: 64 * MIB },
    KEEPS_NOTHING,
  );
}

for (const [name, text] of [
  ["null", "null"],
  ["a number", "5"],
  ["a string", '"text"'],
  ["an array", "[1]"],
  ["true", "true"],
] as const)
  test(`${ITEM} AC-1: a message that is ${name} is passed over: the command sent with it is answered with its result, the pipe is not dead and the next command is answered too`, async () => {
    const pipe = pipeWriting([text]);
    try {
      expect(await pipe.send("Browser.getVersion")).toEqual({
        result: { method: "Browser.getVersion" },
      });
      expect(pipe.dead()).toBe(null);
      expect(await pipe.send("Target.getTargets")).toEqual({
        result: { method: "Target.getTargets" },
      });
      expect(pipe.dead()).toBe(null);
    } finally {
      await pipe.close();
    }
  }, 30_000);

test(`${ITEM} AC-3: finding 265 is filed and closed by this item, with what the reader does and the test that proves it`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "\n### 265. A message of the browser pipe that is the bare JSON null is an uncaught exception\n";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ", 1);
  const finding = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "Category: `defect`. Severity: low.",
    "- Outcome: closed by item `2026-12-09-007`",
    "is passed over, as a message that does not parse is",
    "the pipe stays alive",
    "packages/engine/tests/pipe-not-an-object.test.ts",
  ])
    expect(finding, sentence).toContain(sentence);
});
