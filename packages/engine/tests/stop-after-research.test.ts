// Item 2026-12-09-009 (finding 266): with no item active, a research item learned after a code
// item's proof takes nothing from that proof. A research item runs no gate, so it holds no
// fingerprint of the tree, and it changes no watched file.

import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { onSessionStart } from "../src/hooks/session-start.ts";
import { onStop } from "../src/hooks/stop.ts";
import type { HookContext } from "../src/hooks/types.ts";
import { updateState } from "../src/state.ts";
import { createWork, lastLearned, saveWork } from "../src/work.ts";
import { hookContext, learnedFreedSession, makeRepo, testEnv, write } from "./helpers.ts";

const ITEM = "2026-12-09-009";
const REPO = join(import.meta.dir, "..", "..", "..");
const NO_ITEM = 'no work item: start one with crew start "<request>"';

/** A research item of the checkout, learned an hour from now, with no item left active. */
function learnAResearchItem(ctx: HookContext): string {
  const research = createWork(ctx.paths, "what does the page say");
  research.kind = "research";
  research.phase = "learn";
  research.learned = {
    at: new Date(Date.now() + 3_600_000).toISOString(),
    entries: ["K-1"],
    confirmed: [],
  };
  saveWork(ctx.paths, research);
  updateState(ctx.paths, (state) => {
    state.active = null;
  });
  return research.id;
}

test(`${ITEM} AC-1: a research item learned after a code item's proof lets the turn end while the tree is the one the code item proved, and the last learned item that vouches for the tree is the code item`, async () => {
  const { ctx, work } = await learnedFreedSession(true);
  const research = learnAResearchItem(ctx);
  expect(research).not.toBe(work.id);
  expect(lastLearned(ctx.paths)?.work.id).toBe(work.id);
  expect(lastLearned(ctx.paths)?.fingerprint).toMatch(/^sha256:/);
  expect(onStop(ctx).decision).toBeUndefined();
});

test(`${ITEM} AC-1: a watched file changed after the code item's proof blocks with the no-work-item text, a research item learned between or not`, async () => {
  const { root, ctx } = await learnedFreedSession(true);
  learnAResearchItem(ctx);
  write(root, "src/a.ts", "changed after the code item's proof");
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain(NO_ITEM);
});

test(`${ITEM} AC-5: a session whose only learned item is a research item, with a watched file changed against its baseline, is blocked with the no-work-item text`, () => {
  const root = makeRepo({
    "package.json": JSON.stringify({ scripts: { test: "exit 0" } }),
    "src/a.ts": "x",
  });
  const ctx = hookContext({ session_id: "s", cwd: root }, testEnv());
  onSessionStart(ctx);
  learnAResearchItem(ctx);
  write(root, "src/a.ts", "changed with no item");
  const response = onStop(ctx);
  expect(response.decision).toBe("block");
  expect(String(response.reason)).toContain(NO_ITEM);
});

test(`${ITEM} AC-4: finding 266 is filed and closed by this item, with what the hook reads and the test that proves it`, () => {
  const findings = readFileSync(join(REPO, "docs", "real-use", "findings.md"), "utf8");
  const heading =
    "\n### 266. A research item learned after a proven code item holds every later turn with no work item\n";
  const from = findings.slice(findings.indexOf(heading));
  expect(from.startsWith(heading)).toBe(true);
  const next = from.indexOf("\n### ", 1);
  const finding = next === -1 ? from : from.slice(0, next);
  for (const sentence of [
    "Category: `defect`. Severity: medium.",
    "- Outcome: closed by item `2026-12-09-009`",
    "the last learned item that is no research item",
    "a watched file changed after that proof still blocks",
    "packages/engine/tests/stop-after-research.test.ts",
  ])
    expect(finding, sentence).toContain(sentence);
});
